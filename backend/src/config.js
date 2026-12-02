const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const resolvePath = (value, fallback) => path.resolve(ROOT, value || fallback);
const config = {
  ROOT,
  DB_PATH: resolvePath(process.env.DB_PATH, 'checkpoint.db'),
  UPLOAD_DIR: resolvePath(process.env.UPLOAD_DIR, 'uploads'),
  FRONTEND_DIST: resolvePath(process.env.FRONTEND_DIST, 'frontend/dist'),
  BACKUP_DIR: resolvePath(process.env.BACKUP_DIR, 'backups'),
  HOST: process.env.HOST || '127.0.0.1',
  PORT: Number(process.env.PORT || 3000),
  production: process.env.NODE_ENV === 'production',
  APP_ORIGIN: process.env.APP_ORIGIN || '',
};
function getJwtSecret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new Error('Defina JWT_SECRET no ambiente com pelo menos 32 caracteres aleatórios.');
  return value;
}
function getMasterKey({ required = true } = {}) {
  const value = process.env.CHECKPOINT_MASTER_KEY?.trim();
  if (!value) {
    if (!required) return null;
    throw new Error('Configure CHECKPOINT_MASTER_KEY com 32 bytes aleatórios em Base64 antes de usar segredos protegidos.');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('CHECKPOINT_MASTER_KEY deve usar Base64 válido.');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64').replace(/=+$/,'') !== value.replace(/=+$/,'')) {
    throw new Error('CHECKPOINT_MASTER_KEY deve conter exatamente 32 bytes aleatórios em Base64.');
  }
  return key;
}
module.exports = { ...config, getJwtSecret, getMasterKey };
