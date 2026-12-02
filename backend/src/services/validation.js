'use strict';

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  throw error;
}
function text(value, name, max = 5000, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') fail(`${name} deve ser um texto.`);
  const clean = value.trim();
  if (required && !clean) fail(`${name} é obrigatório.`);
  if (clean.length > max) fail(`${name} excede ${max} caracteres.`);
  return clean;
}
function choice(value, allowed, name, fallback) {
  const selected = value == null ? fallback : value;
  if (!allowed.includes(selected)) fail(`${name} inválido.`);
  return selected;
}
function date(value) {
  if (!value) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail('Prazo inválido.');
  return value;
}
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
module.exports = { fail, text, choice, date, asyncRoute };
