const cron = require('node-cron');
const { CronExpressionParser } = require('cron-parser');
const puppeteer = require('puppeteer');
const { parseReport, buildScreenshotHtml } = require('./report-lib.cjs');
const { validateConfig, getDispositionFilter } = require('./config.cjs');
const logger = require('./logger.cjs');
const sentRegistry = require('./sent-registry.cjs');

const DEFAULT_SCHEDULE = ['0 9 * * 1-5', '0 12 * * 1-5', '0 15 * * 1-5'];
const CATCHUP_GRACE_MS = 3 * 60 * 1000;
const CATCHUP_INTERVAL_MS = 5 * 60 * 1000;
// Don't resend a slot that is older than this: the next slot's report covers
// the same day's data anyway, so late duplicates would just be noise.
const CATCHUP_WINDOW_MS = 2 * 60 * 60 * 1000;
const catchUpHandled = new Set();
let jobRunning = false;
let jobStartedAt = null;
let schedulerStarted = false;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function todayInTimezone(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function getSchedule() {
  const custom = process.env.CRON_SCHEDULE;
  if (custom) return custom.split(',').map(s => s.trim()).filter(Boolean);
  return DEFAULT_SCHEDULE;
}

function getNextRuns(timeZone, schedules, count = 6) {
  const runs = [];
  for (const expr of schedules) {
    try {
      const interval = CronExpressionParser.parse(expr, { tz: timeZone, currentDate: new Date() });
      for (let i = 0; i < count; i++) {
        const next = interval.next();
        runs.push({ expr, at: next.toISOString() });
      }
    } catch (err) {
      logger.warn(`Invalid cron expression: ${expr}`, { error: err.message });
    }
  }
  return runs.sort((a, b) => a.at.localeCompare(b.at)).slice(0, count);
}

async function withRetry(fn, { attempts, delayMs, label }) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      logger.warn(`${label} failed (attempt ${attempt}/${attempts})`, { error: err.message });
      if (attempt < attempts) await sleep(delayMs * attempt);
    }
  }
  throw lastError;
}

// One browser is launched per run and reused across every disposition. The
// previous node-html-to-image path spun up a puppeteer-cluster per image; on a
// low-memory box that intermittently failed with "Unable to get browser page",
// thrown from inside the cluster worker where withRetry could not catch it (an
// uncaught exception, fatal on Node >= 20). Driving puppeteer directly keeps
// failures on the awaited promise so the retry logic actually sees them.
const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-extensions',
  '--disable-background-networking'
];

let browser = null;

function browserAlive() {
  if (!browser) return false;
  return typeof browser.connected === 'boolean' ? browser.connected : browser.isConnected();
}

async function getBrowser() {
  if (browserAlive()) return browser;
  if (browser) {
    try { await browser.close(); } catch (_) { /* already gone */ }
    browser = null;
  }
  // Default launch timeout is 30s, which this box can exceed when RAM is tight
  // and Chrome is slow to print its WS endpoint ("Timed out ... waiting for the
  // WS endpoint URL"). Give it room rather than failing the whole disposition.
  browser = await puppeteer.launch({
    headless: true,
    args: LAUNCH_ARGS,
    timeout: 120000,
    protocolTimeout: 120000
  });
  return browser;
}

async function closeBrowser() {
  if (!browser) return;
  try { await browser.close(); } catch (_) { /* already gone */ }
  browser = null;
}

async function renderScreenshot(html) {
  const instance = await getBrowser();
  const page = await instance.newPage();
  try {
    await page.setViewport({ width: 1400, height: 900 });
    // The report HTML is self-contained (inline CSS, no remote assets), so
    // waiting on 'load' is enough — no network idle to wait for.
    await page.setContent(html, { waitUntil: 'load', timeout: 60000 });
    const body = await page.$('body');
    if (!body) throw new Error('Report body element not found while rendering.');
    return await body.screenshot({ type: 'png' });
  } finally {
    await page.close().catch(() => {});
  }
}

function orderDispositions(availableDispos, filter) {
  return filter
    .map(key => availableDispos.find(d => d.key === key))
    .filter(Boolean);
}

