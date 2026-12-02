//Inicialização:
// 1. Executa as migrations (cria tabelas se não existirem)
// 2. Sobe o Express com todas as rotas
// 3. Acopla o servidor WebSocket ao mesmo servidor HTTP

const http    = require('http');
const express = require('express');
const cors    = require('cors');
const morgan  = require('morgan');

const { runMigrations }     = require('./db/migrate');
const { setupWebSocket }    = require('./websocket');
const { errorHandler }      = require('./middlewares/error.middleware');

// Rotas
const authRoutes        = require('./routes/auth.routes');
const usersRoutes       = require('./routes/users.routes');
const tasksRoutes       = require('./routes/tasks.routes');
const projectsRoutes    = require('./routes/projects.routes');
const performanceRoutes = require('./routes/performance.routes');
const financeRoutes     = require('./routes/finance.routes');
const clientsRoutes     = require('./routes/clients.routes');

// Configuração

const PORT = process.env.PORT || 3000;

// Função async para iniciar o servidor
async function startServer() {
  // Garante que o banco está pronto antes de subir o servidor
  await runMigrations();

  const app = express();

  // Middlewares globais

  // CORS liberado para o front local (em produção, restringir a origens específicas)
  app.use(cors({ origin: '*' }));

  // Parse de JSON no body das requisições
  app.use(express.json());

  // Log de requisições no terminal (formato: "GET /api/tasks 200 12ms")
  app.use(morgan('dev'));

  // Rotas da API

  app.use('/api/auth',        authRoutes);
  app.use('/api/users',       usersRoutes);
  app.use('/api/tasks',       tasksRoutes);
  app.use('/api/projects',    projectsRoutes);
  app.use('/api/performance', performanceRoutes);
  app.use('/api/finance',     financeRoutes);
  app.use('/api/clients',     clientsRoutes);

  // Rota de saúde — útil para verificar se o servidor está no ar
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Rota 404 para endpoints desconhecidos
  app.use((req, res) => {
    res.status(404).json({ error: `Rota ${req.method} ${req.path} não encontrada.` });
  });

  // Handler global de erros (deve ser o último middleware)
  app.use(errorHandler);

  // Servidor HTTP + WebSocket

  // Criamos o servidor HTTP manualmente para poder acoplar o WebSocket
  const server = http.createServer(app);

  // setupWebSocket retorna a função broadcast, que os controllers usam
  // para empurrar eventos em tempo real
  const broadcast = setupWebSocket(server);

  // Torna o broadcast disponível globalmente via app.locals
  // (os controllers acessam via req.app.locals.broadcast)
  app.locals.broadcast = broadcast;

  // Inicialização

  server.listen(PORT, () => {
    console.log('');
    console.log('  ████████╗ █████╗ ███████╗██╗  ██╗██╗  ██╗██╗   ██╗██████╗ ');
    console.log('     ██╔══╝██╔══██╗██╔════╝██║ ██╔╝██║  ██║██║   ██║██╔══██╗');
    console.log('     ██║   ███████║███████╗█████╔╝ ███████║██║   ██║██████╔╝');
    console.log('     ██║   ██╔══██║╚════██║██╔═██╗ ██╔══██║██║   ██║██╔══██╗');
    console.log('     ██║   ██║  ██║███████║██║  ██╗██║  ██║╚██████╔╝██████╔╝');
    console.log('     ╚═╝   ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═════╝ ');
    console.log('');
    console.log(`  API rodando em   → http://localhost:${PORT}/api`);
    console.log(`  WebSocket em     → ws://localhost:${PORT}/ws`);
    console.log(`  Health check     → http://localhost:${PORT}/api/health`);
    console.log('');
    console.log('  Login de demonstração:');
    console.log('    Líder   → Leonardo@taskhub.dev / taskhub123');
    console.log('    Membro  → Marcelo@taskhub.dev  / taskhub123');
    console.log('');
  });
}

// Executa a função async e trata erros
startServer().catch(err => {
  console.error('[ERRO] Falha ao iniciar servidor:', err);
  process.exit(1);
});
