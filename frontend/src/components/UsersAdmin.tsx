import {useEffect,useState} from 'react';
import {Users,UserCheck,ShieldCheck,RefreshCw,Settings2,UserPlus,Copy,Trash2,KeyRound,Search,ShieldAlert} from 'lucide-react';
import {api} from '../lib/api';
import {Button,Modal,PageHeader,useToast} from './ui';
import {isAdminMaster,roleLabel} from '../lib/authorization';

type EditForm={role:string;position:string;department:string;team_id:string;is_active:boolean};
const possibleRoles=[{id:'guest',name:'Convidado'},{id:'employee',name:'Funcionário'},{id:'manager',name:'Gestor'}];
const allRoles=[...possibleRoles,{id:'admin',name:'Admin TI / Comercial'}];

export default function UsersAdmin({user}:{user:any}) {
  const toast=useToast();
  const master=isAdminMaster(user);
  const [users,setUsers]=useState<any[]>([]),[requests,setRequests]=useState<any[]>([]),
    [teams,setTeams]=useState<any[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),
    [decision,setDecision]=useState<Record<string,{team:string;role:string}>>({}),
    [createOpen,setCreateOpen]=useState(false),[resetTarget,setResetTarget]=useState<any|null>(null),[editTarget,setEditTarget]=useState<any|null>(null),
    [editForm,setEditForm]=useState<EditForm>({role:'employee',position:'',department:'',team_id:'',is_active:true}),
    [password,setPassword]=useState(''),[totp,setTotp]=useState(''),[filter,setFilter]=useState(''),
    [resetPasswordTarget,setResetPasswordTarget]=useState<any|null>(null),[archiveTarget,setArchiveTarget]=useState<any|null>(null),[newPassword,setNewPassword]=useState('');

  async function refresh(){
    try{
      const [u,q,t]=await Promise.all([
        api.get('/users?include_inactive=true'),api.get('/users/access-requests'),api.get('/users/available-teams'),
      ]);
      setUsers(Array.isArray(u)?u:u.users||[]);setRequests(q.requests||[]);setTeams(t.teams||[]);setError('');
    }catch(err:any){setError(err.message||'Não foi possível carregar os usuários.');}
  }
  useEffect(()=>{void refresh();},[]);

  async function review(item:any,action:'approve'|'reject'){
    const choice=decision[item.id]||{team:item.requested_team_id||'',role:'employee'};
    if(action==='approve'&&!choice.team){setError('Selecione uma equipe para aprovar o acesso.');return;}
    setBusy(true);setError('');
    try{
      await api.post(`/users/access-requests/${item.id}/decision`,{
        decision:action,role:master||user.role==='admin'?choice.role:'employee',team_id:choice.team,
      });
      toast(action==='approve'?'Acesso aprovado. O usuário deverá configurar o 2FA.':'Solicitação rejeitada.','success');
      await refresh();
    }catch(err:any){setError(err.message);}finally{setBusy(false);}
  }

  function clearConfirm(){setResetTarget(null);setEditTarget(null);setResetPasswordTarget(null);setArchiveTarget(null);setNewPassword('');setPassword('');setTotp('');}
  async function confirmIdentity(){
    if(!password||totp.length!==6)throw new Error('Digite sua senha e um código 2FA novo.');
    await api.post('/auth/reauthenticate',{password,totp_code:totp});
  }
  async function reset2fa(){
    if(!resetTarget)return;
    setBusy(true);setError('');
    try{
      await confirmIdentity();
      await api.post(`/admin/users/${resetTarget.id}/2fa/reset`,{});
      toast('2FA redefinido. Sessões e códigos anteriores foram invalidados.','success');
      clearConfirm();await refresh();
    }catch(err:any){setError(err.message||'Não foi possível redefinir o 2FA.');}finally{setBusy(false);}
  }
  function openEdit(item:any){
    setError('');setResetTarget(null);setEditTarget(item);
    setEditForm({role:item.role,position:item.position||'',department:item.department||'',team_id:'',is_active:!!item.is_active});
    setPassword('');setTotp('');
  }
  async function saveEdit(){
    if(!editTarget)return;
    if(!master&&editForm.role!==editTarget.role){setError('Somente o Admin Master pode alterar papéis.');return;}
    setBusy(true);setError('');
    try{
      if(master&&editForm.role!==editTarget.role)await confirmIdentity();
      if(master&&editForm.role!==editTarget.role){
        await api.patch(`/admin/users/${editTarget.id}/role`,{role:editForm.role});
      }
      if(editForm.position!==(editTarget.position||'')||editForm.department!==(editTarget.department||'')||editForm.team_id){
        await api.patch(`/users/${editTarget.id}/work-profile`,{
          position:editForm.position,department:editForm.department,
          ...(editForm.team_id?{team_id:editForm.team_id}:{}),
        });
      }
      if(editForm.is_active!==!!editTarget.is_active){
        if(master) await api.patch(`/admin/users/${editTarget.id}/status`,{is_active:editForm.is_active});
        else await api.patch(`/users/${editTarget.id}/toggle`,{});
      }
      toast('Dados e permissões do usuário atualizados.','success');clearConfirm();await refresh();
    }catch(err:any){
      // A operação pode conter mais de uma chamada; sempre recarregue o estado real.
      setError((err.message||'Não foi possível salvar.')+' Confira o estado atualizado antes de tentar novamente.');
      const refreshed=await api.get('/users?include_inactive=true').catch(()=>null);
      if(refreshed)setUsers(Array.isArray(refreshed)?refreshed:refreshed.users||[]);
    }finally{setBusy(false);}
  }

  async function resetAccessPassword(){if(!resetPasswordTarget)return;setBusy(true);setError('');try{
    await confirmIdentity();const result=await api.post(`/admin/users/${resetPasswordTarget.id}/password/reset`,{});
    setNewPassword(result.temporary_password||'');toast('Nova senha temporária criada. A anterior foi invalidada.','success');await refresh();
  }catch(e:any){setError(e.message||'Falha ao redefinir a senha.');}finally{setBusy(false);}}
  async function archiveAccount(){if(!archiveTarget)return;setBusy(true);setError('');try{
    await confirmIdentity();await api.delete(`/admin/users/${archiveTarget.id}`);
    clearConfirm();toast('Conta removida do acesso. Histórico preservado.','success');await refresh();
  }catch(e:any){setError(e.message||'Falha ao remover a conta.');}finally{setBusy(false);}}
  const shown=users.filter(u=>`${u.name} ${u.email} ${u.role} ${u.department||''}`.toLocaleLowerCase('pt-BR').includes(filter.toLocaleLowerCase('pt-BR')));
  const activeCount=users.filter(u=>u.is_active).length;
  const pendingCount=users.filter(u=>!u.totp_enabled).length;
  return <><PageHeader eyebrow="GESTÃO DE ACESSOS" title="Usuários" description="Crie contas, atribua equipes, gerencie permissões e proteja o acesso ao COSMOS."/>
    <div className="row between" style={{margin:'6px 0 18px',gap:12,flexWrap:'wrap'}}>
      <p className="muted small">Contas são criadas por um superior autorizado. Ninguém escolhe suas próprias permissões.</p>
      <Button variant="primary" onClick={()=>{setError('');setCreateOpen(true);}}><UserPlus size={16}/> Novo usuário</Button>
    </div>
    <div className="users-kpis"><article><span>Contas cadastradas</span><strong>{users.length}</strong></article><article><span>Ativas</span><strong>{activeCount}</strong></article><article><span>2FA pendente</span><strong>{pendingCount}</strong></article><article><span>Solicitações</span><strong>{requests.length}</strong></article></div>
    <div className="card users-searchbar"><Search size={19}/><input className="input" placeholder="Pesquisar nome, e-mail, função ou departamento" aria-label="Pesquisar usuários" value={filter} onChange={e=>setFilter(e.target.value)}/><span className="muted small">{shown.length} resultados</span></div>
    {error&&<p role="alert" className="error-text">{error}</p>}
    {requests.length>0&&<section className="card stack"><div className="section-title"><UserCheck size={19}/><h2>Solicitações antigas pendentes ({requests.length})</h2></div>
      {!requests.length?<p className="muted">Nenhuma solicitação pendente no seu escopo.</p>:requests.map(item=>{
        const choice=decision[item.id]||{team:item.requested_team_id||'',role:'employee'};
        return <div className="card" key={item.id}><strong>{item.name}</strong><p className="muted small">{item.email} · Aguardando aprovação</p>
          <div className="row" style={{flexWrap:'wrap',gap:8}}>
            <select className="select" aria-label="Equipe para aprovação" value={choice.team} onChange={e=>setDecision(v=>({...v,[item.id]:{...choice,team:e.target.value}}))}><option value="">Selecione equipe</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
            {(master||user.role==='admin')&&<select className="select" aria-label="Papel ao aprovar" value={choice.role} onChange={e=>setDecision(v=>({...v,[item.id]:{...choice,role:e.target.value}}))}>{possibleRoles.map(role=><option key={role.id} value={role.id}>{role.name}</option>)}</select>}
            <Button disabled={busy} onClick={()=>void review(item,'approve')}>Aprovar</Button>
            <Button variant="danger" disabled={busy} onClick={()=>void review(item,'reject')}>Rejeitar</Button>
          </div>
        </div>;
      })}
    </section>}
    <section className="card stack users-directory"><div className="section-title"><Users size={19}/><h2>Diretório de usuários ({shown.length})</h2></div>
      {shown.map(item=><div className="row between users-directory-item" key={item.id} style={{flexWrap:'wrap',gap:8}}>
        <div><strong>{item.name}</strong><p className="muted small">{item.email} · {roleLabel(item.role)} {item.department?`· ${item.department}`:''}</p>
          <p className="muted small">{item.is_active?'Ativo':'Suspenso'} · 2FA: {item.totp_enabled?'Ativado':'Pendente'}{Array.isArray(item.teams)&&item.teams.length?` · Equipes: ${item.teams.map((t:{name:string})=>t.name).join(', ')}`:''}</p></div>
        {item.id!==user.id&&item.role!=='admin_master'&&<div className="row" style={{flexWrap:'wrap',gap:5}}>
          <Button variant="ghost" onClick={()=>openEdit(item)}><Settings2 size={15}/> Gerenciar</Button>
          {Boolean(item.totp_enabled)&&(master||(user.role==='admin'&&item.role!=='admin'))&&
            <Button variant="ghost" onClick={()=>{clearConfirm();setError('');setResetTarget(item);}}><RefreshCw size={15}/> Redefinir 2FA</Button>}
          {(master||item.role!=='admin')&&<Button variant="ghost" onClick={()=>{clearConfirm();setError('');setResetPasswordTarget(item);}}><KeyRound size={15}/> Nova senha</Button>}
          {master&&<Button variant="danger" onClick={()=>{clearConfirm();setError('');setArchiveTarget(item);}}><Trash2 size={15}/> Remover</Button>}
        </div>}
      </div>)}
    </section>
    {createOpen&&<CreateUserModal user={user} teams={teams} onClose={()=>setCreateOpen(false)} onCreated={()=>void refresh()}/>}
    {editTarget&&<Modal title={`Gerenciar ${editTarget.name}`} onClose={clearConfirm}>
      <div className="stack">
        <p className="muted small">Atualize os dados profissionais normalmente. Alterar nível de acesso exige confirmação especial de identidade.</p>
        {master&&<label className="field"><span>Papel de acesso</span><select className="select" value={editForm.role} onChange={e=>setEditForm(v=>({...v,role:e.target.value}))}>{allRoles.map(role=><option key={role.id} value={role.id}>{role.name}</option>)}</select></label>}
        <label className="field"><span>Função profissional</span><input className="input" value={editForm.position} maxLength={120} onChange={e=>setEditForm(v=>({...v,position:e.target.value}))}/></label>
        <label className="field"><span>Departamento</span><input className="input" value={editForm.department} maxLength={120} onChange={e=>setEditForm(v=>({...v,department:e.target.value}))}/></label>
        <div className="field"><span>Equipes vinculadas atualmente</span>
          <div className="row wrap" style={{gap:8,marginTop:7}}>
            {Array.isArray(editTarget.teams)&&editTarget.teams.length>0
              ?editTarget.teams.map((team:{id:string;name:string;role:string})=><span className="badge" key={team.id}>{team.name}{team.role==='leader'?' · liderança':''}</span>)
              :<span className="muted small">Nenhuma equipe vinculada.</span>}
          </div>
          <small className="muted">O vínculo salvo continuará listado aqui ao reabrir este usuário.</small>
        </div>
        <label className="field"><span>Adicionar vínculo a uma equipe (opcional)</span><select className="select" value={editForm.team_id} onChange={e=>setEditForm(v=>({...v,team_id:e.target.value}))}><option value="">Não adicionar outra equipe</option>{teams.filter(t=>!(editTarget.teams||[]).some((current:{id:string})=>current.id===t.id && (editTarget.role!=='manager'||(editTarget.teams||[]).find((x:{id:string})=>x.id===t.id)?.role==='leader'))).map(t=><option key={t.id} value={t.id}>{t.name}{(editTarget.teams||[]).some((x:{id:string})=>x.id===t.id)?' (atualizar liderança)':''}</option>)}</select>
          <small className="muted">Esta opção adiciona um vínculo, sem apagar as outras equipes. Para remover vínculos, utilize a administração de Equipes.</small></label>
        <label className="setting-toggle"><span><strong>Acesso ativo</strong><small>Suspender invalida sessões; não apaga tarefas ou documentos.</small></span><input type="checkbox" checked={editForm.is_active} onChange={e=>setEditForm(v=>({...v,is_active:e.target.checked}))}/></label>
        {master&&editForm.role!==editTarget.role&&<><label className="field"><span>Sua senha de administrador</span><input className="input" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
        <label className="field"><span>Seu código atual do autenticador</span><input className="input" inputMode="numeric" maxLength={6} value={totp} onChange={e=>setTotp(e.target.value.replace(/\D/g,''))}/></label>
        <p className="muted small">Mudança de nível de acesso é uma operação sensível e exige verificação recente.</p></>}
        <div className="row"><Button variant="ghost" onClick={clearConfirm}>Cancelar</Button><Button disabled={busy||(master&&editForm.role!==editTarget.role&&(!password||totp.length!==6))} onClick={()=>void saveEdit()}>Salvar alterações</Button></div>
      </div>
    </Modal>}
    {resetPasswordTarget&&<Modal title={`Nova senha para ${resetPasswordTarget.name}`} onClose={clearConfirm}>
      <div className="stack"><p className="muted">Uma senha nova de 12 caracteres será gerada, a antiga deixará de funcionar e o usuário deverá trocar a senha no primeiro acesso.</p>
      {newPassword?<div className="security-status-box"><strong>Senha temporária (exibida uma única vez)</strong><div className="row wrap between"><code style={{overflowWrap:'anywhere'}}>{newPassword}</code><Button variant="ghost" onClick={()=>navigator.clipboard.writeText(newPassword)}>Copiar</Button></div></div>:
      <><label className="field"><span>Confirme sua senha</span><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><label className="field"><span>Código 2FA</span><input className="input" inputMode="numeric" maxLength={6} value={totp} onChange={e=>setTotp(e.target.value.replace(/\D/g,''))}/></label></>}
      {error&&<p className="error-text" role="alert">{error}</p>}
      <div className="modal-actions"><Button onClick={clearConfirm}>{newPassword?'Concluir':'Cancelar'}</Button>{!newPassword&&<Button variant="primary" disabled={busy||!password||totp.length!==6} onClick={()=>void resetAccessPassword()}>Gerar nova senha</Button>}</div></div>
    </Modal>}
    {archiveTarget&&<Modal title={`Remover acesso de ${archiveTarget.name}?`} onClose={clearConfirm}>
      <div className="stack"><p className="muted">Apenas o Admin Master pode realizar esta operação. A conta será arquivada e sessões encerradas; tarefas, mensagens e histórico serão preservados.</p>
      <label className="field"><span>Sua senha</span><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <label className="field"><span>Seu código 2FA</span><input className="input" inputMode="numeric" maxLength={6} value={totp} onChange={e=>setTotp(e.target.value.replace(/\D/g,''))}/></label>
      {error&&<p className="error-text">{error}</p>}
      <div className="modal-actions"><Button onClick={clearConfirm}>Cancelar</Button><Button variant="danger" disabled={busy||!password||totp.length!==6} onClick={()=>void archiveAccount()}>Remover acesso</Button></div></div>
    </Modal>}
    {resetTarget&&<Modal title={`Redefinir 2FA de ${resetTarget.name}?`} onClose={clearConfirm}>
      <div className="stack">
        <p className="muted">As sessões, códigos de recuperação e autenticador anteriores serão invalidados. O usuário deverá cadastrar novo 2FA no próximo login.</p>
        <label className="field"><span>Sua senha atual</span><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
        <label className="field"><span>Seu novo código 2FA</span><input className="input" inputMode="numeric" maxLength={6} value={totp} onChange={e=>setTotp(e.target.value.replace(/\D/g,''))}/></label>
        <div className="row"><Button variant="ghost" onClick={clearConfirm}>Cancelar</Button><Button disabled={busy||!password||totp.length!==6} onClick={()=>void reset2fa()}>Confirmar redefinição</Button></div>
      </div>
    </Modal>}
  </>;
}


