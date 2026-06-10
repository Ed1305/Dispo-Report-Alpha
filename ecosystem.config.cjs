module.exports = {
  apps: [{
    name: 'dispo-report',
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
    }
  }]
};
