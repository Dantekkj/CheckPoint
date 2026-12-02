import {useEffect,useState} from 'react';
import {ChevronLeft,ChevronRight,CalendarDays,Plus,Clock3,Users,CalendarCheck,Trash2,MapPin} from 'lucide-react';
import {api,dateLabel,todayLocal} from '../lib/api';
import {useData} from '../lib/hooks';
import {Badge,Button,Empty,ErrorState,Modal,PageHeader,Skeleton,useToast} from '../components/ui';
import {TaskDetails} from './Tasks';
import AiDraftBox from '../components/AiDraftBox';

type EventItem={id:string;title:string;description?:string;starts_at:string;ends_at:string;event_type:'meeting'|'event'|'leave'|'holiday';visibility:string;team_id?:string;participants?:string[];holiday?:boolean};
const pad=(n:number)=>String(n).padStart(2,'0');
const isoLocal=(d:Date)=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
// Mostra um evento em todos os dias que ele ocupa, inclusive atravessando meses.
const eventOccursOn=(event:{starts_at:string;ends_at:string},date:string)=>{
  const next=new Date(`${date}T12:00`);
  next.setDate(next.getDate()+1);
  return event.starts_at<`${isoLocal(next)}T00:00` && event.ends_at>`${date}T00:00`;
};
const types:Record<string,string>={meeting:'Reunião',event:'Evento',leave:'Folga',holiday:'Feriado nacional'};
export default function Calendar({user,refreshKey}:{user:any;refreshKey:number}){
  const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [day,setDay]=useState(todayLocal());const [selectedTask,setSelectedTask]=useState<string|null>(null);
  const [events,setEvents]=useState<EventItem[]>([]),[eventError,setEventError]=useState(''),[busy,setBusy]=useState(false),[canEdit,setCanEdit]=useState(false);
  const [editing,setEditing]=useState<EventItem|null>(null),[creating,setCreating]=useState(false),[confirmDelete,setConfirmDelete]=useState(false);
  const [teams,setTeams]=useState<any[]>([]),[people,setPeople]=useState<any[]>([]);
  const [form,setForm]=useState({title:'',description:'',event_type:'meeting',starts_at:'',ends_at:'',visibility:'everyone',team_id:'',participants:[] as string[]});
  const toast=useToast();const {data:tasks,error,reload}=useData(()=>api.get<any[]>('/tasks'),[refreshKey]);
  const key=`${month.getFullYear()}-${pad(month.getMonth()+1)}`;
  async function loadEvents(){
    try{const result=await api.get<{events:EventItem[];can_edit:boolean}>(`/calendar/events?month=${key}`);setEvents(result.events);setCanEdit(result.can_edit);setEventError('');}
    catch(e:any){setEventError(e.message||'Não foi possível carregar os eventos.');}
  }
  useEffect(()=>{void loadEvents();},[key,refreshKey]);
  useEffect(()=>{if(canEdit){api.get('/users').then(u=>setPeople(Array.isArray(u)?u:u.users||[])).catch(()=>{});api.get('/users/available-teams').then(r=>setTeams(r.teams||[])).catch(()=>{});}},[canEdit]);
  const shift=(n:number)=>{setMonth(d=>{const value=new Date(d.getFullYear(),d.getMonth()+n,1);setDay(isoLocal(value));return value;});};
  const offset=(month.getDay()+6)%7,count=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
  const days=Array.from({length:Math.ceil((offset+count)/7)*7},(_,i)=>{
    const d=new Date(month.getFullYear(),month.getMonth(),i-offset+1);return {day:d.getDate(),current:d.getMonth()===month.getMonth(),key:isoLocal(d)};
  });
  const selectedEvents=events.filter(e=>eventOccursOn(e,day));
  const selectedTasks=(tasks||[]).filter(t=>t.due_date?.slice(0,10)===day);
  function openNew(date=day){setEditing(null);setForm({title:'',description:'',event_type:'meeting',starts_at:`${date}T09:00`,ends_at:`${date}T10:00`,visibility:'everyone',team_id:'',participants:[]});setCreating(true);}
  function openEdit(e:EventItem){if(e.holiday||!canEdit)return;setEditing(e);setForm({title:e.title,description:e.description||'',event_type:e.event_type,starts_at:e.starts_at.slice(0,16),ends_at:e.ends_at.slice(0,16),visibility:e.visibility,team_id:e.team_id||'',participants:e.participants||[]});setCreating(true);}
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);try{
    const payload={...form,participants:form.visibility==='participants'?form.participants:[],team_id:form.visibility==='team'?form.team_id:null};
    if(editing)await api.patch(`/calendar/events/${editing.id}`,payload);else await api.post('/calendar/events',payload);
    setCreating(false);setEditing(null);await loadEvents();toast(editing?'Evento atualizado.':'Evento agendado.','success');
  }catch(err:any){setEventError(err.message||'Não foi possível salvar o evento.');}finally{setBusy(false);}}
  async function removeEvent(){if(!editing)return;setBusy(true);try{await api.delete(`/calendar/events/${editing.id}`);setConfirmDelete(false);setCreating(false);setEditing(null);await loadEvents();toast('Evento removido.','success');}catch(err:any){setEventError(err.message);}finally{setBusy(false);}}
  return <><PageHeader eyebrow="AGENDA DA EQUIPE" title="Calendário COSMOS" description="Reuniões, eventos, feriados nacionais e prazos no mesmo horizonte." actions={canEdit&&<Button variant="primary" onClick={()=>openNew()}><Plus size={17}/> Agendar evento</Button>}/>
    <section className="card calendar-card cosmos-calendar"><div className="section-heading calendar-toolbar">
      <div><span className="eyebrow">PLANEJAMENTO</span><h2 className="capitalize">{month.toLocaleDateString('pt-BR',{month:'long',year:'numeric'})}</h2></div>
      <div className="row wrap"><Button onClick={()=>{const now=new Date();setMonth(new Date(now.getFullYear(),now.getMonth(),1));setDay(isoLocal(now));}}>Hoje</Button>
        <select className="select calendar-month-select" aria-label="Selecionar mês" value={month.getMonth()} onChange={e=>{const m=new Date(month.getFullYear(),Number(e.target.value),1);setMonth(m);setDay(isoLocal(m));}}>{Array.from({length:12},(_,i)=><option key={i} value={i}>{new Date(2026,i,1).toLocaleDateString('pt-BR',{month:'long'})}</option>)}</select>
        <select className="select calendar-year-select" aria-label="Selecionar ano" value={month.getFullYear()} onChange={e=>{const m=new Date(Number(e.target.value),month.getMonth(),1);setMonth(m);setDay(isoLocal(m));}}>{Array.from({length:11},(_,i)=>new Date().getFullYear()-5+i).map(y=><option key={y} value={y}>{y}</option>)}</select>
        <button className="icon-button" aria-label="Mês anterior" onClick={()=>shift(-1)}><ChevronLeft size={20}/></button><button className="icon-button" aria-label="Próximo mês" onClick={()=>shift(1)}><ChevronRight size={20}/></button>
      </div>
    </div>
    {(error||eventError)&&<ErrorState message={error||eventError} retry={()=>{reload();void loadEvents();}}/>}
    {!tasks?<Skeleton rows={5}/>:<><div key={key} className="calendar-grid cosmos-calendar-grid" role="grid" aria-label="Calendário de atividades e eventos">{['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=><div className="calendar-weekday" role="columnheader" key={d}>{d}</div>)}
    {days.map(d=>{const dateEvents=events.filter(e=>eventOccursOn(e,d.key));const dateTasks=tasks.filter(t=>t.due_date?.slice(0,10)===d.key);
      return <div className={`calendar-day ${!d.current?'outside':''} ${d.key===todayLocal()?'today':''} ${d.key===day?'selected-day':''}`} key={d.key} role="gridcell">
        <button className="calendar-date-button" aria-label={`Ver agenda de ${dateLabel(d.key)}`} aria-pressed={day===d.key} onClick={()=>{setDay(d.key);if(!d.current){const value=new Date(d.key+'T12:00');setMonth(new Date(value.getFullYear(),value.getMonth(),1));}}}>{d.day}</button>
        {dateEvents.slice(0,2).map(event=><button key={event.id} className={`calendar-task calendar-event calendar-event-${event.event_type}`} title={event.title} onClick={()=>{setDay(d.key);if(canEdit)openEdit(event);}}>{event.title}</button>)}
        {dateTasks.slice(0,2).map(t=><button key={t.id} className={`calendar-task status-${t.status}`} onClick={()=>setSelectedTask(t.id)} title={t.title}>{t.title}</button>)}
        {dateEvents.length+dateTasks.length>4&&<span className="calendar-more">+{dateEvents.length+dateTasks.length-4}</span>}
      </div>})}</div>
      <div className="calendar-agenda calendar-agenda-enhanced"><div className="row between wrap"><div><span className="eyebrow">DIA SELECIONADO</span><h3>{dateLabel(day,{weekday:'long',day:'numeric',month:'long'})}</h3></div>{canEdit&&<Button variant="secondary" onClick={()=>openNew(day)}><Plus size={16}/> Agendar neste dia</Button>}</div>
      <div className="calendar-agenda-items">{selectedEvents.map(e=><button key={e.id} className={`calendar-agenda-item agenda-${e.event_type}`} onClick={()=>openEdit(e)}><span className="calendar-agenda-icon">{e.holiday?<CalendarDays size={18}/>:<CalendarCheck size={18}/>}</span><span><strong>{e.title}</strong><small>{types[e.event_type]}{e.holiday?'':` · ${e.starts_at.slice(11,16)}–${e.ends_at.slice(11,16)}`}</small></span></button>)}
      {selectedTasks.map(t=><button key={t.id} className="calendar-agenda-item" onClick={()=>setSelectedTask(t.id)}><Clock3 size={18}/><span><strong>{t.title}</strong><small>Prazo da tarefa · {t.assignee_name||'Equipe'}</small></span><Badge status={t.status}/></button>)}
      {!selectedEvents.length&&!selectedTasks.length&&<Empty icon={<CalendarDays size={25}/>} title="Agenda livre" description="Nenhum evento ou entrega marcada para este dia."/>}</div>
      </div></>}
    </section>
    {creating&&<Modal title={editing?'Editar evento':'Novo evento'} onClose={()=>{setCreating(false);setEventError('');}}><form className="stack" onSubmit={submit}>
      {!editing&&<AiDraftBox kind="calendar" onDraft={draft=>setForm(v=>({...v,
        title:draft.title||v.title,description:draft.description||'',
        event_type:draft.event_type||v.event_type,
        starts_at:draft.starts_at||v.starts_at,ends_at:draft.ends_at||v.ends_at,
      }))}/>}
      <p className="muted small">Eventos são gerenciados pelo Admin Comercial e Admin Master. Feriados nacionais aparecem automaticamente.</p>
      <label className="field"><span>Título</span><input className="input" required maxLength={160} value={form.title} onChange={e=>setForm(v=>({...v,title:e.target.value}))}/></label>
      <label className="field"><span>Descrição (opcional)</span><textarea className="textarea" maxLength={2000} value={form.description} onChange={e=>setForm(v=>({...v,description:e.target.value}))}/></label>
      <div className="grid-2"><label className="field"><span>Tipo</span><select className="select" value={form.event_type} onChange={e=>setForm(v=>({...v,event_type:e.target.value}))}><option value="meeting">Reunião</option><option value="event">Evento</option><option value="leave">Folga ou ausência</option></select></label>
      <label className="field"><span>Público</span><select className="select" value={form.visibility} onChange={e=>setForm(v=>({...v,visibility:e.target.value}))}><option value="everyone">Todos</option><option value="team">Equipe específica</option><option value="participants">Participantes convidados</option></select></label></div>
      <div className="grid-2"><label className="field"><span>Início</span><input className="input" required type="datetime-local" value={form.starts_at} onChange={e=>setForm(v=>({...v,starts_at:e.target.value}))}/></label><label className="field"><span>Fim</span><input className="input" required type="datetime-local" value={form.ends_at} onChange={e=>setForm(v=>({...v,ends_at:e.target.value}))}/></label></div>
      {form.visibility==='team'&&<label className="field"><span>Equipe</span><select className="select" value={form.team_id} onChange={e=>setForm(v=>({...v,team_id:e.target.value}))}><option value="">Selecione a equipe</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
      {form.visibility==='participants'&&<label className="field"><span>Convidados (Ctrl para selecionar vários)</span><select className="select" multiple size={Math.min(6,Math.max(3,people.length))} value={form.participants} onChange={e=>setForm(v=>({...v,participants:Array.from(e.target.selectedOptions,el=>el.value)}))}>{people.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>}
      {eventError&&<p className="error-text" role="alert">{eventError}</p>}
      <div className="modal-actions">{editing&&<Button type="button" variant="danger" onClick={()=>setConfirmDelete(true)}><Trash2 size={15}/> Excluir</Button>}<Button type="button" onClick={()=>setCreating(false)}>Cancelar</Button><Button variant="primary" type="submit" disabled={busy}>{busy?'Salvando…':'Salvar evento'}</Button></div>
    </form></Modal>}
    {confirmDelete&&<Modal title="Excluir este evento?" onClose={()=>setConfirmDelete(false)}><p className="muted">Esta operação não exclui tarefas nem outros eventos.</p><div className="modal-actions"><Button onClick={()=>setConfirmDelete(false)}>Cancelar</Button><Button variant="danger" disabled={busy} onClick={removeEvent}>Sim, excluir evento</Button></div></Modal>}
    {selectedTask&&<TaskDetails id={selectedTask} user={user} onClose={()=>setSelectedTask(null)} onChange={reload}/>}
  </>;
}
