'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {allowedOrigin}=require('../src/middlewares/security.middleware');
test('origin local com HTTPS é aceita e outra origem permanece bloqueada',()=>{
  const before={key:process.env.CHECKPOINT_HTTPS_KEY,cert:process.env.CHECKPOINT_HTTPS_CERT};
  try{
    process.env.CHECKPOINT_HTTPS_KEY='/tmp/local-key.pem';
    process.env.CHECKPOINT_HTTPS_CERT='/tmp/local-cert.pem';
    const local={headers:{host:'192.168.0.15:5173',origin:'https://192.168.0.15:5173'},protocol:'http'};
    assert.equal(allowedOrigin(local),true);
    assert.equal(allowedOrigin({...local,headers:{...local.headers,origin:'https://attacker.test'}}),false);
    assert.equal(allowedOrigin({...local,headers:{...local.headers,origin:'http://192.168.0.15:5173'}}),false);
  }finally{
    for(const [name,key] of [['CHECKPOINT_HTTPS_KEY','key'],['CHECKPOINT_HTTPS_CERT','cert']]){
      if(before[key]===undefined)delete process.env[name];else process.env[name]=before[key];
    }
  }
});
