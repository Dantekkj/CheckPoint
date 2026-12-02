function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : error.status || (error.name === 'MulterError' ? 400 : 500);
  if (status >= 500) console.error('[API] ' + req.method + ' ' + req.path + ': ' + (error.code || error.name || 'Error'));
  res.status(status).json({ error: status >= 500 ? 'Não foi possível concluir a operação. Tente novamente.' : error.code === 'LIMIT_FILE_SIZE' ? 'O arquivo excede o tamanho permitido.' : error.message || 'Requisição inválida.' });
}
module.exports = { errorHandler };