function CreateUserModal({user,teams,onClose,onCreated}:{user:any;teams:any[];onClose:()=>void;onCreated:()=>void}){
  const master=isAdminMaster(user);
  const [name,setName]=useState(''),[email,setEmail]=useState(''),[role,setRole]=useState('guest'),
    [adminArea,setAdminArea]=useState('ti'),[team,setTeam]=useState(''),[position,setPosition]=useState(''),
    [department,setDepartment]=useState(''),[autoPassword,setAutoPassword]=useState(true),[password,setPassword]=useState(''),
    [created,setCreated]=useState<any|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),
    [confirmAdmin,setConfirmAdmin]=useState(false);
  const toast=useToast();
  const roles=master?allRoles:user.role==='admin'?possibleRoles:possibleRoles.filter(r=>r.id!=='manager');
  async function create(e:React.FormEvent){
    e.preventDefault();
    if(role==='admin'&&!confirmAdmin){setConfirmAdmin(true);setError('');return;}
    setBusy(true);setError('');
    try{
      const data=await api.post('/users',{
        name:name.trim(),email:email.trim(),role,position:position.trim(),department:department.trim(),
        ...(team?{team_id:team}:{}),...(role==='admin'?{admin_area:adminArea}:{}),
        generate_password:autoPassword,...(!autoPassword?{password}:{}),
      });
      setCreated(data);
      setPassword('');
      toast('Conta criada. O usuário deverá trocar a senha inicial e configurar 2FA.','success');
      onCreated();
    }catch(err:any){
      setError(err.message||'Falha ao criar usuário.');
    }finally{setBusy(false);}
  }
  return <Modal title={created?'Conta criada':'Novo usuário'} onClose={onClose}>
    {created?<div className="stack">
      <p>A conta de <strong>{created.user?.name}</strong> foi cadastrada como <strong>{roleLabel(created.user?.role)}</strong>.</p>
      <p className="muted small">No primeiro acesso, o usuário deverá trocar a senha temporária e configurar o autenticador (2FA) antes de visualizar o workspace.</p>
      <div className="security-status-box"><strong>E-mail de acesso</strong><p style={{overflowWrap:'anywhere'}}>{created.user?.email}</p></div>
      {created.temporary_password&&<div className="security-status-box">
        <strong>Senha temporária — mostrada uma única vez</strong>
        <div className="row between" style={{gap:8,flexWrap:'wrap',marginTop:8}}>
          <code style={{overflowWrap:'anywhere'}}>{created.temporary_password}</code>
          <Button type="button" variant="ghost" onClick={()=>{void navigator.clipboard.writeText(created.temporary_password);toast('Senha temporária copiada.','info');}}><Copy size={16}/> Copiar</Button>
        </div>
        <p className="muted small">Entregue a senha por um canal privado. Não coloque em tickets, prints ou GitHub.</p>
      </div>}
      <div className="row"><Button onClick={onClose} variant="primary">Concluir</Button></div>
    </div>:<form className="stack" onSubmit={create}>
      <label className="field"><span>Nome completo</span><input className="input" required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label className="field"><span>E-mail para entrar no COSMOS</span><input className="input" type="email" autoComplete="off" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
      <label className="field"><span>Nível de acesso (permissões de sistema)</span><select className="select" value={role} onChange={e=>{setRole(e.target.value);setConfirmAdmin(false);}}>
        {roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select><small className="muted">Convidado = demonstração sem dados reais. Cargo profissional é um campo diferente, opcional.</small></label>
      {role==='admin'&&<label className="field"><span>Área administrativa</span><select className="select" value={adminArea} onChange={e=>{setAdminArea(e.target.value);setConfirmAdmin(false);}}>
        <option value="ti">Admin TI (pode configurar Gemini)</option><option value="comercial">Admin Comercial</option>
      </select><small className="muted">Somente o Master cria Admins. Políticas globais continuam restritas ao Master.</small></label>}
      <label className="field"><span>Equipe (opcional)</span><select className="select" value={team} onChange={e=>setTeam(e.target.value)}>
        <option value="">'Sem equipe por enquanto'</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
      <label className="field"><span>Cargo profissional (opcional)</span><input className="input" maxLength={120} placeholder="Ex.: Desenvolvedor Backend" value={position} onChange={e=>setPosition(e.target.value)}/></label>
      {role!=='admin'&&<label className="field"><span>Departamento (opcional)</span><input className="input" maxLength={120} placeholder="Ex.: TI, Comercial" value={department} onChange={e=>setDepartment(e.target.value)}/></label>}
      <label className="setting-toggle"><span><strong>Gerar senha segura de 12 caracteres</strong><small>Recomendado. Exibida uma única vez após criar a conta.</small></span>
        <input type="checkbox" checked={autoPassword} onChange={e=>setAutoPassword(e.target.checked)}/></label>
      {!autoPassword&&<label className="field"><span>Senha temporária personalizada</span><input className="input" type="password" autoComplete="new-password" required minLength={8} maxLength={72} value={password} onChange={e=>setPassword(e.target.value)}/><small className="muted">Mínimo de 8 caracteres; troca obrigatória no primeiro login.</small></label>}
      {error&&<p role="alert" className="error-text">{error}</p>}
      {confirmAdmin&&role==='admin'&&<div className="security-status-box" role="status">
        <strong>Confirmar criação de administrador</strong>
        <p className="muted small">Você está nomeando <strong>{name}</strong> como <strong>Admin {adminArea==='ti'?'TI':'Comercial'}</strong>. Essa conta terá poderes administrativos delegados. O acesso só será liberado após troca da senha temporária e 2FA no login.</p>
        <p className="muted small">A confirmação ocorre nesta tela; não é necessário digitar outro código de autenticador.</p>
      </div>}
      <div className="row between" style={{marginTop:12}}><Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy?'Criando...':role==='admin'?(confirmAdmin?'Confirmar criação de Admin':'Revisar criação de Admin'):'Criar conta'}</Button></div>
    </form>}
  </Modal>;
}
