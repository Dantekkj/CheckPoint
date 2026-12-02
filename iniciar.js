// One origin, one process, all supported operating systems. No automatic seeding.
const fs = require('node:fs');
const path = require('node:path');
const env = path.join(__dirname, '.env');
if (fs.existsSync(env)) process.loadEnvFile(env);
// A missing or mismatched database is fatal, never a reason to provision another owner.
if (process.env.NODE_ENV !== 'test') {
  require('./scripts/data-guard.cjs').protectDatabase({ root: __dirname, print: console.log });
}
// When Vite terminates HTTPS for the browser, API cookies must also be Secure.
if (process.env.CHECKPOINT_HTTPS_CERT && process.env.CHECKPOINT_HTTPS_KEY) {
  process.env.COOKIE_SECURE = 'true';
}
async function main() {
  const { startServer } = require('./backend/src/app');
  const config = require('./backend/src/config');
  if (!process.argv.includes('--dev') && !fs.existsSync(path.join(config.FRONTEND_DIST, 'index.html'))) throw new Error('Compile o frontend primeiro: npm run build');
  const instance = await startServer();
  let vite;
  if (process.argv.includes('--dev')) {
    const { createServer } = await import('vite');
    process.env.API_PROXY = `http://127.0.0.1:${instance.server.address().port}`;
    vite = await createServer({root:path.join(__dirname,'frontend'),configFile:path.join(__dirname,'frontend/vite.config.ts')});
    await vite.listen();
    console.log('CheckPoint COSMOS - desenvolvimento');
    vite.printUrls();
  } else console.log(`CheckPoint COSMOS: http://${config.HOST === '0.0.0.0' ? 'localhost' : config.HOST}:${instance.server.address().port}`);
  let closing = false;
  const close = async () => { if (closing) return; closing = true; await vite?.close(); await instance.close(); };
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>close().then(()=>process.exit(0),()=>process.exit(1)));
}
main().catch(error=>{console.error(`Nao foi possivel iniciar: ${error.message}`);process.exit(1);});
