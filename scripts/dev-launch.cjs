'use strict';

// Development-only, one-command bootstrap. Never installs anything globally,
// seeds default credentials, or replaces a pre-existing .env/database.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function nodeVersionSupported(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 13);
}

function dependenciesReady(directory = root) {
  try {
    for (const name of ['express', 'react', 'vite', 'typescript', 'sqlite3']) {
      require.resolve(name, { paths: [directory] });
    }
    // A copied node_modules can have a native SQLite binary for another OS.
    const sqlite = require(require.resolve('sqlite3', { paths: [directory] }));
    if (typeof sqlite.Database !== 'function') return false;
    // Vite also depends on platform-specific Rollup and esbuild binaries.
    const rollup = require(require.resolve('rollup', { paths: [directory] }));
    if (typeof rollup.rollup !== 'function') return false;
    const esbuild = require(require.resolve('esbuild', { paths: [directory] }));
    if (typeof esbuild.transformSync !== 'function') return false;
    esbuild.transformSync('const startupCheck = true;');
    return true;
  } catch {
    return false;
  }
}

function runNode(file) {
  const result = spawnSync(process.execPath, [file], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`A configuração inicial não terminou (código ${result.status ?? 'desconhecido'}).`);
}

function installDependencies() {
  console.log('\n[CheckPoint] Dependências ausentes ou incompatíveis. Instalando automaticamente...');
  console.log('[CheckPoint] Na primeira execução é necessária conexão com a internet.');
  const npmCli = process.env.npm_execpath;
  const command = npmCli && fs.existsSync(npmCli) ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
  const args = npmCli && fs.existsSync(npmCli)
    ? [npmCli, 'ci', '--include=dev', '--no-audit', '--no-fund']
    : ['ci', '--include=dev', '--no-audit', '--no-fund'];
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32' && command === 'npm.cmd',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Falha ao instalar dependências. Confira a conexão com a internet e as mensagens do npm acima.');
  if (!dependenciesReady()) throw new Error('A instalação terminou, mas as dependências (incluindo SQLite) não carregaram. Confira sua versão do Node.js.');
  console.log('[CheckPoint] Dependências prontas.');
}

function readEnvPath() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) {
    // A database without its original .env must NOT receive replacement keys.
    if (fs.existsSync(path.join(root, 'chechpoint.db')) || fs.existsSync(path.join(root, 'checkpoint.db'))) {
      throw new Error('Banco SQLite existente sem .env. Restaure o .env original para preservar autenticação e dados criptografados.');
    }
    require('./safe-install.cjs').assertNewInstallSafe(root);
    console.log('[CheckPoint] Primeiro uso: criando .env e banco NOVOS para ESTA pasta, sem importar dados de outras máquinas...');
    runNode(path.join(root, 'scripts', 'setup.cjs'));
  } else {
    require('./safe-install.cjs').enforceLocalEnv(envPath);
    console.log('[CheckPoint] .env existente preservado.');
  }
  // Node >=22.13; process.loadEnvFile does not overwrite environment values.
  process.loadEnvFile(envPath);
  return envPath;
}



async function main() {
  if (!nodeVersionSupported()) {
    throw new Error(`Node.js ${process.versions.node} não é compatível. Instale Node.js 22.13 ou superior.`);
  }
  if (!fs.existsSync(path.join(root, 'package-lock.json'))) {
    throw new Error('package-lock.json ausente. Inclua o lockfile ao publicar o projeto no Git.');
  }
  readEnvPath();
  const { protectDatabase } = require('./data-guard.cjs');
  protectDatabase({ root, print: console.log });
  if (!dependenciesReady()) installDependencies();
  require('./dev-https.cjs').configureDevHttps({ root });

  // O Admin Master único é provisionado localmente com senha aleatória.
  // O Admin Master e os administradores criam contas pela página Usuários no navegador.
  console.log('\n[CheckPoint] Iniciando COSMOS...\n');
  process.env.CHECKPOINT_AUTO_OWNER = '1';
  require(path.join(root, 'iniciar.js'));
}

if (require.main === module) {
  main().catch(error => {
    console.error(`\n[CheckPoint] Não foi possível iniciar: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { nodeVersionSupported, dependenciesReady };
