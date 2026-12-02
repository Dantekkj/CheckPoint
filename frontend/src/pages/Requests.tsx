import {AiConsentNotice,useAiConsent} from '../components/AiConsent';
import { useEffect, useState } from 'react';
import { ArrowRight, Check, CheckCheck, ChevronRight, Download, FileText, Inbox, ListChecks, Mic, Paperclip, Plus, Search, Send, ShieldCheck, Sparkles, X } from 'lucide-react';
import { api, navigate } from '../lib/api';
import { Avatar, Badge, Button, Empty, Field, Modal, PageHeader, useToast } from '../components/ui';
import AudioRecorder from '../components/AudioRecorder';
import {isManager,roleLabel} from '../lib/authorization';
import './collaboration.css';

type Props={user:any;refreshKey:number};
const states:Record<string,string>={submitted:'Enviada',reviewing:'Em análise',needs_info:'Aguardando informações',rejected:'Recusada',converted:'Tarefa criada'};
const categories:Record<string,string>={general:'Geral',technical:'Tecnologia',access:'Acessos',maintenance:'Manutenção',administrative:'Administrativo'};
const priorities:Record<string,string>={low:'Baixa',medium:'Média',high:'Alta'};
const historyLabels:Record<string,string>={accepted:'Responsável aceitou o pedido',forwarded:'Pedido encaminhado',submitted:'Solicitação enviada',reviewing:'Em análise',needs_info:'Informações solicitadas',rejected:'Solicitação recusada',reply:'Resposta enviada',converted:'Convertida em tarefa'};
const displayDate=(value?:string)=>value?new Date(value.length===10?`${value}T12:00:00`:value).toLocaleDateString('pt-BR',{day:'2-digit',month:'short',year:'numeric'}):'Sem prazo definido';

