import {useCallback,useEffect,useRef,useState} from 'react';
import {ShieldCheck,ShieldAlert,KeyRound,QrCode,Copy,Check,Download,RefreshCw,AlertTriangle,Lock,ArrowLeft} from 'lucide-react';
import {api,dateLabel} from '../lib/api';
import {Badge,Button,Field,Modal,Skeleton,Spinner,useToast} from './ui';

export type TwoFactorStatus={
  enabled:boolean;
  configured_at:string|null;
  recovery_codes_remaining:number;
  required:boolean;
  setup_required:boolean;
  encryption_ready:boolean;
};

type SetupChallenge={
  challenge_id:string;
  qr_data_url:string;
  manual_key:string;
  otpauth:string;
  expires_at:string;
};

export default function SecuritySettings({currentUser,onStatusChange}:{currentUser:any;onStatusChange?:(updated:any)=>void}){
  const [status,setStatus]=useState<TwoFactorStatus|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [setupModal,setSetupModal]=useState(false);
  const [regenModal,setRegenModal]=useState(false);
  const toast=useToast();

  const loadStatus=useCallback(async()=>{
    setLoading(true);
    try{
      const res=await api.get<TwoFactorStatus>('/auth/2fa/status');
      setStatus(res);
      setError('');
    }catch(err:any){
      setError(err.message||'Não foi possível carregar o status de segurança.');
    }finally{
      setLoading(false);
    }
  },[]);

  useEffect(()=>{void loadStatus();},[loadStatus]);

  if(loading&&!status)return <section className="card settings-card"><Skeleton rows={4}/></section>;

  return (
    <section className="card settings-card security-settings-card" aria-labelledby="security-settings-title">
      <div className="section-title">
        <ShieldCheck size={20}/>
        <h2 id="security-settings-title">Segurança e autenticação em duas etapas (2FA)</h2>
      </div>
      <p className="muted">
        Proteja seu acesso ao workspace utilizando um aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou compatível).
      </p>

      {error&&<p className="error-text" role="alert">{error}</p>}

      {status&&(
        <div className="security-status-box">
          <div className="row between" style={{alignItems:'center',flexWrap:'wrap',gap:'12px'}}>
            <div className="row" style={{alignItems:'center',gap:'10px'}}>
              <span className={`status-indicator ${status.enabled?'status-active':'status-inactive'}`}>
                {status.enabled?<ShieldCheck size={22}/>:<ShieldAlert size={22}/>}
              </span>
              <div>
                <strong>Autenticação em duas etapas: {status.enabled?'Ativada':'Desativada'}</strong>
                <p className="muted small">
                  {status.enabled
                    ? (status.configured_at?`Configurada em ${dateLabel(status.configured_at,{day:'2-digit',month:'short',year:'numeric'})}.`:'Protegendo sua conta.')
                    : ('Obrigatória para todas as contas nesta organização.')}
                </p>
              </div>
            </div>
            <div>
              <Badge status={status.enabled?'approved':'pending'}>
                {status.enabled?'Protegido':'Pendente'}
              </Badge>
            </div>
          </div>

          {status.enabled&&(
            <div className="recovery-codes-summary" style={{marginTop:'16px'}}>
              <div className="row between" style={{alignItems:'center'}}>
                <div>
                  <span className="small">Códigos de recuperação de uso único: <strong>{status.recovery_codes_remaining} restantes</strong></span>
                  {status.recovery_codes_remaining<=2&&(
                    <p className="error-text small" style={{marginTop:'4px'}}>
                      <AlertTriangle size={14} style={{display:'inline',verticalAlign:'text-bottom',marginRight:'4px'}}/>
                      Você tem poucos códigos de recuperação restantes. Recomendamos gerar novos códigos.
                    </p>
                  )}
                </div>
                <Button variant="ghost" onClick={()=>setRegenModal(true)}>
                  <RefreshCw size={15}/> Gerar novos códigos
                </Button>
              </div>
            </div>
          )}

          <div className="security-actions" style={{marginTop:'20px',display:'flex',gap:'12px',flexWrap:'wrap'}}>
            {!status.enabled?(
              <Button variant="primary" onClick={()=>setSetupModal(true)}>
                <QrCode size={16}/> Configurar autenticação em duas etapas
              </Button>
            ):<span className="muted small">Proteção obrigatória para todas as contas.</span>}

          </div>
        </div>
      )}

      {setupModal&&(
        <TwoFactorSetupModal
          onClose={()=>{setSetupModal(false);void loadStatus();}}
          onSuccess={()=>{
            setSetupModal(false);
            void loadStatus();
            onStatusChange?.({totp_enabled:true,force_2fa_setup:false});
            toast('Autenticação em duas etapas ativada com sucesso!','success');
          }}
        />
      )}

      {regenModal&&(
        <TwoFactorRegenerateModal
          onClose={()=>{setRegenModal(false);void loadStatus();}}
          onSuccess={()=>{
            setRegenModal(false);
            void loadStatus();
            toast('Novos códigos de recuperação gerados!','success');
          }}
        />
      )}
    </section>
  );
}

