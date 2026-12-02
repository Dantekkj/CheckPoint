import {useCallback,useEffect,useState} from 'react';
import {Activity,KeyRound,Plus,ShieldCheck,UsersRound,Sparkles,Cpu,Check,AlertTriangle,Eye,EyeOff,RefreshCw} from 'lucide-react';
import {api,dateLabel} from '../lib/api';
import {roleLabel,type UserRole} from '../lib/authorization';
import {Avatar,Badge,Button,Empty,ErrorState,Field,Modal,Skeleton,Spinner,useToast} from './ui';

type AdminUser={id:string;name:string;email:string;role:UserRole;position?:string|null;is_active:boolean;totp_enabled:boolean;created_at:string; configure_ai?:number;manage_users?:number;manage_tasks?:number;manage_teams?:number;view_metrics?:number};
type TeamMember={user_id:string;membership_role:'member'|'leader';name:string;role:UserRole;is_active:number|boolean};
type Team={id:string;name:string;description?:string|null;is_active:boolean;members:TeamMember[]};
type Policy={session_duration_hours:number;require_2fa_admin_master:boolean;require_2fa_leaders:boolean;ai_enabled:boolean;ai_privacy_approved:boolean;updated_at?:string|null};
type AuditEvent={id:string;action:string;target_type:string;target_id?:string|null;outcome:'success'|'denied'|'failed';actor_name?:string|null;created_at:string};
type Overview={users:AdminUser[];teams:Team[];policy:Policy;audit:AuditEvent[]};
type Draft={userId:string;membershipRole:'member'|'leader'};

const actionLabels:Record<string,string>={
  'admin.user.role.update':'Papel de acesso alterado',
  'admin.user.status.update':'Status de acesso alterado',
  'admin.team.create':'Equipe criada',
  'admin.team.update':'Equipe atualizada',
  'admin.team.member.assign':'Vínculo de equipe atualizado',
  'admin.team.member.remove':'Vínculo de equipe removido',
  'admin.policies.update':'Políticas atualizadas',
  'admin.bootstrap.first':'Primeiro Admin Master promovido',
  'admin.ai.config.update':'Configurações de IA atualizadas',
  'admin.ai.test':'Conexão da IA testada',
};

