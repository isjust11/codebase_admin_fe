const fs = require('fs');
const path = require('path');

function nextBin() {
  const candidates = [
    path.join(__dirname, 'node_modules/next/dist/bin/next'),
    path.join(__dirname, '../node_modules/next/dist/bin/next'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('next binary not found. Run: npm install && npm run build');
  }
  return found;
}

module.exports = {
  apps: [
    {
      name: 'codebase-admin-fe',
      cwd: __dirname,
      script: nextBin(),
      args: 'start -p 3200',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3200,
      },
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: './logs/error.log',
      out_file: './logs/output.log',
      merge_logs: true,
    },
  ],
};
