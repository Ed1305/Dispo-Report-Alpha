const http = require('http');
const fs = require('fs');
const path = require('path');

loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3847;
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
  mediaUrl: 'https://media.green-api.com',
  apiUrl: 'https://api.green-api.com'
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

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

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function json(res, status, body) {
  res.writeHead(status, { ...corsHeaders(), 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function buildReportUrl(serverBase) {
  const base = serverBase.replace(/\/+$/, '');
  if (base.includes('/AST_agent_performance_detail.php')) return base;
  return base + REPORT_PATH;
}

async function fetchVicidialReport({ queryDate, endDate }) {
  if (!VICIDIAL.serverUrl || !VICIDIAL.username || !VICIDIAL.password) {
    throw new Error('Vicidial credentials are not configured on the server.');
  }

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
    body,
    signal: AbortSignal.timeout(120000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Vicidial returned HTTP ${response.status}`);
  }
  if (!text.includes('USER NAME') && !text.includes('AGENTS Details')) {
    throw new Error('Response does not look like an Agent Performance Detail CSV. Check login or date range.');
  }
  return text;
}

async function sendViaGreenApi(payload) {
  if (!GREEN_API.apiTokenInstance || !GREEN_API.idInstance || !GREEN_API.groupId) {
    throw new Error('Green API is not configured on the server.');
  }

  const { idInstance, apiTokenInstance, groupId, mediaUrl } = GREEN_API;

  let buffer;
  if (payload.buffer) {
    buffer = payload.buffer;
  } else if (payload.imageBase64) {
    const base64Data = payload.imageBase64.replace(/^data:image\/\w+;base64,/, '');
    buffer = Buffer.from(base64Data, 'base64');
  } else {
    throw new Error('No report image to send.');
  }

  const fileName = payload.fileName || 'dispo_report.png';
  const caption = String(payload.caption || '').slice(0, 1024);

  const form = new FormData();
  form.append('chatId', groupId);
  form.append('file', new Blob([buffer], { type: 'image/png' }), fileName);
  if (caption) form.append('caption', caption);

  const uploadUrl = `${mediaUrl}/waInstance${idInstance}/sendFileByUpload/${apiTokenInstance}`;
  const fileRes = await fetch(uploadUrl, { method: 'POST', body: form });
  const fileBody = await fileRes.text();

  if (!fileRes.ok) {
    let errMsg = fileBody;
    try {
      const parsed = JSON.parse(fileBody);
      errMsg = parsed.message || parsed.error || errMsg;
    } catch (_) {}
    throw new Error(`Green API image send failed: ${errMsg}`);
  }
}

function serveStatic(req, res) {
  let urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';

  const filePath = path.normalize(path.join(__dirname, urlPath));
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403, corsHeaders());
    res.end('Forbidden');
    return true;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return false;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    ...corsHeaders(),
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

const { startScheduler } = require('./scheduler.cjs');
const { validateConfig } = require('./config.cjs');
const logger = require('./logger.cjs');

process.on('uncaughtException', err => {
  logger.error('Uncaught exception', { error: err.message });
});

process.on('unhandledRejection', err => {
  logger.error('Unhandled rejection', { error: err?.message || String(err) });
});

try {
  validateConfig();
  logger.info('Configuration validated');
} catch (err) {
  logger.error('Startup configuration error', { error: err.message });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    try {
      const { getSchedulerStatus } = require('./scheduler.cjs');
      json(res, 200, { ok: true, scheduler: getSchedulerStatus() });
    } catch (err) {
      json(res, 200, { ok: true, scheduler: { error: err.message } });
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/fetch-report') {
    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');
      const { queryDate, endDate } = payload;

      if (!queryDate || !endDate) {
        json(res, 400, { error: 'Missing queryDate or endDate.' });
        return;
      }

      const csv = await fetchVicidialReport({ queryDate, endDate });
      res.writeHead(200, { ...corsHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(csv);
    } catch (err) {
      json(res, 502, { error: err.message || 'Failed to fetch report.' });
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/send-report') {
    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');

      if (!payload.imageBase64) {
        json(res, 400, { error: 'No report image to send.' });
        return;
      }

      await sendViaGreenApi(payload);
      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 502, { error: err.message || 'Failed to send report.' });
    }
    return;
  }

  if (req.method === 'GET' && serveStatic(req, res)) {
    return;
  }

  res.writeHead(404, corsHeaders());
  res.end('Not found');
});

server.listen(PORT, () => {
  logger.info(`Dispo-Report running at http://localhost:${PORT}`);
  const scheduler = startScheduler({ fetchVicidialReport, sendViaGreenApi });
  if (scheduler?.enabled) {
    logger.info('Automation armed for 09:00, 12:00, and 15:00 daily');
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Port ${PORT} is already in use. Stop the other process first.`);
    process.exit(0);
  }
  throw err;
});
