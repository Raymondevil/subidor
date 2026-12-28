module.exports = {
  apps: [
    {
      name: "subidor",
      script: './server.js',
      instances: 1, autorestart: true,
      watch: false, max_memory_restart: '300M',
      env: {
        NODE_ENV: 'development',
        PORT: 5000
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 5000
      },
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss'
    }
  ]
};
