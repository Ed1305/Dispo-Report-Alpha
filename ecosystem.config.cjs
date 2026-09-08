const path = require('path');

module.exports = {
  apps: [{
    name: 'dispo-report-alpha',
    script: 'server.cjs',
    cwd: __dirname,
    instances: 1,
    autorestart: true,
    watch: false,
    max_restarts: 100,
    min_uptime: '10s',
    restart_delay: 5000,
    max_memory_restart: '512M',
    env: {
      NODE_ENV: 'production'
    },
    error_file: path.join(__dirname, 'logs', 'pm2-error.log'),
    out_file: path.join(__dirname, 'logs', 'pm2-out.log'),
    merge_logs: true,
    time: true
  }]
};
