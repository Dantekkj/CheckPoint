import {useEffect,useState} from 'react';
import {Plus,Search,LayoutGrid,Columns3,ArrowUpRight,CalendarDays,Check,CheckCheck,RotateCcw,Send,Pencil,Trash2,Clock3,Mic,SlidersHorizontal,UserRound,ChevronDown,FileText,Headphones,MessageSquare} from 'lucide-react';
import {api,navigate,dateLabel,statusLabels,todayLocal} from '../lib/api';
import {useData} from '../lib/hooks';
import {Avatar,Badge,Button,Empty,ErrorState,Field,Modal,PageHeader,Skeleton,useToast} from '../components/ui';
import {isManager} from '../lib/authorization';
import AiDraftBox, {type VoiceBriefing} from '../components/AiDraftBox';
import './tasks.css';

const states=['pending','executor_done','final_review','returned','approved'];
const progressLabel:Record<string,string>={pending:'Aguardando execução',executor_done:'Aguardando validação',final_review:'Aprovação final',returned:'Ajustes solicitados',approved:'Concluída'};
function dueLabel(task:any){return !task.due_date?'Sem prazo':task.status!=='approved'&&task.due_date<todayLocal()?`Atrasada · ${dateLabel(task.due_date)}`:`Até ${dateLabel(task.due_date)}`;}

