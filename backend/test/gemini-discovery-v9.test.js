'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {listGeminiModels}=require('../src/services/ai');
test('v9: descoberta Gemini respeita modelos habilitados na chave e não vaza credenciais na URL',async()=>{
  const fetchBefore=global.fetch;let calls=0;
  global.fetch=async(url,options)=>{
    calls++;
    assert.equal(options.headers['x-goog-api-key'],'chave-ficticia-segura');
    assert.ok(!url.includes('chave-ficticia-segura'));
    if(calls===1)return {ok:true,text:async()=>JSON.stringify({
      models:[{name:'models/gemini-2.5-flash',displayName:'Flash 2.5',supportedGenerationMethods:['generateContent']},
        {name:'models/gemini-1.0-nope',displayName:'Antigo',supportedGenerationMethods:['countTokens']},
        {name:'models/gemini-2.5-flash-tts',displayName:'TTS',supportedGenerationMethods:['generateContent']}],
      nextPageToken:'continuar'
    })};
    return {ok:true,text:async()=>JSON.stringify({models:[
      {name:'models/gemini-3.8-flash',displayName:'Flash 3.8',supportedGenerationMethods:['generateContent']},
      {name:'models/gemini-2.5-flash',displayName:'Flash 2.5',supportedGenerationMethods:['generateContent']}
    ]})};
  };
  try{
    const models=await listGeminiModels('chave-ficticia-segura');
    assert.equal(calls,2);
    assert.deepEqual(models.map(m=>m.id),['gemini-2.5-flash','gemini-3.8-flash']);
  }finally{global.fetch=fetchBefore;}
});
test('v9: modelos indisponíveis ou chave rejeitada são tratados explicitamente',async()=>{
  const before=global.fetch;
  global.fetch=async()=>({ok:false,status:403});
  try{await assert.rejects(()=>listGeminiModels('chave-ficticia-segura'),e=>e.status===403);}finally{global.fetch=before;}
});
