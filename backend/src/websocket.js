const { WebSocketServer } = require('ws');
const { authenticate } = require('./middlewares/auth.middleware');
const { allowedOrigin } = require('./middlewares/security.middleware');
function setupWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  async function upgrade(req,socket,head) {
    if (req.url !== '/ws') return socket.destroy();
    req.protocol = req.socket.encrypted ? 'https' : 'http';
    if (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto']) req.protocol = req.headers['x-forwarded-proto'].split(',')[0].trim();
    if (!allowedOrigin(req)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
    try {
      const session = await authenticate(req);
      if (!session) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
      if (!session.authComplete || session.user.role === 'guest') { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
      wss.handleUpgrade(req,socket,head,ws=> { ws.session = session; ws.request = req; ws.alive = true; wss.emit('connection',ws); });
    } catch { socket.destroy(); }
  }
  server.on('upgrade',upgrade);
  wss.on('connection',ws=> {
    ws.send(JSON.stringify({type:'connected'}));
    ws.on('pong',()=>{ ws.alive=true; });
    ws.on('error',()=>{});
    ws.on('message',raw=> {
      try { if (JSON.parse(raw.toString()).type === 'ping') ws.send(JSON.stringify({type:'pong'})); } catch {}
    });
  });
  async function deliver(client,payload) {
    const session = await authenticate(client.request);
    if (!session || (!session.authComplete || session.user.role === 'guest') || session.expiresAt <= Date.now()) { client.close(4401,'Sessão encerrada'); return; }
    if (client.readyState === 1) client.send(JSON.stringify(payload));
  }
  function broadcast(payload,recipientIds) {
    if (!Array.isArray(recipientIds) || !recipientIds.length) return;
    const recipients = new Set(recipientIds);
    for (const client of wss.clients) {
      if (client.readyState === 1 && recipients.has(client.session.user.id)) deliver(client,payload).catch(()=>client.close(1011,'Falha de conexão'));
    }
  }
  const heartbeat = setInterval(()=> {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive=false;
      ws.ping();
      authenticate(ws.request).then(session=> { if (!session || (!session.authComplete || session.user.role === 'guest')) ws.close(4401,'Sessão encerrada'); }).catch(()=>ws.close());
    }
  },30000);
  heartbeat.unref?.();
  broadcast.close = async () => {
    clearInterval(heartbeat);
    server.off('upgrade',upgrade);
    for (const client of wss.clients) client.terminate();
    await new Promise(resolve=>wss.close(resolve));
  };
  return broadcast;
}
module.exports = { setupWebSocket };