export default function Tasks({user,refreshKey}:{user:any;refreshKey:number}){
  const [version,setVersion]=useState(0);
  const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[priority,setPriority]=useState(''),[assignee,setAssignee]=useState(''),[sort,setSort]=useState('due_date');
  const [view,setView]=useState<'cards'|'kanban'>('cards'),[selected,setSelected]=useState<string|null>(null),[editing,setEditing]=useState<any>(null);
  const [filtersOpen,setFiltersOpen]=useState(false);
  const {data,error,loading,reload}=useData(()=>Promise.all([api.get<any[]>('/tasks'),api.get<any[]>('/users')]),[refreshKey,version]);
  useEffect(()=>{
    const parse=()=>{const p=new URLSearchParams(location.hash.split('?')[1]);setSelected(p.get('id'));if(p.get('new')==='1'&&user.role!=='guest')setEditing({});};
    parse();addEventListener('hashchange',parse);return()=>removeEventListener('hashchange',parse);
  },[user.role]);
  const refresh=()=>setVersion(v=>v+1);
  const all=data?.[0]||[];
  const filtersActive=!!(query||status||priority||assignee);
  const clearFilters=()=>{setQuery('');setStatus('');setPriority('');setAssignee('');};
  const tasks=all.filter(t=>(!status||t.status===status)&&(!priority||t.priority===priority)&&(!assignee||t.assignee_id===assignee)&&`${t.title} ${t.description||''}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>sort==='priority'?['critical','high','medium','low'].indexOf(a.priority)-['critical','high','medium','low'].indexOf(b.priority):sort==='status'?states.indexOf(a.status)-states.indexOf(b.status):(a.due_date||'9999').localeCompare(b.due_date||'9999'));

  return <div className="cosmos-tasks">
    <PageHeader eyebrow="ACOMPANHAMENTO DE ENTREGAS" title="Tarefas da equipe" description="Entenda o pedido, ouça as instruções e acompanhe cada aprovação num só lugar." actions={user.role!=='guest'&&<Button variant="primary" onClick={()=>setEditing({})}><Plus size={17}/>Nova tarefa</Button>}/>
    <div className="cosmos-task-overview" aria-label="Filtrar tarefas por etapa">
      {states.map(s=><button key={s} className={`cosmos-task-stat ${status===s?'is-active':''}`} aria-pressed={status===s} onClick={()=>setStatus(status===s?'':s)}>
        <span className={`cosmos-task-stat-dot is-${s}`}/><span className="cosmos-task-stat-text">{statusLabels[s]}</span>
        <strong>{all.filter(t=>t.status===s).length}</strong>
      </button>)}
    </div>
    <div className="cosmos-task-controls card">
      <div className="cosmos-task-controls-main">
        <label className="cosmos-task-search"><Search size={18}/><input className="input" placeholder="Buscar tarefa pelo título ou descrição" aria-label="Buscar tarefas" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <button className={`cosmos-task-filter-toggle ${filtersOpen?'is-active':''}`} aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(v=>!v)}><SlidersHorizontal size={16}/>Filtros {priority||assignee?'•':''}<ChevronDown size={15}/></button>
        <div className="cosmos-task-view" role="group" aria-label="Visualização das tarefas"><button aria-label="Visualização em cartões" aria-pressed={view==='cards'} onClick={()=>setView('cards')}><LayoutGrid size={18}/></button><button aria-label="Visualização em colunas" aria-pressed={view==='kanban'} onClick={()=>setView('kanban')}><Columns3 size={18}/></button></div>
      </div>
      {filtersOpen&&<div className="cosmos-task-extra-filters"><label>Prioridade<select className="select" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">Todas</option>{['critical','high','medium','low'].map(p=><option key={p} value={p}>{statusLabels[p]}</option>)}</select></label><label>Executor<select className="select" value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Todos</option>{data?.[1]?.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label><label>Ordenar por<select className="select" value={sort} onChange={e=>setSort(e.target.value)}><option value="due_date">Prazo mais próximo</option><option value="priority">Maior prioridade</option><option value="status">Etapa do fluxo</option></select></label></div>}
    </div>
    <div className="cosmos-task-result-heading"><div><strong>{tasks.length} {tasks.length===1?'tarefa':'tarefas'}</strong><span className="muted">{status?` · ${statusLabels[status]}`:' · Visão geral'}</span></div>{filtersActive&&<button onClick={clearFilters}>Limpar filtros</button>}</div>
    {error?<ErrorState message={error} retry={reload}/>:loading&&!data?<Skeleton rows={5}/>:tasks.length?view==='cards'?<section className="cosmos-task-cards" aria-label="Lista de tarefas">
      {tasks.map(t=><TaskCard key={t.id} task={t} onOpen={()=>setSelected(t.id)}/>)}</section>:<div className="cosmos-task-kanban">{states.map(s=><section className="cosmos-task-column" key={s}><header><Badge status={s}/><span>{tasks.filter(t=>t.status===s).length}</span></header>{tasks.filter(t=>t.status===s).map(t=><TaskCard key={t.id} task={t} onOpen={()=>setSelected(t.id)}/>)}{!tasks.some(t=>t.status===s)&&<div className="cosmos-task-column-empty">Nenhuma tarefa nesta etapa</div>}</section>)}</div>:<section className="card"><Empty title="Nenhuma tarefa encontrada" description="Experimente limpar os filtros ou criar uma nova tarefa." action={filtersActive?<Button onClick={clearFilters}>Limpar filtros</Button>:undefined}/></section>}
    {selected&&<TaskDetails id={selected} user={user} refreshKey={refreshKey+version} onClose={()=>{setSelected(null);if(location.hash.includes('?id='))navigate('tasks');}} onChange={refresh} onEdit={t=>{setSelected(null);setEditing(t);}}/>}
    {editing&&<TaskEditor task={editing} user={user} users={data?.[1]||[]} onClose={()=>{setEditing(null);if(location.hash.includes('?new='))navigate('tasks');}} onSave={()=>{setEditing(null);refresh();navigate('tasks');}}/>}
  </div>;
}

function TaskCard({task:t,onOpen}:{task:any;onOpen:()=>void}){
  const overdue=t.due_date&&t.due_date<todayLocal()&&t.status!=='approved';
  return <button type="button" className={`cosmos-task-card card ${overdue?'is-overdue':''}`} onClick={onOpen} aria-label={`Abrir tarefa: ${t.title}`}>
    <div className="cosmos-task-card-top"><Badge status={t.status}/><Badge status={t.priority}/></div>
    <h3>{t.title}</h3>
    <p className="cosmos-task-excerpt">{t.description?.trim()||'Nenhuma descrição informada. Abra a tarefa para incluir as orientações.'}</p>
    <div className="cosmos-task-card-tags">{Number(t.voice_briefing_count)>0&&<span className="cosmos-task-audio-pill"><Headphones size={14}/>{Number(t.voice_briefing_count)} {Number(t.voice_briefing_count)===1?'áudio':'áudios'} com transcrição</span>}{t.is_personal&&<span className="cosmos-task-personal-pill"><UserRound size={13}/>Pessoal</span>}</div>
    <div className="cosmos-task-progress"><span>{progressLabel[t.status]||statusLabels[t.status]}</span><Checkins task={t}/></div>
    <div className="cosmos-task-card-bottom"><span className="cosmos-task-assignee"><Avatar name={t.assignee_name} small/><span><small>Responsável</small><strong>{t.assignee_name||'Não definido'}</strong></span></span><span className={`cosmos-task-due ${overdue?'overdue':''}`}><CalendarDays size={15}/>{dueLabel(t)}</span><ArrowUpRight size={17} className="cosmos-task-open-icon"/></div>
  </button>;
}
export function Checkins({task}:{task:any}){if(task.is_personal)return <span className="checkins" aria-label={task.status==='approved'?'Tarefa pessoal concluída':'Tarefa pessoal pendente'}><span className={task.status==='approved'?'done':''}><Check size={12}/> {task.status==='approved'?'OK':'1'}</span></span>;return <span className="checkins" aria-label={`Primeiro check-in ${task.executor_checkin_at?'realizado':'pendente'}, segundo ${task.status==='approved'?'aprovado':task.status==='returned'?'devolvido':'pendente'}`}><span className={task.executor_checkin_at?'done':''}><Check size={12}/> 1</span><i/><span className={task.status==='approved'?'done':task.status==='returned'?'returned':''}>{task.status==='returned'?<RotateCcw size={11}/>:<Check size={12}/>} 2</span></span>;}
export function TaskDetails({id,user,refreshKey=0,onClose,onChange,onEdit}:{id:string;user:any;refreshKey?:number;onClose:()=>void;onChange?:()=>void;onEdit?:(task:any)=>void}){
  const {data:t,error,loading,reload}=useData(()=>api.get(`/tasks/${encodeURIComponent(id)}`),[id,refreshKey]);
  const [note,setNote]=useState(''),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false);
  const toast=useToast();
  const action=async(path:string,body?:any,method='post')=>{
    setBusy(true);
    try{
      if(method==='delete'){await api.delete(path);onClose();onChange?.();}
      else{await api.post(path,body);setNote('');reload();onChange?.();toast('Tarefa atualizada.','success');}
    }catch(e:any){toast(e.message||'Não foi possível concluir a ação.','error');}
    finally{setBusy(false);}
  };
  async function sendAttachment(){if(!file)return;setBusy(true);try{
    const body=new FormData();body.append('file',file);body.append('note',note);
    await api.post(`/tasks/${id}/attachments`,body);setFile(null);setNote('');toast('Arquivo anexado ao histórico.','success');reload();onChange?.();
  }catch(e:any){toast(e.message,'error');}finally{setBusy(false);}}
  const voice=t?.comments?.filter((c:any)=>c.type==='voice_briefing')||[];
  const history=t?.comments?.filter((c:any)=>c.type!=='voice_briefing')||[];
  return <Modal title={t?.title||'Detalhes da tarefa'} onClose={onClose} wide>
    {error?<ErrorState message={error} retry={reload}/>:!t?<Skeleton/>:<div className="cosmos-task-detail">
      <div className="cosmos-task-detail-heading"><div className="row wrap"><Badge status={t.status}/><Badge status={t.priority}/></div>{(isManager(user)||(t.is_personal&&t.assignee_id===user.id))&&<div className="row wrap">{['pending','returned'].includes(t.status)&&onEdit&&<Button type="button" variant="ghost" onClick={()=>onEdit(t)}><Pencil size={15}/>Editar</Button>}<Button type="button" variant="ghost" onClick={()=>setConfirm(true)}><Trash2 size={15}/>Excluir</Button></div>}</div>
      <section className="cosmos-task-detail-section cosmos-task-description"><h3><FileText size={18}/> O que precisa ser feito</h3><div className="cosmos-task-description-content">{t.description?.trim()||'Ainda não foi registrada uma descrição para esta tarefa.'}</div></section>
      <section className="cosmos-task-detail-section cosmos-task-voice-section" aria-label="Instruções de voz"><div className="cosmos-task-section-heading"><h3><Headphones size={18}/> Áudios e instruções originais</h3><span>{voice.length} {voice.length===1?'gravação':'gravações'}</span></div>
        {voice.length?voice.map((c:any,i:number)=><article key={c.id} className="cosmos-task-voice-entry"><div className="cosmos-task-voice-info"><span className="cosmos-task-voice-icon"><Mic size={18}/></span><div><strong>Instrução de voz {i+1}</strong><small>Enviada por {c.author_name} · {dateLabel(c.created_at,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</small></div></div>
          {c.attachments?.filter((a:any)=>String(a.file_type).startsWith('audio/')).map((a:any)=><div key={a.id} className="cosmos-task-player"><audio controls preload="metadata" aria-label={`Reproduzir instrução ${i+1}`} src={`/api/tasks/${encodeURIComponent(id)}/attachments/${encodeURIComponent(a.id)}`}>Seu navegador não consegue reproduzir este formato.</audio><a className="cosmos-task-audio-download" href={`/api/tasks/${encodeURIComponent(id)}/attachments/${encodeURIComponent(a.id)}`} target="_blank" rel="noopener noreferrer">Abrir áudio</a></div>)}
          <div className="cosmos-task-transcription"><strong>Transcrição completa</strong><p>{c.content||'Não há transcrição disponível para esta gravação.'}</p></div></article>):<p className="cosmos-task-no-audio">Esta tarefa não recebeu uma gravação. A descrição acima contém as orientações disponíveis.</p>}
      </section>
      <section className="cosmos-task-detail-section"><h3><UserRound size={18}/> Responsáveis e prazo</h3><div className="cosmos-task-info-grid"><div><small>Responsável pela execução</small><span><Avatar name={t.assignee_name} small/>{t.assignee_name}</span></div><div><small>{t.is_personal?'Tipo de tarefa':'Quem valida'}</small><span>{t.is_personal?'Pessoal · sem validador':<><Avatar name={t.validator_name} small/>{t.validator_name}</>}</span></div>{t.final_validator_id&&<div><small>Aprovação final</small><span>{t.final_validator_name||'Responsável designado'}</span></div>}<div><small>Data limite</small><span className={t.due_date&&t.due_date<todayLocal()&&t.status!=='approved'?'overdue':''}><CalendarDays size={16}/>{dateLabel(t.due_date)}</span></div>{t.return_count>0&&<div><small>Devoluções</small><span>{t.return_count}</span></div>}</div></section>
      <section className="cosmos-task-detail-section"><h3><CheckCheck size={18}/> Andamento da entrega</h3><div className="checkin-track"><div className={t.executor_checkin_at?'complete':''}><span>01</span><div><strong>Execução</strong><small>{t.executor_checkin_at?'Primeiro check-in realizado':'Aguardando primeiro check-in'}</small></div><Check size={18}/></div>{!t.is_personal&&<><i/><div className={t.status==='approved'?'complete':''}><span>02</span><div><strong>Validação</strong><small>{t.status==='approved'?'Entrega aprovada':t.status==='returned'?'Ajustes solicitados':t.status==='final_review'?'Aguardando aprovação final':'Aguardando segundo check-in'}</small></div><CheckCheck size={18}/></div></>}</div>{t.status==='returned'&&<div className="callout warning"><RotateCcw size={19}/><div><strong>Ajustes solicitados</strong><p>{t.validator_checkin_note||'Consulte o histórico para os detalhes da devolução.'}</p></div></div>}</section>
      <section className="cosmos-task-detail-section cosmos-task-actions"><h3><MessageSquare size={18}/> Atualizar esta tarefa</h3><form onSubmit={e=>{e.preventDefault();void action(`/tasks/${id}/comments`,{content:note});}} className="stack"><Field label="Comentário ou detalhes da entrega"><textarea className="textarea" rows={3} maxLength={5000} value={note} onChange={e=>setNote(e.target.value)} placeholder="Descreva o que você fez, dúvidas ou ajustes necessários…"/></Field><label className="field"><span>Anexar documento ou ZIP (até 20 MB)</span><input type="file" className="input" accept=".pdf,.png,.jpg,.jpeg,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip" onChange={e=>setFile(e.target.files?.[0]||null)}/></label><div className="row wrap"><Button type="submit" disabled={busy||!note.trim()}><Send size={15}/>Enviar comentário</Button>{file&&<Button type="button" disabled={busy} onClick={()=>void sendAttachment()}>Anexar arquivo</Button>}{['pending','returned'].includes(t.status)&&(t.assignee_id===user.id||isManager(user))&&<Button type="button" variant="primary" disabled={busy} onClick={()=>void action(`/tasks/${id}/executor-checkin`,{note})}><Check size={17}/>{t.is_personal?'Concluir tarefa pessoal':t.status==='returned'?'Reenviar para validação':'Concluir execução'}</Button>}{!t.is_personal&&t.status==='executor_done'&&(t.validator_id===user.id||isManager(user))&&<><Button type="button" variant="primary" disabled={busy} onClick={()=>void action(`/tasks/${id}/validator-checkin`,{note,decision:'approved'})}><CheckCheck size={17}/>Aprovar entrega</Button><Button type="button" variant="danger" disabled={busy||!note.trim()} onClick={()=>void action(`/tasks/${id}/validator-checkin`,{note,decision:'returned'})}><RotateCcw size={16}/>Devolver</Button></>}{!t.is_personal&&t.status==='final_review'&&t.final_validator_id===user.id&&<><Button type="button" variant="primary" disabled={busy} onClick={()=>void action(`/tasks/${id}/final-checkin`,{note,decision:'approved'})}><CheckCheck size={17}/>Aprovação final</Button><Button type="button" variant="danger" disabled={busy||!note.trim()} onClick={()=>void action(`/tasks/${id}/final-checkin`,{note,decision:'returned'})}><RotateCcw size={16}/>Devolver na revisão final</Button></>}</div><small className="muted">Para devolver, escreva o motivo no campo acima. Nas outras ações, o comentário é opcional.</small></form></section>
      <details className="cosmos-task-history"><summary><Clock3 size={18}/>Histórico e anexos <span>{history.length} {history.length===1?'registro':'registros'}</span><ChevronDown size={17}/></summary><div className="history-list">{history.length?history.map((c:any)=><div key={c.id} className="history-item"><Avatar name={c.author_name} small/><div><div className="row wrap"><strong>{c.author_name}</strong><span className="muted small">{dateLabel(c.created_at,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</span></div><span className="history-action">{({checkin_exec:'Primeiro check-in',checkin_val_ok:'Entrega aprovada',checkin_val_return:'Entrega devolvida',checkin_val_pending_final:'Aguardando aprovação final',checkin_final_ok:'Aprovação final',checkin_final_return:'Devolvida na revisão final',comment:'Comentário',created:'Tarefa criada',updated:'Tarefa atualizada'} as any)[c.type]||c.type}</span><p>{c.content}</p>{c.attachments?.length>0&&<div className="task-attachments">{c.attachments.map((f:any)=><a key={f.id} href={`/api/tasks/${encodeURIComponent(id)}/attachments/${encodeURIComponent(f.id)}`} target="_blank" rel="noopener noreferrer">📎 {f.file_name} <small>({Math.round(f.file_size/1024)} KB)</small></a>)}</div>}</div></div>):<p className="muted">Nenhuma ação registrada.</p>}</div></details>
      {loading&&<span className="sr-only">Atualizando tarefa</span>}
    </div>}
    {confirm&&<Modal title="Excluir esta tarefa?" onClose={()=>setConfirm(false)}><p>A tarefa e seus comentários serão excluídos. Documentos e solicitações vinculados serão preservados.</p><div className="modal-actions"><Button onClick={()=>setConfirm(false)}>Cancelar</Button><Button variant="danger" disabled={busy} onClick={()=>void action(`/tasks/${id}`,undefined,'delete')}>Confirmar exclusão</Button></div></Modal>}
  </Modal>;
}
function TaskEditor({task,user,users,onClose,onSave}:{task:any;user:any;users:any[];onClose:()=>void;onSave:()=>void}){
  const edit=!!task.id,manager=isManager(user);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [personal,setPersonal]=useState(edit?!!task.is_personal:!manager);
  const [title,setTitle]=useState(task.title||''),[description,setDescription]=useState(task.description||'');
  const [priority,setPriority]=useState(task.priority||'medium'),[dueDate,setDueDate]=useState(task.due_date?.slice(0,10)||'');
  const [assignee,setAssignee]=useState(task.assignee_id||''),[validator,setValidator]=useState(task.validator_id||'');
  const [voice,setVoice]=useState<VoiceBriefing|null>(null);
  const toast=useToast();
  async function submit(e:React.FormEvent){
    e.preventDefault();setBusy(true);setError('');
    try{
      const assigneeId=personal?user.id:assignee;
      const validatorId=personal?user.id:validator;
      if(!personal&&assigneeId===validatorId)throw new Error('Para uma tarefa delegada, selecione pessoas diferentes. Para si mesmo, escolha Tarefa pessoal.');
      const payload={title,description,priority,due_date:dueDate||null,assignee_id:assigneeId,validator_id:validatorId};
      if(voice){
        const body=new FormData();
        for(const [key,value] of Object.entries(payload))body.append(key,value??'');
        body.append('audio',voice.audio);body.append('voice_transcript',voice.transcript);
        if(edit)await api.patch(`/tasks/${task.id}`,body);else await api.post('/tasks',body);
      }else if(edit)await api.patch(`/tasks/${task.id}`,payload);else await api.post('/tasks',payload);
      toast(edit?'Tarefa atualizada.':personal?'Tarefa pessoal criada.':'Tarefa delegada criada.','success');onSave();
    }catch(err:any){setError(err.message||'Falha ao salvar a tarefa.');}finally{setBusy(false);}
  }
  return <Modal title={edit?'Editar tarefa':'Uma nova missão'} onClose={onClose} wide>
    <form className="stack" onSubmit={submit}>
      <AiDraftBox kind="task" onDraft={(draft,briefing)=>{
        setTitle(draft.title||'');setDescription(draft.description||'');
        if(draft.priority)setPriority(draft.priority);
        if(draft.due_date)setDueDate(draft.due_date);
        setVoice(briefing||null);
      }}/>
      {voice&&<div className="callout cosmos-task-voice-notice"><Mic size={18}/><div><strong>Áudio e transcrição serão incluídos na tarefa</strong>
        <p className="muted small">Quem puder abrir esta tarefa poderá ouvir a gravação e ler as instruções originais.</p>
        <textarea className="textarea" rows={3} maxLength={12000} aria-label="Revisar transcrição da gravação" value={voice.transcript} onChange={e=>setVoice(prev=>prev?{...prev,transcript:e.target.value}:null)}/>
        <Button type="button" variant="ghost" onClick={()=>setVoice(null)}>Remover gravação</Button>
      </div></div>}
      <div className="row wrap" role="group" aria-label="Tipo de tarefa">
        <Button type="button" variant={personal?'primary':'secondary'} disabled={edit} onClick={()=>setPersonal(true)}>Pessoal · só eu</Button>
        {manager&&<Button type="button" disabled={edit} variant={!personal?'primary':'secondary'} onClick={()=>setPersonal(false)}>Delegada · dupla validação</Button>}
      </div>
      <Field label="Título da tarefa"><input className="input" value={title} onChange={e=>setTitle(e.target.value)} placeholder="O que vamos realizar?" required maxLength={180} autoFocus/></Field>
      <Field label="Descrição (opcional)"><textarea className="textarea" value={description} onChange={e=>setDescription(e.target.value)} placeholder="Contexto, critérios de entrega e informações importantes..." maxLength={10000} rows={4}/></Field>
      {!personal&&<div className="grid-2">
        <Field label="Executor"><select className="select" required value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="" disabled>Quem vai executar?</option>{users.filter(u=>u.role!=='guest').map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Validador"><select className="select" required value={validator} onChange={e=>setValidator(e.target.value)}><option value="" disabled>Quem vai validar?</option>{users.filter(u=>u.role!=='guest').map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      </div>}
      <div className="grid-2">
        <Field label="Prioridade"><select className="select" value={priority} onChange={e=>setPriority(e.target.value)}>{['low','medium','high','critical'].map(p=><option key={p} value={p}>{statusLabels[p]}</option>)}</select></Field>
        <Field label="Prazo desejado"><input className="input" type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></Field>
      </div>
      <div className="callout"><CheckCheck size={20}/><span>{personal?'Tarefa pessoal: você executa e conclui sem precisar de outro validador. Não entra na taxa de aprovação da equipe.':'Tarefa delegada: uma pessoa executa e outra valida. Cada entrega passa pelos dois check-ins.'}</span></div>
      {error&&<p className="error-text" role="alert">{error}</p>}
      <div className="modal-actions"><Button type="button" onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" disabled={busy}>{busy?'Salvando…':edit?'Salvar alterações':'Criar tarefa'}</Button></div>
    </form>
  </Modal>;
}