export function TwoFactorSetupModal({onClose,onSuccess,mandatory=false,standalone=false}:{onClose:()=>void;onSuccess:()=>void;mandatory?:boolean;standalone?:boolean}){
  const [step,setStep]=useState<'init'|'stepup'|'qr'|'codes'>('init');
  const [challenge,setChallenge]=useState<SetupChallenge|null>(null);
  const [password,setPassword]=useState('');
  const [code,setCode]=useState('');
  const [recoveryCodes,setRecoveryCodes]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copiedKey,setCopiedKey]=useState(false);
  const [copiedCodes,setCopiedCodes]=useState(false);
  const toast=useToast();

  const startSetup=useCallback(async()=>{
    setBusy(true);
    setError('');
    try{
      const res=await api.post<SetupChallenge>('/auth/2fa/setup',{});
      setChallenge(res);
      setStep('qr');
    }catch(err:any){
      if(err.status===403||err.code==='STEP_UP_REQUIRED'){
        setStep('stepup');
      }else{
        setError(err.message||'Não foi possível iniciar a configuração.');
      }
    }finally{
      setBusy(false);
    }
  },[]);

  const setupStarted=useRef(false);
  useEffect(()=>{
    if(setupStarted.current)return;
    setupStarted.current=true;
    void startSetup();
  },[startSetup]);

  const handleStepUp=async(e:React.FormEvent)=>{
    e.preventDefault();
    setBusy(true);
    setError('');
    try{
      await api.post('/auth/reauthenticate',{password});
      setPassword('');
      await startSetup();
    }catch(err:any){
      setError(err.message||'Senha incorreta.');
    }finally{
      setBusy(false);
    }
  };

  const handleVerify=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(!challenge)return;
    setBusy(true);
    setError('');
    try{
      const res=await api.post<{recovery_codes:string[]}>('/auth/2fa/verify',{
        challenge_id:challenge.challenge_id,
        code:code.trim(),
      });
      setRecoveryCodes(res.recovery_codes||[]);
      setStep('codes');
    }catch(err:any){
      setError(err.message||'Código incorreto ou expirado. Tente novamente.');
    }finally{
      setBusy(false);
    }
  };

  const copyManualKey=()=>{
    if(!challenge)return;
    navigator.clipboard.writeText(challenge.manual_key);
    setCopiedKey(true);
    setTimeout(()=>setCopiedKey(false),2000);
    toast('Chave manual copiada para a área de transferência.','info');
  };

  const copyAllCodes=()=>{
    navigator.clipboard.writeText(recoveryCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(()=>setCopiedCodes(false),2000);
    toast('Códigos de recuperação copiados!','success');
  };

  const downloadCodesFile=()=>{
    const content=`CHECKPOINT COSMOS - CÓDIGOS DE RECUPERAÇÃO DE USO ÚNICO\nGerados em: ${new Date().toISOString()}\n\nGuarde estes códigos em local seguro. Cada código só pode ser usado uma única vez.\n\n`+recoveryCodes.join('\n')+'\n';
    const blob=new Blob([content],{type:'text/plain;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;
    link.download='checkpoint-codigos-recuperacao.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  const content = (
      <div className="two-factor-setup-flow">
        {step==='init'&&(
          <div style={{textAlign:'center',padding:'24px'}}><Spinner/><p className="muted small" style={{marginTop:'12px'}}>Iniciando configuração segura...</p></div>
        )}

        {step==='stepup'&&(
          <form className="stack" onSubmit={handleStepUp}>
            <p className="muted small">
              Por segurança, confirme sua senha de acesso antes de vincular um novo autenticador.
            </p>
            <Field label="Sua senha atual">
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
                value={password}
                onChange={e=>{setPassword(e.target.value);setError('');}}
                autoFocus
              />
            </Field>
            {error&&<p className="error-text" role="alert">{error}</p>}
            <div className="modal-actions">
              {!mandatory&&<Button type="button" onClick={onClose}>Cancelar</Button>}
              <Button type="submit" variant="primary" disabled={busy||!password}>
                {busy?<Spinner/>:'Confirmar senha e continuar'}
              </Button>
            </div>
          </form>
        )}

        {step==='qr'&&challenge&&(
          <form className="stack" onSubmit={handleVerify}>
            <div className="qr-container" style={{display:'flex',flexDirection:'column',alignItems:'center',gap:'12px',padding:'12px',background:'rgba(255,255,255,0.03)',borderRadius:'8px'}}>
              <img src={challenge.qr_data_url} alt="QR Code para escaneamento no aplicativo autenticador" style={{borderRadius:'8px',width:'180px',height:'180px',background:'#fff',padding:'8px'}}/>
              <p className="muted small" style={{textAlign:'center',maxWidth:'320px'}}>
                Escaneie o QR Code com seu autenticador. Se estiver usando o próprio celular, copie a chave manual abaixo e escolha adicionar por chave no aplicativo.
              </p>
            </div>

            <div className="manual-key-box" style={{background:'rgba(255,255,255,0.02)',padding:'10px 14px',borderRadius:'6px',border:'1px solid var(--border)'}}>
              <span className="small muted">Ou digite esta chave manualmente:</span>
              <div className="row between" style={{alignItems:'center',marginTop:'6px',gap:'8px'}}>
                <code style={{fontSize:'13px',fontWeight:600,letterSpacing:'1px',wordBreak:'break-all'}}>{challenge.manual_key}</code>
                <Button type="button" variant="ghost" onClick={copyManualKey} style={{padding:'4px 8px',fontSize:'12px'}}>
                  {copiedKey?<Check size={14}/>:<Copy size={14}/>} {copiedKey?'Copiado':'Copiar'}
                </Button>
              </div>
            </div>

            <p className="muted small" style={{marginTop:'4px'}}>
              Você pode trocar para o aplicativo autenticador e voltar a esta tela: o QR Code e a chave permanecem os mesmos durante a configuração (até 20 minutos). O código numérico do aplicativo muda a cada 30 segundos, e isso é normal.
            </p>

            <Field label="Código de 6 dígitos gerado pelo aplicativo">
              <input
                className="input totp-input-box"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                onChange={e=>{setCode(e.target.value.replace(/\D/g,''));setError('');}}
                placeholder="000000"
                autoFocus
              />
            </Field>

            {error&&<p className="error-text" role="alert">{error}</p>}

            <div className="modal-actions">
              {!mandatory&&<Button type="button" onClick={onClose}>Cancelar</Button>}
              <Button type="submit" variant="primary" disabled={busy||code.length!==6}>
                {busy?<Spinner/>:'Validar e ativar 2FA'}
              </Button>
            </div>
          </form>
        )}

        {step==='codes'&&(
          <div className="stack">
            <div className="alert-box" style={{background:'rgba(34,197,94,0.1)',border:'1px solid rgba(34,197,94,0.3)',borderRadius:'8px',padding:'12px'}}>
              <strong style={{color:'var(--success, #22c55e)'}}>Autenticação em duas etapas ativada com sucesso!</strong>
              <p className="small" style={{marginTop:'4px'}}>
                Guarde estes <strong>códigos de recuperação</strong> agora. Eles são a única forma de recuperar seu acesso caso perca o celular. <strong>Eles não serão exibidos novamente!</strong>
              </p>
            </div>

            <div className="recovery-codes-grid" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',padding:'12px',background:'rgba(0,0,0,0.2)',borderRadius:'6px',border:'1px solid var(--border)'}}>
              {recoveryCodes.map((rc,i)=>(
                <code key={i} style={{fontSize:'12px',letterSpacing:'1px',padding:'4px 8px',background:'rgba(255,255,255,0.04)',borderRadius:'4px',textAlign:'center'}}>
                  {rc}
                </code>
              ))}
            </div>

            <div className="row" style={{gap:'8px',flexWrap:'wrap'}}>
              <Button type="button" variant="secondary" onClick={copyAllCodes}>
                {copiedCodes?<Check size={16}/>:<Copy size={16}/>} {copiedCodes?'Copiados!':'Copiar todos os códigos'}
              </Button>
              <Button type="button" variant="secondary" onClick={downloadCodesFile}>
                <Download size={16}/> Baixar arquivo (.txt)
              </Button>
            </div>

            <div className="modal-actions" style={{marginTop:'16px'}}>
              <Button type="button" variant="primary" onClick={onSuccess}>
                Concluir e voltar ao sistema
              </Button>
            </div>
          </div>
        )}
      </div>
  );
  return standalone ? (
    <div className="login-page auth-challenge-page">
      <main className="auth-challenge-main"><section className="auth-flow-card">
        <div className="row between" style={{marginBottom:'18px',flexWrap:'wrap',gap:'12px'}}>
          <Button type="button" variant="secondary" onClick={onClose} aria-label="Voltar ao login"><ArrowLeft size={16}/> Voltar ao login</Button>
          <span className="muted small">Configuração protegida</span>
        </div>
        <div className="section-title"><ShieldCheck size={22}/><h2>Configurar autenticação em duas etapas</h2></div>
        <p className="muted">Sua senha já foi confirmada no login. Vincule o autenticador para liberar seu acesso ao COSMOS.</p>
        {content}
      </section></main>
    </div>
  ) : <Modal title="Configurar autenticação em duas etapas" onClose={mandatory?()=>{}:onClose}>{content}</Modal>;
}

function TwoFactorRegenerateModal({onClose,onSuccess}:{onClose:()=>void;onSuccess:()=>void}){
  const [password,setPassword]=useState('');
  const [totp,setTotp]=useState('');
  const [codes,setCodes]=useState<string[]>([]);
  const [step,setStep]=useState<'confirm'|'codes'>('confirm');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  const toast=useToast();

  const handleConfirm=async(e:React.FormEvent)=>{
    e.preventDefault();
    setBusy(true);
    setError('');
    try{
      await api.post('/auth/reauthenticate',{password,totp_code:totp.trim()});
      const res=await api.post<{recovery_codes:string[]}>('/auth/2fa/recovery/regenerate',{});
      setCodes(res.recovery_codes||[]);
      setStep('codes');
    }catch(err:any){
      setError(err.message||'Não foi possível confirmar sua identidade.');
    }finally{
      setBusy(false);
    }
  };

  const copyCodes=()=>{
    navigator.clipboard.writeText(codes.join('\n'));
    setCopied(true);
    setTimeout(()=>setCopied(false),2000);
    toast('Códigos copiados!','success');
  };

  return (
    <Modal title="Gerar novos códigos de recuperação" onClose={step==='codes'?onSuccess:onClose}>
      {step==='confirm'?(
        <form className="stack" onSubmit={handleConfirm}>
          <p className="muted small">
            Gerar novos códigos de recuperação invalidará imediatamente todos os códigos anteriores.
          </p>
          <Field label="Sua senha atual">
            <input className="input" type="password" required value={password} onChange={e=>setPassword(e.target.value)} autoFocus/>
          </Field>
          <Field label="Código do autenticador (6 dígitos)">
            <input className="input totp-input-box" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={totp} onChange={e=>setTotp(e.target.value.replace(/\D/g,''))} placeholder="000000"/>
          </Field>
          {error&&<p className="error-text" role="alert">{error}</p>}
          <div className="modal-actions">
            <Button type="button" onClick={onClose}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={busy||!password||totp.length!==6}>
              {busy?<Spinner/>:'Confirmar e gerar novos códigos'}
            </Button>
          </div>
        </form>
      ):(
        <div className="stack">
          <p className="small">Guarde estes novos códigos. Os anteriores foram cancelados.</p>
          <div className="recovery-codes-grid" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',padding:'12px',background:'rgba(0,0,0,0.2)',borderRadius:'6px',border:'1px solid var(--border)'}}>
            {codes.map((rc,i)=>(
              <code key={i} style={{fontSize:'12px',letterSpacing:'1px',padding:'4px 8px',background:'rgba(255,255,255,0.04)',borderRadius:'4px',textAlign:'center'}}>{rc}</code>
            ))}
          </div>
          <div className="row" style={{gap:'8px'}}>
            <Button type="button" variant="secondary" onClick={copyCodes}>
              {copied?<Check size={16}/>:<Copy size={16}/>} {copied?'Copiados!':'Copiar códigos'}
            </Button>
          </div>
          <div className="modal-actions">
            <Button type="button" variant="primary" onClick={onSuccess}>Concluir</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

