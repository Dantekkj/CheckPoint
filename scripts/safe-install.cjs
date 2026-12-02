'use strict';
// Prevent a newly unzipped source-only directory from silently becoming an
// unrelated empty CheckPoint installation next to the real saved database.
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const KEYS = ['DB_PATH', 'JWT_SECRET', 'CHECKPOINT_MASTER_KEY'];
function enforceLocalEnv(envPath, env = process.env) {
  const config = parseEnv(fs.readFileSync(envPath, 'utf8'));
  for (const key of KEYS) {
    if (config[key] !== undefined && env[key] !== undefined && config[key] !== env[key]) {
      throw new Error(`A variável ${key} do terminal difere do .env desta pasta. Para evitar usar outra instalação, feche o terminal e abra um novo PowerShell sem variáveis sobrescritas.`);
    }
  }
  return config;
}
function existingSiblingInstalls(root) {
  const parent = path.dirname(root);
  let entries = [];
  try { entries = fs.readdirSync(parent, { withFileTypes: true }); } catch { return []; }
  const results = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(parent, entry.name);
    if (path.resolve(candidate) === path.resolve(root)) continue;
    if (fs.existsSync(path.join(candidate, 'checkpoint.db')) || fs.existsSync(path.join(candidate, 'chechpoint.db'))) {
      results.push(candidate);
    }
  }
  return results.slice(0,12);
}
function assertNewInstallSafe(root,env=process.env) {
  if (env.CHECKPOINT_NOVA_INSTALACAO === '1') return;
  const matches=existingSiblingInstalls(root);
  if (matches.length) {
    throw new Error('Esta pasta está SEM BANCO e SEM .env, mas existe outro CheckPoint com dados por perto!\n'+
      matches.map(p=>'Possível banco anterior: '+p).join('\n')+'\n'+
      'Não criei uma conta nova para não esconder seus logins anteriores. Faça backup e reaproveite o banco + .env + uploads originais.\n'+
      'Se quiser REALMENTE criar uma instalação independente, execute npm run setup com CHECKPOINT_NOVA_INSTALACAO=1 definido apenas nesta primeira inicialização.');
  }
}
module.exports = { enforceLocalEnv, existingSiblingInstalls, assertNewInstallSafe };
