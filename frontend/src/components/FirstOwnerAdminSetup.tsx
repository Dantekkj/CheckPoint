import {useEffect,useState} from 'react';
import {Crown,ShieldCheck,AlertCircle} from 'lucide-react';
import {api} from '../lib/api';
import {Button} from './ui';

type Status={eligible:boolean;two_factor_ready:boolean};

export default function FirstOwnerAdminSetup({user,onPromoted}:{user:any;onPromoted:()=>void}){
  const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [password,setPassword]=useState(''),[code,setCode]=useState(''),[confirmation,setConfirmation]=useState(''),[stepUpNeeded,setStepUpNeeded]=useState(false);
  useEffect(()=>{let alive=true;api.get<Status>('/auth/setup/admin-master/status').then(value=>{if(alive)setStatus(value);}).catch(()=>{});return()=>{alive=false;};},[user.id,user.totp_enabled]);
  if(!status?.eligible)return null;
  const phrase=`PROMOVER ${user.email}`;
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();setError('');setBusy(true);
    try{
      if(confirmation!==phrase)throw new Error('Digite a frase de confirmação exatamente como exibida.');
      if(stepUpNeeded)await api.post('/auth/reauthenticate',{password,totp_code:code.replace(/\s+/g,'')});
      await api.post('/auth/setup/admin-master',{confirmation});
      onPromoted();
    }catch(err:any){
      if(err.status===403 && !stepUpNeeded && (err.message||'').includes('Confirme')){
        setStepUpNeeded(true);
        setError('Para continuar, confirme sua senha e um código novo do autenticador.');
      }else setError(err.message||'Não foi possível ativar Admin Master.');
    }finally{setBusy(false);}
  };
  return <section className="card settings-card first-admin-setup" aria-labelledby="first-admin-setup-title">
    <div className="section-title"><Crown size={20}/><h2 id="first-admin-setup-title">Ativar o primeiro Admin Master</h2></div>
    <p className="muted">Como responsável pela primeira configuração deste computador, você pode habilitar a administração completa pelo site. Isso dá acesso às equipes, políticas e configuração da IA.</p>
    {!status.two_factor_ready ? <p className="muted">Primeiro configure e confirme a autenticação em duas etapas (2FA) na seção <strong>Segurança</strong> acima. Depois volte aqui.</p> : <>
      <p className="muted small"><ShieldCheck size={15} style={{verticalAlign:'middle'}}/> Confirme a frase abaixo. Se a verificação recente do 2FA tiver expirado, o sistema também solicitará sua senha e um novo código do autenticador. Sua sessão será encerrada após a ativação.</p>
      <form onSubmit={submit} className="first-admin-form">
        {stepUpNeeded&&<>
          <label className="field"><span>Senha atual</span><input className="input" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required disabled={busy}/></label>
          <label className="field"><span>Código novo de 6 dígitos do autenticador</span><input className="input" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} required disabled={busy}/></label>
        </>}
        <label className="field"><span>Digite exatamente: <code>{phrase}</code></span><input className="input" value={confirmation} onChange={e=>setConfirmation(e.target.value)} autoComplete="off" required disabled={busy}/></label>
        {error&&<p className="error-text" role="alert"><AlertCircle size={15} style={{verticalAlign:'middle'}}/> {error}</p>}
        <Button type="submit" variant="primary" disabled={busy}>{busy?'Confirmando...':'Ativar Admin Master'}</Button>
      </form>
    </>}
  </section>;
}
