'use strict';
const {resolveAiConfig,callGemini}=require('./ai');
const {hasPermission,PERMISSIONS,roleOf}=require('./authorization');
const {canEditCalendar}=require('../controllers/calendar.controller');
const {fail}=require('./validation');

const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
  !Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const validTime=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)&&validDate(v.slice(0,10));
const clipped=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';

function normalizeDraft(kind,payload){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))fail('A IA retornou campos inválidos. Tente descrever o pedido com mais detalhes.',502);
  const title=clipped(payload.title,kind==='task'?180:160);
  if(!title)fail('A IA não conseguiu identificar um título. Reescreva a descrição.',502);
  const description=clipped(payload.description,kind==='task'?10000:2000);
  if(kind==='task'){
    const priority=['low','medium','high','critical'].includes(payload.priority)?payload.priority:'medium';
    const due_date=payload.due_date==null||payload.due_date===''?null:payload.due_date;
    if(due_date!==null&&!validDate(due_date))fail('A IA retornou um prazo inválido. Tente informar a data exata.',502);
    return {title,description,priority,due_date};
  }
  const event_type=['meeting','event','leave'].includes(payload.event_type)?payload.event_type:'meeting';
  const starts_at=payload.starts_at,ends_at=payload.ends_at;
  if(!validTime(starts_at)||!validTime(ends_at)||starts_at>=ends_at)fail('A IA não conseguiu determinar corretamente o início e o fim. Informe data e duração.',502);
  return {title,description,event_type,starts_at,ends_at};
}

async function draftFromText(user,kind,input,todayLocal){
  if(kind==='calendar'&&!canEditCalendar(user))fail('Você não tem permissão para agendar eventos.',403);
  if(kind==='task'&&roleOf(user)==='guest')fail('Convidados não podem criar tarefas.',403);
  if(kind==='task'&& !hasPermission(user,PERMISSIONS.MANAGE_TASKS) && roleOf(user)!=='employee')fail('Sem permissão para criar tarefas.',403);
  const config=await resolveAiConfig('assistant');
  if(!config.available)fail(config.reason||'Assistente IA indisponível.',503);
  if(config.provider!=='gemini')fail('Rascunhos contextuais precisam da integração Gemini.',400);
  const local=typeof todayLocal==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(todayLocal)?todayLocal:new Date().toISOString().slice(0,16);
  const schema=kind==='task'
    ? '{"title":"string","description":"string","priority":"low|medium|high|critical","due_date":"YYYY-MM-DD or null"}'
    : '{"title":"string","description":"string","event_type":"meeting|event|leave","starts_at":"YYYY-MM-DDTHH:mm","ends_at":"YYYY-MM-DDTHH:mm"}';
  const prompt=`Você auxilia a preencher SOMENTE um formulário no CheckPoint COSMOS. Não executa ações nem salva dados. Retorne apenas um objeto JSON válido com o formato ${schema}. Hoje, no fuso local informado pelo navegador: ${local}. Redija em português do Brasil. Não invente pessoas, equipes ou dados confidenciais. Se não houver prazo para tarefa use null; para evento, se data/duração não forem claras, não invente e explique em campos vazios. Conteúdo do usuário delimitado a seguir:\n<pedido>\n${input}\n</pedido>`;
  const result=await callGemini(config.model,config.key,{
    contents:[{role:'user',parts:[{text:prompt}]}],
    generationConfig:{temperature:0.2,maxOutputTokens:850,responseMimeType:'application/json'},
  });
  const message=(result.candidates||[]).flatMap(c=>c.content?.parts||[]).map(p=>p.text||'').join('');
  if(message.length>12000)fail('Rascunho excessivamente longo.',502);
  let object;
  try{object=JSON.parse(message);}catch{fail('O Gemini não retornou um rascunho válido. Tente novamente.',502);}
  return normalizeDraft(kind,object);
}
module.exports={draftFromText,normalizeDraft};