export default function Requests({user,refreshKey}:Props) {
  const [items,setItems]=useState<any[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [search,setSearch]=useState('');
  const [status,setStatus]=useState('all');
  const [scope,setScope]=useState('all');
  const [creating,setCreating]=useState(false);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const toast=useToast();
  async function load(){try{setItems(await api.get<any[]>('/requests'));setError('');}catch(e:any){setError(e.message);}finally{setLoading(false);}}
  useEffect(()=>{void load();},[refreshKey]);
  useEffect(()=>{const route=()=>{const params=new URLSearchParams(location.hash.split('?')[1]||'');setSelectedId(params.get('id'));setCreating(params.get('new')==='1');};route();addEventListener('hashchange',route);return()=>removeEventListener('hashchange',route);},[]);
  const filtered=items.filter(r=>(status==='all'||r.status===status)&&(scope==='all'||scope==='sent'&&r.requester_id===user.id||scope==='inbox'&&r.recipient_id===user.id)&&`${r.title} ${r.description}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  return <div className="stack page-enter">
    <PageHeader eyebrow="DA IDEIA À AÇÃO" title="Central de Solicitações" description="Escreva, grave e transforme necessidades em próximos passos." actions={<Button variant="primary" onClick={()=>setCreating(true)}><Plus size={17}/> Nova solicitação</Button>}/>
    <div className="request-intro card"><span className="request-intro-icon"><Sparkles size={25}/></span><div><h3>Uma boa entrega começa com um pedido claro.</h3><p className="muted">Abra por texto ou áudio. O destinatário pode aceitar o pedido ou encaminhá-lo a outro responsável; a execução começa após o aceite.</p></div><div className="request-process" aria-label="Etapas: solicitar, analisar e executar"><span>Solicitar</span><ChevronRight size={14}/><span>Analisar</span><ChevronRight size={14}/><span>Executar</span></div></div>
    <div className="request-metrics">{[['submitted','Enviadas'],['reviewing','Em análise'],['needs_info','Precisam de informações'],['converted','Transformadas em tarefas']].map(([key,label])=><button className={`card request-metric ${status===key?'selected':''}`} aria-pressed={status===key} key={key} onClick={()=>setStatus(status===key?'all':key)}><span className="muted small">{label}</span><strong>{items.filter(i=>i.status===key).length}</strong><span className={`metric-mark metric-${key}`}/></button>)}</div>
    <div className="request-toolbar"><div className="tabs" aria-label="Caixa de solicitações">{[['all','Todas'],['inbox','Recebidas'],['sent','Enviadas por mim']].map(([key,label])=><button key={key} className={`tab ${scope===key?'active':''}`} aria-pressed={scope===key} onClick={()=>setScope(key)}>{label}</button>)}</div><label className="search-field"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar solicitação..." aria-label="Buscar solicitações"/></label><select className="select" aria-label="Status da solicitação" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">Todos os status</option>{Object.entries(states).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div>
    {error&&<div className="inline-error" role="alert">{error}<Button variant="ghost" onClick={load}>Tentar novamente</Button></div>}
    {loading?<div className="stack" aria-label="Carregando solicitações">{[1,2,3].map(i=><div className="card skeleton request-skeleton" key={i}/>)}</div>:filtered.length?<div className="request-list">{filtered.map(request=><button key={request.id} className="card request-card" onClick={()=>setSelectedId(request.id)}><span className="request-glyph"><Inbox size={21}/></span><div className="request-card-main"><div className="row wrap"><h3>{request.title}</h3><Badge status={request.priority}>{priorities[request.priority]}</Badge></div><p className="muted request-excerpt">{request.description}</p><div className="row wrap request-meta"><span>{categories[request.category]||'Geral'}</span><span>{request.requester_id===user.id?'Você':request.requester_name} <ArrowRight size={12}/> {request.recipient_id===user.id?'Você':request.recipient_name}</span><span>{displayDate(request.desired_date)}</span></div></div><div className="request-card-end"><Badge status={request.status}>{states[request.status]||request.status}</Badge><ChevronRight size={18}/></div></button>)}</div>:<Empty icon={<Inbox size={34}/>} title={search||status!=='all'?'Nenhuma solicitação encontrada':'Abra espaço para o próximo passo'} description={search||status!=='all'?'Ajuste os filtros para encontrar o que procura.':'Descreva o que você precisa e encaminhe para a pessoa responsável.'} action={<Button variant="primary" onClick={()=>setCreating(true)}><Plus size={16}/> Criar solicitação</Button>}/>}
    {creating&&<RequestComposer user={user} onClose={()=>{setCreating(false);if(location.hash.includes('?new='))location.hash='/requests';}} onDone={()=>{setCreating(false);navigate('requests');void load();toast('Solicitação enviada. Você pode acompanhar o andamento por aqui.','success');}}/>}
    {selectedId&&<RequestDetail id={selectedId} user={user} refreshKey={refreshKey} onClose={()=>{setSelectedId(null);if(location.hash.includes('?id='))location.hash='/requests';}} onChanged={load}/>}
  </div>;
}

type RequestForm={title:string;description:string;category:string;priority:string;recipient_id:string;desired_date:string;checklist:string};
const emptyForm:RequestForm={title:'',description:'',category:'general',priority:'medium',recipient_id:'',desired_date:'',checklist:''};
function RequestComposer({user,onClose,onDone}:{user:any;onClose:()=>void;onDone:()=>void}) {
  const [form,setForm]=useState<RequestForm>(emptyForm);
  const [users,setUsers]=useState<any[]>([]);
  const [providers,setProviders]=useState<any>(null);
  const [providerError,setProviderError]=useState('');
  const [audio,setAudio]=useState<File|null>(null);
  const [audioMode,setAudioMode]=useState<'attachment'|'dictation'>('attachment');
  const [files,setFiles]=useState<File[]>([]);
  const consentState=useAiConsent();
  const consentText=consentState.approved,consentAudio=consentState.approved;
  const [aiBusy,setAiBusy]=useState('');
  const [suggestion,setSuggestion]=useState<any>(null);
  const [error,setError]=useState('');
  const [reviewing,setReviewing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState(0);
  const [recording,setRecording]=useState(false);
  const toast=useToast();
  useEffect(()=>{
    api.get<any[]>('/users').then(setUsers).catch((e:any)=>setError(e.message));
    api.get('/ai/status').then(setProviders).catch(()=>setProviderError('Não foi possível consultar os serviços de IA. Você pode continuar manualmente.'));
  },[]);
  function field(key:keyof RequestForm,value:string){setForm(f=>({...f,[key]:value}));}
  async function suggest(){
    if(!consentText)return;
    setAiBusy('suggest');setError('');
    try{const result=await api.post<any>('/ai/suggest',{text:`${form.title}\n\n${form.description}`,consent:true});setSuggestion({...result.suggestion,checklist:(result.suggestion.checklist||[]).join('\n')});}
    catch(e:any){setError(e.message);}finally{setAiBusy('');}
  }
  async function transcribe(){
    if(!audio||!consentAudio)return;
    setAiBusy('transcribe');setError('');
    try{const data=new FormData();data.set('audio',audio);data.set('consent','true');const result=await api.upload<any>('/ai/transcribe',data);if(!result.text?.trim())throw new Error('Nenhuma fala foi reconhecida. Grave novamente.');field('description',[form.description,result.text].filter(Boolean).join('\n\n'));setAudio(null);toast('Texto do ditado adicionado à descrição. O áudio foi descartado, revise antes de enviar.','info');}
    catch(e:any){setError(e.message);}finally{setAiBusy('');}
  }
  function attach(incoming:FileList|null){
    if(!incoming)return;const next=[...files,...Array.from(incoming)];
    if(next.length+(audio&&audioMode==='attachment'?1:0)>5){setError('Anexe até 5 arquivos, incluindo o áudio gravado.');return;}
    if(next.some(f=>f.size>20*1024*1024)){setError('Cada anexo deve ter até 20 MB.');return;}
    setFiles(next);setError('');
  }
  function prepare(e:React.FormEvent){
    e.preventDefault();setError('');
    if(!form.title.trim()||!form.description.trim()||!form.recipient_id){setError('Preencha título, descrição e destinatário.');return;}
    if(files.length+(audio&&audioMode==='attachment'?1:0)>5){setError('Anexe até 5 arquivos, incluindo o áudio.');return;}
    if(recording){setError('Pare a gravação antes de revisar a solicitação.');return;}
    if(audioMode==='dictation'&&audio){setError('Transcreva ou descarte o áudio de ditado antes de continuar.');return;}
    setReviewing(true);
  }
  async function submit(){
    setBusy(true);setError('');setProgress(0);
    const data=new FormData();Object.entries(form).forEach(([key,value])=>{if(key!=='checklist'&&value)data.set(key,value);});
    data.set('checklist',JSON.stringify(form.checklist.split('\n').map(v=>v.trim()).filter(Boolean)));
    files.forEach(file=>data.append('attachments',file));if(audio&&audioMode==='attachment')data.append('attachments',audio);
    try{await api.upload('/requests',data,setProgress);onDone();}catch(e:any){setError(e.message);}finally{setBusy(false);}
  }
  function applySuggestion(){
    setForm(f=>({...f,title:suggestion.title||f.title,description:suggestion.summary?`${suggestion.summary}\n\n${f.description}`:f.description,category:suggestion.category||f.category,priority:suggestion.priority||f.priority,recipient_id:suggestion.recipient_id||f.recipient_id,desired_date:suggestion.suggested_due_date||f.desired_date,checklist:suggestion.checklist||f.checklist}));
    setSuggestion(null);toast('Sugestões aplicadas ao formulário. Revise os campos antes de enviar.','info');
  }
  return <Modal title={reviewing?'Revisar e enviar':'Nova solicitação'} onClose={()=>{if(!busy&&!aiBusy)onClose();}} wide>
    {reviewing?<div className="stack">
      <div className="review-banner"><ShieldCheck size={25}/><div><strong>Você está no controle do envio</strong><p className="muted small">Confira o conteúdo e o destinatário. A solicitação só será enviada após sua confirmação.</p></div></div>
      <h3>{form.title}</h3><p className="pre-wrap">{form.description}</p><dl className="request-details-grid"><div><dt>Destinatário</dt><dd>{users.find(u=>u.id===form.recipient_id)?.name}</dd></div><div><dt>Categoria</dt><dd>{categories[form.category]}</dd></div><div><dt>Prioridade</dt><dd>{priorities[form.priority]}</dd></div><div><dt>Prazo desejado</dt><dd>{displayDate(form.desired_date)}</dd></div></dl>
      {form.checklist.trim()&&<div><h4>Checklist proposto</h4><ul className="review-checklist">{form.checklist.split('\n').filter(Boolean).map((line,i)=><li key={i}><Check size={15}/>{line}</li>)}</ul></div>}
      {(files.length>0||(audio&&audioMode==='attachment'))&&<div><h4>Anexos ({files.length+(audio&&audioMode==='attachment'?1:0)})</h4><ul className="attachment-review">{[...files,...audio&&audioMode==='attachment'?[audio]:[]].map((file,i)=><li key={i}><Paperclip size={15}/>{file.name}</li>)}</ul><p className="muted small">Os anexos ficarão disponíveis para você, o destinatário e os líderes autorizados.</p></div>}
      {error&&<p className="error-text" role="alert">{error}</p>}{busy&&<div className="stack tight"><span className="muted small">{progress<100?`Enviando: ${progress}%`:'Registrando solicitação...'}</span><progress value={progress} max={100}/></div>}
      <div className="modal-actions"><Button variant="ghost" disabled={busy} onClick={()=>setReviewing(false)}>Voltar e editar</Button><Button variant="primary" onClick={submit} disabled={busy}><Send size={16}/>{busy?'Enviando...':'Confirmar e enviar'}</Button></div>
    </div>:<form className="stack request-form" onSubmit={prepare}>
      <p className="muted">Explique o que precisa ser feito. Os campos abaixo podem ser editados livremente; as sugestões de IA são opcionais.</p>
      {(providers?.assistant?.available||providers?.transcription?.available)&&<AiConsentNotice consent={consentState}/>}
      <div className="row wrap" role="group" aria-label="Tipo de gravação"><Button type="button" variant={audioMode==='attachment'?'primary':'secondary'} disabled={recording||!!aiBusy} onClick={()=>{setAudioMode('attachment');setAudio(null);}}>Gravar áudio para ouvir</Button><Button type="button" variant={audioMode==='dictation'?'primary':'secondary'} disabled={recording||!!aiBusy} onClick={()=>{setAudioMode('dictation');setAudio(null);}}>Ditar texto da solicitação</Button></div>
      <p className="muted small">{audioMode==='dictation'?'O áudio será usado somente para transcrição e descartado após o resultado.':'O áudio gravado será enviado como anexo privado para o destinatário ouvir.'}</p>
      <AudioRecorder key={audioMode} value={audio} onChange={setAudio} onRecordingChange={setRecording} maxBytes={providers?.max_audio_bytes} maxSeconds={providers?.max_audio_seconds}/>
      {audio&&audioMode==='dictation'&&<div className="transcription-panel">{providers?.transcription?.available?<><Button type="button" variant="secondary" onClick={transcribe} disabled={!consentAudio||!!aiBusy||recording}><Mic size={15}/>{aiBusy==='transcribe'?'Transcrevendo...':'Transcrever áudio'}</Button></>:<p className="muted small">Transcrição automática indisponível. Você pode anexar o áudio e preencher a descrição manualmente.</p>}</div>}
      <Field label="Título"><input className="input" required maxLength={180} value={form.title} onChange={e=>field('title',e.target.value)} placeholder="Ex.: Liberar acesso ao painel de relatórios"/></Field>
      <Field label="Descrição" hint="Inclua o contexto, o resultado esperado e o que já foi tentado."><textarea className="textarea" required rows={5} maxLength={15000} value={form.description} onChange={e=>field('description',e.target.value)} placeholder="Conte o que você precisa..."/></Field>
      <div className="ai-assistant-panel"><div className="row"><Sparkles size={20}/><div><strong>Assistente de solicitações</strong><p className="muted small">Clareza para o pedido. A decisão continua sendo sua.</p></div></div>
        {providers?.assistant?.available?<><Button type="button" variant="secondary" onClick={suggest} disabled={!consentText||!!aiBusy||form.description.trim().length<10}><Sparkles size={15}/>{aiBusy==='suggest'?'Organizando seu pedido...':'Sugerir melhorias'}</Button></>:<p className="muted small">{providerError||'Nenhum assistente de IA configurado. A criação manual e a gravação de áudio continuam disponíveis.'}</p>}
      </div>
      {suggestion&&<div className="ai-review stack"><div className="row spread"><h3><Sparkles size={17}/> Revise as sugestões</h3><button className="icon-button" type="button" aria-label="Descartar sugestões" onClick={()=>setSuggestion(null)}><X size={17}/></button></div><p className="muted small">Estas são sugestões editáveis. Aplicar apenas preenche o formulário; não envia nem atribui uma solicitação.</p>
        <Field label="Título sugerido"><input className="input" value={suggestion.title||''} maxLength={180} onChange={e=>setSuggestion({...suggestion,title:e.target.value})}/></Field><Field label="Resumo sugerido"><textarea className="textarea" rows={3} value={suggestion.summary||''} onChange={e=>setSuggestion({...suggestion,summary:e.target.value})}/></Field>
        <div className="grid-2"><Field label="Categoria sugerida"><select className="select" value={suggestion.category||'general'} onChange={e=>setSuggestion({...suggestion,category:e.target.value})}>{Object.entries(categories).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field><Field label="Prioridade sugerida"><select className="select" value={suggestion.priority||'medium'} onChange={e=>setSuggestion({...suggestion,priority:e.target.value})}>{Object.entries(priorities).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field></div>
        <div className="grid-2"><Field label="Destinatário sugerido"><select className="select" value={suggestion.recipient_id||''} onChange={e=>setSuggestion({...suggestion,recipient_id:e.target.value})}><option value="">Escolher no formulário</option>{users.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></Field><Field label="Prazo sugerido"><input className="input" type="date" value={suggestion.suggested_due_date||''} onChange={e=>setSuggestion({...suggestion,suggested_due_date:e.target.value})}/></Field></div>
        <Field label="Checklist sugerido" hint="Um item por linha."><textarea className="textarea" rows={3} value={suggestion.checklist||''} onChange={e=>setSuggestion({...suggestion,checklist:e.target.value})}/></Field>
        {suggestion.questions?.length>0&&<div className="clarification-box"><strong>Antes de enviar, esclareça:</strong><ul>{suggestion.questions.map((question:string,i:number)=><li key={i}>{question}</li>)}</ul><p className="muted small">Acrescente as respostas à descrição do pedido.</p></div>}
        <div className="row"><Button type="button" variant="ghost" onClick={()=>setSuggestion(null)}>Descartar</Button><Button type="button" variant="secondary" onClick={applySuggestion}><Check size={16}/> Aplicar ao formulário</Button></div>
      </div>}
      <div className="grid-2"><Field label="Categoria"><select className="select" value={form.category} onChange={e=>field('category',e.target.value)}>{Object.entries(categories).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field><Field label="Prioridade"><select className="select" value={form.priority} onChange={e=>field('priority',e.target.value)}>{Object.entries(priorities).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field></div>
      <div className="grid-2"><Field label="Destinatário"><select className="select" required value={form.recipient_id} onChange={e=>field('recipient_id',e.target.value)}><option value="" disabled>Quem pode analisar este pedido?</option>{users.map(u=><option key={u.id} value={u.id}>{u.name}{isManager(u)?` · ${roleLabel(u.role)}`:''}{u.id===user.id?' (você)':''}</option>)}</select></Field><Field label="Prazo desejado" hint="Opcional; será analisado pelo responsável."><input className="input" type="date" value={form.desired_date} onChange={e=>field('desired_date',e.target.value)}/></Field></div>
      <Field label="Checklist de execução" hint="Opcional. Um item por linha; até 30 itens."><textarea className="textarea" rows={3} maxLength={15000} value={form.checklist} onChange={e=>field('checklist',e.target.value)} placeholder="Passos que ajudam a explicar a entrega"/></Field>
      <div className="stack tight"><label className="attachment-picker"><Paperclip size={17}/><span>Adicionar anexos</span><input type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.png,.jpg,.jpeg,.webm,.m4a,.ogg,.mp3,.wav" onChange={e=>{attach(e.target.files);e.target.value='';}}/></label><span className="muted small">Até 5 anexos incluindo áudio · 20 MB por arquivo</span>{files.map((file,i)=><div className="attachment-row" key={`${file.name}-${i}`}><FileText size={16}/><span>{file.name}</span><button className="icon-button" type="button" aria-label={`Remover ${file.name}`} onClick={()=>setFiles(files.filter((_,n)=>n!==i))}><X size={15}/></button></div>)}</div>
      {error&&<p className="error-text" role="alert">{error}</p>}
      <div className="modal-actions"><Button type="button" variant="ghost" disabled={!!aiBusy} onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" disabled={!!aiBusy||recording||!users.length}>Revisar envio <ArrowRight size={16}/></Button></div>
    </form>}
  </Modal>;
}

function RequestDetail({id,user,refreshKey,onClose,onChanged}:{id:string;user:any;refreshKey:number;onClose:()=>void;onChanged:()=>Promise<void>}) {
  const [request,setRequest]=useState<any>(null);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [decision,setDecision]=useState('needs_info');
  const [busy,setBusy]=useState(false);
  const [converting,setConverting]=useState(false);
  const [forwardId,setForwardId]=useState('');
  const [people,setPeople]=useState<any[]>([]);
  const [routeBusy,setRouteBusy]=useState(false);
  const toast=useToast();
  async function load(){try{setRequest(await api.get(`/requests/${encodeURIComponent(id)}`));setError('');}catch(e:any){setError(e.message);}}
  useEffect(()=>{void load();api.get<any[]>('/users').then(setPeople).catch(()=>{});},[id,refreshKey]);
  async function respond(e:React.FormEvent){
    e.preventDefault();setBusy(true);setError('');
    try{await api.post(`/requests/${id}/respond`,{message,...canReview?{status:decision}:{}});setMessage('');await load();await onChanged();toast('Resposta registrada.','success');}catch(e:any){setError(e.message);}finally{setBusy(false);}
  }
  async function route(action:'accept'|'forward'){
    if(routeBusy)return;
    setRouteBusy(true);setError('');
    try{
      await api.post(`/requests/${id}/route`,action==='forward'?{action,target_id:forwardId}:{action});
      setForwardId('');await load();await onChanged();
      toast(action==='accept'?'Solicitação aceita.':'Solicitação encaminhada.','success');
    }catch(e:any){setError(e.message||'Não foi possível encaminhar a solicitação.');}
    finally{setRouteBusy(false);}
  }
  const canReview=request&&(request.recipient_id===user.id||isManager(user));
  const closed=request&&['converted','rejected'].includes(request.status);
  return <Modal title={request?.title||'Detalhes da solicitação'} onClose={()=>{if(!busy)onClose();}} wide>
    {error&&<div role="alert" className="inline-error">{error}<Button variant="ghost" onClick={load}>Tentar novamente</Button></div>}
    {!request?<div className="skeleton request-skeleton" aria-label="Carregando solicitação"/>:<div className="stack">
      <div className="row spread wrap"><Badge status={request.status}>{states[request.status]}</Badge><span className="muted small">Criada em {displayDate(request.created_at)}</span></div>
      <div className="request-participants"><Avatar name={request.requester_name}/><div><strong>{request.requester_name}</strong><span className="muted small">Solicitante</span></div><ArrowRight size={17}/><Avatar name={request.recipient_name}/><div><strong>{request.recipient_name}</strong><span className="muted small">Responsável</span></div></div>
      <p className="pre-wrap request-description">{request.description}</p>
      <dl className="request-details-grid"><div><dt>Categoria</dt><dd>{categories[request.category]}</dd></div><div><dt>Prioridade</dt><dd><Badge status={request.priority}>{priorities[request.priority]}</Badge></dd></div><div><dt>Prazo desejado</dt><dd>{displayDate(request.desired_date)}</dd></div><div><dt>Última atualização</dt><dd>{displayDate(request.updated_at)}</dd></div></dl>
      {request.checklist?.length>0&&<div className="stack tight"><h3><ListChecks size={17}/> Checklist proposto</h3><ul className="review-checklist">{request.checklist.map((item:string,i:number)=><li key={i}><span className="checklist-box"/>{item}</li>)}</ul></div>}
      {request.attachments?.length>0&&<section className="stack tight"><h3>Anexos privados</h3>{request.attachments.map((attachment:any)=><div key={attachment.id} className="request-attachment"><div className="row"><Paperclip size={16}/><span className="flex-fill">{attachment.file_name}</span><a className="btn btn-ghost" href={`/api/requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachment.id)}/download`} download aria-label={`Baixar ${attachment.file_name}`}><Download size={16}/></a></div>{attachment.file_type?.startsWith('audio/')&&<audio controls preload="none" src={`/api/requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachment.id)}/preview`} aria-label={`Ouvir ${attachment.file_name}`}/>}</div>)}</section>}
      {request.task_id&&<div className="converted-task"><CheckCheck size={24}/><div className="flex-fill"><strong>Esta solicitação gerou uma tarefa</strong><p className="muted small">A execução segue o fluxo de duplo check-in.</p>{request.task_status&&<Badge status={request.task_status}/>}</div>{(isManager(user)||request.task_visible!==false)&&<Button variant="secondary" onClick={()=>{onClose();navigate('tasks',request.task_id);}}>Ver tarefa <ArrowRight size={15}/></Button>}</div>}
      {!closed&&request.recipient_id===user.id&&request.status==='submitted'&&<section className="card request-route-panel stack tight">
        <h3>Este pedido precisa de um responsável</h3>
        <p className="muted small">Você pode aceitar a análise ou encaminhar para outra pessoa. O solicitante será avisado automaticamente.</p>
        <div className="row wrap"><Button type="button" variant="primary" disabled={routeBusy} onClick={()=>void route('accept')}><Check size={16}/> Aceitar solicitação</Button></div>
        <label className="field"><span>Ou encaminhar para outro responsável</span><select className="select" value={forwardId} onChange={e=>setForwardId(e.target.value)}><option value="">Selecione a pessoa</option>{people.filter(p=>p.id!==request.recipient_id&&p.id!==request.requester_id&&p.role!=='guest').map(p=><option key={p.id} value={p.id}>{p.name} · {roleLabel(p.role)}</option>)}</select></label>
        <Button type="button" disabled={routeBusy||!forwardId} onClick={()=>void route('forward')}>Encaminhar pedido <ArrowRight size={16}/></Button>
      </section>}
      <section className="stack tight"><h3>Histórico e respostas</h3><ol className="activity-timeline">{request.history?.map((entry:any)=><li key={entry.id}><Avatar name={entry.author_name} small/><div><strong>{entry.author_name} · {historyLabels[entry.action]||entry.action}</strong><p className="pre-wrap">{entry.content}</p><time className="muted small">{new Date(entry.created_at).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})}</time></div></li>)}</ol></section>
      {!closed&&<form className="stack response-form" onSubmit={respond}><h3>{canReview?'Responder ou solicitar ajustes':'Adicionar informações'}</h3>{canReview&&<Field label="Encaminhamento"><select className="select" value={decision} onChange={e=>setDecision(e.target.value)}><option value="needs_info">Pedir mais informações</option><option value="rejected">Recusar solicitação</option></select></Field>}<Field label={canReview?'Resposta ao solicitante':'Sua resposta'}><textarea required className="textarea" rows={3} maxLength={8000} value={message} onChange={e=>setMessage(e.target.value)} placeholder="Registre o contexto da decisão ou as informações solicitadas..."/></Field><div className="modal-actions">{isManager(user)&&request.status==='reviewing'&&(request.recipient_id===user.id||user.role==='admin_master')&&<Button type="button" variant="secondary" onClick={()=>setConverting(true)}><ListChecks size={16}/> Gerar tarefa</Button>}<Button type="submit" variant="primary" disabled={busy||!message.trim()}><Send size={16}/>{busy?'Enviando...':'Registrar resposta'}</Button></div></form>}
      {converting&&<ConvertRequest request={request} onClose={()=>setConverting(false)} onDone={async()=>{setConverting(false);await load();await onChanged();toast('Tarefa criada e vinculada à solicitação.','success');}}/>}
    </div>}
  </Modal>;
}

function ConvertRequest({request,onClose,onDone}:{request:any;onClose:()=>void;onDone:()=>Promise<void>}) {
  const [users,setUsers]=useState<any[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [validatorId,setValidatorId]=useState('');
  useEffect(()=>{api.get<any[]>('/users').then(setUsers).catch((e:any)=>setError(e.message));},[]);
  async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();const form=new FormData(e.currentTarget);const body=Object.fromEntries(form);if(body.assignee_id===body.validator_id){setError('Executor e validador devem ser pessoas diferentes.');return;}setBusy(true);setError('');try{await api.post(`/requests/${request.id}/convert`,body);await onDone();}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  return <Modal title="Gerar tarefa a partir da solicitação" onClose={()=>{if(!busy)onClose();}}><form className="stack" onSubmit={submit}><p className="muted">O título, a descrição e o checklist serão preservados. Confirme executor, validador e prazo. Quando o validador for funcionário, será exigida uma aprovação final de Gestor/Admin.</p><Field label="Executor"><select className="select" required name="assignee_id" defaultValue=""><option value="" disabled>Selecione o executor</option>{users.map(u=><option value={u.id} key={u.id}>{u.name}</option>)}</select></Field><Field label="Validador"><select className="select" required name="validator_id" value={validatorId} onChange={e=>setValidatorId(e.target.value)}><option value="" disabled>Selecione o validador</option>{users.filter(u=>u.role!=='guest').map(u=><option value={u.id} key={u.id}>{u.name}</option>)}</select></Field>{users.find(u=>u.id===validatorId)?.role==='employee'&&<Field label="Validação final obrigatória (Gestor/Admin)"><select name="final_validator_id" className="select" required defaultValue=""><option value="" disabled>Selecione quem dará a aprovação final</option>{users.filter(u=>['manager','admin','admin_master'].includes(u.role)).map(u=><option value={u.id} key={u.id}>{u.name} · {roleLabel(u.role)}</option>)}</select><small>O funcionário valida primeiro; depois, um Gestor ou Admin confirma a entrega.</small></Field>}<div className="grid-2"><Field label="Prioridade"><select className="select" name="priority" defaultValue={request.priority}>{Object.entries(priorities).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field><Field label="Prazo da tarefa"><input className="input" type="date" name="due_date" defaultValue={request.desired_date||''}/></Field></div>{error&&<p className="error-text" role="alert">{error}</p>}<div className="modal-actions"><Button variant="ghost" type="button" onClick={onClose} disabled={busy}>Cancelar</Button><Button variant="primary" type="submit" disabled={busy||!users.length}>{busy?'Criando...':'Confirmar criação da tarefa'}</Button></div></form></Modal>;
}
