import {useState} from 'react';
import {CheckCheck,Sun,Moon,User,Mail,BriefcaseBusiness,Lock,Eye,EyeOff,ShieldCheck,ArrowRight,AlertCircle} from 'lucide-react';
import {api} from '../lib/api';
import {Button} from './ui';
import {Planet} from './Cosmos';

type Props={onComplete:(user:any)=>void;onAlreadyConfigured:()=>void;toggleTheme:()=>void;resolved:string};

/** Primeiro uso somente. Outros colaboradores recebem acesso de um gestor. */
export default function FirstRunSetup({onComplete,onAlreadyConfigured,toggleTheme,resolved}:Props){
  const [name,setName]=useState(''),[email,setEmail]=useState(''),[position,setPosition]=useState('');
  const [password,setPassword]=useState(''),[confirm,setConfirm]=useState('');
  const [showPassword,setShowPassword]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
  const submit=async(e:React.FormEvent<HTMLFormElement>)=>{
    e.preventDefault();setError('');setConflict(false);
    if(name.trim().length<2){setError('Informe seu nome completo.');return;}
    if(password.length<8){setError('Sua senha precisa ter pelo menos 8 caracteres.');return;}
    if(new TextEncoder().encode(password).length>72){setError('Sua senha deve ter até 72 bytes.');return;}
    if(password!==confirm){setError('A confirmação da senha não confere.');return;}
    setLoading(true);
    try{
      await api.post('/auth/setup/first-leader',{name:name.trim(),email:email.trim(),position:position.trim(),password});
      const login=await api.post('/auth/login',{email:email.trim(),password});
      onComplete(login.user);
    }catch(err:any){
      if(err.status===409)setConflict(true);
      setError(err.message||'Não foi possível concluir a configuração.');
    }finally{setLoading(false);}
  };
  return <div className="login-page">
    <header className="login-header"><a className="brand" href="/" title="CheckPoint COSMOS"><span className="brand-symbol"><CheckCheck size={25}/></span><span>CheckPoint<span className="brand-caption">C O S M O S</span></span></a><button className="icon-button" aria-label="Alternar tema" onClick={toggleTheme}>{resolved==='dark'?<Sun/>:<Moon/>}</button></header>
    <main className="login-layout">
      <section className="login-story">
        <span className="eyebrow"><span className="live-dot"/> SEU WORKSPACE, SEU PRIMEIRO PASSO</span>
        <h1>Seu universo<br/>começa <span>por aqui.</span></h1>
        <p>Configure a primeira conta de líder e comece a organizar sua equipe.</p>
        <Planet large/>
        <div className="login-coordinates"><span>01 / CONFIGURAR</span><span>02 / CONVIDAR</span><span>03 / COLABORAR</span></div>
      </section>
      <section className="login-form-card first-run-card">
        <div className="login-glow-aura" aria-hidden="true"/>
        <span className="eyebrow">PRIMEIRA CONFIGURAÇÃO</span>
        <h2>Crie seu workspace.</h2>
        <p className="muted">Este formulário só aparece quando ainda não existem usuários. Sua conta inicial será de <strong>líder</strong>. As demais pessoas serão cadastradas na área Equipe.</p>
        <form onSubmit={submit}>
          <div className="field"><label htmlFor="setup-name">Seu nome</label><div className="login-input-group"><User className="login-input-icon" size={16}/><input id="setup-name" className="input" value={name} onChange={e=>setName(e.target.value)} autoComplete="name" placeholder="Nome e sobrenome" required minLength={2} maxLength={120} disabled={loading}/></div></div>
          <div className="field"><label htmlFor="setup-email">Seu e-mail</label><div className="login-input-group"><Mail className="login-input-icon" size={16}/><input id="setup-email" className="input" type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" placeholder="voce@empresa.com" required maxLength={254} disabled={loading}/></div></div>
          <div className="field"><label htmlFor="setup-position">Seu cargo ou função (opcional)</label><div className="login-input-group"><BriefcaseBusiness className="login-input-icon" size={16}/><input id="setup-position" className="input" value={position} onChange={e=>setPosition(e.target.value)} placeholder="Ex.: Gestor de projetos" maxLength={120} disabled={loading}/></div></div>
          <div className="field"><label htmlFor="setup-password">Crie uma senha</label><div className="login-input-group password-field"><Lock className="login-input-icon" size={16}/><input id="setup-password" className="input" type={showPassword?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} placeholder="No mínimo 8 caracteres" required disabled={loading}/><button type="button" onClick={()=>setShowPassword(v=>!v)} aria-label={showPassword?'Ocultar senha':'Mostrar senha'}>{showPassword?<EyeOff size={15}/>:<Eye size={15}/>}</button></div></div>
          <div className="field"><label htmlFor="setup-confirm">Confirme sua senha</label><div className="login-input-group"><ShieldCheck className="login-input-icon" size={16}/><input id="setup-confirm" className="input" type={showPassword?'text':'password'} value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} placeholder="Repita a senha" required disabled={loading}/></div></div>
          {error&&<div className="login-error-badge" role="alert"><AlertCircle size={15}/><span>{error}</span></div>}
          {conflict&&<button className="text-link" type="button" onClick={onAlreadyConfigured}>Ir para a tela de login</button>}
          <Button variant="primary" className="login-submit" type="submit" disabled={loading}>{loading?'Configurando seu workspace...':<>Criar workspace <ArrowRight size={18}/></>}</Button>
        </form>
        <div className="login-security"><ShieldCheck size={16}/><span>Nenhuma senha padrão. O Admin Master continua protegido por configuração separada e 2FA.</span></div>
      </section>
    </main>
    <footer className="login-footer"><span>© {new Date().getFullYear()} CheckPoint</span><span>Feito para equipes que vão além.</span></footer>
  </div>;
}
