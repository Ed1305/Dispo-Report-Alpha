const fs = require('fs');
const path = require('path');

const REGISTRY_FILE = path.join(__dirname, 'logs', 'sent-registry.json');
const KEEP_DAYS = 14;

function ensureLogDir() {
  const dir = path.dirname(REGISTRY_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function loadRegistry() {
  try {
    if (!fs.existsSync(REGISTRY_FILE)) return {};
    return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
  } catch (_) {
    return {};
  }
}

function saveRegistry(registry) {
  ensureLogDir();
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(registry, null, 2));
}

function slotKey(queryDate, slotId) {
  return `${queryDate}:${slotId}`;
}

function getSlotEntry(queryDate, slotId) {
  const registry = loadRegistry();
  return registry[slotKey(queryDate, slotId)] || null;
}

function wasSent(queryDate, slotId, dispo) {
  const entry = getSlotEntry(queryDate, slotId);
  return Boolean(entry?.sent?.includes(dispo));
}

function markSent(queryDate, slotId, dispo) {
  const registry = loadRegistry();
  const key = slotKey(queryDate, slotId);
  if (!registry[key]) {
    registry[key] = { sent: [], updatedAt: null };
  }
  if (!registry[key].sent.includes(dispo)) {
    registry[key].sent.push(dispo);
  }
  registry[key].updatedAt = new Date().toISOString();
  pruneOldEntries(registry);
  saveRegistry(registry);
}

function isSlotComplete(queryDate, slotId, dispositions) {
  const entry = getSlotEntry(queryDate, slotId);
  if (!entry?.sent?.length) return false;
  return dispositions.every(d => entry.sent.includes(d));
}

function getPendingDispositions(queryDate, slotId, dispositions) {
  const entry = getSlotEntry(queryDate, slotId);
  const sent = entry?.sent || [];
  return dispositions.filter(d => !sent.includes(d));
}

function parseSlotFromCronExpr(expr) {
  const parts = expr.trim().split(/\s+/);
  if (parts.length >= 2 && /^\d+$/.test(parts[1])) {
    return parts[1].padStart(2, '0');
  }
  return '00';
}

function pruneOldEntries(registry) {
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const key of Object.keys(registry)) {
    const updatedAt = registry[key]?.updatedAt;
    if (updatedAt && Date.parse(updatedAt) < cutoff) {
      delete registry[key];
    }
  }
}

function getTodaySummary(queryDate, slotIds) {
  return slotIds.reduce((acc, slotId) => {
    acc[slotId] = getSlotEntry(queryDate, slotId)?.sent || [];
    return acc;
  }, {});
}

module.exports = {
  wasSent,
  markSent,
  isSlotComplete,
  getPendingDispositions,
  parseSlotFromCronExpr,
  getSlotEntry,
  getTodaySummary,
  slotKey
};
