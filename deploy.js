// Simple SFTP deploy script
// Usage:
//   node deploy.js
// Reads config from env vars, with sensible defaults. You can also edit the defaults below.

const path = require('path');
const fs = require('fs');
const SftpClient = require('ssh2-sftp-client');

const HOST = process.env.DEPLOY_HOST || '159.203.126.80';
const PORT = +(process.env.DEPLOY_PORT || 22);
const USER = process.env.DEPLOY_USER || 'hunter';
const PASS = process.env.DEPLOY_PASS || '';
const PRIVATE_KEY_PATH = process.env.DEPLOY_PRIVATE_KEY || '';
const REMOTE_DIR = process.env.DEPLOY_REMOTE_DIR || '/home/hunter/q8-exchange';

const sftp = new SftpClient();

async function ensureRemoteDir(remotePath) {
  const parts = remotePath.split('/').filter(Boolean);
  let current = '';
  for (const p of parts) {
    current += '/' + p;
    try {
      // eslint-disable-next-line no-await-in-loop
      await sftp.mkdir(current, true);
    } catch (e) {
      // ignore errors if exists
    }
  }
}

function listFilesRecursively(dir, base = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.cache') continue;
      files.push(...listFilesRecursively(full, base));
    } else {
      files.push({ full, rel });
    }
  }
  return files;
}

async function main() {
  console.log('Connecting to SFTP...');
  const connectCfg = { host: HOST, port: PORT, username: USER, readyTimeout: 20000, tryKeyboard: true };
  if (PRIVATE_KEY_PATH) {
    const key = fs.readFileSync(PRIVATE_KEY_PATH);
    connectCfg.privateKey = key;
    if (PASS) connectCfg.passphrase = PASS; // if key is encrypted
  } else {
    connectCfg.password = PASS;
  }
  // keyboard-interactive fallback
  connectCfg.keepaliveInterval = 10000;

  try {
    await sftp.connect(connectCfg);
  } catch (err) {
    console.error('Initial SFTP connect failed:', err.message);
    throw err;
  }
  console.log('Connected. Ensuring remote directory:', REMOTE_DIR);
  await ensureRemoteDir(REMOTE_DIR);

  const projectRoot = __dirname;
  const files = listFilesRecursively(projectRoot);

  for (const file of files) {
    const remotePath = `${REMOTE_DIR}/${file.rel}`;
    const remoteDir = path.posix.dirname(remotePath);
    // Ensure directory exists
    try { await sftp.mkdir(remoteDir, true); } catch (e) {}
    console.log('Uploading', file.rel);
    // eslint-disable-next-line no-await-in-loop
    await sftp.fastPut(file.full, remotePath);
  }

  console.log('Deploy complete.');
  await sftp.end();
}

main().catch(async (err) => {
  console.error('Deploy failed:', err.message);
  try { await sftp.end(); } catch {}
  process.exit(1);
});
