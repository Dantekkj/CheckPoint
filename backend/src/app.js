const http = require('http');
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('./config');
const db = require('./database');
const { runMigrations } = require('./db/migrate');
const { setupWebSocket } = require('./websocket');
const { errorHandler } = require('./middlewares/error.middleware');
const { securityHeaders,sameOrigin,rateLimit } = require('./middlewares/security.middleware');
function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy',1);
  app.use(securityHeaders);
  app.use('/api',sameOrigin);
  app.use(express.json({limit:'2mb'}));
  app.use('/api/auth/login',rateLimit({max:20,windowMs:15*60000}));
  app.use('/api',rateLimit({max:1000,windowMs:60000}));
  for (const resource of ['auth','users','tasks','performance','documents','extensions','requests','ai','notifications','search','preferences','admin','calendar']) {
    app.use('/api/'+resource,require('./routes/'+resource+'.routes'));
  }
  app.get('/api/health',(_req,res)=>res.json({status:'ok',version:'2.0.0',timestamp:new Date().toISOString()}));
  app.use('/api',(_req,res)=>res.status(404).json({error:'Endpoint não encontrado.'}));
  app.use('/uploads',(_req,res)=>res.status(404).json({error:'Use o download autenticado de documentos.'}));
  const legacy = { '/login.html':'/#/dashboard','/dashboard.html':'/#/dashboard','/tasks.html':'/#/tasks','/team.html':'/#/team','/documents.html':'/#/documents','/messages.html':'/#/messages' };
  app.use((req,res,next)=>legacy[req.path] ? res.redirect(308,legacy[req.path]) : next());
  app.use(express.static(config.FRONTEND_DIST,{index:false,fallthrough:true,maxAge:0}));
  app.get('*',(req,res)=> {
    const entry = path.join(config.FRONTEND_DIST,'index.html');
    if (fs.existsSync(entry) && req.accepts('html') && !path.extname(req.path)) return res.sendFile(entry);
    res.status(404).json({error:fs.existsSync(entry) ? 'Página não encontrada.' : 'Frontend ainda não compilado. Execute npm run build.'});
  });
  app.use(errorHandler);
  return app;
}
async function startServer(options={}) {
  config.getJwtSecret();
  await runMigrations();
  if (process.env.CHECKPOINT_AUTO_OWNER === '1') {
    if (!['127.0.0.1','localhost','::1'].includes(config.HOST)) {
      throw new Error('Provisionamento inicial do Admin Master exige servidor local.');
    }
    const owner = await require('./services/owner-bootstrap').provisionOwner();
    if (!owner.created) {
      const existing = await db.prepare("SELECT email FROM users WHERE role='admin_master' LIMIT 1").get();
      if (existing) console.log(`[CheckPoint] Admin Master existente: ${existing.email}. A senha temporária só é mostrada na criação inicial; nenhuma conta foi recriada.`);
    }
  }
  if (process.env.NODE_ENV !== 'test') {
    await require('./services/startup-backup').ensureDailyDbBackup();
    const totals = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM tasks) AS tasks,
      (SELECT COUNT(*) FROM requests) AS requests`).get();
    console.log(`[DADOS] Banco ATIVO: ${config.DB_PATH}`);
    console.log(`[DADOS] Persistidos: ${totals.users} usuário(s), ${totals.tasks} tarefa(s), ${totals.requests} solicitação(ões).`);
    console.log('[DADOS] Se você esperava mais contas, PARE: este pode não ser o banco antigo. Rode npm run dados:diagnostico.');
  }
  const app = createApp();
  const server = http.createServer(app);
  const broadcast = setupWebSocket(server);
  app.locals.broadcast = broadcast;
  await new Promise((resolve,reject)=> {
    server.once('error',reject);
    server.listen(options.port ?? config.PORT,options.host ?? config.HOST,resolve);
  });
  let closing;
  const close = () => {
    if (closing) return closing;
    closing = (async()=> {
      await broadcast.close();
      await new Promise((resolve,reject)=>server.close(error=>error ? reject(error) : resolve()));
      if (options.closeDatabase !== false) await db.close();
    })();
    return closing;
  };
  return {app,server,close};
}
if (require.main === module) {
  startServer().then(instance=> {
    console.log('CheckPoint COSMOS disponível na porta '+instance.server.address().port);
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>instance.close().then(()=>process.exit(0),()=>process.exit(1)));
  }).catch(error=> { console.error('[START] '+error.message); process.exitCode=1; db.close().catch(()=>{}); });
}
module.exports = { createApp,startServer };

