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

const { runScheduledReports } = require('./scheduler.cjs');

const REPORT_PATH = '/vicidial/AST_agent_performance_detail.php';

const VICIDIAL = {
  serverUrl: process.env.VICIDIAL_SERVER_URL || '',
  username: process.env.VICIDIAL_USERNAME || '',
  password: process.env.VICIDIAL_PASSWORD || ''
};

const GREEN_API = {
  idInstance: process.env.GREEN_API_ID_INSTANCE || '',
  apiTokenInstance: process.env.GREEN_API_TOKEN || '',
  groupId: process.env.GREEN_API_GROUP_ID || '',
  mediaUrl: 'https://media.green-api.com'
};

function buildReportUrl(serverBase) {
  const base = serverBase.replace(/\/+$/, '');
  if (base.includes('/AST_agent_performance_detail.php')) return base;
  return base + REPORT_PATH;
}

async function fetchVicidialReport({ queryDate, endDate }) {
  const reportUrl = buildReportUrl(VICIDIAL.serverUrl);
  const body = new URLSearchParams({
    query_date: queryDate,
    end_date: endDate,
    'group[]': '--ALL--',
    'user_group[]': '--ALL--',
    shift: 'ALL',
    file_download: '1'
  }).toString();

  const auth = Buffer.from(`${VICIDIAL.username}:${VICIDIAL.password}`).toString('base64');
  const response = await fetch(reportUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  });

  const text = await response.text();
  if (!response.ok) throw new Error(`Vicidial returned HTTP ${response.status}`);
  if (!text.includes('USER NAME') && !text.includes('AGENTS Details')) {
    throw new Error('Invalid Vicidial report response.');
  }
  return text;
}

async function sendViaGreenApi(payload) {
  const { idInstance, apiTokenInstance, groupId, mediaUrl } = GREEN_API;
  const form = new FormData();
  form.append('chatId', groupId);
  form.append('file', new Blob([payload.buffer], { type: 'image/png' }), payload.fileName);
  if (payload.caption) form.append('caption', payload.caption);

  const uploadUrl = `${mediaUrl}/waInstance${idInstance}/sendFileByUpload/${apiTokenInstance}`;
  const fileRes = await fetch(uploadUrl, { method: 'POST', body: form });
  if (!fileRes.ok) {
    const fileBody = await fileRes.text();
    throw new Error(`Green API failed: ${fileBody}`);
  }
}

runScheduledReports({ fetchVicidialReport, sendViaGreenApi })
  .then(result => {
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  })
  .catch(err => {
    console.error(err.message);
    process.exit(1);
  });
