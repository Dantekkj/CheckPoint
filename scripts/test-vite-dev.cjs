const path = require('node:path');
const { chromium } = require('@playwright/test');
const { createServer } = require('vite');
const root = path.resolve(__dirname, '..');

async function testViteDev() {
  console.log('=== TESTE DO VITE DEV SERVER (LOCALHOST:5173) ===\n');

  // Iniciar Vite dev server
  const vite = await createServer({
    root: path.join(root, 'frontend'),
    configFile: path.join(root, 'frontend/vite.config.ts'),
    server: { port: 5173 }
  });
  await vite.listen();
  const address = vite.httpServer.address();
  const url = `http://localhost:${address.port}`;
  console.log(`Vite dev server rodando em ${url}`);

  const executablePath = process.env.BROWSER_PATH || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', err => {
    pageErrors.push(err.message);
    console.error('Vite dev page error:', err.message);
  });

  console.log(`Acessando ${url}...`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  const rootHtml = await page.$eval('#root', el => el.innerHTML);
  const isRootEmpty = !rootHtml || rootHtml.trim() === '';
  console.log(`Root #root vazio: ${isRootEmpty} (deve ser false)`);

  const hasHeading = await page.getByRole('heading', { name: /Entre no seu universo/i }).isVisible().catch(() => false);
  const hasUserField = await page.getByLabel('Usuário', { exact: true }).isVisible().catch(() => false);

  console.log('Elementos Vite dev:', { hasHeading, hasUserField });

  await browser.close();
  await vite.close();

  if (isRootEmpty || !hasHeading) {
    throw new Error('Falha no Vite dev: tela continua preta ou formulário não carregou.');
  }

  console.log('✅ Vite Dev Server em localhost:5173 renderiza a tela perfeitamente!');
}

testViteDev().catch(err => {
  console.error(err);
  process.exit(1);
});