async function runScheduledReports(deps, options = {}) {
  const config = validateConfig();
  const slotId = options.slotId || 'manual';

  if (jobRunning) {
    const runningForMs = Date.now() - jobStartedAt;
    if (runningForMs > 30 * 60 * 1000) {
      logger.warn('Previous job exceeded 30 minutes; forcing a new run.');
      jobRunning = false;
    } else {
      logger.warn('Previous job still running, skipping this trigger.', { slotId });
      return { skipped: true, reason: 'job_in_progress', slotId };
    }
  }

  jobRunning = true;
  jobStartedAt = Date.now();
  const startedAt = new Date().toISOString();
  const queryDate = todayInTimezone(config.timeZone);
  const sent = [];
  const skipped = [];
  const errors = [];

  logger.info('Scheduled job started', {
    queryDate,
    slotId,
    timeZone: config.timeZone,
    dispositions: config.dispositions
  });

  try {
    const csv = await withRetry(
      () => deps.fetchVicidialReport({ queryDate, endDate: queryDate }),
      { attempts: config.fetchRetries, delayMs: 3000, label: 'Vicidial fetch' }
    );

    const { chartData, availableDispos } = parseReport(csv, { allowedTeams: config.userGroups });
    const disposToSend = orderDispositions(availableDispos, config.dispositions);

    const missingFromReport = config.dispositions.filter(
      key => !availableDispos.some(d => d.key === key)
    );
    if (missingFromReport.length) {
      logger.warn('Dispositions not in today report (will skip)', { missing: missingFromReport });
    }

    if (disposToSend.length === 0) {
      throw new Error('No configured disposition codes were found in today\'s report.');
    }

    if (sentRegistry.isSlotComplete(queryDate, slotId, disposToSend.map(d => d.key))) {
      jobRunning = false;
      jobStartedAt = null;
      logger.info('Slot already completed — skipping duplicate send.', { queryDate, slotId });
      return {
        skipped: true,
        reason: 'already_sent',
        queryDate,
        slotId,
        sent: sentRegistry.getSlotEntry(queryDate, slotId)?.sent || []
      };
    }

    const pending = sentRegistry.getPendingDispositions(
      queryDate,
      slotId,
      disposToSend.map(d => d.key)
    );

    logger.info('Sending dispositions', {
      slotId,
      pending,
      alreadySent: disposToSend.map(d => d.key).filter(k => !pending.includes(k))
    });

    for (const dispo of disposToSend) {
      if (sentRegistry.wasSent(queryDate, slotId, dispo.key)) {
        skipped.push(dispo.key);
        logger.info(`Skipping ${dispo.key} — already sent for this slot`, { queryDate, slotId });
        continue;
      }

      try {
        await withRetry(async () => {
          const html = buildScreenshotHtml(dispo.key, chartData, 'desc');
          const imageBuffer = await renderScreenshot(html);
          await deps.sendViaGreenApi({
            buffer: Buffer.isBuffer(imageBuffer) ? imageBuffer : Buffer.from(imageBuffer),
            caption: dispo.key,
            fileName: `dispo_${dispo.key}_${queryDate}_${slotId}.png`
          });
          sentRegistry.markSent(queryDate, slotId, dispo.key);
        }, {
          attempts: config.sendRetries,
          delayMs: 4000,
          label: `Send ${dispo.key}`
        });

        sent.push(dispo.key);
        logger.info(`Sent ${dispo.key}`, { slotId });
        if (config.sendDelayMs > 0) await sleep(config.sendDelayMs);
      } catch (err) {
        errors.push({ dispo: dispo.key, error: err.message });
        logger.error(`Failed ${dispo.key}`, { error: err.message, slotId });
      }
    }

    const result = {
      ok: errors.length === 0,
      startedAt,
      finishedAt: new Date().toISOString(),
      queryDate,
      slotId,
      sent,
      skipped,
      errors,
      total: disposToSend.length
    };

    logger.saveLastRun(result);
    logger.info('Scheduled job finished', {
      slotId,
      sent: sent.length,
      skipped: skipped.length,
      total: disposToSend.length,
      errors: errors.length
    });

    return result;
  } catch (err) {
    const result = {
      ok: false,
      startedAt,
      finishedAt: new Date().toISOString(),
      queryDate,
      slotId,
      sent,
      skipped,
      errors: [...errors, { dispo: 'JOB', error: err.message }],
      total: config.dispositions.length
    };
    logger.saveLastRun(result);
    logger.error('Scheduled job failed', { error: err.message, slotId });
    throw err;
  } finally {
    // Don't hold a browser between slots; runs are hours apart and RAM is tight.
    await closeBrowser();
    jobRunning = false;
    jobStartedAt = null;
  }
}

