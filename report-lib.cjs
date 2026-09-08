const POSITIVE_DISPOS = new Set(['SALE', 'BSALE']);
const SKIP_COLUMNS = new Set([
  'USERNAME', 'ID', 'CURRENTUSERGROUP', 'MOSTRECENTUSERGROUP',
  'CALLS', 'TIME', 'PAUSE', 'PAUSAVG', 'WAIT', 'WAITAVG',
  'TALK', 'TALKAVG', 'DISPO', 'DISPAVG', 'DEAD', 'DEADAVG',
  'CUSTOMER', 'CUSTAVG'
]);

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (c === '"') inQuotes = !inQuotes;
    else if (c === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else current += c;
  }
  result.push(current.trim());
  return result;
}

function detectSeparator(line) {
  if (line.includes('\t')) return '\t';
  if (line.includes('|')) return '|';
  if (line.includes(';')) return ';';
  return ',';
}

function splitRow(line, sep) {
  return sep === ',' ? parseCSVLine(line) : line.split(sep);
}

function normalizeHeader(h) {
  return h.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
}

function findHeaderRow(rows, sep) {
  for (let i = 0; i < rows.length; i++) {
    const cols = splitRow(rows[i], sep).map(normalizeHeader);
    if (cols.some(h => h.includes('USERNAME')) && cols.some(h => h.includes('CURRENTUSERGROUP'))) {
      return i;
    }
  }
  return -1;
}

