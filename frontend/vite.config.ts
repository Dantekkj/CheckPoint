import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// HTTPS is opt-in. A trusted certificate is necessary for the phone's microphone:
// http://192.168.x.x is NOT a secure context, unlike http://localhost.
const keyPath = process.env.CHECKPOINT_HTTPS_KEY;
const certPath = process.env.CHECKPOINT_HTTPS_CERT;
if (Boolean(keyPath) !== Boolean(certPath)) {
  throw new Error('Configure CHECKPOINT_HTTPS_KEY e CHECKPOINT_HTTPS_CERT juntos.');
}
const resolveCert = (file: string) => resolve(process.cwd(), file);
const https = keyPath && certPath ? (() => {
  const key = resolveCert(keyPath), cert = resolveCert(certPath);
  if (!existsSync(key) || !existsSync(cert)) {
    throw new Error('Certificado HTTPS ausente. Refaça a configuração mobile ou corrija os caminhos no .env.');
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
})() : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    host: process.env.CHECKPOINT_LAN === '0' ? '127.0.0.1' : '0.0.0.0',
    port: Number(process.env.FRONTEND_PORT || 5173),
    https,
    proxy: {
      '/api': { target: process.env.API_PROXY || 'http://127.0.0.1:3000' },
      '/ws': { target: process.env.API_PROXY || 'http://127.0.0.1:3000', ws: true },
    },
  },
  build: { sourcemap: false, chunkSizeWarningLimit: 550 },
});
