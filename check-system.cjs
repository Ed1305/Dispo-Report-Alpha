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
    if (!process.env[key]) process.env[key] = value;
  });
}

loadEnvFile(path.join(__dirname, '.env'));

const { validateConfig } = require('./config.cjs');
const { getSchedulerStatus } = require('./scheduler.cjs');
const logger = require('./logger.cjs');

async function main() {
  console.log('=== Dispo-Report system check ===');
  const config = validateConfig();
  console.log('Config OK');
  console.log('- Timezone:', config.timeZone);
  console.log('- Dispositions:', config.dispositions.join(', '));
  console.log('- Send delay:', config.sendDelayMs + 'ms');

  const status = getSchedulerStatus();
  console.log('\nNext scheduled runs:');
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

  console.log('\nSystem check passed.');
}

main().catch(err => {
  console.error('System check failed:', err.message);
  process.exit(1);
});
