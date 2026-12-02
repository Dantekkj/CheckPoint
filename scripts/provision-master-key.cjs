'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const target = path.resolve(__dirname, '..', '.env');
if (!fs.existsSync(target)) throw new Error('Arquivo .env não encontrado. Execute npm run setup primeiro.');
const current = fs.readFileSync(target, 'utf8');
const match = current.match(/^CHECKPOINT_MASTER_KEY=(.*)$/m);
if (match?.[1]?.trim()) throw new Error('CHECKPOINT_MASTER_KEY já está configurada; nenhuma alteração foi feita.');
const line = `CHECKPOINT_MASTER_KEY=${randomBytes(32).toString('base64')}`;
const updated = match
  ? current.replace(/^CHECKPOINT_MASTER_KEY=.*$/m, line)
  : current.replace(/\s*$/, value => `${value.endsWith('\n') ? '' : '\n'}${line}\n`);
fs.writeFileSync(target, updated, { encoding: 'utf8', mode: 0o600 });
try { fs.chmodSync(target, 0o600); } catch { /* ACLs do Windows são administrados pelo sistema. */ }
console.log('Chave mestra local configurada sem exibir seu valor. Proteja o arquivo .env e inclua a chave no procedimento seguro de backup/recuperação.');
