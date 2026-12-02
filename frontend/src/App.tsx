import {lazy,Suspense,useEffect,useState} from 'react';
import {LayoutDashboard,ListTodo,Users,Files,MessagesSquare,CalendarDays,Settings,Search,Bell,Sun,Moon,ChevronDown,ChevronLeft,ChevronRight,LogOut,Plus,CheckCheck,Orbit,ArrowUpRight,Focus,Menu,X,Command,Radio,ArrowRight,ShieldCheck,SlidersHorizontal,User,Lock,Eye,EyeOff,KeyRound,Sparkles,AlertCircle} from 'lucide-react';
import {api,navigate,dateLabel} from './lib/api';
import {Avatar,Button,Empty,Modal,PageHeader,Skeleton,useToast,Spinner} from './components/ui';
import {Planet,Starfield} from './components/Cosmos';
import AdminSettings from './components/AdminSettings';
import SecuritySettings, {TwoFactorSetupModal} from './components/SecuritySettings';
import ProfileSettings from './components/ProfileSettings';
import AssistantDrawer from './components/AssistantDrawer';
import UsersAdmin from './components/UsersAdmin';
import AiTechnicalSettings from './components/AiTechnicalSettings';
import TeamsManagement from './components/TeamsManagement';
import {isAdminMaster,isManager,roleLabel} from './lib/authorization';
import Dashboard from './pages/Dashboard';
import Tasks from './pages/Tasks';
import Team from './pages/Team';
import Calendar from './pages/Calendar';
const Documents=lazy(()=>import('./pages/Documents'));
const Messages=lazy(()=>import('./pages/Messages'));
const Requests=lazy(()=>import('./pages/Requests'));
const nav=[{id:'dashboard',name:'Visão geral',icon:LayoutDashboard},{id:'tasks',name:'Tarefas',icon:ListTodo},{id:'requests',name:'Solicitações',icon:Orbit},{id:'calendar',name:'Calendário',icon:CalendarDays},{id:'users',name:'Usuários',icon:Users},{id:'team',name:'Equipe',icon:Users},{id:'documents',name:'Documentos',icon:Files},{id:'messages',name:'Ramais e mensagens',icon:MessagesSquare}];
export type Preferences={theme:'system'|'dark'|'light';effects:'full'|'reduced'|'off';focus:boolean;notifications:boolean;highContrast:boolean;largeText:boolean};
const defaults:Preferences={theme:'system',effects:'full',focus:false,notifications:true,highContrast:false,largeText:false};
function initialPreferences(){try{return {...defaults,...JSON.parse(localStorage.getItem('cosmos-preferences')||'{}')};}catch{return defaults;}}
function Brand(){return <a className="brand" href="#/dashboard" title="CheckPoint COSMOS"><span className="brand-symbol"><CheckCheck size={25}/></span><span>CheckPoint<span className="brand-caption">C O S M O S</span></span></a>;}
export default function App(){
  const [loggingOut,setLoggingOut]=useState(false);
  const [user,setUser]=useState<any>(null),[boot,setBoot]=useState(true),[bootError,setBootError]=useState(''),[page,setPage]=useState(()=>location.hash.slice(2).split('?')[0]||'dashboard'),[refreshKey,setRefreshKey]=useState(0),[connection,setConnection]=useState('connecting'),[menu,setMenu]=useState(false),[collapsed,setCollapsed]=useState(false),[search,setSearch]=useState(false),[notifications,setNotifications]=useState(false),[assistant,setAssistant]=useState(false),[noticeCount,setNoticeCount]=useState(0),[prefs,setPrefs]=useState<Preferences>(initialPreferences),[resolved,setResolved]=useState('dark'),[convergeStars,setConvergeStars]=useState(false);
  const toast=useToast();
  useEffect(()=>{localStorage.removeItem('chechpoint_token');localStorage.removeItem('chechpoint_user');api.get('/auth/me').then(d=>setUser(d.user||d)).catch(e=>{if(e.status!==401)setBootError(e.message);}).finally(()=>setBoot(false));},[]);
  useEffect(()=>{const route=()=>{setPage(location.hash.slice(2).split('?')[0]||'dashboard');setRefreshKey(v=>v+1);setMenu(false);window.scrollTo({top:0,behavior:'instant'});};const expired=()=>{setUser(null);toast('Sua sessão expirou. Entre novamente.','info');};addEventListener('hashchange',route);addEventListener('session-expired',expired);return()=>{removeEventListener('hashchange',route);removeEventListener('session-expired',expired);};},[]);
  useEffect(()=>{const m=matchMedia('(prefers-color-scheme: dark)');const apply=()=>{const theme=prefs.theme==='system'?(m.matches?'dark':'light'):prefs.theme;setResolved(theme);document.documentElement.dataset.theme=theme;document.documentElement.dataset.effects=prefs.focus?'off':prefs.effects;document.documentElement.dataset.contrast=String(prefs.highContrast);document.documentElement.dataset.largeText=String(prefs.largeText);};apply();localStorage.setItem('cosmos-preferences',JSON.stringify(prefs));m.addEventListener('change',apply);return()=>m.removeEventListener('change',apply);},[prefs]);
  useEffect(()=>{const visibility=()=>document.documentElement.classList.toggle('page-hidden',document.hidden);document.addEventListener('visibilitychange',visibility);return()=>document.removeEventListener('visibilitychange',visibility);},[]);
  useEffect(()=>{if(!user?.auth_complete)return;let active=true;api.get('/preferences').then(d=>{if(active)setPrefs(p=>({...p,...(d.preferences||d)}));}).catch(()=>{});return()=>{active=false;};},[user?.id]);
  useEffect(()=>{if(!user?.auth_complete||prefs.effects!=='full'||prefs.focus||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const root=document.querySelector('main');if(!root)return;const seen=new WeakSet<Element>();const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.remove('reveal-pending');entry.target.classList.add('reveal-visible');observer.unobserve(entry.target);}}),{threshold:.08});const scan=()=>root.querySelectorAll('.card').forEach(card=>{if(seen.has(card))return;seen.add(card);if(card.getBoundingClientRect().top>innerHeight){card.classList.add('reveal-pending');observer.observe(card);}});scan();const changes=new MutationObserver(scan);changes.observe(root,{childList:true,subtree:true});return()=>{changes.disconnect();observer.disconnect();root.querySelectorAll('.reveal-pending').forEach(e=>e.classList.remove('reveal-pending'));};},[user?.id,page,prefs.effects,prefs.focus]);
  useEffect(()=>{if(!user?.auth_complete||user.role==='guest')return;api.get('/notifications').then(d=>setNoticeCount(d.unread??d.unread_count??(d.notifications||d.items||d).filter?.((n:any)=>!n.is_read).length??0)).catch(()=>{});},[user?.id,refreshKey]);
  useEffect(()=>{if(!user?.auth_complete||user.role==='guest')return;let socket:WebSocket|null=null,timer:ReturnType<typeof setTimeout>,refreshTimer:ReturnType<typeof setTimeout>,closed=false,attempt=0;
    const connect=()=>{if(closed)return;setConnection('connecting');socket=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws`);socket.onopen=()=>{attempt=0;setConnection('online');};socket.onmessage=e=>{try{const event=JSON.parse(e.data);if(['connected','pong'].includes(event.type))return;clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>setRefreshKey(v=>v+1),160);}catch{/* Invalid payload cannot change UI. */}};socket.onclose=()=>{if(!closed){setConnection('offline');timer=setTimeout(connect,Math.min(1000*2**attempt++,30000));}};socket.onerror=()=>socket?.close();};connect();const online=()=>{if(socket?.readyState!==WebSocket.OPEN){clearTimeout(timer);socket?.close();connect();}};addEventListener('online',online);return()=>{closed=true;clearTimeout(timer);clearTimeout(refreshTimer);socket?.close();removeEventListener('online',online);};
  },[user?.id]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(v=>!v);}if(e.key==='Escape')setMenu(false);};addEventListener('keydown',key);return()=>removeEventListener('keydown',key);},[]);
  async function updatePrefs(update:Partial<Preferences>){const next={...prefs,...update};setPrefs(next);if(user){try{await api.patch('/preferences',next);}catch(e:any){toast(`Preferência salva neste dispositivo. ${e.message}`,'error');}}}
  const logout=async()=>{try{await api.post('/auth/logout');setLoggingOut(true);setAssistant(false);setNotifications(false);setTimeout(()=>{setUser(null);setLoggingOut(false);navigate('dashboard');},450);}catch(e:any){toast(e.message,'error');}};
  if(boot)return <div className="boot"><Brand/><Spinner/><p>Preparando seu espaço de trabalho…</p></div>;
  const toggleTheme=()=>updatePrefs({theme:resolved==='dark'?'light':'dark'});
  if(!user)return <><Starfield enabled={prefs.effects==='full'&&!prefs.focus} converge={convergeStars}/><Login onLogin={setUser} toggleTheme={toggleTheme} resolved={resolved} error={bootError} onStarConverge={setConvergeStars}/></>;
  // NUNCA renderizar a Dashboard nem inicializar WebSocket enquanto a sessão for parcial.
  const reloadIdentity=async()=>{try{const result=await api.get('/auth/me');setUser(result.user||result);}catch{setUser(null);}};
  // Mesmo se a sessão parcial tiver expirado, o usuário pode retornar ao login.
  // Não oferece acesso à Dashboard e tenta revogar o cookie no servidor.
  const cancelPartialLogin=async()=>{
    try{await api.post('/auth/logout');}catch{/* Sessão parcial já expirada ou sem rede. */}
    setUser(null);navigate('dashboard');
  };
  // Three independent screens: credentials -> 2FA -> COSMOS. The shell never mounts with a partial session.
  if(user.totp_enabled && !user.force_2fa_setup && !user.second_factor_verified) return <TwoFactorLoginPage onSuccess={setUser} onCancel={cancelPartialLogin}/>;
  if(!user.totp_enabled || user.force_2fa_setup) return <TwoFactorSetupModal mandatory standalone onClose={cancelPartialLogin} onSuccess={()=>void reloadIdentity()}/>;
  if(user.must_change_password) return <div className="password-enrollment-page"><Starfield enabled={prefs.effects==='full'&&!prefs.focus}/><div className="password-enrollment-heading"><Brand/><p className="muted">Autenticação concluída. Defina sua senha pessoal para desbloquear o COSMOS.</p></div><MandatoryPasswordChangeModal user={user} onDone={()=>void reloadIdentity()}/></div>;
  if(!user.auth_complete) return <div className="boot"><Spinner/><p>Conclua a autenticação para continuar.</p><Button onClick={logout}>Sair</Button></div>;
  if(user.role==='guest') return <GuestWorkspace user={user} onLogout={logout}/>;
  const managementAccess=user.role==='admin_master'||(user.role==='admin'&&!!user.can_manage_users);
  const teamAdministration=user.role==='admin_master'||(user.role==='admin'&&!!user.can_manage_teams);
  const aiAdministration=user.role==='admin_master'||(user.role==='admin'&&!!user.can_configure_ai);
  const current=nav.find(n=>n.id===page);
  return <div className={`app ${collapsed?'sidebar-collapsed':''} ${prefs.focus?'focus-mode':''} ${loggingOut?'cosmos-signing-out':''}`}><Starfield enabled={prefs.effects==='full'&&!prefs.focus}/><a className="skip-link" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById('main-content')?.focus();}}>Pular para o conteúdo</a>
    {menu&&<button className="mobile-scrim" aria-label="Fechar navegação" onClick={()=>setMenu(false)}/>}
    <aside className={`sidebar ${menu?'sidebar-open':''}`} aria-label="Navegação principal"><Brand/><button className="mobile-close icon-button" aria-label="Fechar navegação" onClick={()=>setMenu(false)}><X/></button><div className="workspace-switch"><span className="workspace-icon">C</span><div><strong>Meu workspace</strong><small>Equipe CheckPoint</small></div></div><span className="nav-label">ESPAÇO DE TRABALHO</span><nav>{nav.filter(n=>n.id!=='users'||managementAccess).map(n=><a key={n.id} className={`nav-link ${page===n.id?'active':''}`} href={`#/${n.id}`} title={n.name} aria-current={page===n.id?'page':undefined}><n.icon size={19}/><span>{n.name}</span>{n.id==='requests'&&<span className="nav-new">NOVO</span>}</a>)}</nav>{(teamAdministration||aiAdministration||isAdminMaster(user))&&<><span className="nav-label admin-nav-label">ADMINISTRAÇÃO</span><nav aria-label="Área administrativa">
       {teamAdministration&&<a className={`nav-link ${page==='teams-admin'?'active':''}`} href="#/teams-admin"><Users size={19}/><span>Equipes</span></a>}
       {aiAdministration&&user.role==='admin'&&<a className={`nav-link ${page==='ai-settings'?'active':''}`} href="#/ai-settings"><Sparkles size={19}/><span>Configurar IA</span></a>}
       {isAdminMaster(user)&&<a className={`nav-link ${page==='administration'?'active':''}`} href="#/administration"><ShieldCheck size={19}/><span>Centro administrativo</span></a>}
       </nav></>}
       <div className="sidebar-bottom"><a className={`nav-link ${page==='settings'?'active':''}`} href="#/settings"><Settings size={19}/><span>Configurações</span></a><button className={`nav-link ${prefs.focus?'active':''}`} onClick={()=>updatePrefs({focus:!prefs.focus})} aria-pressed={prefs.focus}><Focus size={19}/><span>Modo foco</span><kbd>◎</kbd></button><div className="sidebar-profile"><button type="button" className="profile-shortcut" title="Editar meu perfil" aria-label="Abrir meu perfil" onClick={()=>navigate('profile')}><Avatar name={user.name} src={user.avatar_url}/><span><strong>{user.name}</strong><small>{isAdminMaster(user)?roleLabel(user.role):user.position||roleLabel(user.role)}</small></span></button><button className="icon-button" aria-label="Sair da conta" onClick={logout}><LogOut size={17}/></button></div></div></aside>
    <div className="app-main"><header className="topbar"><div className="row"><button className="icon-button mobile-menu" aria-label="Abrir navegação" onClick={()=>setMenu(true)}><Menu size={21}/></button><button className="icon-button collapse-button" aria-label={collapsed?'Expandir menu':'Recolher menu'} onClick={()=>setCollapsed(v=>!v)}>{collapsed?<ChevronRight size={18}/>:<ChevronLeft size={18}/>}</button><span className="breadcrumb">Workspace <span>/</span> <strong>{current?.name||'Configurações'}</strong></span></div><div className="topbar-actions"><button className="search-trigger" aria-label="Buscar no seu universo ⌘ K" onClick={()=>setSearch(true)}><Search size={17}/><span>Buscar no seu universo</span><kbd>⌘ K</kbd></button><span className={`connection connection-${connection}`} title={connection==='online'?'Atualizações em tempo real':'Reconectando ao servidor'}><i/>{connection==='online'?'Em sincronia':'Reconectando'}</span><button className="icon-button" aria-label={resolved==='dark'?'Ativar tema claro':'Ativar tema escuro'} onClick={toggleTheme}>{resolved==='dark'?<Sun size={20}/>:<Moon size={20}/>}</button><button className="icon-button assistant-trigger" aria-label="Assistente CheckPoint" title="Assistente CheckPoint" onClick={()=>setAssistant(true)}><Sparkles size={20}/></button><button className="icon-button notification-trigger" aria-label={`Notificações, ${noticeCount} não lidas`} onClick={()=>setNotifications(true)}><Bell size={20}/>{noticeCount>0&&<span>{noticeCount>9?'9+':noticeCount}</span>}</button><button className="avatar-shortcut" title="Abrir meu perfil" aria-label="Editar meu perfil" onClick={()=>navigate('profile')}><Avatar name={user.name} small src={user.avatar_url}/></button></div></header>
    <main id="main-content" tabIndex={-1} className="main-content" key={page}><Suspense fallback={<Skeleton rows={5}/>}>
      {page==='dashboard'?<Dashboard user={user} refreshKey={refreshKey}/>:page==='tasks'?<Tasks user={user} refreshKey={refreshKey}/>:page==='team'?<Team user={user} refreshKey={refreshKey}/>:page==='users'&&managementAccess?<UsersAdmin user={user}/>:page==='calendar'?<Calendar user={user} refreshKey={refreshKey}/>:page==='documents'?<Documents user={user} refreshKey={refreshKey}/>:page==='messages'?<Messages user={user} refreshKey={refreshKey}/>:page==='requests'?<Requests user={user} refreshKey={refreshKey}/>:page==='settings'?<SettingsPage user={user} prefs={prefs} update={updatePrefs} onUserChange={u=>setUser((prev:any)=>({...prev,...u}))}/>:page==='profile'?<><PageHeader eyebrow="CONTA PESSOAL" title="Meu perfil" description="Atualize sua foto, nome e senha."/><ProfileSettings user={user} onUserChange={u=>setUser((prev:any)=>({...prev,...u}))}/></>:page==='administration'&&isAdminMaster(user)?<><PageHeader eyebrow="CENTRO DE COMANDO" title="Administração COSMOS" description="Gerencie políticas, auditoria e acessos por área."/><AdminSettings currentUser={user}/></>:page==='teams-admin'&&teamAdministration?<TeamsManagement/>:page==='ai-settings'&&aiAdministration?<><PageHeader eyebrow="ADMINISTRAÇÃO • TECNOLOGIA" title="Integração Gemini" description="Configuração técnica autorizada; políticas globais são exclusivas do Master."/><AiTechnicalSettings/></>:<Empty title="Página não encontrada" action={<Button onClick={()=>navigate('dashboard')}>Voltar à visão geral</Button>}/>}
    </Suspense><footer className="page-footer"><span><span className="footer-dot"/> CHECKPOINT COSMOS</span><span>Um novo espaço para fazer acontecer.</span></footer></main></div>
    {search&&<GlobalSearch onClose={()=>setSearch(false)}/>}{notifications&&<Notifications onClose={()=>setNotifications(false)} onRead={()=>setRefreshKey(v=>v+1)}/>}
    {assistant&&<AssistantDrawer user={user} onClose={()=>setAssistant(false)}/>}
      </div>;
}
function Login({onLogin,toggleTheme,resolved,error,onStarConverge}:{onLogin:(u:any)=>void;toggleTheme:()=>void;resolved:string;error:string;onStarConverge?:(v:boolean)=>void}){
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[state,setState]=useState<'idle'|'loading'|'success'|'error'>('idle'),[message,setMessage]=useState(error),[showPassword,setShowPassword]=useState(false);
  const handleInputFocus=()=>{if(state==='error'){setState('idle');setMessage('');}};
  const submit=async(e:React.FormEvent<HTMLFormElement>)=>{
    e.preventDefault();setState('loading');setMessage('');
    try{
      const res=await api.post('/auth/login',{email:email.trim(),password});
      setPassword(''); // Do not keep the password around for the second factor.
      if(!res.user)throw new Error('O servidor não retornou o estado da autenticação.');
      setState('success');
      onStarConverge?.(true);
      setTimeout(()=>{
        onStarConverge?.(false);
        onLogin(res.user);
        navigate('dashboard');
      },1200);
    }catch(err:any){
      onStarConverge?.(false);
      setState('error');
      const friendly=err.message||'Não foi possível conectar ao servidor. Verifique sua conexão.';
      setMessage(friendly);
    }
  };
  const isSuccess=state==='success',isError=state==='error',isLoading=state==='loading';
  return <div className="login-page">
    <header className="login-header"><Brand/><button className="icon-button" aria-label="Alternar tema" onClick={toggleTheme}>{resolved==='dark'?<Sun/>:<Moon/>}</button></header>
    <main className="login-layout">
      <section className="login-story">
        <span className="eyebrow"><span className="live-dot"/> SEU TRABALHO, EM OUTRA ÓRBITA</span>
        <h1>Grandes conquistas<br/>começam com um<br/><span>próximo passo.</span></h1>
        <p>Conecte pessoas, transforme ideias em entregas<br className="desktop-only"/> e explore o potencial da sua equipe.</p>
        <Planet large/>
        <div className="login-coordinates"><span>01 / CONECTAR</span><span>02 / CRIAR</span><span>03 / CONQUISTAR</span></div>
      </section>
      <section className={`login-form-card ${isLoading?'is-loading':''} ${isSuccess?'is-success':''} ${isError?'is-error':''}`}>
        <div className="login-glow-aura" aria-hidden="true"/>
        <span className="eyebrow">BEM-VINDO AO SEU WORKSPACE</span>
        <h2>Entre no seu universo.</h2>
        <p className="muted">Tudo o que sua equipe precisa, no mesmo espaço.</p>
        {isSuccess&&<div className="login-welcome-banner" role="status"><Sparkles size={18}/><span>Bem-vindo ao seu universo!</span></div>}
        <form onSubmit={submit}>
              <div className="field">
                <label htmlFor="login-username">Usuário</label>
                <div className="login-input-group">
                  <User size={16} className="login-input-icon" aria-hidden="true"/>
                  <input id="login-username" className="input" type="text" name="email" value={email} onChange={e=>{setEmail(e.target.value);handleInputFocus();}} onFocus={handleInputFocus} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="nomedocolaborador@checkpoint" required maxLength={254} disabled={isLoading||isSuccess}/>
                </div>
              </div>
              <div className="field">
                <label htmlFor="login-password">Senha</label>
                <div className="login-input-group password-field">
                  <Lock size={16} className="login-input-icon" aria-hidden="true"/>
                  <input id="login-password" className="input" name="password" type={showPassword?'text':'password'} value={password} onChange={e=>{setPassword(e.target.value);handleInputFocus();}} onFocus={handleInputFocus} autoComplete="current-password" placeholder="Sua senha de acesso" required maxLength={128} disabled={isLoading||isSuccess}/>
                  <button type="button" onClick={()=>setShowPassword(v=>!v)} aria-label={showPassword?'Ocultar senha':'Mostrar senha'}>{showPassword?<EyeOff size={15}/>:<Eye size={15}/>}</button>
                </div>
              </div>
          {message&&!isSuccess&&<div className="login-error-badge" role="alert"><AlertCircle size={15}/><span>{message}</span></div>}
          <Button variant="primary" className="login-submit" disabled={isLoading||isSuccess} type="submit">
            {isLoading?(
              <><span className="orbital-spinner" aria-hidden="true"><span className="orbital-spinner-ring"/><span className="orbital-spinner-dot"/></span><span>Acessando workspace...</span></>
            ):isSuccess?(
              <><Sparkles size={18}/><span>Entrando no universo...</span></>
            ):(
              <><span>Continuar</span><ArrowRight size={18}/></>
            )}
          </Button>
        </form>
        <div className="login-security"><ShieldCheck size={16}/><span>Seu espaço de trabalho. Acesso protegido.</span></div>
<p className="login-help">Precisa de acesso? Solicite sua conta ao gestor ou administrador.</p>
      </section>
    </main>
    <footer className="login-footer"><span>© {new Date().getFullYear()} CheckPoint</span><span>Feito para equipes que vão além.</span></footer>
  </div>;
}
function TwoFactorLoginPage({onSuccess,onCancel}:{onSuccess:(u:any)=>void;onCancel:()=>void}){
  const [mode,setMode]=useState<'totp'|'recovery'>('totp');
  const [code,setCode]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();setBusy(true);setError('');
    try{
      const res=await api.post('/auth/2fa/login',mode==='totp'?{totp_code:code}:{recovery_code:code});
      if(!res.user)throw new Error('A verificação não retornou sua conta.');
      setCode('');onSuccess(res.user);
    }catch(err:any){setError(err.message||'Não foi possível verificar o código.');}
    finally{setBusy(false);}
  };
  return <div className="login-page auth-challenge-page">
    <header className="login-header"><Brand/></header>
    <main className="auth-challenge-main">
      <section className="auth-flow-card">
        <div className="section-title"><ShieldCheck size={22}/><h2>Verificação em duas etapas</h2></div>
        <p className="muted">Sua senha foi aceita. Agora confirme o código no aplicativo autenticador para acessar o COSMOS.</p>
        <form onSubmit={submit} className="stack">
          <label className="field"><span>{mode==='totp'?'Código de 6 dígitos':'Código de recuperação de uso único'}</span>
            <input className="input totp-input-box" autoFocus autoComplete="one-time-code" inputMode={mode==='totp'?'numeric':'text'}
              maxLength={mode==='totp'?6:40} value={code} onChange={e=>setCode(mode==='totp'?e.target.value.replace(/\D/g,''):e.target.value.toUpperCase())} required placeholder={mode==='totp'?'000000':'XXXX-XXXX-XXXX'}/>
          </label>
          {error&&<p className="error-text" role="alert">{error}</p>}
          <Button type="submit" variant="primary" disabled={busy||(mode==='totp'?code.length!==6:code.trim().length<8)}>{busy?<Spinner/>:'Verificar e entrar'}</Button>
        </form>
        <div className="row between" style={{gap:'12px',flexWrap:'wrap',marginTop:'18px'}}>
          <button type="button" className="text-link" onClick={()=>{setMode(mode==='totp'?'recovery':'totp');setCode('');setError('');}}>{mode==='totp'?'Usar código de recuperação':'Usar aplicativo autenticador'}</button>
          <button type="button" className="text-link" onClick={onCancel}>Voltar ao login</button>
        </div>
      </section>
    </main>
  </div>;
}

