'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {lanAddresses,validCertificate,configureDevHttps}=require('../../scripts/dev-https.cjs');

test('LAN detection uses private IPv4, ignoring loopback/public addresses',()=>{
  const addresses=lanAddresses({
    WiFi:[{family:'IPv4',address:'192.168.0.42',internal:false},{family:'IPv6',address:'fe80::1',internal:false}],
    Ethernet:[{family:'IPv4',address:'10.0.0.10',internal:false},{family:'IPv4',address:'8.8.8.8',internal:false}],
    Loopback:[{family:'IPv4',address:'127.0.0.1',internal:true}],
  });
  assert.deepEqual(addresses,['10.0.0.10','192.168.0.42']);
});
test('mkcert unavailable returns a useful one-time instruction, without modifying the database',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-https-test-'));
  try{
    const env={FRONTEND_PORT:'5173'};
    assert.throws(()=>configureDevHttps({root,env,platform:'win32',addresses:['192.168.1.10'],run:()=>({status:null,error:new Error('not found')}),print:()=>{}}),/winget install.*mkcert/);
    assert.equal(fs.existsSync(path.join(root,'checkpoint.db')),false);
    assert.equal(env.CHECKPOINT_HTTPS_CERT,undefined);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('disabling HTTPS explicitly clears old certificate settings',()=>{
  const env={CHECKPOINT_HTTPS:'0',CHECKPOINT_HTTPS_CERT:'old',CHECKPOINT_HTTPS_KEY:'old'};
  assert.equal(configureDevHttps({env,print:()=>{}}).enabled,false);
  assert.equal(env.CHECKPOINT_HTTPS_KEY,undefined);
});
test('a trusted manual certificate can be reused; invalid SAN is rejected', {skip:spawnSync('openssl',['version']).status!==0?'openssl unavailable':false},()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-https-cert-'));
  try{
    const cert=path.join(root,'cert.pem'),key=path.join(root,'key.pem');
    const created=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','90','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1,IP:192.168.1.10','-keyout',key,'-out',cert],{stdio:'ignore'});
    assert.equal(created.status,0);
    assert.ok(validCertificate(cert,['localhost','127.0.0.1','192.168.1.10']));
    assert.equal(validCertificate(cert,['localhost','192.168.1.100']),false);
    const env={CHECKPOINT_HTTPS_KEY:key,CHECKPOINT_HTTPS_CERT:cert,APP_ORIGIN:'http://localhost:5173'};
    const result=configureDevHttps({root,env,addresses:['192.168.1.10'],print:()=>{}});
    assert.equal(result.enabled,true);
    assert.equal(env.APP_ORIGIN,'');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
