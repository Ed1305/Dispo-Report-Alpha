const REQUIRED_ENV = [
  'VICIDIAL_SERVER_URL',
  'VICIDIAL_USERNAME',
  'VICIDIAL_PASSWORD',
  'GREEN_API_ID_INSTANCE',
  'GREEN_API_TOKEN',
  'GREEN_API_GROUP_ID'
];

const DEFAULT_DISPOSITIONS = 'CALLBK,CNP,DNC,DNQ,DNQNV,NI,SALE';

function getDispositionFilter() {
  return (process.env.CRON_DISPOSITIONS || DEFAULT_DISPOSITIONS)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function validateConfig() {
  const missing = REQUIRED_ENV.filter(key => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const dispositions = getDispositionFilter();
  if (dispositions.length === 0) {
    throw new Error('CRON_DISPOSITIONS must list at least one disposition code.');
  }

  return {
    port: Number(process.env.PORT) || 3847,
    cronEnabled: process.env.CRON_ENABLED !== 'false',
    timeZone: process.env.CRON_TIMEZONE || 'Africa/Johannesburg',
    sendDelayMs: Number(process.env.CRON_SEND_DELAY_MS) || 5000,
    dispositions,
    fetchRetries: Number(process.env.CRON_FETCH_RETRIES) || 3,
    sendRetries: Number(process.env.CRON_SEND_RETRIES) || 3,
    schedules: (process.env.CRON_SCHEDULE || '0 9 * * *,0 12 * * *,0 15 * * *')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  };
}

module.exports = { validateConfig, getDispositionFilter, DEFAULT_DISPOSITIONS };
