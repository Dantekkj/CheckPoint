'use strict';

const path = require('path');
const fs = require('fs/promises');
const { randomUUID } = require('crypto');
const multer = require('multer');
const { fail } = require('./validation');

const uploadsDir = path.resolve(__dirname, '../../..', process.env.UPLOAD_DIR || 'uploads');
const maxFileSize = 20 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxFileSize, files: 5, fields: 20, fieldSize: 200000 } });
const formats = {
  '.zip': ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'], '.pdf': ['application/pdf'], '.txt': ['text/plain'], '.png': ['image/png'],
  '.jpg': ['image/jpeg'], '.jpeg': ['image/jpeg'],
  '.doc': ['application/msword'], '.xls': ['application/vnd.ms-excel'], '.ppt': ['application/vnd.ms-powerpoint'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  '.webm': ['audio/webm', 'video/webm'], '.ogg': ['audio/ogg', 'application/ogg'],
  '.wav': ['audio/wav', 'audio/x-wav', 'audio/wave'], '.mp3': ['audio/mpeg', 'audio/mp3'],
  '.m4a': ['audio/mp4', 'audio/x-m4a', 'audio/m4a'], '.mp4': ['audio/mp4', 'video/mp4'],
  '.aac': ['audio/aac', 'audio/x-aac'], '.flac': ['audio/flac', 'audio/x-flac']
};
const audioExtensions = new Set(['.webm', '.ogg', '.wav', '.mp3', '.m4a', '.mp4', '.aac', '.flac']);
function canonicalAudioMime(file) {
  const ext=path.extname(file.originalname||'').toLowerCase();
  return ({'.webm':'audio/webm','.ogg':'audio/ogg','.wav':'audio/wav','.mp3':'audio/mpeg',
    '.m4a':'audio/mp4','.mp4':'audio/mp4','.aac':'audio/aac','.flac':'audio/flac'})[ext] || file.mimetype;
}
function validateFile(file, { allowAudio = false, audioOnly = false } = {}) {
  if (!file?.buffer?.length || file.size > maxFileSize) fail('Arquivo vazio ou maior que 20 MB.');
  const extension = path.extname(file.originalname).toLowerCase();
  const audio = audioExtensions.has(extension);
  if (audio && file.size > 12 * 1024 * 1024) fail('O áudio deve ter até 12 MB.');
  if (!formats[extension] || (audio && !allowAudio) || (audioOnly && !audio)) fail('Formato de arquivo não permitido.');
  const mime = (file.mimetype || '').split(';')[0].toLowerCase();
  // Some mobile recording/file picker apps submit valid audio as octet-stream.
  // Accept it ONLY for audio and still verify the file's magic bytes below.
  if (!formats[extension].includes(mime) && !(audio && mime === 'application/octet-stream')) fail('O tipo do arquivo não corresponde à extensão.');
  const bytes = file.buffer;
  const starts = (hex) => bytes.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));
  const ascii = bytes.subarray(0, 16).toString('latin1');
  let valid = false;
  if (extension === '.zip') valid = starts('504b0304') || starts('504b0506');
  else if (extension === '.pdf') valid = ascii.startsWith('%PDF-');
  else if (extension === '.png') valid = starts('89504e470d0a1a0a');
  else if (['.jpg', '.jpeg'].includes(extension)) valid = starts('ffd8ff');
  else if (['.docx', '.xlsx', '.pptx'].includes(extension)) valid = starts('504b0304');
  else if (['.doc', '.xls', '.ppt'].includes(extension)) valid = starts('d0cf11e0a1b11e1');
  else if (extension === '.txt') valid = !bytes.includes(0) && !/<\s*(?:script|html|svg|iframe)\b/i.test(bytes.toString('utf8'));
  else if (extension === '.webm') valid = starts('1a45dfa3');
  else if (extension === '.ogg') valid = ascii.startsWith('OggS');
  else if (extension === '.wav') valid = ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WAVE';
  else if (extension === '.mp3') valid = ascii.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  else if (['.mp4', '.m4a'].includes(extension)) valid = ascii.slice(4, 8) === 'ftyp';
  else if (extension === '.aac') valid = bytes.length > 2 && bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0;
  else if (extension === '.flac') valid = ascii.startsWith('fLaC');
  if (!valid) fail('Conteúdo de arquivo incompatível com o formato informado.');
  return { extension, mime: audio ? canonicalAudioMime(file) : mime, audio };
}
function safePath(filename) {
  if (typeof filename !== 'string' || path.basename(filename) !== filename || filename.includes('/') || filename.includes('\\')) fail('Arquivo inválido.', 404);
  const resolved = path.resolve(uploadsDir, filename);
  if (!resolved.startsWith(uploadsDir + path.sep)) fail('Arquivo inválido.', 404);
  return resolved;
}
async function saveFile(file, options) {
  const { extension, mime } = validateFile(file, options);
  await fs.mkdir(uploadsDir, { recursive: true });
  const filename = `${randomUUID()}${extension}`;
  await fs.writeFile(safePath(filename), file.buffer, { flag: 'wx', mode: 0o600 });
  return { file_name: path.basename(file.originalname).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 240), file_path: filename, file_size: file.size, file_type: mime };
}
async function removeFile(file) {
  if (file?.file_path) await fs.unlink(safePath(file.file_path)).catch(() => {});
}
function publicFile(file) {
  const { file_path, ...safe } = file;
  return safe;
}
async function serveFile(res, file, inline = false) {
  const fullPath = safePath(file.file_path);
  try { await fs.access(fullPath); } catch { fail('Arquivo não encontrado no servidor.', 404); }
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  const previewAllowed = /^(?:image\/(?:png|jpeg)|application\/pdf|text\/plain|audio\/)/.test(file.file_type);
  if (inline && previewAllowed) {
    res.type(file.file_type);
    res.set('Content-Disposition', "inline; filename*=UTF-8''" + encodeURIComponent(file.file_name));
    return res.sendFile(fullPath);
  }
  return res.download(fullPath, file.file_name);
}
module.exports = { upload, validateFile, saveFile, removeFile, serveFile, safePath, publicFile, uploadsDir, maxFileSize, canonicalAudioMime };
