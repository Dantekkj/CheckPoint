import {useEffect,useRef,useState} from 'react';
import {Sparkles,X,Send,Mic,CheckCircle2,Clock,ArrowUpRight,AlertCircle,ShieldAlert,Trash2} from 'lucide-react';
import {api,navigate} from '../lib/api';
import {AiConsentNotice,useAiConsent} from './AiConsent';
import {Badge,Button,Spinner,useToast} from './ui';

type Message={
  role:'user'|'assistant';
  content:string;
  items?:any[];
  proposal?:{
    id:string;
    preview:Record<string,any>;
  };
};

export default function AssistantDrawer({user,onClose}:{user:any;onClose:()=>void}){
  const [messages,setMessages]=useState<Message[]>([
    {
      role:'assistant',
      content:`Olá, ${user.name.split(' ')[0]}! Sou o Assistente CheckPoint. Como posso apoiar suas atividades hoje? Você pode me pedir para verificar tarefas atrasadas, resumir suas pendências ou preparar uma solicitação.`,
    },
  ]);
  const [input,setInput]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState<{available:boolean;provider?:string;disclosure?:string}|null>(null);
  const consentState=useAiConsent();
  const consent=consentState.approved;
  const [confirmingId,setConfirmingId]=useState<string|null>(null);
  const scrollRef=useRef<HTMLDivElement>(null);
  const inputRef=useRef<HTMLInputElement>(null);
  const toast=useToast();

  useEffect(()=>{
    api.get<{assistant:{available:boolean;provider:string;disclosure:string}}>('/ai/status')
      .then(res=>setStatus(res.assistant))
      .catch(()=>setStatus({available:false,disclosure:'Serviço de IA não configurado.'}));
  },[]);

  useEffect(()=>{
    scrollRef.current?.scrollTo({top:scrollRef.current.scrollHeight,behavior:'smooth'});
  },[messages,busy]);

  useEffect(()=>{
    inputRef.current?.focus();
    const handleKey=(e:KeyboardEvent)=>{
      if(e.key==='Escape')onClose();
    };
    addEventListener('keydown',handleKey);
    return()=>removeEventListener('keydown',handleKey);
  },[onClose]);

  const sendPrompt=async(textToSend:string)=>{
    const text=textToSend.trim();
    if(!text||busy||!consent||!status?.available)return;

    const userMsg:Message={role:'user',content:text};
    const nextHistory=[...messages,userMsg];
    setMessages(nextHistory);
    setInput('');
    setBusy(true);
    setError('');

    try{
      const res=await api.post<{reply:string;items?:any[];proposal?:any}>('/ai/assistant/chat',{
        messages:nextHistory.slice(-10).map(m=>({role:m.role,content:m.content})),
      });

      setMessages(prev=>[
        ...prev,
        {
          role:'assistant',
          content:res.reply,
          items:res.items,
          proposal:res.proposal,
        },
      ]);
    }catch(err:any){
      setError(err.message||'Não foi possível obter resposta do assistente.');
      setMessages(prev=>[
        ...prev,
        {
          role:'assistant',
          content:`Não foi possível processar o pedido: ${err.message||'Erro no serviço de IA.'}`,
        },
      ]);
    }finally{
      setBusy(false);
    }
  };

  const handleConfirmProposal=async(proposalId:string)=>{
    setConfirmingId(proposalId);
    try{
      const res=await api.post<{success:boolean;created_id:string;link:string;message:string}>('/ai/assistant/confirm',{
        proposal_id:proposalId,
      });

      toast(res.message||'Item criado com sucesso!','success');
      setMessages(prev=>prev.map(m=>{
        if(m.proposal?.id===proposalId){
          return {
            ...m,
            content:`✅ ${res.message} (Registro criado com sucesso!)`,
            proposal:undefined,
          };
        }
        return m;
      }));
    }catch(err:any){
      toast(err.message||'Erro ao confirmar proposta.','error');
    }finally{
      setConfirmingId(null);
    }
  };

  const handleDismissProposal=(proposalId:string)=>{
    setMessages(prev=>prev.map(m=>{
      if(m.proposal?.id===proposalId){
        return {
          ...m,
          content:'Proposta descartada.',
          proposal:undefined,
        };
      }
      return m;
    }));
  };

  const suggestions=[
    'Quais tarefas estão atrasadas?',
    'Resumir minhas pendências',
    'Minhas tarefas pendentes',
    'Minhas solicitações em aberto',
  ];

  return (
    <aside className="assistant-drawer" role="dialog" aria-modal="true" aria-labelledby="assistant-drawer-title">
      <div className="assistant-scrim" onClick={onClose} aria-hidden="true"/>
      <div className="assistant-panel">
        <header className="assistant-header">
          <div className="row" style={{alignItems:'center',gap:'10px'}}>
            <span className="assistant-icon-badge">
              <Sparkles size={18}/>
            </span>
            <div>
              <h2 id="assistant-drawer-title" style={{fontSize:'15px',fontWeight:600}}>Assistente CheckPoint</h2>
              <span className="small muted">Inteligência Operacional COSMOS</span>
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar painel do assistente">
            <X size={18}/>
          </button>
        </header>

        {status&&!status.available&&(
          <div className="assistant-notice" role="alert" style={{background:'rgba(238,197,130,0.1)',borderBottom:'1px solid var(--border)',padding:'10px 16px',fontSize:'11px',display:'flex',gap:'8px',alignItems:'center'}}>
            <ShieldAlert size={16} style={{color:'var(--amber)',flexShrink:0}}/>
            <span>{status.disclosure||'Assistente não configurado ou desabilitado pela organização.'}</span>
          </div>
        )}

        <div className="assistant-body" ref={scrollRef}>
          {messages.map((m,idx)=>(
            <div key={idx} className={`assistant-bubble assistant-bubble-${m.role}`}>
              <div className="bubble-content">
                <p style={{whiteSpace:'pre-wrap'}}>{m.content}</p>

                {m.items&&m.items.length>0&&(
                  <div className="assistant-items-list" style={{marginTop:'10px',display:'flex',flexDirection:'column',gap:'6px'}}>
                    {m.items.map((it:any,i:number)=>(
                      <div key={i} className="assistant-item-card" style={{padding:'8px 10px',background:'var(--surface-2)',borderRadius:'6px',border:'1px solid var(--border)',fontSize:'11px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                        <div>
                          <strong>{it.title}</strong>
                          <div className="small muted" style={{display:'flex',gap:'8px',marginTop:'2px'}}>
                            {it.is_overdue&&<span style={{color:'var(--rose)',fontWeight:600}}>Atrasada</span>}
                            <span>Prazo: {it.due_date}</span>
                            {it.priority&&<span>Prioridade: {it.priority}</span>}
                          </div>
                        </div>
                        {it.link&&(
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{padding:'4px 6px',fontSize:'10px',display:'flex',alignItems:'center',gap:'4px'}}
                            onClick={()=>{
                              const hash=it.link.replace('#/','');
                              const [pg,param]=hash.split('?id=');
                              navigate(pg,param);
                              onClose();
                            }}
                          >
                            Abrir <ArrowUpRight size={13}/>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {m.proposal&&(
                  <div className="assistant-proposal-card" style={{marginTop:'12px',padding:'12px',borderRadius:'8px',border:'1px solid var(--accent)',background:'rgba(162,140,255,0.08)'}}>
                    <div className="row between" style={{alignItems:'center',marginBottom:'8px'}}>
                      <span className="eyebrow" style={{color:'var(--accent)',margin:0}}>PRÉVIA DE CONFIRMAÇÃO</span>
                      <Badge status="pending">Confirmação obrigatória</Badge>
                    </div>
                    <div style={{display:'flex',flexDirection:'column',gap:'4px',fontSize:'11px'}}>
                      <div><strong>Tipo:</strong> {m.proposal.preview.tipo}</div>
                      <div><strong>Título:</strong> {m.proposal.preview.titulo}</div>
                      {m.proposal.preview.descricao&&<div><strong>Descrição:</strong> {m.proposal.preview.descricao}</div>}
                      {m.proposal.preview.destinatario&&<div><strong>Destinatário:</strong> {m.proposal.preview.destinatario}</div>}
                      {m.proposal.preview.executor&&<div><strong>Executor:</strong> {m.proposal.preview.executor}</div>}
                      {m.proposal.preview.validador&&<div><strong>Validador:</strong> {m.proposal.preview.validador}</div>}
                      {m.proposal.preview.prazo&&<div><strong>Prazo:</strong> {m.proposal.preview.prazo}</div>}
                      {m.proposal.preview.prioridade&&<div><strong>Prioridade:</strong> {m.proposal.preview.prioridade}</div>}
                    </div>

                    <div className="row" style={{gap:'8px',marginTop:'12px'}}>
                      <Button
                        variant="primary"
                        style={{fontSize:'11px',padding:'6px 12px',minHeight:'32px'}}
                        disabled={confirmingId===m.proposal.id}
                        onClick={()=>handleConfirmProposal(m.proposal!.id)}
                      >
                        {confirmingId===m.proposal.id?<Spinner/>:<CheckCircle2 size={14}/>} Confirmar criação
                      </Button>
                      <Button
                        variant="ghost"
                        style={{fontSize:'11px',padding:'6px 12px',minHeight:'32px'}}
                        onClick={()=>handleDismissProposal(m.proposal!.id)}
                      >
                        Descartar
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {busy&&(
            <div className="assistant-bubble assistant-bubble-assistant">
              <div className="bubble-content" style={{display:'flex',alignItems:'center',gap:'8px',color:'var(--muted)'}}>
                <Spinner/>
                <span className="small">Consultando dados no workspace...</span>
              </div>
            </div>
          )}

          {error&&<p className="error-text small" style={{padding:'0 16px'}}>{error}</p>}
        </div>

        <div className="assistant-suggestions" style={{padding:'8px 16px',display:'flex',gap:'6px',overflowX:'auto',whiteSpace:'nowrap',borderTop:'1px solid var(--border)'}}>
          {suggestions.map((s,i)=>(
            <button
              key={i}
              type="button"
              className="suggestion-pill"
              onClick={()=>sendPrompt(s)}
              disabled={busy||!consent||!status?.available}
            >
              {s}
            </button>
          ))}
        </div>

        <footer className="assistant-footer">
          <AiConsentNotice consent={consentState}/>
          {consentState.approved&&<button type="button" className="assistant-privacy-revoke" disabled={consentState.busy} onClick={()=>void consentState.revoke()}>Revogar autorização de IA</button>}
          <form
            onSubmit={e=>{
              e.preventDefault();
              void sendPrompt(input);
            }}
            style={{display:'flex',gap:'8px',width:'100%',alignItems:'center'}}
          >
            <input
              ref={inputRef}
              className="input"
              type="text"
              placeholder="Pergunte algo ou peça uma ação..."
              value={input}
              onChange={e=>setInput(e.target.value)}
              disabled={busy}
              style={{flex:1}}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={busy||!input.trim()||!consent||!status?.available}
              style={{minHeight:'40px',padding:'0 14px'}}
              aria-label="Enviar comando para o assistente"
            >
              <Send size={16}/>
            </Button>
          </form>
          <div className="assistant-privacy-caption" style={{marginTop:'6px',fontSize:'9px',color:'var(--subtle)',textAlign:'center'}}>
            As informações são processadas de acordo com as permissões da sua conta.
          </div>
        </footer>
      </div>
    </aside>
  );
}

