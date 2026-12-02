'use strict';
// Read-only inventory. Never prints passwords, 2FA secrets or token values.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const project = path.resolve(__dirname, '..');
const envPath = path.join(project, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
const { configuredPath } = require('./data-guard.cjs');
const target = configuredPath(project);
const skip = new Set(['node_modules', '.git', 'dist', 'AppData', '.cache', '.npm', '.next', 'vendor', 'Windows', 'Program Files']);

function inspect(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const ok = db.prepare('PRAGMA quick_check').get();
    if (Object.values(ok || {})[0] !== 'ok') return { ok: false, reason: 'integridade inválida' };
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','tasks','requests')").all().map(x => x.name);
    if (!names.includes('users')) return null;
    const count = table => names.includes(table) ? db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n : null;
    const roles = db.prepare('SELECT role, COUNT(*) AS n FROM users GROUP BY role').all();
    const first = db.prepare('SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM users').get();
    return {ok: true, users: count('users'), tasks: count('tasks'), requests: count('requests'), roles,
      first: first?.first || '-', last: first?.last || '-'};
  } catch (error) { return {ok:false,reason:error.code || 'arquivo não acessível'}; }
  finally { try { db?.close(); } catch {} }
}
function scan() {
  const home = os.homedir();
  const roots = [project, path.dirname(project), path.join(home, 'Desktop'), path.join(home, 'Downloads'),
    path.join(home, 'Documents'), path.join(home, 'OneDrive', 'Desktop'), path.join(home, 'OneDrive', 'Documents'),
    path.join(home, 'Área de Trabalho'), path.join(home, 'Documentos')];
  const seen = new Set(), candidates = new Set(), todo = roots.map(p => [p, 0]);
  let scanned = 0;
  while (todo.length && scanned < 14000) {
    const [dir,depth] = todo.shift();
    let real;
    try { real = fs.realpathSync(dir); } catch { continue; }
    if (seen.has(real)) continue;
    seen.add(real);
    scanned++;
    let entries;
    try { entries=fs.readdirSync(real, {withFileTypes:true}); } catch { continue; }
    for (const entry of entries) {
      const p=path.join(real,entry.name);
      if (entry.isFile() && /^(checkpoint|chechpoint)\.db$|\.sqlite$/i.test(entry.name)) {
        candidates.add(p);
      } else if (entry.isDirectory() && depth < 5 && !skip.has(entry.name) && !entry.name.startsWith('$')) {
        todo.push([p,depth+1]);
      }
    }
  }
  candidates.add(target);
  return [...candidates].sort((a,b) => a === target ? -1 : b === target ? 1 : a.localeCompare(b));
}
console.log('\n=== CHECKPOINT COSMOS: DIAGNÓSTICO DE CONTINUIDADE ===');
console.log('Banco configurado:', target);
console.log('Arquivo .env:', fs.existsSync(envPath) ? 'PRESENTE' : 'AUSENTE');
console.log('Buscando instalações e backups. Nada será alterado.\n');
let number = 0;
for (const item of scan()) {
  if (!fs.existsSync(item)) continue;
  const info = inspect(item);
  if (!info) continue;
  console.log(`${++number}. ${item === target ? '[EM USO] ' : '[POSSÍVEL OUTRO BANCO] '} ${item}`);
  if (!info.ok) console.log('   Não foi possível ler:', info.reason);
  else {
    console.log(`   Integridade: OK | Contas: ${info.users} | Tarefas: ${info.tasks} | Solicitações: ${info.requests}`);
    console.log('   Papéis:', info.roles.map(x=>`${x.role}=${x.n}`).join(', '));
    console.log(`   Contas criadas entre: ${info.first} e ${info.last}`);
  }
}
if (!number) console.log('Nenhum banco CheckPoint encontrado nos caminhos mais comuns.');
console.log('\nPara usar dados de OUTRO banco: feche o servidor; crie um backup COMPLETO; compare datas/contas;');
console.log('restaure checkpoint.db, .env e uploads DO MESMO PROJETO. Não misture chaves de instalações diferentes.');
console.log('Outras máquinas devem abrir a URL HTTPS do servidor central; npm run dev em dois PCs cria instâncias SEPARADAS.');
