import {AiConsentNotice,useAiConsent} from '../components/AiConsent';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, AudioLines, Check, MessageCircle, Mic, Pencil, Phone, Search, Send, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { Avatar, Button, Empty, Modal, PageHeader, useToast } from '../components/ui';
import AudioRecorder from '../components/AudioRecorder';
import './collaboration.css';

type Props = { user:any; refreshKey:number };
export default function Messages({user,refreshKey}:Props) {
  const [contacts,setContacts] = useState<any[]>([]);
  const [conversations,setConversations] = useState<any[]>([]);
  const [messages,setMessages] = useState<any[]>([]);
  const [extension,setExtension] = useState('');
  const [activeId,setActiveId] = useState<string | null>(null);
  const [search,setSearch] = useState('');
  const [tab,setTab] = useState('conversations');
  const [draft,setDraft] = useState('');
  const [editing,setEditing] = useState<any>(null);
  const [deleting,setDeleting] = useState<any>(null);
  const [loading,setLoading] = useState(true);
  const [chatLoading,setChatLoading] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [audioMode,setAudioMode] = useState<''|'voice'|'dictation'>('');
  const [audioFile,setAudioFile] = useState<File|null>(null);
  const [recording,setRecording] = useState(false);
  const consentState=useAiConsent();
  const consentAudio=consentState.approved;
  const [transcribing,setTranscribing] = useState(false);
  const [pendingTranscript,setPendingTranscript] = useState('');
  const [aiStatus,setAiStatus] = useState<any>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const stayAtBottom = useRef(true);
  const toast = useToast();

  async function loadContacts() {
    const [exts,convs] = await Promise.all([api.get<any[]>('/extensions'),api.get<any[]>('/extensions/messages')]);
    setContacts(exts.filter((e:any)=>e.user_id!==user.id)); setConversations(convs);
  }
  async function loadMessages(id:string,initial=false) {
    if(initial)setChatLoading(true);
    try {
      const data = await api.get<any[]>(`/extensions/messages/${encodeURIComponent(id)}`);
      if(activeRef.current!==id)return;
      if(initial)stayAtBottom.current=true;
      setMessages(data);setError('');
      const convs = await api.get<any[]>('/extensions/messages');setConversations(convs);
    } catch(e:any) {setError(e.message);} finally {if(activeRef.current===id)setChatLoading(false);}
  }
  useEffect(()=>{
    let mounted=true;
    api.post<any>('/extensions/assign',{}).then(e=>{if(mounted)setExtension(e.extension_number);}).catch((e:any)=>{if(mounted)setError(e.message);});
    loadContacts().catch((e:any)=>setError(e.message)).finally(()=>setLoading(false));
    api.get('/ai/status').then(setAiStatus).catch(()=>setAiStatus(null));
    return()=>{mounted=false;};
  },[]);
  useEffect(()=>{const id=new URLSearchParams(location.hash.split('?')[1]||'').get('id');if(id)setActiveId(id);},[refreshKey]);
  useEffect(()=>{
    loadContacts().catch((e:any)=>setError(e.message));
    if(activeId)void loadMessages(activeId);
  },[refreshKey]);
  useEffect(()=>{if(activeId)void loadMessages(activeId,true);},[activeId]);
  useEffect(()=>{if(stayAtBottom.current && list.current)list.current.scrollTop=list.current.scrollHeight;},[messages]);

  function clearAudio(){setAudioMode('');setAudioFile(null);setRecording(false);setPendingTranscript('');}
  function open(id:string) {setActiveId(id);setEditing(null);setDraft('');setMessages([]);setError('');clearAudio();}
  function toggleAudio(mode:'voice'|'dictation'){
    if(busy||transcribing||recording)return;
    setAudioMode(old=>old===mode?'':mode);
    setAudioFile(null);setPendingTranscript('');setError('');
  }
  function edit(message:any) {clearAudio();setEditing(message);setDraft(message.content);input.current?.focus();}
  function cancelEdit() {setEditing(null);setDraft('');}
  async function send(e?:React.FormEvent) {
    e?.preventDefault();
    if(!draft.trim() || !activeId || busy)return;
    const content=draft.trim();const target=activeId;
    setBusy(true);setError('');
    try {
      if(editing) await api.put(`/extensions/messages/${editing.id}`,{content});
      else await api.post('/extensions/messages',{to_user_id:target,content});
      if(activeRef.current===target){setDraft('');setEditing(null);stayAtBottom.current=true;await loadMessages(target);input.current?.focus();}
      await loadContacts();
    }catch(e:any){setError(e.message);}finally{setBusy(false);}
  }
  async function sendVoice(){
    if(!audioFile||!activeId||busy||recording||transcribing||editing)return;
    const target=activeId;
    const form=new FormData();form.set('to_user_id',target);form.set('audio',audioFile);
    setBusy(true);setError('');
    try{
      await api.upload('/extensions/messages/audio',form);
      if(activeRef.current===target){clearAudio();stayAtBottom.current=true;await loadMessages(target);}
      await loadContacts();toast('Mensagem de voz enviada.','success');
    }catch(e:any){setError(e.message);}finally{setBusy(false);}
  }
  async function transcribeAudio(){
    if(!audioFile||!consentAudio||recording||transcribing||busy)return;
    setTranscribing(true);setError('');setPendingTranscript('');
    try{
      const form=new FormData();form.set('audio',audioFile);form.set('consent','true');
      const result=await api.upload<{text:string}>('/ai/transcribe',form);
      if(!result.text?.trim())throw new Error('Nenhuma fala foi reconhecida. Grave novamente.');
      setPendingTranscript(result.text.trim());
    }catch(e:any){setError(e.message||'Não foi possível transcrever o áudio.');}
    finally{setTranscribing(false);}
  }
  function applyTranscript(mode:'replace'|'append'){
    if(!pendingTranscript)return;
    setDraft(current=>mode==='replace'?pendingTranscript:[current.trim(),pendingTranscript].filter(Boolean).join(' '));
    clearAudio();input.current?.focus();toast('Texto inserido. Revise antes de enviar.','info');
  }
  async function remove() {
    if(!deleting)return;setBusy(true);
    try {await api.delete(`/extensions/messages/${deleting.id}`);setDeleting(null);if(activeId)await loadMessages(activeId);await loadContacts();toast('Mensagem excluída.','success');}
    catch(e:any){setError(e.message);}finally{setBusy(false);}
  }
  const contact=contacts.find(c=>c.user_id===activeId) || conversations.find(c=>c.partner_id===activeId)?.partner;
  const rows=tab==='conversations'?conversations.map(c=>({...c.partner,user_id:c.partner_id,last_message:c.last_message,last_at:c.last_at,unread_count:c.unread_count})):contacts;
  const filtered=rows.filter(c=>`${c.name} ${c.extension_number}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const unread=conversations.reduce((sum,c)=>sum+(c.unread_count||0),0);

  return <div className="stack page-enter messages-page">
    <PageHeader eyebrow="CANAL DA EQUIPE" title="Ramais & mensagens" description="Mantenha as conversas perto do trabalho." actions={<span className="my-extension"><Phone size={16}/><span>Seu ramal <strong>{extension || '—'}</strong></span></span>}/>
    {error && <div className="inline-error" role="alert">{error}<Button variant="ghost" onClick={()=>{loadContacts().catch((e:any)=>setError(e.message));if(activeId)void loadMessages(activeId);}}>Tentar novamente</Button></div>}
    <div className={`card messaging-layout ${activeId?'has-chat':''} ${audioMode?'has-audio':''}`}>
      <aside className="chat-contacts" aria-label="Contatos e conversas">
        <div className="contacts-search"><label className="search-field"><Search size={16}/><input aria-label="Buscar contato ou ramal" placeholder="Buscar pessoa ou ramal" value={search} onChange={e=>setSearch(e.target.value)}/></label></div>
        <div className="tabs contacts-tabs"><button className={`tab ${tab==='conversations'?'active':''}`} onClick={()=>setTab('conversations')} aria-pressed={tab==='conversations'}>Conversas {unread>0 && <span className="count-bubble">{unread}</span>}</button><button className={`tab ${tab==='all'?'active':''}`} onClick={()=>setTab('all')} aria-pressed={tab==='all'}>Todos os ramais</button></div>
        <div className="contacts-list">{loading?<div className="stack loading-contact" aria-label="Carregando contatos">{[1,2,3].map(i=><div className="skeleton contact-skeleton" key={i}/>)}</div>:filtered.length?filtered.map(c=><button key={c.user_id} className={`contact-item ${activeId===c.user_id?'active':''}`} onClick={()=>open(c.user_id)} aria-pressed={activeId===c.user_id}>
          <Avatar name={c.name || 'Colaborador'}/><span className="contact-copy"><span className="row spread"><strong>{c.name}</strong>{c.last_at && <time>{new Date(c.last_at).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})}</time>}</span><span className="row spread"><span className="contact-snippet">{c.last_message ? (c.last_message.from_user_id===user.id?'Você: ':'')+(c.last_message.message_type==='audio'?'🎤 Mensagem de voz':c.last_message.content) : `Ramal ${c.extension_number || '—'}`}</span>{c.unread_count>0&&<span className="count-bubble" aria-label={`${c.unread_count} mensagens não lidas`}>{c.unread_count}</span>}</span></span>
        </button>):<div className="contact-empty"><MessageCircle size={26}/><strong>{search?'Contato não encontrado':'Nenhuma conversa ainda'}</strong><p className="muted small">{search?'Tente buscar pelo nome ou número do ramal.':'Escolha um colega para começar.'}</p>{!search && tab==='conversations'&&<Button variant="ghost" onClick={()=>setTab('all')}>Ver ramais</Button>}</div>}</div>
      </aside>
      <section className="chat-panel" aria-label="Conversa selecionada">
        {!activeId?<Empty icon={<MessageCircle size={38}/>} title="Uma boa conversa move a equipe" description="Escolha um ramal para trocar mensagens, alinhar entregas ou tirar uma dúvida."/>:<>
          <header className="chat-heading"><button className="icon-button chat-back" aria-label="Voltar aos contatos" onClick={()=>setActiveId(null)}><ArrowLeft size={20}/></button><Avatar name={contact?.name || 'Colaborador'}/><div><strong>{contact?.name || 'Conversa'}</strong><p className="muted small">Ramal {contact?.extension_number || '—'}{contact?.position ? ` · ${contact.position}` : ''}</p></div><span className="chat-private"><MessageCircle size={15}/> Conversa privada</span></header>
          <div className="message-list" ref={list} role="log" aria-label="Mensagens" aria-live="polite" onScroll={()=>{const el=list.current;if(el)stayAtBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;}}>
            {chatLoading?<div className="stack" aria-label="Carregando conversa"><div className="skeleton message-skeleton"/><div className="skeleton message-skeleton own"/></div>:messages.length?messages.map((message,index)=>{
              const own=message.from_user_id===user.id;
              const day=new Date(message.created_at).toLocaleDateString('pt-BR',{day:'numeric',month:'long'});
              const previous=index>0?new Date(messages[index-1].created_at).toLocaleDateString('pt-BR',{day:'numeric',month:'long'}):'';
              return <div key={message.id}>{day!==previous&&<div className="message-day">{day}</div>}<div className={`message-row ${own?'own':''}`}><div className="message-block"><div className="message-bubble">{message.message_type==='audio'
                  ? <div className="voice-message"><span className="row"><AudioLines size={16}/> Mensagem de voz</span><audio controls preload="none" src={`/api/extensions/messages/${encodeURIComponent(message.id)}/audio`} aria-label={`Ouvir mensagem de voz enviada por ${message.from_name||'colaborador'}`}/></div>
                  : message.content}</div><div className="message-meta"><time dateTime={message.created_at}>{new Date(message.created_at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</time>{message.edited_at&&<span>editado</span>}{own&&<Check size={12}/>}</div>{own&&<div className="message-actions">{message.message_type!=='audio'&&<button title="Editar mensagem" aria-label="Editar mensagem" onClick={()=>edit(message)} disabled={busy}><Pencil size={13}/><span>Editar</span></button>}<button title="Excluir mensagem" aria-label="Excluir mensagem" onClick={()=>setDeleting(message)} disabled={busy}><Trash2 size={13}/><span>Excluir</span></button></div>}</div></div></div>;
            }):<div className="chat-first-message"><span className="file-glyph"><MessageCircle size={30}/></span><strong>Diga olá para {contact?.name?.split(' ')[0] || 'seu colega'}</strong><p className="muted">As mensagens desta conversa ficam disponíveis apenas para vocês.</p></div>}
          </div>
          <form className="message-composer" onSubmit={send}>
            {editing&&<div className="editing-message"><Pencil size={14}/><span>Editando mensagem</span><button type="button" className="icon-button" aria-label="Cancelar edição" onClick={cancelEdit}><X size={16}/></button></div>}
            {audioMode&&<div className="message-audio-panel" aria-label={audioMode==='voice'?'Gravar mensagem de voz':'Ditado por voz'}>
              <div className="row spread"><strong>{audioMode==='voice'?'Mensagem de voz para ouvir':'Ditado para transformar fala em texto'}</strong><button type="button" className="icon-button" aria-label="Fechar gravação" onClick={clearAudio} disabled={busy||transcribing}><X size={17}/></button></div>
              <AudioRecorder key={audioMode} value={audioFile} onChange={file=>{setAudioFile(file);setPendingTranscript('');}} onRecordingChange={setRecording} maxSeconds={180}/>
              {audioMode==='voice'&&<Button type="button" onClick={sendVoice} disabled={!audioFile||recording||busy}>{busy?'Enviando áudio...':'Enviar mensagem de voz'}</Button>}
              {audioMode==='dictation'&&<>
                <AiConsentNotice consent={consentState}/>
                {aiStatus?.transcription?.available
                  ? <Button type="button" variant="secondary" onClick={transcribeAudio} disabled={!audioFile||!consentAudio||recording||transcribing}>{transcribing?'Transcrevendo...':'Transcrever para texto'}</Button>
                  : <p className="muted small">A transcrição está indisponível. O administrador deve configurar a IA primeiro.</p>}
                {pendingTranscript&&<div className="dictation-review"><strong>Texto reconhecido (revise antes de enviar)</strong><p className="pre-wrap">{pendingTranscript}</p><div className="row wrap"><Button type="button" variant="secondary" onClick={()=>applyTranscript('append')}>Adicionar ao texto</Button><Button type="button" onClick={()=>applyTranscript('replace')}>Substituir texto</Button></div></div>}
              </>}
            </div>}
            <div className="row"><textarea ref={input} className="textarea" aria-label={editing?'Editar mensagem':'Escrever mensagem'} rows={2} maxLength={5000} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}if(e.key==='Escape'&&editing)cancelEdit();}} placeholder="Escreva sua mensagem..."/>{!editing&&<><button type="button" className="icon-button composer-microphone" onClick={()=>toggleAudio('voice')} disabled={busy||recording||transcribing} title="Gravar mensagem de voz" aria-label="Gravar mensagem de voz" aria-pressed={audioMode==='voice'}><AudioLines size={19}/></button><button type="button" className="icon-button composer-microphone" onClick={()=>toggleAudio('dictation')} disabled={busy||recording||transcribing} title="Ditar texto" aria-label="Ditar texto" aria-pressed={audioMode==='dictation'}><Mic size={19}/></button></>}<Button type="submit" disabled={busy||!draft.trim()} aria-label={editing?'Salvar edição':'Enviar mensagem'}>{editing?<Check size={19}/>:<Send size={19}/>}</Button></div>
            <p className="composer-hint muted">Enter envia · Shift + Enter quebra a linha</p>
          </form>
        </>}
      </section>
    </div>
    {deleting&&<Modal title="Excluir mensagem?" onClose={()=>{if(!busy)setDeleting(null);}}><div className="stack"><p className="muted">A mensagem será removida para os dois participantes.</p><p className="note-box pre-wrap">{deleting.content}</p><div className="modal-actions"><Button variant="ghost" onClick={()=>setDeleting(null)} disabled={busy}>Cancelar</Button><Button variant="danger" onClick={remove} disabled={busy}>{busy?'Excluindo...':'Excluir mensagem'}</Button></div></div></Modal>}
  </div>;
}
