// Handler global de erros. 
// Captura qualquer erro lançado nos controllers e retorna uma resposta JSON padronizada.

function errorHandler(err, req, res, next) {
  // Erros de validação do express-validator já foram tratados nos controllers,
  // mas qualquer outro erro cai aqui.
  console.error(`[ERROR] ${req.method} ${req.path}:`, err.message);

  const status = err.status || err.statusCode || 500;
  const message = status < 500 ? err.message : 'Erro interno do servidor.';

  res.status(status).json({ error: message });
}

// Helper para criar erros com status HTTP
function createError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

module.exports = { errorHandler, createError };
