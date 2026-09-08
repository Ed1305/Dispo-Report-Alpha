const path = require('path');
const fs = require('fs');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  fs.readFileSync(filePath, 'utf8').split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eq = trimmed.indexOf('=');
    if (eq === -1) return;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  });
}

loadEnvFile(path.join(__dirname, '.env'));

const { validateConfig } = require('./config.cjs');
const { getSchedulerStatus } = require('./scheduler.cjs');
const { fetchVicidialReport } = require('./vicidial-fetch.cjs');
const { parseReport } = require('./report-lib.cjs');
const logger = require('./logger.cjs');

function todayInTimezone(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function summarizeTeams(chartData) {
  const counts = {};
  Object.keys(chartData).forEach(key => {
    const group = key.split('|').slice(1).join('|') || '(unknown)';
    counts[group] = (counts[group] || 0) + 1;
  });
  return counts;
}

async function main() {
  console.log('=== Dispo-Report system check ===');
  const config = validateConfig();
  console.log('Config OK');
  console.log('- Server URL:', process.env.VICIDIAL_SERVER_URL);
  console.log('- Port:', config.port);
  console.log('- Timezone:', config.timeZone);
  console.log('- Teams:', config.userGroups.join(', '));
  console.log('- Dispositions:', config.dispositions.join(', '));
  console.log('- Send delay:', config.sendDelayMs + 'ms');

  const status = getSchedulerStatus();
  console.log('\nScheduler:', status.enabled ? 'ENABLED' : 'DISABLED');
  console.log('Next scheduled runs:');
  status.nextRuns.forEach(run => console.log(`  ${run.at}  (${run.expr})`));

  console.log('\nDuplicate protection: ON');
  console.log('Today sent by slot (09 / 12 / 15):');
  Object.entries(status.todaySent || {}).forEach(([slot, codes]) => {
    console.log(`  ${slot}: ${codes.length ? codes.join(', ') : '(none yet)'}`);
  });

  const lastRun = logger.readLastRun();
  if (lastRun) {
    console.log('\nLast run:', lastRun.finishedAt || lastRun.startedAt);
    console.log('- Sent:', (lastRun.sent || []).join(', ') || 'none');
    if (lastRun.errors?.length) console.log('- Errors:', lastRun.errors);
  }

  const queryDate = todayInTimezone(config.timeZone);
  console.log('\nLive Vicidial check for', queryDate, '...');
  const csv = await fetchVicidialReport({ queryDate, endDate: queryDate, userGroups: config.userGroups });
  const { chartData, availableDispos } = parseReport(csv, { allowedTeams: config.userGroups });
  const teamCounts = summarizeTeams(chartData);
  const dispoKeys = availableDispos.map(d => d.key);
  const missingDispos = config.dispositions.filter(d => !dispoKeys.includes(d));

  console.log('- Agents matched:', Object.keys(chartData).length);
  console.log('- Teams in report:');
  Object.entries(teamCounts).sort((a, b) => a[0].localeCompare(b[0])).forEach(([team, count]) => {
    console.log(`    ${team}: ${count}`);
  });

  const configuredTeams = new Set(config.userGroups.map(t => t.replace(/\s+/g, ' ').trim().toUpperCase()));
  const reportTeams = new Set(Object.keys(teamCounts).map(t => t.replace(/\s+/g, ' ').trim().toUpperCase()));
  const missingTeams = config.userGroups.filter(t => !reportTeams.has(t.replace(/\s+/g, ' ').trim().toUpperCase()));
  if (missingTeams.length) {
    console.log('- Teams with no agents today:', missingTeams.join(', '));
  }

  if (missingDispos.length) {
    console.log('- WARNING: dispositions missing from report:', missingDispos.join(', '));
  } else {
    console.log('- All configured dispositions present in report');
  }

  try {
    const port = config.port;
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) });
    const health = await res.json();
    console.log(`\nServer on port ${port}:`, health.ok ? 'RUNNING' : 'UNHEALTHY');
    if (health.scheduler?.jobRunning) console.log('- Job currently running');
  } catch (_) {
    console.log(`\nServer on port ${config.port}: NOT RUNNING (start with: npm start)`);
  }

  console.log('\nSystem check passed.');
}

main().catch(err => {
  console.error('System check failed:', err.message);
  process.exit(1);
});
