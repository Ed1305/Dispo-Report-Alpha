const fs = require('fs');
const path = require('path');

const LOG_DIR = path.join(__dirname, 'logs');
const APP_LOG = path.join(LOG_DIR, 'app.log');
const LAST_RUN_FILE = path.join(LOG_DIR, 'last-run.json');

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}

function writeLine(level, message, data) {
  ensureLogDir();
  const ts = new Date().toISOString();
  const suffix = data !== undefined ? ` ${JSON.stringify(data)}` : '';
  const line = `[${ts}] [${level}] ${message}${suffix}`;
  fs.appendFileSync(APP_LOG, line + '\n');
  console.log(line);
}

function saveLastRun(result) {
  ensureLogDir();
  fs.writeFileSync(LAST_RUN_FILE, JSON.stringify({ ...result, savedAt: new Date().toISOString() }, null, 2));
}

function readLastRun() {
  try {
    if (!fs.existsSync(LAST_RUN_FILE)) return null;
    return JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8'));
  } catch (_) {
    return null;
  }
}

module.exports = {
  info: (msg, data) => writeLine('INFO', msg, data),
  warn: (msg, data) => writeLine('WARN', msg, data),
  error: (msg, data) => writeLine('ERROR', msg, data),
  saveLastRun,
  readLastRun,
  LOG_DIR
};
