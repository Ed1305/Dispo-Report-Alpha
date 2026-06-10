const cron = require('node-cron');
const { CronExpressionParser } = require('cron-parser');
const nodeHtmlToImage = require('node-html-to-image');
const { parseReport, buildScreenshotHtml } = require('./report-lib.cjs');
const { validateConfig, getDispositionFilter } = require('./config.cjs');
const logger = require('./logger.cjs');
const sentRegistry = require('./sent-registry.cjs');

const DEFAULT_SCHEDULE = ['0 9 * * *', '0 12 * * *', '0 15 * * *'];
let jobRunning = false;
let jobStartedAt = null;
let schedulerStarted = false;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function todayInTimezone(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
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

async function renderScreenshot(html) {
  return nodeHtmlToImage({
    html,
    type: 'png',
    puppeteerArgs: {
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    },
    timeout: 90000
  });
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

  if (sentRegistry.isSlotComplete(queryDate, slotId, config.dispositions)) {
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

    const { chartData, availableDispos } = parseReport(csv);
    const disposToSend = orderDispositions(availableDispos, config.dispositions);

    if (disposToSend.length === 0) {
      throw new Error('No configured disposition codes were found in today\'s report.');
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
    jobRunning = false;
    jobStartedAt = null;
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
    sendDelayMs: config.sendDelayMs,
    jobRunning,
    duplicateProtection: true,
    todaySent: sentRegistry.getTodaySummary(queryDate, slotIds),
    nextRuns: getNextRuns(config.timeZone, schedules, 3),
    lastRun: logger.readLastRun()
  };
}

module.exports = { startScheduler, runScheduledReports, getSchedulerStatus };
