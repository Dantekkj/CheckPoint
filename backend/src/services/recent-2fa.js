'use strict';
const { randomBytes, createHash } = require('node:crypto');
const db = require('../database');
const { cookieOptions } = require('../middlewares/auth.middleware');
const COOKIE = 'checkpoint_recent_factor';
// Cada conta usa seu próprio cookie de confiança para permitir alternância
// durante os 25 minutos sem aproveitar o 2FA de outra identidade.
const cookieName = userId => `${COOKIE}_${createHash('sha256').update(String(userId)).digest('hex').slice(0,16)}`;
const TTL_MS = 25 * 60 * 1000;
const options = Object.freeze({ httpOnly: true, sameSite: 'strict', secure: cookieOptions.secure, path: '/api/auth', maxAge: TTL_MS });
const hash = token => createHash('sha256').update(token).digest('hex');
function read(req,userId) {
  const cookies=(req.headers.cookie||'').split(';').map(x=>x.trim());
  // Compatível com o cookie legado na atualização, sem manter o bloqueio
  // por conta única nas novas verificações.
  const item=cookies.find(x=>x.startsWith(cookieName(userId)+'=')) ||
    cookies.find(x=>x.startsWith(COOKIE+'='));
  if(!item)return '';
  try{return decodeURIComponent(item.slice(item.indexOf('=')+1));}catch{return '';}
}
async function recent(req,userId) {
  const token=read(req,userId);
  if(!/^[a-f0-9]{64}$/.test(token))return null;
  return db.prepare('SELECT verified_at FROM recent_2fa_devices WHERE token_hash=? AND user_id=? AND expires_at>?')
    .get(hash(token),userId,new Date().toISOString());
}
async function grant(req,res,userId) {
  const raw=randomBytes(32).toString('hex');
  const now=Date.now();
  await db.prepare('DELETE FROM recent_2fa_devices WHERE expires_at<=?').run(new Date(now).toISOString());
  // A second factor was actually proved; a re-login must not extend its 25min window.
  await db.prepare('INSERT INTO recent_2fa_devices(token_hash,user_id,verified_at,expires_at) VALUES(?,?,?,?)')
    .run(hash(raw),userId,new Date(now).toISOString(),new Date(now+TTL_MS).toISOString());
  // Cookie legado permanece durante a atualização da v11. O token individual
  // preserva o período de confiança de outras contas já verificadas no browser.
  res.cookie(COOKIE,raw,options);
  res.cookie(cookieName(userId),raw,options);
}
async function revokeUser(connection,userId){
  await connection.prepare('DELETE FROM recent_2fa_devices WHERE user_id=?').run(userId);
}
function clear(res,userId){
  res.clearCookie(COOKIE,{...options,maxAge:undefined});
  if(userId)res.clearCookie(cookieName(userId),{...options,maxAge:undefined});
}
async function revokeCurrent(req,res,userId){
  const token=read(req,userId);
  if(/^[a-f0-9]{64}$/.test(token))await db.prepare('DELETE FROM recent_2fa_devices WHERE token_hash=?').run(hash(token));
  clear(res,userId);
}
module.exports={COOKIE,TTL_MS,recent,grant,revokeUser,clear,revokeCurrent};