export default function AdminSettings({currentUser}:{currentUser:any}){
  const [overview,setOverview]=useState<Overview|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [reauth,setReauth]=useState(false);
  const [tab,setTab]=useState<'accounts'|'teams'|'ai'|'security'|'audit'>('accounts');
  const [sessionHours,setSessionHours]=useState(8);
  const [pendingAction,setPendingAction]=useState<{message:string;run:()=>void}|null>(null);
  const [drafts,setDrafts]=useState<Record<string,Draft>>({});
  const [capUser,setCapUser]=useState<AdminUser|null>(null);
  const [caps,setCaps]=useState({configure_ai:false,manage_users:false,manage_tasks:false,manage_teams:false,view_metrics:false});
  const toast=useToast();

  const load=useCallback(async()=>{
    setLoading(true);
    try{const data=await api.get<Overview>('/admin/overview');setOverview(data);setSessionHours(data.policy.session_duration_hours||8);setError('');}
    catch(err:any){setError(err.message||'Não foi possível carregar a administração.');}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);

  async function mutate(operation:()=>Promise<unknown>,message:string){
    setBusy(true);
    try{await operation();toast(message,'success');await load();return true;}
    catch(err:any){
      if(err.status===403)setReauth(true);
      toast(err.message||'Não foi possível concluir a alteração.','error');
      return false;
    }finally{setBusy(false);}
  }

  if(error&&!overview)return <section className="admin-console"><ErrorState message={error} retry={load}/></section>;
  if(loading&&!overview)return <section className="card admin-console"><Skeleton rows={6}/></section>;
  if(!overview)return null;

  const activeUsers=overview.users.filter(user=>user.is_active);
  const activeAdmins=activeUsers.filter(user=>user.role==='admin_master').length;
  const draftFor=(teamId:string)=>drafts[teamId]||{userId:'',membershipRole:'member' as const};

  return <section className="admin-console" aria-labelledby="admin-console-title">
    <div className="admin-console-heading">
      <div><span className="eyebrow">CONTROLE DA ORGANIZAÇÃO</span><h2 id="admin-console-title">Centro de Administração</h2><p className="muted">Áreas separadas por responsabilidade, sem misturar funções e configurações.</p></div>
      <Button variant="secondary" onClick={()=>setReauth(true)}><KeyRound size={16}/>Confirmar identidade</Button>
    </div>
    <div className="admin-summary" aria-label="Resumo administrativo">
      <div className="card"><UsersRound size={19}/><span><strong>{activeUsers.length}</strong> contas ativas</span></div>
      <div className="card"><ShieldCheck size={19}/><span><strong>{activeAdmins}</strong> Admin Master</span></div>
      <div className="card"><Activity size={19}/><span><strong>{overview.audit.length}</strong> eventos recentes</span></div>
    </div>

    <nav className="admin-section-tabs" aria-label="Seções administrativas">{([['accounts','Contas e níveis'],['teams','Equipes'],['ai','Inteligência artificial'],['security','Segurança'],['audit','Auditoria']] as const).map(([id,label])=><button key={id} aria-current={tab===id?'page':undefined} className={tab===id?'active':''} onClick={()=>setTab(id)}>{label}</button>)}</nav>
    {tab==='accounts'&&<section className="card admin-card">
      <div className="section-heading"><div><span className="eyebrow">CONTROLE DE ACESSO</span><h3>Colaboradores e papéis</h3></div><span className="muted small">Alterações encerram as outras sessões do usuário.</span></div>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Colaborador</th><th>2FA</th><th>Papel</th><th>Status</th><th>Ação</th></tr></thead><tbody>{overview.users.map(user=><tr key={user.id} className={!user.is_active?'is-inactive':''}>
        <td><span className="admin-person"><Avatar name={user.name} small/><span><strong>{user.name}</strong><small>{user.email}{user.id===currentUser.id?' · você':''}</small></span></span></td>
        <td><Badge status={user.totp_enabled?'approved':'pending'}>{user.totp_enabled?'Ativo':'Pendente'}</Badge></td>
        <td><select className="select admin-role-select" aria-label={`Papel de ${user.name}`} value={user.role} disabled={busy||user.id===currentUser.id||user.role==='admin_master'} onChange={event=>{
          const role=event.target.value as UserRole;
          setPendingAction({message:`Alterar o nível de ${user.name} para ${roleLabel(role)}? Esta mudança afeta permissões.`,run:()=>{void mutate(()=>api.patch(`/admin/users/${user.id}/role`,{role}),`Papel de ${user.name} atualizado.`);}});
        }}><option value="employee">Funcionário</option><option value="manager">Gestor</option><option value="admin">Administrador</option><option value="admin_master" disabled>Admin Master (único)</option></select></td>
        <td><span className={`admin-status ${user.is_active?'is-active':'is-disabled'}`}><i/>{user.is_active?'Ativo':'Inativo'}</span></td>
        <td><Button variant={user.is_active?'danger':'secondary'} disabled={busy||user.id===currentUser.id} onClick={()=>{
          setPendingAction({message:`${user.is_active?'Desativar':'Ativar'} o acesso de ${user.name}?`,run:()=>{void mutate(()=>api.patch(`/admin/users/${user.id}/status`,{is_active:!user.is_active}),`Acesso de ${user.name} ${user.is_active?'desativado':'ativado'}.`);}});
        }}>{user.is_active?'Desativar':'Ativar'}</Button>{user.role==='admin'&&<Button variant="ghost" onClick={()=>{setCapUser(user);setCaps({configure_ai:!!user.configure_ai,manage_users:!!user.manage_users,manage_tasks:!!user.manage_tasks,manage_teams:!!user.manage_teams,view_metrics:!!user.view_metrics});}}>Permissões</Button>}</td>
      </tr>)}</tbody></table></div>
    </section>}

    {tab==='teams'&&<section className="card admin-card">
      <div className="section-heading"><div><span className="eyebrow">ESTRUTURA DA ORGANIZAÇÃO</span><h3>Equipes e escopos</h3></div></div>
      <form className="admin-team-create" onSubmit={async event=>{
        event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
        const done=await mutate(()=>api.post('/admin/teams',{name:data.get('name'),description:data.get('description')}),'Equipe criada.');
        if(done)form.reset();
      }}><Field label="Nome da equipe"><input className="input" name="name" required maxLength={120}/></Field><Field label="Descrição"><input className="input" name="description" maxLength={1000}/></Field><Button type="submit" variant="primary" disabled={busy}><Plus size={16}/>Criar equipe</Button></form>
      {overview.teams.length?<div className="admin-team-grid">{overview.teams.map(team=>{
        const draft=draftFor(team.id);
        return <article className={`admin-team ${team.is_active?'':'is-inactive'}`} key={team.id}><div className="row between"><div><h4>{team.name}</h4><p className="muted small">{team.description||'Sem descrição.'}</p></div><Button variant="ghost" disabled={busy} onClick={()=>{
          setPendingAction({message:`${team.is_active?'Desativar':'Reativar'} a equipe ${team.name}?`,run:()=>{void mutate(()=>api.patch(`/admin/teams/${team.id}`,{is_active:!team.is_active}),`Equipe ${team.is_active?'desativada':'reativada'}.`);}});
        }}>{team.is_active?'Desativar':'Reativar'}</Button></div>
          <div className="admin-members">{team.members.map(member=><div key={member.user_id}><span><strong>{member.name}</strong><small>{member.membership_role==='leader'?'Liderança':'Membro'} · {roleLabel(member.role)}</small></span><Button variant="ghost" disabled={busy} onClick={()=>void mutate(()=>api.delete(`/admin/teams/${team.id}/members/${member.user_id}`),`${member.name} removido da equipe.`)}>Remover</Button></div>)}{!team.members.length&&<p className="muted small">Ainda não há pessoas nesta equipe.</p>}</div>
          {team.is_active&&<div className="admin-member-add"><select className="select" aria-label={`Colaborador para ${team.name}`} value={draft.userId} onChange={event=>setDrafts(values=>({...values,[team.id]:{...draft,userId:event.target.value}}))}><option value="">Selecionar colaborador</option>{activeUsers.filter(user=>!team.members.some(member=>member.user_id===user.id)).map(user=><option key={user.id} value={user.id}>{user.name} · {roleLabel(user.role)}</option>)}</select><select className="select" aria-label={`Função em ${team.name}`} value={draft.membershipRole} onChange={event=>setDrafts(values=>({...values,[team.id]:{...draft,membershipRole:event.target.value as Draft['membershipRole']}}))}><option value="member">Membro</option><option value="leader">Liderança</option></select><Button disabled={busy||!draft.userId} onClick={async()=>{const done=await mutate(()=>api.put(`/admin/teams/${team.id}/members/${draft.userId}`,{membership_role:draft.membershipRole}),'Vínculo de equipe atualizado.');if(done)setDrafts(values=>({...values,[team.id]:{userId:'',membershipRole:'member'}}));}}>Adicionar</Button></div>}
        </article>;
      })}</div>:<Empty title="Nenhuma equipe configurada" description="Crie a primeira equipe para aplicar escopos de liderança."/>}
    </section>}

    {tab==='ai'&&<AiAdminSection onRequireReauth={()=>setReauth(true)}/>}

    {(tab==='security'||tab==='audit')&&<div className="admin-bottom-grid">
      {tab==='security'&&<section className="card admin-card"><div className="section-heading"><div><span className="eyebrow">POLÍTICAS DE SEGURANÇA</span><h3>Autenticação em duas etapas</h3></div></div><label className="setting-toggle is-locked"><span><strong>Admin Master</strong><small>Obrigatório e não pode ser desativado.</small></span><input type="checkbox" checked readOnly/></label><label className="setting-toggle is-locked"><span><strong>Todos os usuários</strong><small>2FA obrigatório antes da Dashboard, sem exceções.</small></span><input type="checkbox" checked readOnly/></label><div className="admin-security-duration"><label className="field"><span>Validade máxima de nova sessão</span><select className="select" value={sessionHours} onChange={e=>setSessionHours(Number(e.target.value))}><option value={1}>1 hora</option><option value={4}>4 horas</option><option value={8}>8 horas</option></select></label><Button variant="primary" disabled={busy||sessionHours===overview.policy.session_duration_hours} onClick={()=>void mutate(()=>api.patch('/admin/policies',{session_duration_hours:sessionHours}),'Duração das próximas sessões atualizada.')}>Salvar política</Button></div><div className="security-policy-grid"><div><strong>Proteção contra reuso de códigos</strong><small>Ativa para todos os logins</small></div><div><strong>Códigos de recuperação</strong><small>Uso único, armazenados com hash</small></div><div><strong>Confiança do navegador</strong><small>Até 25 minutos após autenticação 2FA real</small></div><div><strong>Autorização por equipes</strong><small>Aplicada no backend, inclusive nas métricas</small></div><div><strong>Histórico de ações</strong><small>Consulte a aba Auditoria para eventos administrativos</small></div></div><p className="muted small">Proteções essenciais permanecem obrigatórias. Políticas de privacidade da IA estão na área Inteligência artificial.</p></section>}
      {tab==='audit'&&<section className="card admin-card"><div className="section-heading"><div><span className="eyebrow">TRILHA IMUTÁVEL</span><h3>Auditoria recente</h3></div></div>{overview.audit.length?<div className="admin-audit-list">{overview.audit.slice(0,20).map(item=><div key={item.id}><span className={`audit-outcome audit-${item.outcome}`}/><span><strong>{actionLabels[item.action]||item.action}</strong><small>{item.actor_name||'Sistema'} · {item.target_type}{item.target_id?` ${item.target_id}`:''}</small></span><time dateTime={item.created_at}>{dateLabel(item.created_at,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</time></div>)}</div>:<Empty title="Sem eventos administrativos" description="As alterações protegidas aparecerão aqui."/>}</section>}
    </div>}
    {capUser&&<Modal title={`Permissões de ${capUser.name}`} onClose={()=>setCapUser(null)}>
      <p className="muted">Estas capacidades são delegadas pelo Admin Master. Não concedem políticas globais.</p>
      <div className="stack">{([
        ['configure_ai','Configurar Gemini e transcrição'],
        ['manage_users','Gerenciar usuários dentro das equipes autorizadas'],
        ['manage_tasks','Delegar e administrar tarefas das equipes autorizadas'],
        ['manage_teams','Administrar equipes delegadas'],
        ['view_metrics','Ver métricas das equipes autorizadas'],
      ] as const).map(([key,label])=><label key={key} className="setting-toggle"><span>{label}</span><input type="checkbox" checked={caps[key]} onChange={e=>setCaps(v=>({...v,[key]:e.target.checked}))}/></label>)}
      <div className="modal-actions"><Button onClick={()=>setCapUser(null)}>Cancelar</Button><Button variant="primary" onClick={async()=>{const ok=await mutate(()=>api.patch(`/admin/users/${capUser.id}/admin-capabilities`,caps),'Permissões atualizadas.');if(ok)setCapUser(null);}}>Salvar permissões</Button></div></div>
    </Modal>}
    {pendingAction&&<Modal title="Confirmar ação administrativa" onClose={()=>setPendingAction(null)}><p>{pendingAction.message}</p><div className="modal-actions"><Button onClick={()=>setPendingAction(null)}>Cancelar</Button><Button variant="primary" onClick={()=>{const action=pendingAction.run;setPendingAction(null);action();}}>Sim, confirmar</Button></div></Modal>}
    {reauth&&<Reauthenticate onClose={()=>setReauth(false)}/>} 
  </section>;
}

function Reauthenticate({onClose}:{onClose:()=>void}){
  const [password,setPassword]=useState('');const [totp,setTotp]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const toast=useToast();
  return <Modal title="Confirmar identidade" onClose={onClose}><form className="stack" onSubmit={async event=>{event.preventDefault();setBusy(true);setError('');try{await api.post('/auth/reauthenticate',{password,totp_code:totp});setPassword('');setTotp('');toast('Identidade confirmada por 10 minutos.','success');onClose();}catch(err:any){setError(err.message||'Não foi possível confirmar sua identidade.');}finally{setBusy(false);}}}><p className="muted small">Ações administrativas exigem senha e um código recente do autenticador.</p><Field label="Senha atual"><input className="input" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={event=>setPassword(event.target.value)}/></Field><Field label="Código do autenticador"><input className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6} value={totp} onChange={event=>setTotp(event.target.value.replace(/\D/g,''))} placeholder="000000"/></Field>{error&&<p className="error-text" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" disabled={busy||totp.length!==6}>{busy?'Confirmando…':'Confirmar'}</Button></div></form></Modal>;
}

type AiConfigData={
  session_duration_hours:number;
  ai_enabled:boolean;
  ai_privacy_approved:boolean;
  ai_transcription_enabled:boolean;
  ai_provider:string;
  ai_model:string;
  has_api_key:boolean;
  key_preview:string|null;
  last_tested_at:string|null;
  last_test_status:string|null;
  last_test_message:string|null;
  updated_at:string|null;
  available_models:{id:string;name:string;free_tier:boolean}[];
};

export function AiAdminSection({onRequireReauth=()=>{},isMaster=true}:{onRequireReauth?:()=>void;isMaster?:boolean}){
  const [data,setData]=useState<AiConfigData|null>(null);
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState('');
  const [apiKeyInput,setApiKeyInput]=useState('');
  const [showKey,setShowKey]=useState(false);
  const [model,setModel]=useState('');
  const [availableModels,setAvailableModels]=useState<{id:string;name:string}[]>([]);
  const [loadingModels,setLoadingModels]=useState(false);
  const [aiEnabled,setAiEnabled]=useState(false);
  const [privacyApproved,setPrivacyApproved]=useState(false);
  const [transcriptionEnabled,setTranscriptionEnabled]=useState(true);
  const [busy,setBusy]=useState(false);
  const [testing,setTesting]=useState(false);
  const [testResult,setTestResult]=useState<{ok:boolean;message:string;latency_ms?:number}|null>(null);
  const toast=useToast();

  const load=useCallback(async()=>{
    setLoading(true);
    try{
      const res=await api.get<AiConfigData>('/admin/ai');
      setData(res);
      setLoadError('');
      setModel(res.ai_model||'');
      setAiEnabled(res.ai_enabled);
      setPrivacyApproved(res.ai_privacy_approved);
      setTranscriptionEnabled(res.ai_transcription_enabled);
    }catch(err:any){
      const message=err.message||'Não foi possível carregar as configurações de IA.';
      setLoadError(message);
      toast(message,'error');
    }finally{
      setLoading(false);
    }
  },[toast]);

  useEffect(()=>{void load();},[load]);

  const handleSave=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(aiEnabled&&!privacyApproved){
      toast('Aprovação de privacidade obrigatória antes de habilitar a IA.','error');
      return;
    }
    setBusy(true);
    try{
      const payload:any={
        ai_transcription_enabled:transcriptionEnabled,
        ai_provider:'gemini',
        ai_model:model,
      };
      payload.ai_enabled=aiEnabled;
      payload.ai_privacy_approved=privacyApproved;
      if(apiKeyInput.trim()){
        payload.api_key=apiKeyInput.trim();
      }
      await api.patch('/admin/ai',payload);
      setApiKeyInput('');
      toast('Configurações de Inteligência Artificial salvas com sucesso!','success');
      await load();
    }catch(err:any){
      toast(err.message||'Erro ao salvar configurações de IA.','error');
    }finally{
      setBusy(false);
    }
  };

  const refreshModels=async()=>{
    setLoadingModels(true);
    try{
      const response=await api.post<{models:{id:string;name:string}[]}>('/admin/ai/models',apiKeyInput.trim()?{api_key:apiKeyInput.trim()}:{});
      setAvailableModels(response.models||[]);
      if(response.models?.length&&!response.models.some(m=>m.id===model))setModel(response.models[0].id);
      toast(`${response.models?.length||0} modelos disponíveis para esta chave.`, 'success');
    }catch(err:any){toast(err.message||'Erro ao buscar modelos Gemini.','error');}
    finally{setLoadingModels(false);}
  };

  const handleTest=async()=>{
    setTesting(true);
    setTestResult(null);
    try{
      const payload:any={model,provider:'gemini'};
      if(apiKeyInput.trim())payload.api_key=apiKeyInput.trim();
      const res=await api.post<{ok:boolean;message:string;latency_ms?:number}>('/admin/ai/test',payload);
      setTestResult(res);
      if(res.ok){
        toast('Conexão com a Google Gemini API validada com sucesso!','success');
      }else{
        toast(res.message||'Teste falhou.','error');
      }
      await load();
    }catch(err:any){
      setTestResult({ok:false,message:err.message||'Não foi possível testar a conexão.'});
      toast(err.message||'Erro ao testar conexão com o Gemini.','error');
    }finally{
      setTesting(false);
    }
  };

  if(loading&&!data)return <section className="card admin-card"><Skeleton rows={4}/></section>;
  if(!data)return <section className="card admin-card" style={{padding:24}}>
    <h3>Não foi possível abrir a configuração do Gemini</h3>
    <p className="error-text" role="alert">{loadError||'Permissão ou conexão indisponível.'}</p>
    <p className="muted small">Se sua conta é de Admin TI e a permissão foi criada antes desta atualização, o Admin Master precisa conceder “Configurar Gemini” em Centro administrativo → Contas e níveis → Permissões. Depois, entre novamente.</p>
    <Button type="button" onClick={()=>void load()}>Tentar novamente</Button>
  </section>;

  const hasKey=data.has_api_key||!!apiKeyInput.trim();
  const connectionStatus=data.last_test_status==='ok'?'Conectado':data.has_api_key?'Chave cadastrada (não testada)':'Não configurado';
  const pendingChanges=aiEnabled!==data.ai_enabled || transcriptionEnabled!==data.ai_transcription_enabled ||
    model!==data.ai_model || privacyApproved!==data.ai_privacy_approved || !!apiKeyInput.trim();

  return (
    <section className="card admin-card" aria-labelledby="admin-ai-title">
      <div className="section-heading">
        <div>
          <span className="eyebrow">INTELIGÊNCIA ARTIFICIAL CENTRALIZADA</span>
          <h3 id="admin-ai-title">Google Gemini API & Transcrição</h3>
        </div>
        <Badge status={data?.last_test_status==='ok'?'approved':data?.has_api_key?'pending':'neutral'}>
          {connectionStatus}
        </Badge>
      </div>

      <form className="stack" onSubmit={handleSave} style={{padding:'0 24px 24px'}}>
        <p className="muted small">
          Configuração centralizada do projeto CheckPoint-IA. Os colaboradores utilizam a IA corporativa sem precisar de contas pessoais ou chaves individuais. A chave é criptografada em repouso no servidor (AES-256-GCM) e nunca é enviada ao navegador.
        </p>

        <div className="grid-2">
          <Field label="Chave de API do Google Gemini (AI Studio)" hint={data?.has_api_key?`Chave ativa no servidor: ${data.key_preview}. Deixe em branco para manter a atual.`:'Insira a chave obtida no Google AI Studio (formato AIza...).'}>
            <div style={{position:'relative',display:'flex',alignItems:'center'}}>
              <input
                className="input"
                type={showKey?'text':'password'}
                placeholder={data?.has_api_key?'••••••••••••••••••••••••••••••••':'AIzaSy...'}
                value={apiKeyInput}
                onChange={e=>setApiKeyInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={()=>setShowKey(!showKey)}
                aria-label={showKey?'Ocultar chave':'Mostrar chave digitada'}
                style={{position:'absolute',right:'10px',color:'var(--muted)',padding:'4px'}}
              >
                {showKey?<EyeOff size={16}/>:<Eye size={16}/>}
              </button>
            </div>
          </Field>

          <Field label="Modelo Gemini selecionado (Nível gratuito)">
            <select className="select" value={model} onChange={e=>setModel(e.target.value)}>
              {!availableModels.some(m=>m.id===model)&&<option value={model}>{model||'Consultar modelos disponíveis'}</option>}
              {availableModels.map(m=><option key={m.id} value={m.id}>{m.name||m.id}</option>)}
            </select>
          </Field>
        </div>
        <div className="row wrap" style={{paddingTop:4}}><Button type="button" variant="ghost" disabled={loadingModels} onClick={()=>void refreshModels()}>{loadingModels?'Consultando o Google...':'Consultar modelos disponíveis para a chave'}</Button><small className="muted">A lista depende das permissões da chave e pode mudar.</small></div>

        {!privacyApproved&&<div className="alert-box" role="status" style={{background:'rgba(245,158,11,0.10)',border:'1px solid rgba(245,158,11,0.38)',borderRadius:8,padding:14}}>
          <strong>Integração Gemini aguardando autorização</strong>
          <p className="muted small" style={{marginTop:6}}>Admin Master e Admin TI com permissão de configurar IA podem autorizar o processamento pelo Gemini nesta seção. Leia as condições, marque a autorização e salve. Isso não concede acesso às políticas globais da organização.</p>
        </div>}
        {pendingChanges&&<div className="alert-box" role="status" style={{background:'rgba(139,92,246,0.09)',border:'1px solid rgba(139,92,246,0.32)',borderRadius:8,padding:12}}>
          <strong>Alterações pendentes</strong>
          <p className="muted small" style={{marginTop:4}}>Você modificou as opções. Clique em “Salvar configurações de IA” para que elas sejam aplicadas aos usuários.</p>
        </div>}
        <div className="ai-policy-toggles" style={{borderTop:'1px solid var(--border)',paddingTop:'14px'}}>
          <label className="setting-toggle">
            <span>
              <strong>Autorização de processamento pelo Gemini</strong>
              <small>Confirme que o envio de dados necessários ao provedor externo foi avaliado e autorizado para a integração. O TI pode administrar esta autorização específica, sem alterar as políticas globais da organização.</small>
            </span>
            <input
              type="checkbox"
              checked={privacyApproved}
              onChange={e=>{
                setPrivacyApproved(e.target.checked);
                if(!e.target.checked)setAiEnabled(false);
              }}
            />
          </label>

          <label className="setting-toggle">
            <span>
              <strong>Habilitar Assistente CheckPoint</strong>
              <small>{!privacyApproved?'Marque primeiro a autorização de processamento pelo Gemini acima.':'Disponibiliza o assistente operacional na topbar e sugestões automáticas. Master e TI autorizado podem ativar e salvar.'}</small>
            </span>
            <input
              type="checkbox"
              checked={aiEnabled}
              disabled={!privacyApproved}
              onChange={e=>setAiEnabled(e.target.checked)}
            />
          </label>

          <label className="setting-toggle">
            <span>
              <strong>Habilitar transcrição e ditado de áudio por IA</strong>
              <small>Permite a transcrição de voz nos campos de mensagem e solicitações através da API multimodal do Gemini.</small>
            </span>
            <input
              type="checkbox"
              checked={transcriptionEnabled}
              onChange={e=>setTranscriptionEnabled(e.target.checked)}
            />
          </label>
        </div>

        {testResult&&(
          <div className="alert-box" style={{
            background:testResult.ok?'rgba(34,197,94,0.1)':'rgba(239,68,68,0.1)',
            border:`1px solid ${testResult.ok?'rgba(34,197,94,0.3)':'rgba(239,68,68,0.3)'}`,
            borderRadius:'8px',
            padding:'12px',
            display:'flex',
            alignItems:'center',
            gap:'10px'
          }}>
            {testResult.ok?<Check size={18} style={{color:'var(--green)'}}/>:<AlertTriangle size={18} style={{color:'var(--rose)'}}/>}
            <div style={{flex:1}}>
              <strong>{testResult.ok?'Conexão bem-sucedida!':'Falha na conexão:'}</strong>
              <p className="small" style={{marginTop:'2px'}}>{testResult.message}{testResult.latency_ms?` (${testResult.latency_ms} ms)`:''}</p>
            </div>
          </div>
        )}

        {data?.last_tested_at&&!testResult&&(
          <p className="muted small">
            Último teste: {dateLabel(data.last_tested_at,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})} — Status: {data.last_test_status==='ok'?'Sucesso':'Falha'} ({data.last_test_message||'Sem detalhes'}).
          </p>
        )}

        <div className="row between" style={{alignItems:'center',flexWrap:'wrap',gap:'12px',borderTop:'1px solid var(--border)',paddingTop:'16px'}}>
          <Button
            type="button"
            variant="secondary"
            onClick={handleTest}
            disabled={testing||(!hasKey&&!apiKeyInput.trim())}
          >
            {testing?<Spinner/>:<RefreshCw size={15}/>} Testar conexão agora
          </Button>

          <Button type="submit" variant="primary" disabled={busy}>
            {busy?<Spinner/>:<Sparkles size={16}/>} Salvar configurações de IA
          </Button>
        </div>
      </form>
    </section>
  );
}