function GuestWorkspace({user,onLogout}:{user:any;onLogout:()=>void}){
  const [sampleTab,setSampleTab]=useState<'overview'|'tasks'|'workspace'>('overview');
  const demoTasks=[{title:'Planejar apresentação da equipe',status:'Em andamento',percent:62},{title:'Revisar design do painel',status:'Pendente',percent:15},{title:'Organizar sprint da semana',status:'Concluído',percent:100}];
  return <div className="guest-demo-shell"><header className="login-header"><Brand/><Button variant="ghost" onClick={onLogout}><LogOut size={16}/>Sair</Button></header>
    <main className="guest-demo-main"><span className="eyebrow">DEMONSTRAÇÃO COSMOS • SEM DADOS REAIS</span><h1>Bem-vindo ao universo COSMOS, {user.name.split(' ')[0]}!</h1>
    <p className="muted">Sua conta é Convidado. Explore o exemplo visual enquanto a equipe organiza suas permissões.</p>
    <div className="row wrap guest-demo-tabs"><Button variant={sampleTab==='overview'?'primary':'secondary'} onClick={()=>setSampleTab('overview')}>Visão geral</Button><Button variant={sampleTab==='tasks'?'primary':'secondary'} onClick={()=>setSampleTab('tasks')}>Tarefas demonstrativas</Button><Button variant={sampleTab==='workspace'?'primary':'secondary'} onClick={()=>setSampleTab('workspace')}>Conhecer o espaço de trabalho</Button></div>
    {sampleTab==='overview'?<><div className="users-kpis guest-demo-stats"><article><span>Tarefas demonstrativas</span><strong>24</strong></article><article><span>Entregas fictícias</span><strong>16</strong></article><article><span>Progresso ilustrativo</span><strong>67%</strong></article><article><span>Equipe de exemplo</span><strong>05</strong></article></div>
    <div className="guest-demo-teasers"><div className="card"><ListTodo size={20}/><strong>Gestão de tarefas</strong><p>Quadro Kanban, prioridade, prazo e check-ins.</p></div><div className="card"><CalendarDays size={20}/><strong>Agenda colaborativa</strong><p>Reuniões, eventos e feriados num só lugar.</p></div><div className="card"><Sparkles size={20}/><strong>Assistente Gemini</strong><p>Rascunhos inteligentes com confirmação humana.</p></div></div></>:
    sampleTab==='tasks'?<div className="guest-demo-task-grid">{demoTasks.map(t=><article className="card stack" key={t.title}><span className="eyebrow">EXEMPLO FICTÍCIO</span><strong>{t.title}</strong><small>{t.status}</small><div className="demo-progress"><span style={{width:`${t.percent}%`}}/></div></article>)}</div>:
    <section className="guest-preview card" aria-label="Ilustração do espaço de trabalho COSMOS com dados fictícios">
      <div className="guest-preview-head"><span className="eyebrow">PRÉVIA INTERATIVA • DADOS SIMULADOS</span><strong>Meu espaço de trabalho</strong><p>Uma amostra do que uma conta autorizada pode organizar no COSMOS.</p></div>
      <div className="guest-preview-layout"><aside className="guest-preview-nav"><strong>✦ CheckPoint</strong><span>◉ Visão geral</span><span>☑ Tarefas</span><span>◷ Calendário</span><span>✧ Assistente IA</span></aside>
      <div className="guest-preview-content"><div className="guest-preview-title"><div><span className="eyebrow">CENTRAL DE PRODUTIVIDADE</span><h3>Bom dia, visitante!</h3><p>Seu próximo passo começa aqui.</p></div><span className="guest-preview-pill">DEMONSTRAÇÃO</span></div>
      <div className="guest-preview-cards"><div><span>Em andamento</span><strong>08</strong></div><div><span>Concluídas</span><strong>16</strong></div><div><span>Progresso</span><strong>67%</strong></div></div>
      <div className="guest-preview-board"><div><strong>Próximas tarefas</strong>{demoTasks.map(t=><div className="guest-preview-work" key={t.title}><span>☑</span><span>{t.title}</span><small>{t.percent}%</small></div>)}</div><div className="guest-preview-chart"><strong>Entregas da semana</strong><div className="guest-preview-bars">{[32,58,43,80,65,92,74].map((n,i)=><i key={i} style={{height:`${n}%`}}/>)}</div><span>Exemplo visual de métricas</span></div></div></div></div>
    </section>}
    <div className="card guest-demo-disclaimer"><ShieldCheck size={20}/><div><strong>Demonstração segura</strong><p>Esses números e atividades são inventados e não têm ligação com usuários, equipes ou tarefas reais. Um administrador poderá liberar seu acesso depois.</p></div></div>
    </main></div>;
}

