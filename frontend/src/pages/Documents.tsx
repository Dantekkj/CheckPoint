import { useEffect, useRef, useState } from 'react';
import { FileText, UploadCloud, Download, Eye, CheckCheck, Send, Search, ShieldCheck, ArrowRight, File, X, Clock3 } from 'lucide-react';
import { api } from '../lib/api';
import { Avatar, Badge, Button, Empty, Field, Modal, PageHeader, useToast } from '../components/ui';
import SignaturePad from '../components/SignaturePad';
import './collaboration.css';

type Props = { user: any; refreshKey: number };
const formats = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.png,.jpg,.jpeg';
const documentStatuses: Record<string, string> = { pending_signature: 'Aguardando assinatura', signed: 'Assinado', rejected: 'Rejeitado' };
const documentTypes: Record<string, string> = { general: 'Geral', task_change: 'Alteração de tarefa', new_task: 'Nova tarefa' };
function date(value: string) { return value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Ainda não assinado'; }
function size(bytes: number) { return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }

export default function Documents({ user, refreshKey }: Props) {
  const [documents, setDocuments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<any>(null);
  const toast = useToast();
  async function load() {
    try { const rows=await api.get<any[]>('/documents'); setDocuments(rows);setSelected((current:any)=>current?rows.find(d=>d.id===current.id)||null:null); setError(''); }
    catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [refreshKey]);
  useEffect(() => {
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
    if (id && documents.length) setSelected(documents.find(d => d.id === id) || null);
  }, [documents]);
  const filtered = documents.filter(d => (tab === 'all' || tab === 'inbox' && d.recipient_id === user.id || tab === 'sent' && d.sender_id === user.id || d.status === tab)
    && `${d.title} ${d.file_name} ${d.sender_name} ${d.recipient_name}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const pending = documents.filter(d => d.status === 'pending_signature' && (d.sender_id === user.id ? !d.sender_signed_at : !d.recipient_signed_at)).length;
  return <div className="stack page-enter">
    <PageHeader eyebrow="ARQUIVO DA MISSÃO" title="Documentos" description="Compartilhe com segurança. Assine com clareza." actions={<Button onClick={() => setCreating(true)}><UploadCloud size={17}/> Enviar documento</Button>}/>
    <div className="document-summary">
      <div className="card compact-stat"><FileText size={22}/><div><strong>{documents.length}</strong><span>documentos acessíveis</span></div></div>
      <div className="card compact-stat"><PenIcon/><div><strong>{pending}</strong><span>aguardando sua assinatura</span></div></div>
      <div className="card document-privacy"><ShieldCheck size={24}/><div><strong>Compartilhamento privado</strong><p className="muted small">Somente remetente e destinatário acessam os arquivos.</p></div></div>
    </div>
    <div className="document-toolbar">
      <div className="tabs wrap" aria-label="Filtrar documentos">{[['all','Todos'],['inbox','Recebidos'],['sent','Enviados'],['pending_signature','Pendentes'],['signed','Assinados'],['rejected','Rejeitados']].map(([key,label]) => <button className={`tab ${tab === key ? 'active' : ''}`} aria-pressed={tab === key} key={key} onClick={() => setTab(key)}>{label}</button>)}</div>
      <label className="search-field"><Search size={17}/><input aria-label="Buscar documentos" placeholder="Buscar documento..." value={search} onChange={e => setSearch(e.target.value)}/></label>
    </div>
    {error && <div role="alert" className="inline-error">{error}<Button variant="ghost" onClick={load}>Tentar novamente</Button></div>}
    {loading ? <div className="document-grid" aria-label="Carregando documentos">{[0,1,2].map(i => <div key={i} className="card skeleton document-skeleton"/>)}</div> : filtered.length ? <div className="document-grid">{filtered.map(doc => <button key={doc.id} className="card document-card" onClick={() => setSelected(doc)}>
      <div className="row spread"><span className={`file-glyph file-${doc.file_name?.split('.').pop()?.toLowerCase()}`}><FileText size={25}/></span><Badge status={doc.status}>{documentStatuses[doc.status] || doc.status}</Badge></div>
      <h3>{doc.title}</h3><p className="muted small ellipsis">{doc.file_name} · {size(doc.file_size || 0)}</p>
      {doc.message && <p className="document-message">{doc.message}</p>}
      <div className="document-people"><Avatar name={doc.sender_name || 'Remetente'} small/><span>{doc.sender_id === user.id ? 'Você' : doc.sender_name}</span><ArrowRight size={13}/><span>{doc.recipient_id === user.id ? 'Você' : doc.recipient_name}</span></div>
      <div className="document-card-footer"><span>{documentTypes[doc.doc_type] || 'Geral'}</span><span>{new Date(doc.created_at).toLocaleDateString('pt-BR')}</span></div>
    </button>)}</div> : <Empty icon={<FileText size={32}/>} title={search || tab !== 'all' ? 'Nenhum documento encontrado' : 'Um espaço seguro para seus documentos'} description={search || tab !== 'all' ? 'Experimente outro filtro ou termo de busca.' : 'Envie um arquivo a um colaborador e acompanhe as assinaturas em um só lugar.'} action={<Button variant="secondary" onClick={() => setCreating(true)}>Enviar documento</Button>}/>}
    {creating && <CreateDocument user={user} onClose={() => setCreating(false)} onDone={() => { setCreating(false); void load(); toast('Documento enviado com segurança.', 'success'); }}/>}
    {selected && <DocumentDetail document={selected} user={user} onClose={() => {setSelected(null);if(location.hash.includes('?'))location.hash='/documents';}} onChanged={async () => { await load(); setSelected(null); }}/ >}
  </div>;
}
function PenIcon() { return <CheckCheck size={22}/>; }

function CreateDocument({ user, onClose, onDone }: {user:any;onClose:()=>void;onDone:()=>void}) {
  const [users, setUsers] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { Promise.all([api.get<any[]>('/users'),api.get<any[]>('/tasks')]).then(([people,related])=>{setUsers(people);setTasks(related);}).catch((e:any) => setError(e.message)); }, []);
  function choose(next?:File) {
    if (!next) return;
    if (next.size > 20 * 1024 * 1024) { setError('O arquivo deve ter até 20 MB.'); return; }
    if (!formats.split(',').includes(`.${next.name.split('.').pop()?.toLowerCase()}`)) { setError('Formato de arquivo não permitido.'); return; }
    setFile(next); setError('');
  }
  async function submit(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) { setError('Selecione um arquivo para enviar.'); return; }
    const data = new FormData(e.currentTarget); data.set('file', file);
    if (signature) data.set('sender_signature', signature);
    setBusy(true); setError(''); setProgress(0);
    try { await api.upload('/documents', data, setProgress); onDone(); }
    catch (e:any) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Modal title="Enviar documento" onClose={() => { if (!busy) onClose(); }} wide>
    <form className="stack" onSubmit={submit}>
      <div className={`upload-zone ${dragging ? 'drag-over' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files[0]); }}>
        <input ref={input} type="file" accept={formats} onChange={e => choose(e.target.files?.[0])} className="sr-only" tabIndex={-1} aria-label="Selecionar arquivo"/>
        {file ? <><File size={30}/><strong>{file.name}</strong><span className="muted small">{size(file.size)}</span><Button type="button" variant="ghost" onClick={() => { setFile(null); if (input.current) input.current.value = ''; }}><X size={14}/> Remover arquivo</Button></> : <><UploadCloud size={34}/><strong>Arraste seu arquivo para cá</strong><span className="muted small">PDF, Office, texto ou imagens · até 20 MB</span><Button type="button" variant="secondary" onClick={() => input.current?.click()}>Escolher arquivo</Button></>}
      </div>
      <Field label="Título do documento"><input className="input" name="title" required maxLength={180} placeholder="Como este documento deve aparecer?"/></Field>
      <div className="grid-2"><Field label="Destinatário"><select className="select" name="recipient_id" required defaultValue=""><option value="" disabled>Selecione um colaborador</option>{users.filter(u=>u.id!==user.id).map(u => <option value={u.id} key={u.id}>{u.name}</option>)}</select></Field><Field label="Tipo"><select className="select" name="doc_type">{Object.entries(documentTypes).map(([key,label]) => <option value={key} key={key}>{label}</option>)}</select></Field></div>
      <Field label="Tarefa relacionada" hint="Opcional. O vínculo mantém as permissões da tarefa."><select className="select" name="related_task_id" defaultValue=""><option value="">Sem vínculo</option>{tasks.map(task=><option key={task.id} value={task.id}>{task.title}</option>)}</select></Field>
      <Field label="Mensagem" hint="Opcional. Explique o que o destinatário precisa revisar."><textarea className="textarea" name="message" rows={3} maxLength={4000}/></Field>
      <SignaturePad onChange={setSignature}/><p className="muted small">Você pode enviar sem assinar e concluir a assinatura depois.</p>
      {error && <p role="alert" className="error-text">{error}</p>}
      {busy && <div className="stack tight"><label htmlFor="document-upload" className="muted small">{progress < 100 ? `Enviando arquivo: ${Math.round(progress)}%` : 'Processando documento...'}</label><progress id="document-upload" value={progress} max={100}/></div>}
      <div className="modal-actions"><Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancelar</Button><Button type="submit" disabled={busy || !users.length}><Send size={16}/>{busy ? 'Enviando...' : 'Enviar documento'}</Button></div>
    </form>
  </Modal>;
}

function DocumentDetail({document:doc,user,onClose,onChanged}:{document:any;user:any;onClose:()=>void;onChanged:()=>Promise<void>}) {
  const [signature, setSignature] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [rejecting,setRejecting] = useState(false);
  const [reason,setReason]=useState('');
  const [history,setHistory]=useState<any[]>([]);
  useEffect(()=>{api.get(`/documents/${doc.id}`).then(d=>setHistory(d.history||[])).catch(()=>{});},[doc.id,doc.status,doc.sender_signed_at,doc.recipient_signed_at]);
  const [preview,setPreview] = useState<{url:string;type:string;text?:string} | null>(null);
  const [previewBusy,setPreviewBusy] = useState(false);
  const toast = useToast();
  const isSender = doc.sender_id === user.id;
  const canSign = doc.status === 'pending_signature' && !(isSender ? doc.sender_signed_at : doc.recipient_signed_at);
  const canReject = doc.recipient_id === user.id && doc.status === 'pending_signature';
  const ext = doc.file_name?.split('.').pop()?.toLowerCase();
  useEffect(() => () => { if (preview?.url) URL.revokeObjectURL(preview.url); }, [preview]);
  async function previewFile() {
    setPreviewBusy(true); setError('');
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/download`, {credentials:'same-origin'});
      if (!res.ok) { const data = await res.json().catch(()=>({})); throw new Error(data.error || 'Não foi possível abrir este arquivo.'); }
      const blob = await res.blob();
      if (ext === 'txt') setPreview({url:'',type:'text',text:await blob.text()});
      else setPreview({url:URL.createObjectURL(blob),type:ext==='pdf'?'pdf':'image'});
    } catch(e:any) {setError(e.message);} finally {setPreviewBusy(false);}
  }
  async function action(kind:'sign'|'reject') {
    if(kind === 'sign' && !signature) {setError('Desenhe ou digite sua assinatura antes de confirmar.');return;}
    setBusy(true); setError('');
    try {await api.patch(`/documents/${doc.id}/${kind}`,kind==='sign'?{signature}:{reason}); toast(kind==='sign'?'Assinatura registrada.':'Documento rejeitado.','success'); await onChanged();}
    catch(e:any) {setError(e.message);} finally {setBusy(false);}
  }
  return <Modal title={doc.title} onClose={() => {if(!busy)onClose();}} wide>
    <div className="stack">
      <div className="document-detail-file card"><span className="file-glyph"><FileText size={28}/></span><div className="flex-fill"><strong>{doc.file_name}</strong><p className="muted small">{size(doc.file_size || 0)} · {documentTypes[doc.doc_type] || 'Documento'}</p></div><a className="btn btn-secondary" href={`/api/documents/${encodeURIComponent(doc.id)}/download`} download><Download size={16}/> Baixar</a></div>
      {['pdf','png','jpg','jpeg','txt'].includes(ext) && !preview && <Button variant="secondary" onClick={previewFile} disabled={previewBusy}><Eye size={16}/>{previewBusy ? 'Abrindo arquivo...' : 'Visualizar arquivo'}</Button>}
      {preview && <div className="file-preview">{preview.type === 'pdf' ? <iframe src={preview.url} title={`Pré-visualização de ${doc.file_name}`}/> : preview.type==='image' ? <img src={preview.url} alt={`Conteúdo do documento ${doc.file_name}`}/> : <pre>{preview.text}</pre>}<Button variant="ghost" onClick={()=>setPreview(null)}>Fechar visualização</Button></div>}
      <div className="row spread"><Badge status={doc.status}>{documentStatuses[doc.status]}</Badge><span className="muted small">{date(doc.created_at)}</span></div>
      {doc.message && <p className="note-box pre-wrap">{doc.message}</p>}
      <div className="grid-2">{[['Remetente',doc.sender_name,doc.sender_signed_at,doc.sender_signature],['Destinatário',doc.recipient_name,doc.recipient_signed_at,doc.recipient_signature]].map(([role,name,signed,sign]) => <div className="signature-person card" key={role}><div className="row"><Avatar name={name || role} small/><div><strong>{name}</strong><p className="muted small">{role}</p></div></div><p className={`small ${signed?'success-text':'muted'}`}>{signed?'Assinado em '+date(signed):'Assinatura pendente'}</p>{typeof sign==='string' && sign.startsWith('data:image/png;base64,') && <img className="saved-signature" src={sign} alt={`Assinatura visual de ${name}`}/>}</div>)}</div>
      <section className="stack tight"><h3>Histórico do documento</h3><ol className="activity-timeline">{history.length?history.map(entry=><li key={entry.id}><Clock3 size={15}/><div><strong>{entry.author_name} · {({sent:'Documento enviado',signed:'Assinatura registrada',rejected:'Documento rejeitado'} as Record<string,string>)[entry.action]||entry.action}</strong><p className="pre-wrap">{entry.content}</p><time className="muted small">{date(entry.created_at)}</time></div></li>):<><li><Clock3 size={15}/><div><strong>Documento enviado</strong><p>{doc.sender_name} · {date(doc.created_at)}</p></div></li>{doc.sender_signed_at&&<li><CheckCheck size={15}/><div><strong>Remetente assinou</strong><p>{date(doc.sender_signed_at)}</p></div></li>}{doc.recipient_signed_at&&<li><CheckCheck size={15}/><div><strong>Destinatário assinou</strong><p>{date(doc.recipient_signed_at)}</p></div></li>}{doc.status==='rejected'&&<li><X size={15}/><strong>Documento rejeitado pelo destinatário</strong></li>}</>}</ol></section>
      {canSign && <SignaturePad onChange={setSignature}/>}
      {error && <p role="alert" className="error-text">{error}</p>}
      {rejecting ? <div className="confirmation-box"><strong>Rejeitar este documento?</strong><p className="muted small">A rejeição encerra o fluxo de assinatura deste envio.</p><Field label="Motivo da rejeição" hint="Opcional. O motivo fica registrado no histórico."><textarea className="textarea" rows={3} maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)}/></Field><div className="row"><Button variant="ghost" onClick={()=>setRejecting(false)} disabled={busy}>Voltar</Button><Button variant="danger" onClick={()=>action('reject')} disabled={busy}>Confirmar rejeição</Button></div></div> : <div className="modal-actions">{canReject && <Button variant="ghost" onClick={()=>setRejecting(true)}>Rejeitar documento</Button>}{canSign && <Button onClick={()=>action('sign')} disabled={busy || !signature}><CheckCheck size={16}/>{busy?'Registrando...':'Assinar e confirmar'}</Button>}</div>}
    </div>
  </Modal>;
}
