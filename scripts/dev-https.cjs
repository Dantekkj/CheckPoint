'use strict';
// HTTPS for the local development server, with a stable CA and LAN-aware certificates.
// mkcert is external because the phone must explicitly trust the local development CA.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { X509Certificate } = require('node:crypto');
const { spawnSync } = require('node:child_process');

function lanAddresses(interfaces = os.networkInterfaces()) {
  const addresses = new Set();
  for (const entries of Object.values(interfaces)) for (const item of entries || []) {
    if (item.internal || (item.family !== 'IPv4' && item.family !== 4)) continue;
    const [a,b] = item.address.split('.').map(Number);
    if (a===10 || a===192&&b===168 || a===172&&b>=16&&b<=31) addresses.add(item.address);
  }
  return [...addresses].sort();
}

function validCertificate(certFile, hosts) {
  try {
    const cert = new X509Certificate(fs.readFileSync(certFile));
    const sans = cert.subjectAltName || '';
    if (Date.parse(cert.validTo) - Date.now() < 30 * 86400000) return false;
    const names = new Set(sans.split(', ').map(value=>value.trim()));
    return hosts.every(host=>names.has(host.includes('.') ? `IP Address:${host}` : `DNS:${host}`));
  } catch { return false; }
}

function configureDevHttps({ root = path.resolve(__dirname,'..'), env = process.env, platform = process.platform,
  addresses = lanAddresses(), run = spawnSync, print = console.log } = {}) {
  if (env.CHECKPOINT_HTTPS === '0') {
    delete env.CHECKPOINT_HTTPS_KEY;
    delete env.CHECKPOINT_HTTPS_CERT;
    print('[HTTPS] Desativado explicitamente (CHECKPOINT_HTTPS=0). O microfone do celular requer HTTPS.');
    return { enabled:false, addresses };
  }
  if (Boolean(env.CHECKPOINT_HTTPS_KEY) !== Boolean(env.CHECKPOINT_HTTPS_CERT)) {
    throw new Error('CHECKPOINT_HTTPS_KEY e CHECKPOINT_HTTPS_CERT devem estar configurados juntos.');
  }
  // Development requests keep strict Origin == current Host checking, even on different LAN IPs.
  // APP_ORIGIN is a production canonical-origin option and must not lock dev login to the previous HTTP URL.
  if (env.APP_ORIGIN) {
    env.APP_ORIGIN='';
    print('[HTTPS] APP_ORIGIN fixo ignorado apenas nesta execução de desenvolvimento (mesma origem continua obrigatória).');
  }
  const managedDir=path.join(root,'.runtime','https');
  const managedLegacy=env.CHECKPOINT_HTTPS_KEY && env.CHECKPOINT_HTTPS_CERT &&
    path.basename(env.CHECKPOINT_HTTPS_KEY)==='lan-key.pem' &&
    path.basename(env.CHECKPOINT_HTTPS_CERT)==='lan-cert.pem' &&
    (path.resolve(root,env.CHECKPOINT_HTTPS_KEY)===path.join(managedDir,'lan-key.pem') ||
     String(env.CHECKPOINT_HTTPS_KEY).replaceAll('\\','/').includes('/.runtime/https/')); 
  // Existing v11.7 generated paths are automatically renewed when the LAN IP changes.
  if (env.CHECKPOINT_HTTPS_KEY && env.CHECKPOINT_HTTPS_CERT && !managedLegacy) {
    const key=path.resolve(root,env.CHECKPOINT_HTTPS_KEY);
    const cert=path.resolve(root,env.CHECKPOINT_HTTPS_CERT);
    if (!fs.existsSync(key) || !fs.existsSync(cert)) throw new Error('Os arquivos de certificado HTTPS configurados no .env não foram encontrados.');
    if (!validCertificate(cert,['localhost','127.0.0.1',...addresses])) {
      throw new Error('O certificado HTTPS existente não cobre o localhost e os IPs atuais, ou está vencendo. Atualize o certificado usando mkcert antes de iniciar.');
    }
    print('[HTTPS] Certificado existente reutilizado sem alterar o .env ou o banco.');
    printAddresses(addresses,env,print);
    return {enabled:true,addresses,cert,key};
  }
  const version=run('mkcert',['-version'],{cwd:root,encoding:'utf8',windowsHide:true});
  if (version.error || version.status!==0) {
    const install=platform==='win32'?'winget install --id FiloSottile.mkcert -e':'Instale mkcert pelo gerenciador de pacotes do seu sistema';
    throw new Error(`O modo HTTPS automático exige mkcert instalado uma única vez. Execute: ${install}. Depois abra um terminal novo e execute npm run dev. Para testar só no desktop em HTTP, use CHECKPOINT_HTTPS=0.`);
  }
  const dir=path.join(root,'.runtime','https');
  const cert=path.join(dir,'lan-cert.pem'),key=path.join(dir,'lan-key.pem');
  const hosts=['localhost','127.0.0.1',...addresses];
  fs.mkdirSync(dir,{recursive:true});
  if (!fs.existsSync(key) || !validCertificate(cert,hosts)) {
    const installed=run('mkcert',['-install'],{cwd:root,stdio:'inherit',windowsHide:false});
    if (installed.error || installed.status!==0) throw new Error('Não foi possível confiar na CA local com mkcert -install. Confira as permissões do Windows.');
    const issued=run('mkcert',['-key-file',key,'-cert-file',cert,...hosts],{cwd:root,stdio:'inherit',windowsHide:false});
    if (issued.error || issued.status!==0 || !fs.existsSync(key) || !validCertificate(cert,hosts)) {
      throw new Error('A emissão do certificado HTTPS falhou. Verifique o mkcert e as interfaces de rede disponíveis.');
    }
    print('[HTTPS] Certificado de desenvolvimento emitido para localhost e a rede local.');
  } else print('[HTTPS] Certificado local válido reutilizado.');
  env.CHECKPOINT_HTTPS_KEY=key;
  env.CHECKPOINT_HTTPS_CERT=cert;
  printAddresses(addresses,env,print);
  return {enabled:true,addresses,cert,key};
}

function printAddresses(addresses,env,print) {
  const port=Number(env.FRONTEND_PORT||5173);
  print(`[HTTPS] Computador: https://localhost:${port}`);
  for (const ip of addresses) print(`[HTTPS] Celular na mesma rede Wi-Fi: https://${ip}:${port}`);
  if (!addresses.length) print('[HTTPS] Nenhum IPv4 privado encontrado. Conecte-se ao Wi-Fi e reinicie para incluir o IP no certificado.');
  print('[HTTPS] No celular, confie uma única vez na CA PÚBLICA rootCA.pem de "mkcert -CAROOT". Nunca compartilhe rootCA-key.pem.');
  if (env.APP_ORIGIN) print(`[HTTPS] Atenção: APP_ORIGIN está configurado (${env.APP_ORIGIN}). Deve ser o endereço HTTPS usado no navegador, ou ficar vazio no desenvolvimento LAN.`);
}
module.exports={lanAddresses,validCertificate,configureDevHttps};
