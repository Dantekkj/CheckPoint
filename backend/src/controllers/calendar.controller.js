'use strict';
const {randomUUID}=require('node:crypto');
const db=require('../database');
const {isAdminMaster,isAdmin}=require('../services/authorization');
const {recordAudit}=require('../services/audit');
const {fail}=require('../services/validation');

function canEditCalendar(user){return isAdminMaster(user)||(isAdmin(user)&&/^comercial$/i.test(String(user.department||'').trim()));}
function easterSunday(year){
  const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,
    f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,
    i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k+7)%7,m=Math.floor((a+11*h+22*l)/451),
    month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
  return new Date(Date.UTC(year,month-1,day));
}
function holidays(year){
  // Feriados nacionais federais. Pontos facultativos/localidades não são automaticamente folga.
  const fixed=[['01-01','Confraternização Universal'],['04-21','Tiradentes'],['05-01','Dia do Trabalho'],
    ['09-07','Independência do Brasil'],['10-12','Nossa Senhora Aparecida'],['11-02','Finados'],
    ['11-15','Proclamação da República'],['11-20','Dia da Consciência Negra'],['12-25','Natal']];
  const goodFriday=easterSunday(year);goodFriday.setUTCDate(goodFriday.getUTCDate()-2);
  fixed.push([goodFriday.toISOString().slice(5,10),'Paixão de Cristo']);
  return fixed.map(([day,title])=>({id:`holiday-${year}-${day}`,title,event_type:'holiday',
    starts_at:`${year}-${day}T00:00`,ends_at:`${year}-${day}T23:59`,description:'Feriado nacional',visibility:'everyone',holiday:true,participants:[]}));
}
function validate(payload){
  const title=typeof payload.title==='string'?payload.title.trim():'';
  const description=typeof payload.description==='string'?payload.description.trim():'';
  const type=payload.event_type||'meeting';
  const visibility=payload.visibility||'everyone';
  if(!title||title.length>160||description.length>2000)fail('Título ou descrição inválidos.');
  if(!['meeting','event','leave'].includes(type)||!['everyone','team','participants'].includes(visibility))fail('Tipo ou público inválido.');
  const datePattern=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
  // Date.parse pode aceitar datas impossíveis (ex.: 31/02) dependendo do runtime.
  const validLocalMinute=value=>{
    const parts=datePattern.exec(value||'');
    if(!parts)return false;
    const [,y,m,d,h,min]=parts.map(Number);
    const dt=new Date(Date.UTC(y,m-1,d,h,min));
    return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0,16)===value;
  };
  if(!validLocalMinute(payload.starts_at)||!validLocalMinute(payload.ends_at)||
    payload.starts_at>=payload.ends_at)fail('Informe datas e horários válidos para o evento.');
  if(payload.ends_at.slice(0,4)>String(new Date().getFullYear()+6))fail('Data muito distante.');
  const participants=payload.participants||[];
  if(!Array.isArray(participants)||participants.length>100||participants.some(x=>typeof x!=='string'||x.length>100))fail('Participantes inválidos.');
  if(visibility==='team'&&!payload.team_id)fail('Selecione uma equipe para este evento.');
  if(visibility==='participants'&&!participants.length)fail('Selecione os participantes do evento.');
  return {title,description,event_type:type,visibility,starts_at:payload.starts_at,ends_at:payload.ends_at,team_id:visibility==='team'?payload.team_id:null,participants:[...new Set(participants)]};
}
async function list(req,res){
  const month=String(req.query.month||'');
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))fail('Mês inválido. Use AAAA-MM.');
  const year=Number(month.slice(0,4));
  const editor=canEditCalendar(req.user);
  const currentStart=`${month}-01T00:00`;
  const nextMonth = new Date(Date.UTC(year,Number(month.slice(5,7)),1));
  const nextStart=`${nextMonth.toISOString().slice(0,7)}-01T00:00`;
  // Eventos que começam no mês anterior, mas atravessam o mês atual,
  // também precisam aparecer no calendário.
  const events=await db.prepare(`SELECT e.* FROM calendar_events e
    WHERE e.starts_at < ? AND e.ends_at >= ? AND (
      ?=1 OR e.visibility='everyone' OR e.created_by=? OR
      (e.visibility='participants' AND EXISTS(SELECT 1 FROM calendar_event_participants ep WHERE ep.event_id=e.id AND ep.user_id=?)) OR
      (e.visibility='team' AND EXISTS(SELECT 1 FROM team_members tm WHERE tm.team_id=e.team_id AND tm.user_id=?))
    ) ORDER BY e.starts_at`).all(nextStart,currentStart,editor?1:0,req.user.id,req.user.id,req.user.id);
  for(const event of events){
    if(editor)event.participants=(await db.prepare('SELECT user_id FROM calendar_event_participants WHERE event_id=?').all(event.id)).map(r=>r.user_id);
    else event.participants=[];
  }
  res.json({events:[...events,...holidays(year).filter(h=>h.starts_at.startsWith(month))].sort((a,b)=>a.starts_at.localeCompare(b.starts_at)),can_edit:editor});
}
async function upsert(req,res){
  if(!canEditCalendar(req.user))fail('Somente Admin Comercial e Admin Master podem gerenciar o calendário.',403);
  const payload=validate(req.body||{});
  const eventId=req.params.id || 'cal-'+randomUUID();
  const now=new Date().toISOString();
  await db.transaction(async tx=>{
    if(req.params.id && !await tx.prepare('SELECT id FROM calendar_events WHERE id=?').get(eventId))fail('Evento não encontrado.',404);
    if(payload.team_id && !await tx.prepare('SELECT id FROM teams WHERE id=? AND is_active=1').get(payload.team_id))fail('Equipe inválida.',400);
    if(payload.participants.length){
      const users=await tx.prepare(`SELECT id FROM users WHERE id IN (${payload.participants.map(()=>'?').join(',')}) AND is_active=1 AND admission_status='active' AND deleted_at IS NULL AND role!='guest'`).all(...payload.participants);
      if(users.length!==payload.participants.length)fail('Algum participante não está disponível.',400);
    }
    if(req.params.id){
      await tx.prepare(`UPDATE calendar_events SET title=?,description=?,event_type=?,starts_at=?,ends_at=?,visibility=?,team_id=?,updated_at=? WHERE id=?`)
        .run(payload.title,payload.description,payload.event_type,payload.starts_at,payload.ends_at,payload.visibility,payload.team_id,now,eventId);
      await tx.prepare('DELETE FROM calendar_event_participants WHERE event_id=?').run(eventId);
    }else{
      await tx.prepare(`INSERT INTO calendar_events(id,title,description,event_type,starts_at,ends_at,visibility,team_id,created_by,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
        .run(eventId,payload.title,payload.description,payload.event_type,payload.starts_at,payload.ends_at,payload.visibility,payload.team_id,req.user.id,now,now);
    }
    for(const u of payload.visibility==='participants'?payload.participants:[])
      await tx.prepare('INSERT INTO calendar_event_participants(event_id,user_id) VALUES(?,?)').run(eventId,u);
    await recordAudit(tx,{actorUserId:req.user.id,action:req.params.id?'calendar.event.update':'calendar.event.create',targetType:'calendar_event',targetId:eventId,outcome:'success',details:{event_type:payload.event_type,visibility:payload.visibility}});
  });
  const event=await db.prepare('SELECT * FROM calendar_events WHERE id=?').get(eventId);
  res.status(req.params.id?200:201).json({event});
}
async function remove(req,res){
  if(!canEditCalendar(req.user))fail('Sem autorização para excluir eventos.',403);
  await db.transaction(async tx=>{
    const row=await tx.prepare('SELECT id FROM calendar_events WHERE id=?').get(req.params.id);
    if(!row)fail('Evento não encontrado.',404);
    await tx.prepare('DELETE FROM calendar_events WHERE id=?').run(row.id);
    await recordAudit(tx,{actorUserId:req.user.id,action:'calendar.event.delete',targetType:'calendar_event',targetId:row.id,outcome:'success'});
  });
  res.json({message:'Evento removido.'});
}
module.exports={list,upsert,remove,canEditCalendar,holidays};