function MandatoryPasswordChangeModal({user,onDone}:{user:any;onDone:(u:any)=>void}){
  const [currentPassword,setCurrentPassword]=useState(''),[newPassword,setNewPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[show,setShow]=useState(false);
  const toast=useToast();
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();setError('');
    if(newPassword.length<8){setError('A nova senha deve ter no mínimo 8 caracteres.');return;}
    if(newPassword===currentPassword){setError('A nova senha deve ser diferente da senha temporária atual.');return;}
    if(newPassword!==confirmPassword){setError('A confirmação não coincide com a nova senha.');return;}
    setBusy(true);
    try{
      await api.patch('/auth/change-password',{current_password:currentPassword,new_password:newPassword});
      toast('Senha pessoal configurada com sucesso! Seu acesso está seguro.','success');
      onDone({...user,must_change_password:false});
    }catch(err:any){
      setError(err.message||'Não foi possível atualizar a senha.');
    }finally{setBusy(false);}
  };
  return <Modal title="Troca obrigatória de senha no primeiro acesso" onClose={()=>{}}>
    <div className="password-change-modal">
      <p className="muted small">Por segurança do seu workspace CheckPoint, é obrigatório redefinir a senha inicial temporária antes de continuar.</p>
      <form onSubmit={submit}>
        <label className="field"><span>Senha atual (temporária)</span><input className="input" type={show?'text':'password'} value={currentPassword} onChange={e=>{setCurrentPassword(e.target.value);setError('');}} placeholder="Digite sua senha temporária" required/></label>
        <label className="field"><span>Nova senha pessoal</span><input className="input" type={show?'text':'password'} value={newPassword} onChange={e=>{setNewPassword(e.target.value);setError('');}} placeholder="Mínimo de 8 caracteres" minLength={8} required/></label>
        <label className="field"><span>Confirmar nova senha</span><input className="input" type={show?'text':'password'} value={confirmPassword} onChange={e=>{setConfirmPassword(e.target.value);setError('');}} placeholder="Repita a nova senha" minLength={8} required/></label>
        <button type="button" className="text-link" style={{alignSelf:'flex-start',fontSize:'11px'}} onClick={()=>setShow(v=>!v)}>{show?'Ocultar senhas':'Ver senhas digitadas'}</button>
        {error&&<div className="login-error-badge" role="alert"><AlertCircle size={15}/><span>{error}</span></div>}
        <Button variant="primary" type="submit" disabled={busy} style={{width:'100%',marginTop:'8px'}}>{busy?<Spinner/>:'Salvar nova senha e continuar'}</Button>
      </form>
    </div>
  </Modal>;
}
function GlobalSearch({onClose}:{onClose:()=>void}){const [query,setQuery]=useState(''),[results,setResults]=useState<any[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState('');useEffect(()=>{let alive=true;if(query.trim().length<2){setResults([]);return;}setLoading(true);const t=setTimeout(()=>api.get(`/search?q=${encodeURIComponent(query)}`).then(d=>{if(alive)setResults(Array.isArray(d)?d:d.results||Object.entries(d).flatMap(([type,items])=>Array.isArray(items)?items.map(item=>({...item,type:({tasks:'task',requests:'request',users:'user',documents:'document'} as Record<string,string>)[type]||type})):[]));}).catch(e=>{if(alive)setError(e.message);}).finally(()=>{if(alive)setLoading(false);}),250);return()=>{alive=false;clearTimeout(t);};},[query]);return <Modal title="Explore seu workspace" onClose={onClose}><div className="search-input"><Search size={20}/><input className="input" value={query} onChange={e=>{setQuery(e.target.value);setError('');}} autoFocus placeholder="Busque tarefas, pessoas, solicitações…" aria-label="Busca global"/></div><p className="muted small">Apenas informações que você tem permissão para acessar.</p>{error&&<p role="alert" className="error-text">{error}</p>}{loading?<Skeleton/>:results.length? <div className="search-results">{results.map((r:any,i)=><button key={`${r.type}-${r.id}-${i}`} onClick={()=>{const pages:Record<string,string>={task:'tasks',request:'requests',user:'team',document:'documents'};navigate(pages[r.type]||r.resource||r.type,r.id);onClose();}}><span className="search-result-icon"><Command size={18}/></span><span><strong>{r.title||r.name}</strong><small>{r.subtitle||r.description||({task:'Tarefa',user:'Colaborador',document:'Documento',request:'Solicitação'} as any)[r.type]}</small></span><ArrowUpRight size={16}/></button>)}</div>:<Empty title={query.length<2?'O que vamos encontrar?':'Nenhum resultado'} description={query.length<2?'Digite pelo menos 2 caracteres para começar.':'Tente outro termo de busca.'}/>}</Modal>;}
function Notifications({onClose,onRead}:{onClose:()=>void;onRead:()=>void}){const [items,setItems]=useState<any[]>([]),[loading,setLoading]=useState(true);const toast=useToast();useEffect(()=>{api.get('/notifications').then(d=>setItems(d.notifications||d.items||d)).catch(e=>toast(e.message,'error')).finally(()=>setLoading(false));},[]);const read=async(id?:string)=>{try{await api.patch(id?`/notifications/${id}/read`:'/notifications/read-all',{});setItems(v=>v.map(n=>!id||id===n.id?{...n,is_read:1}:n));onRead();}catch(e:any){toast(e.message,'error');}};return <Modal title="Suas notificações" onClose={onClose}><div className="row between"><p className="muted">Acompanhe o que precisa de você.</p><Button variant="ghost" onClick={()=>read()}>Marcar todas como lidas</Button></div>{loading?<Skeleton/>:items.length?<div className="notification-list">{items.map(n=><button key={n.id} className={n.is_read?'':'unread'} onClick={()=>{read(n.id);if(n.resource){navigate(n.resource,n.resource_id);onClose();}}}><span className="notice-icon"><Bell size={18}/></span><span><strong>{n.title}</strong><p>{n.body}</p><small>{dateLabel(n.created_at,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</small></span>{!n.is_read&&<i className="live-dot"/>}</button>)}</div>:<Empty title="Tudo em dia por aqui" description="Novidades sobre tarefas, documentos e solicitações aparecem aqui."/>}</Modal>;}
function SettingsPage({user,prefs,update,onUserChange}:{user:any;prefs:Preferences;update:(p:Partial<Preferences>)=>void;onUserChange?:(u:any)=>void}){return <><PageHeader eyebrow="DO SEU JEITO" title="Seu espaço, suas escolhas" description="Ajuste a atmosfera e mantenha o foco no que importa."/><div className="settings-grid"><section className="card settings-card"><div className="section-title"><Sun size={20}/><h2>Aparência</h2></div><p className="muted">Escolha a luz do seu workspace.</p><div className="theme-choices">{([{id:'dark',title:'Cosmic Night',icon:Moon},{id:'light',title:'Solar Dawn',icon:Sun},{id:'system',title:'Automático',icon:Settings}] as const).map(t=><button className={`theme-choice theme-choice-${t.id} ${prefs.theme===t.id?'selected':''}`} key={t.id} onClick={()=>update({theme:t.id})} aria-pressed={prefs.theme===t.id}><t.icon size={25}/><span>{t.title}</span></button>)}</div><label className="field"><span>Efeitos ambientais</span><select className="select" value={prefs.effects} onChange={e=>update({effects:e.target.value as Preferences['effects']})}><option value="full">Completos — estrelas e movimento</option><option value="reduced">Reduzidos — atmosfera estática</option><option value="off">Desligados</option></select><small className="muted">A preferência de movimento reduzido do sistema sempre é respeitada.</small></label></section><section className="card settings-card"><div className="section-title"><SlidersHorizontal size={20}/><h2>Foco e acessibilidade</h2></div>{([{key:'focus',name:'Modo foco',description:'Reduz a decoração para destacar o trabalho.'},{key:'notifications',name:'Notificações',description:'Receba novas notificações no seu workspace.'},{key:'highContrast',name:'Mais contraste',description:'Realça textos secundários e bordas.'},{key:'largeText',name:'Texto ampliado',description:'Aumenta o tamanho de leitura da interface.'}] as const).map(t=><label className="setting-toggle" key={t.key}><span><strong>{t.name}</strong><small>{t.description}</small></span><input type="checkbox" checked={prefs[t.key]} onChange={e=>update({[t.key]:e.target.checked})}/></label>)}</section></div><ProfileSettings user={user} onUserChange={onUserChange}/><SecuritySettings currentUser={user} onStatusChange={onUserChange}/>
    {user.role==='admin'&&!!user.can_configure_ai&&<AiTechnicalSettings/>}</>;} 
