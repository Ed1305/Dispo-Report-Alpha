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
const { fetchVicidialReport } = require('./vicidial-fetch.cjs');

const GREEN_API = {
  idInstance: process.env.GREEN_API_ID_INSTANCE || '',
  apiTokenInstance: process.env.GREEN_API_TOKEN || '',
  groupId: process.env.GREEN_API_GROUP_ID || '',
  mediaUrl: 'https://media.green-api.com'
};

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

runScheduledReports({ fetchVicidialReport, sendViaGreenApi }, { slotId: process.argv[2] || 'manual' })
  .then(result => {
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  })
  .catch(err => {
    console.error(err.message);
    process.exit(1);
  });
