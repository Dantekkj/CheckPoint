const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { DatabaseSync, backup } = require('node:sqlite');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const report = {
  consoleMessages: [],
  pageErrors: [],
  networkErrors: [],
  uiElementsFound: {}
};

async function run() {
  console.log('=== TESTE DE RENDERIZAÇÃO DA INTERFACE NO NAVEGADOR ===\n');

  // Criar banco temporário isolado baseado no chechpoint.db real
  fs.mkdirSync(path.join(root, '.runtime'), { recursive: true });
  const temp = fs.mkdtempSync(path.join(root, '.runtime', 'browser-render-'));
  const tempDb = path.join(temp, 'test.sqlite');

  const source = new DatabaseSync(require('../backend/src/config').DB_PATH, { readOnly: true });
  try { await backup(source, tempDb); } finally { source.close(); }

  process.env.DB_PATH = tempDb;
  process.env.BACKUP_DIR = path.join(temp, 'backups');
  process.env.UPLOAD_DIR = path.join(temp, 'uploads');
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  process.env.NODE_ENV = 'test';
  process.env.COOKIE_SECURE = 'false';
  process.env.AI_PROVIDER = 'none';
  process.env.TRANSCRIPTION_PROVIDER = 'none';
  delete process.env.APP_ORIGIN;

  let runtime, browser;
  try {
    runtime = await require('../backend/src/app').startServer({ port: 0, host: '127.0.0.1' });
    const port = runtime.server.address().port;
    const url = `http://127.0.0.1:${port}`;
    console.log(`Servidor ativo em ${url}`);

    const executablePath = process.env.BROWSER_PATH || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
    browser = await chromium.launch({
      headless: true,
      ...(executablePath && fs.existsSync(executablePath) ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('console', msg => {
      report.consoleMessages.push({ type: msg.type(), text: msg.text() });
      if (msg.type() === 'error') {
        console.error('Browser console error:', msg.text());
      }
    });

    page.on('pageerror', err => {
      report.pageErrors.push(err.message + '\n' + (err.stack || ''));
      console.error('Browser PageError:', err.message);
    });

    page.on('requestfailed', req => {
      report.networkErrors.push({ url: req.url(), error: req.failure()?.errorText });
      console.warn('Network request failed:', req.url(), req.failure()?.errorText);
    });

    console.log(`Navegando para ${url}...`);
    await page.goto(url, { waitUntil: 'networkidle', timeout: 15000 });

    // 1. Verificar se a tela NÃO está preta
    const rootHtml = await page.$eval('#root', el => el.innerHTML);
    const isRootEmpty = !rootHtml || rootHtml.trim() === '';
    console.log(`Root #root vazio: ${isRootEmpty} (deve ser false)`);
    assert.equal(isRootEmpty, false, 'ERRO: #root está vazio! Tela preta detectada.');

    // 2. Verificar se o título "Entre no seu universo." ou campos de login estão visíveis
    const hasHeading = await page.getByRole('heading', { name: /Entre no seu universo/i }).isVisible().catch(() => false);
    const hasUserField = await page.getByLabel('Usuário', { exact: true }).isVisible().catch(() => false);
    const hasPasswordField = await page.getByLabel('Senha', { exact: true }).isVisible().catch(() => false);
    const hasSubmitButton = await page.getByRole('button', { name: /Acessar workspace/i }).isVisible().catch(() => false);

    report.uiElementsFound = { hasHeading, hasUserField, hasPasswordField, hasSubmitButton };
    console.log('Elementos da UI:', report.uiElementsFound);

    assert.ok(hasHeading, 'Título "Entre no seu universo." deve estar visível');
    assert.ok(hasUserField, 'Campo "Usuário" deve estar visível');
    assert.ok(hasPasswordField, 'Campo "Senha" deve estar visível');
    assert.ok(hasSubmitButton, 'Botão "Acessar workspace" deve estar visível');

    // Salvar screenshot da tela de login recuperada
    fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
    const screenshotPath = path.join(root, 'test-results', 'login-restored.png');
    await page.screenshot({ path: screenshotPath });
    console.log(`Screenshot salva em: ${screenshotPath}`);

    // 3. Testar o fluxo de login no navegador com as credenciais reais
    console.log('\nTestando autenticação de Leonardo Munhoz (leonardo@checkpoint)...');
    await page.getByLabel('Usuário', { exact: true }).fill('leonardo@checkpoint');
    await page.getByLabel('Senha', { exact: true }).fill('check123');
    await page.getByRole('button', { name: /Acessar workspace/i }).click();

    // Aguardar animação de sucesso ou modal de troca de senha
    await page.waitForTimeout(1500);

    // Verificar se modal de troca de senha obrigatória apareceu OU dashboard
    const hasPasswordModal = await page.getByText(/Troca obrigatória de senha/i).isVisible().catch(() => false);
    const hasDashboard = await page.getByRole('heading', { name: /Leonardo/i }).isVisible().catch(() => false);
    console.log(`Modal de troca de senha obrigatória: ${hasPasswordModal}`);
    console.log(`Dashboard do usuário carregado: ${hasDashboard}`);

    assert.ok(hasPasswordModal || hasDashboard, 'Login deve redirecionar para dashboard ou modal obrigatório');

    console.log('\n=== RESULTADO: SUCESSO COMPLETO! A TELA NÃO ESTÁ MAIS PRETA! ===');
    console.log('Erros de console:', report.pageErrors.length);
  } finally {
    if (browser) await browser.close();
    if (runtime) await runtime.close();
    if (temp) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

run().catch(err => {
  console.error('FALHA NO TESTE DO NAVEGADOR:', err);
  process.exit(1);
});

