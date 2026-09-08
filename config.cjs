const REQUIRED_ENV = [
  'VICIDIAL_SERVER_URL',
  'VICIDIAL_USERNAME',
  'VICIDIAL_PASSWORD',
  'GREEN_API_ID_INSTANCE',
  'GREEN_API_TOKEN',
  'GREEN_API_GROUP_ID'
];

const DEFAULT_DISPOSITIONS = 'CALLBK,CC,CNP,DNC,DNQ,DNQCV,NI,SALE';
const DEFAULT_USER_GROUPS = [
  'TeamIncubation',
  'TeamAmericano',
  'TeamKalombo',
  'TeamGoodman',
  'Team Khuselwa',
  'HKT',
  'TeamCavendish'
];

function getDispositionFilter() {
  return (process.env.CRON_DISPOSITIONS || DEFAULT_DISPOSITIONS)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function getUserGroups() {
  const raw = process.env.VICIDIAL_USER_GROUPS;
  if (!raw) return [...DEFAULT_USER_GROUPS];
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

function buildVicidialParams({ queryDate, endDate, userGroups }) {
  const params = new URLSearchParams();
  params.append('query_date', queryDate);
  params.append('end_date', endDate);
  params.append('group[]', '--ALL--');
  const groups = userGroups?.length ? userGroups : ['--ALL--'];
  groups.forEach(group => params.append('user_group[]', group));
  params.append('shift', 'ALL');
  params.append('file_download', '1');
  return params;
}

function validateConfig() {
  const missing = REQUIRED_ENV.filter(key => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const dispositions = getDispositionFilter();
  const userGroups = getUserGroups();
  if (dispositions.length === 0) {
    throw new Error('CRON_DISPOSITIONS must list at least one disposition code.');
  }
  if (userGroups.length === 0) {
    throw new Error('VICIDIAL_USER_GROUPS must list at least one team.');
  }

  return {
    port: Number(process.env.PORT) || 3847,
    cronEnabled: process.env.CRON_ENABLED !== 'false',
    timeZone: process.env.CRON_TIMEZONE || 'Africa/Johannesburg',
    sendDelayMs: Number(process.env.CRON_SEND_DELAY_MS) || 5000,
    dispositions,
    userGroups,
    fetchRetries: Number(process.env.CRON_FETCH_RETRIES) || 3,
    sendRetries: Number(process.env.CRON_SEND_RETRIES) || 3,
    schedules: (process.env.CRON_SCHEDULE || '0 9 * * 1-5,0 12 * * 1-5,0 15 * * 1-5')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  };
}

module.exports = {
  validateConfig,
  getDispositionFilter,
  getUserGroups,
  buildVicidialParams,
  DEFAULT_DISPOSITIONS,
  DEFAULT_USER_GROUPS
};