async function checkMissedSlots(deps, schedules, timeZone) {
  const config = validateConfig();
  const now = new Date();
  const today = todayInTimezone(timeZone, now);

  for (const expr of schedules) {
    let prevFire;
    try {
      prevFire = CronExpressionParser.parse(expr, { tz: timeZone, currentDate: now }).prev().toDate();
    } catch (_) {
      continue;
    }

    // Only catch up slots that were scheduled earlier today; grace period
    // avoids racing the regular cron trigger that just fired.
    if (todayInTimezone(timeZone, prevFire) !== today) continue;
    if (now - prevFire < CATCHUP_GRACE_MS) continue;
    if (now - prevFire > CATCHUP_WINDOW_MS) continue;

    const slotId = sentRegistry.parseSlotFromCronExpr(expr);
    const key = `${today}:${slotId}`;
    if (catchUpHandled.has(key)) continue;

    if (sentRegistry.isSlotComplete(today, slotId, config.dispositions)) {
      catchUpHandled.add(key);
      continue;
    }

    logger.warn('Missed or incomplete slot detected — catching up', { slotId, scheduledAt: prevFire.toISOString() });
    try {
      const result = await runScheduledReports(deps, { slotId });
      if (result && (result.ok || result.skipped)) {
        catchUpHandled.add(key);
      }
    } catch (err) {
      logger.error('Catch-up run failed, will retry on next check', { error: err.message, slotId });
    }
  }
}

function startScheduler(deps) {
  if (process.env.CRON_ENABLED === 'false') {
    logger.info('Scheduler disabled (CRON_ENABLED=false).');
    return { enabled: false };
  }

  if (schedulerStarted) {
    logger.warn('Scheduler already started — skipping duplicate registration.');
    return { enabled: true, alreadyStarted: true };
  }

  try {
    validateConfig();
  } catch (err) {
    logger.error('Scheduler not started', { error: err.message });
    return { enabled: false, error: err.message };
  }

  const config = validateConfig();
  const schedules = getSchedule();
  const nextRuns = getNextRuns(config.timeZone, schedules);
  const slotIds = schedules.map(sentRegistry.parseSlotFromCronExpr);

  schedules.forEach(expr => {
    if (!cron.validate(expr)) {
      logger.error(`Invalid cron schedule skipped: ${expr}`);
      return;
    }

    const slotId = sentRegistry.parseSlotFromCronExpr(expr);
    cron.schedule(expr, () => {
      runScheduledReports(deps, { slotId }).catch(err => {
        logger.error('Unhandled scheduler error', { error: err.message, slotId });
      });
    }, { timezone: config.timeZone });

    logger.info(`Scheduled: ${expr}`, { timeZone: config.timeZone, slotId });
  });

  schedulerStarted = true;
  nextRuns.forEach(run => logger.info('Next run', { at: run.at, expr: run.expr }));

  // Catch-up: on startup and every few minutes, resend any slot scheduled
  // earlier today that never completed (PC offline, no network, crash, etc.).
  const runCatchUp = () => {
    checkMissedSlots(deps, schedules, config.timeZone).catch(err => {
      logger.error('Catch-up check failed', { error: err.message });
    });
  };
  setTimeout(runCatchUp, 15 * 1000);
  setInterval(runCatchUp, CATCHUP_INTERVAL_MS);

  return { enabled: true, timeZone: config.timeZone, schedules, slotIds, nextRuns };
}

function getSchedulerStatus() {
  const config = validateConfig();
  const schedules = getSchedule();
  const slotIds = schedules.map(sentRegistry.parseSlotFromCronExpr);
  const queryDate = todayInTimezone(config.timeZone);

  return {
    enabled: process.env.CRON_ENABLED !== 'false',
    timeZone: config.timeZone,
    schedules,
    slotIds,
    dispositions: config.dispositions,
    userGroups: config.userGroups,
    sendDelayMs: config.sendDelayMs,
    jobRunning,
    duplicateProtection: true,
    todaySent: sentRegistry.getTodaySummary(queryDate, slotIds),
    nextRuns: getNextRuns(config.timeZone, schedules, 3),
    lastRun: logger.readLastRun()
  };
}

module.exports = { startScheduler, runScheduledReports, getSchedulerStatus };
