const REPORT_PATH = '/vicidial/AST_agent_performance_detail.php';
const { buildVicidialParams, getUserGroups } = require('./config.cjs');

function buildReportUrl(serverBase) {
  const base = serverBase.replace(/\/+$/, '');
  if (base.includes('/AST_agent_performance_detail.php')) return base;
  return base + REPORT_PATH;
}

async function fetchVicidialReport({ queryDate, endDate, userGroups = getUserGroups() }) {
  const serverUrl = process.env.VICIDIAL_SERVER_URL || '';
  const username = process.env.VICIDIAL_USERNAME || '';
  const password = process.env.VICIDIAL_PASSWORD || '';

  if (!serverUrl || !username || !password) {
    throw new Error('Vicidial credentials are not configured on the server.');
  }

  const reportUrl = buildReportUrl(serverUrl);
  const body = buildVicidialParams({ queryDate, endDate, userGroups }).toString();
  const auth = Buffer.from(`${username}:${password}`).toString('base64');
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

module.exports = { fetchVicidialReport, buildReportUrl };
