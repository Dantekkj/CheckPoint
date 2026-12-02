const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const root = path.resolve(__dirname,'..');
const target = path.join(root,'.env');
if (!fs.existsSync(target)) {
  require('./safe-install.cjs').assertNewInstallSafe(root);
  // Never pair new encryption keys with an existing database.
  if (fs.existsSync(path.join(root, 'checkpoint.db')) || fs.existsSync(path.join(root, 'chechpoint.db'))) {
    throw new Error('Existe banco sem .env. Recupere as chaves ORIGINAIS antes de iniciar.');
  }
  // Never pair new encryption keys with an existing database.
  const oldDb = path.join(root, 'checkpoint.db');
  if (fs.existsSync(oldDb) || fs.existsSync(path.join(root, 'chechpoint.db'))) {
    throw new Error('Existe um banco sem .env. Recupere as chaves ORIGINAIS antes de iniciar.');
  }
  const template = fs.readFileSync(path.join(root,'.env.example'),'utf8');
  const configured=template
    .replace(/^JWT_SECRET=.*$/m,`JWT_SECRET=${randomBytes(48).toString('base64url')}`)
    .replace(/^CHECKPOINT_MASTER_KEY=.*$/m,`CHECKPOINT_MASTER_KEY=${randomBytes(32).toString('base64')}`);
  fs.writeFileSync(target,configured,{flag:'wx',mode:0o600});
  process.loadEnvFile(target);
  // Explicit first-install creation: this is the ONLY automatic empty DB creation path.
  require('./data-guard.cjs').protectDatabase({ root, allowCreate: true, print: console.log });
  console.log('.env e banco NOVOS criados e protegidos. Nenhuma conta padrão foi inserida.');
} else {
  require('./safe-install.cjs').enforceLocalEnv(target);
  process.loadEnvFile(target);
  require('./data-guard.cjs').protectDatabase({ root, print: console.log });
  console.log('.env e banco existentes preservados.');
}
console.log('Configuração local preparada. Abra a URL exibida pelo npm run dev e crie sua conta no navegador.');
