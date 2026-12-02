import {useEffect,useState} from 'react';
import {UserPlus,Mail,User,Lock,ShieldCheck,ArrowLeft} from 'lucide-react';
import {api} from '../lib/api';
import {Button} from './ui';

type Props={onBack:()=>void};
export default function Registration({onBack}:Props){
  const [name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState(''),
    [confirm,setConfirm]=useState(''),[team,setTeam]=useState(''),[teams,setTeams]=useState<{id:string;name:string}[]>([]),
    [busy,setBusy]=useState(false),[done,setDone]=useState(false),[error,setError]=useState('');
  useEffect(()=>{api.get('/auth/registration-teams').then(d=>setTeams(d.teams||[])).catch(()=>{});},[]);
  async function submit(e:React.FormEvent){
    e.preventDefault();setError('');
    if(password!==confirm){setError('As senhas não conferem.');return;}
    if(password.length<8||new TextEncoder().encode(password).length>72){setError('Use uma senha de 8 a 72 bytes.');return;}
    setBusy(true);
    try{await api.post('/auth/register',{name,email,password,requested_team_id:team||null});setDone(true);}
    catch(err:any){setError(err.message||'Não foi possível enviar a solicitação.');}
    finally{setBusy(false);}
  }
  return <div className="login-page"><main className="login-layout">
    <section className="login-story"><span className="eyebrow">CHECKPOINT COSMOS</span><h1>Seu lugar<br/><span>no universo.</span></h1>
      <p>Solicite acesso à organização. Seu cargo será definido por um responsável.</p></section>
    <section className="login-form-card"><span className="eyebrow">SOLICITAÇÃO DE ACESSO</span>
      {done?<><h2>Solicitação enviada!</h2><p className="muted">Sua conta está aguardando aprovação de um responsável. Você só poderá entrar após a aprovação e a configuração do autenticador 2FA.</p>
        <Button variant="primary" onClick={onBack}>Voltar ao login</Button></>:<><h2>Peça seu acesso.</h2>
        <form onSubmit={submit} className="stack">
          <label className="field"><span>Nome completo</span><input className="input" value={name} onChange={e=>setName(e.target.value)} required minLength={2} maxLength={120} autoComplete="name"/></label>
          <label className="field"><span>E-mail</span><input className="input" type="email" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254} autoComplete="email"/></label>
          {teams.length>0&&<label className="field"><span>Equipe desejada (opcional)</span><select className="select" value={team} onChange={e=>setTeam(e.target.value)}><option value="">Responsável definirá depois</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
          <label className="field"><span>Senha</span><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} maxLength={72} autoComplete="new-password"/></label>
          <label className="field"><span>Confirme a senha</span><input className="input" type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={8} autoComplete="new-password"/></label>
          {error&&<p role="alert" className="error-text">{error}</p>}
          <Button variant="primary" disabled={busy} type="submit"><UserPlus size={16}/> {busy?'Enviando…':'Solicitar entrada'}</Button>
        </form><p className="muted small">O cadastro não concede acesso automático. Não é possível escolher seu cargo.</p></>}
      <button className="text-link" onClick={onBack}><ArrowLeft size={16}/> Voltar para o login</button>
    </section>
  </main></div>;
}