function buildDispositionColumns(normalizedHeaders, header) {
  const columns = [];
  const seenKeys = new Set();
  normalizedHeaders.forEach((nh, i) => {
    if (SKIP_COLUMNS.has(nh) || !nh) return;
    let key = nh === 'WN' ? 'WM' : nh;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    columns.push({ key, label: header[i].replace(/"/g, '').trim() || key, col: i });
  });
  return columns;
}

function getTableLabels(dispo) {
  if (POSITIVE_DISPOS.has(dispo)) {
    return { leftLabel: 'Below Average', rightLabel: 'Above Average' };
  }
  return { leftLabel: 'Above Average', rightLabel: 'Below Average' };
}

function getDispositionSplit(chartData, dispo, sortOrder = 'desc') {
  const keys = Object.keys(chartData);
  const totalDispo = keys.reduce((sum, k) => sum + (chartData[k][dispo] || 0), 0);
  const avgDispo = Math.round(totalDispo / keys.length);

  let leftKeys;
  let rightKeys;
  if (POSITIVE_DISPOS.has(dispo)) {
    leftKeys = keys.filter(k => (chartData[k][dispo] || 0) < avgDispo);
    rightKeys = keys.filter(k => (chartData[k][dispo] || 0) >= avgDispo);
  } else {
    leftKeys = keys.filter(k => (chartData[k][dispo] || 0) >= avgDispo);
    rightKeys = keys.filter(k => (chartData[k][dispo] || 0) < avgDispo);
  }

  const sortFn = (a, b) =>
    sortOrder === 'desc'
      ? (chartData[b][dispo] || 0) - (chartData[a][dispo] || 0)
      : (chartData[a][dispo] || 0) - (chartData[b][dispo] || 0);

  leftKeys.sort(sortFn);
  rightKeys.sort(sortFn);

  const { leftLabel, rightLabel } = getTableLabels(dispo);
  return { leftKeys, rightKeys, avgDispo, leftLabel, rightLabel };
}

function normalizeTeamName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function parseReport(text, options = {}) {
  const rows = text.split(/\r?\n/).filter(r => r.trim() !== '');
  if (rows.length < 2) throw new Error('Report file seems empty');

  const sep = detectSeparator(rows[0]);
  const headerRowIndex = findHeaderRow(rows, sep);
  if (headerRowIndex === -1) throw new Error('Report missing USER NAME or CURRENT USER GROUP columns');

  const header = splitRow(rows[headerRowIndex], sep);
  const normalizedHeaders = header.map(normalizeHeader);
  const USERNAME = normalizedHeaders.findIndex(h => h.includes('USERNAME'));
  const GROUP = normalizedHeaders.findIndex(h => h.includes('CURRENTUSERGROUP'));
  const CALLS_COL = normalizedHeaders.findIndex(h => h === 'CALLS');

  if (USERNAME === -1 || GROUP === -1 || CALLS_COL === -1) {
    throw new Error('Report missing USER NAME, CURRENT USER GROUP, or CALLS columns');
  }

  const availableDispos = buildDispositionColumns(normalizedHeaders, header);
  if (availableDispos.length === 0) throw new Error('No disposition columns found in report');

  const allowedTeams = options.allowedTeams;
  const allowedSet = allowedTeams?.length
    ? new Set(allowedTeams.map(normalizeTeamName))
    : null;

  const chartData = {};
  rows.slice(headerRowIndex + 1).forEach(r => {
    const cols = splitRow(r, sep);
    const u = cols[USERNAME]?.trim();
    const g = cols[GROUP]?.trim();
    if (!u || u.startsWith('---') || u.startsWith('===')) return;
    if (allowedSet && !allowedSet.has(normalizeTeamName(g))) return;

    const row = { CALLS: parseInt(cols[CALLS_COL], 10) || 0 };
    availableDispos.forEach(d => {
      row[d.key] = parseInt(cols[d.col], 10) || 0;
    });
    chartData[u + '|' + g] = row;
  });

  if (Object.keys(chartData).length === 0) throw new Error('No agent rows found in report');
  return { chartData, availableDispos };
}

function buildTableHtml(keys, chartData, dispo, sideClass, badgeClass, label, avgDispo) {
  const dispoLabel = escapeHtml(dispo);
  let html = `<div class="table-wrapper ${sideClass}">`;
  html += `<div class="badge ${badgeClass}">${escapeHtml(label)} · ${keys.length} agents · Overall avg: ${avgDispo}</div>`;
  html += `<table><tr><th>USERNAME</th><th>GROUP</th><th>CALLS</th><th>${dispoLabel}</th></tr>`;

  let callsSum = 0;
  let dispoSum = 0;
  keys.forEach(k => {
    const val = chartData[k][dispo] || 0;
    const calls = chartData[k].CALLS;
    callsSum += calls;
    dispoSum += val;
    const [u, g] = k.split('|');
    const cellClass = sideClass.includes('left') ? 'concern' : 'good';
    html += `<tr><td>${escapeHtml(u)}</td><td>${escapeHtml(g)}</td><td>${calls}</td><td class="dispo ${cellClass}">${val}</td></tr>`;
  });

  const avgCalls = keys.length ? Math.round(callsSum / keys.length) : 0;
  const avgDispoSide = keys.length ? Math.round(dispoSum / keys.length) : 0;
  html += `<tr><td colspan="2">Average Calls</td><td>${avgCalls}</td><td>AVG: ${avgDispoSide}</td></tr></table></div>`;
  return html;
}

function buildScreenshotHtml(dispo, chartData, sortOrder = 'desc') {
  const { leftKeys, rightKeys, avgDispo, leftLabel, rightLabel } = getDispositionSplit(chartData, dispo, sortOrder);
  const leftTable = buildTableHtml(leftKeys, chartData, dispo, 'table-wrapper-left', 'badge-left', leftLabel, avgDispo);
  const rightTable = buildTableHtml(rightKeys, chartData, dispo, 'table-wrapper-right', 'badge-right', rightLabel, avgDispo);

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
    body { font-family: 'Segoe UI', Tahoma, sans-serif; margin: 0; padding: 16px; background: #fff; color: #1f2937; width: 1400px; }
    .tables-container { display: flex; gap: 20px; }
    .table-wrapper { flex: 1; background: #f9fafb; border-radius: 12px; padding: 16px; box-shadow: 0 4px 12px rgba(0,0,0,0.08); }
    .table-wrapper-left { border-top: 4px solid #ef4444; }
    .table-wrapper-right { border-top: 4px solid #22c55e; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
    th, td { padding: 10px 12px; border: 1px solid #e5e7eb; text-align: center; }
    th { background: #1e293b; color: #f9fafb; font-weight: 700; }
    td.dispo.concern { background: #ffe4e6; font-weight: 600; }
    td.dispo.good { background: #d1fae5; font-weight: 600; }
    .badge { display: inline-block; padding: 8px 14px; border-radius: 12px; color: #fff; font-size: 13px; margin-bottom: 10px; font-weight: 600; }
    .badge-left { background: #ef4444; }
    .badge-right { background: #22c55e; }
  </style></head><body><div class="tables-container">${leftTable}${rightTable}</div></body></html>`;
}

module.exports = {
  parseReport,
  getDispositionSplit,
  buildScreenshotHtml,
  POSITIVE_DISPOS
};
