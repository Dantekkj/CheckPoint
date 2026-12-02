'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const { validateFile, canonicalAudioMime }=require('../src/services/files');
const {allowedOrigin}=require('../src/middlewares/security.middleware');

function mobileFile(name, mime, buffer){return {originalname:name,mimetype:mime,size:buffer.length,buffer};}

test('mobile: accepts genuine phone recordings and normalizes Gemini audio MIME',()=>{
  const m4a=mobileFile('gravacao.m4a','audio/m4a',Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypM4A '),Buffer.alloc(32)]));
  assert.equal(validateFile(m4a,{allowAudio:true,audioOnly:true}).mime,'audio/mp4');
  assert.equal(canonicalAudioMime(m4a),'audio/mp4');
  const fromPicker={...m4a,mimetype:'application/octet-stream'};
  assert.equal(validateFile(fromPicker,{allowAudio:true,audioOnly:true}).mime,'audio/mp4');
  const aac=mobileFile('voz.aac','audio/aac',Buffer.from([0xff,0xf1,0x50,0x80]));
  assert.equal(validateFile(aac,{allowAudio:true,audioOnly:true}).mime,'audio/aac');
  const flac=mobileFile('voz.flac','audio/flac',Buffer.from('fLaC0123456789'));
  assert.equal(validateFile(flac,{allowAudio:true,audioOnly:true}).mime,'audio/flac');
  const fake=mobileFile('nao-e-audio.m4a','application/octet-stream',Buffer.from('<script>unsafe</script>'));
  assert.throws(()=>validateFile(fake,{allowAudio:true,audioOnly:true}),/Conteúdo de arquivo incompatível/);
  assert.throws(()=>validateFile(m4a,{allowAudio:false}),/Formato de arquivo não permitido/);
});

test('mobile: HTTPS local accepts only the matching browser origin for modifications',()=>{
  const previousKey=process.env.CHECKPOINT_HTTPS_KEY,previousCert=process.env.CHECKPOINT_HTTPS_CERT;
  try{
    process.env.CHECKPOINT_HTTPS_KEY='.runtime/https/lan-key.pem';
    process.env.CHECKPOINT_HTTPS_CERT='.runtime/https/lan-cert.pem';
    const local={protocol:'http',headers:{host:'192.168.15.6:5173',origin:'https://192.168.15.6:5173'}};
    assert.equal(allowedOrigin(local),true);
    assert.equal(allowedOrigin({...local,headers:{...local.headers,origin:'https://evil.example'}}),false);
    assert.equal(allowedOrigin({...local,headers:{...local.headers,origin:'http://192.168.15.6:5173'}}),false);
  }finally{
    if(previousKey===undefined)delete process.env.CHECKPOINT_HTTPS_KEY;else process.env.CHECKPOINT_HTTPS_KEY=previousKey;
    if(previousCert===undefined)delete process.env.CHECKPOINT_HTTPS_CERT;else process.env.CHECKPOINT_HTTPS_CERT=previousCert;
  }
});
