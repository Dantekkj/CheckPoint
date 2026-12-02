import {useEffect,useState} from 'react';
import {Users,Plus,RefreshCw} from 'lucide-react';
import {api,navigate} from '../lib/api';
import {Button,PageHeader,useToast} from './ui';

export default function TeamsManagement(){
  const [teams,setTeams]=useState<any[]>([]),[name,setName]=useState(''),[description,setDescription]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const toast=useToast();
  async function load(){try{const result=await api.get('/users/available-teams');setTeams(result.teams||[]);setError('');}catch(e:any){setError(e.message||'Falha ao carregar equipes.');}}
  useEffect(()=>{void load();},[]);
  async function create(e:React.FormEvent){e.preventDefault();setBusy(true);try{await api.post('/admin/teams',{name:name.trim(),description:description.trim()});setName('');setDescription('');toast('Equipe criada e disponível para vincular colaboradores.','success');await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}}
  return <><PageHeader eyebrow="ADMINISTRAÇÃO • EQUIPES" title="Gerenciar equipes" description="Admins autorizados podem criar equipes e vincular colaboradores na área Usuários." actions={<Button variant="ghost" onClick={()=>void load()}><RefreshCw size={16}/>Atualizar</Button>}/>
    <div className="admin-teams-layout"><section className="card stack admin-management-card"><div className="section-title"><Plus size={20}/><h2>Nova equipe</h2></div><form className="stack" onSubmit={create}>
      <label className="field"><span>Nome da equipe</span><input className="input" required maxLength={120} value={name} onChange={e=>setName(e.target.value)} placeholder="Ex.: Desenvolvimento"/></label>
      <label className="field"><span>Descrição</span><textarea className="textarea" maxLength={1000} value={description} onChange={e=>setDescription(e.target.value)} placeholder="O que esta equipe realiza?"/></label>
      <Button type="submit" variant="primary" disabled={busy||!name.trim()}><Plus size={16}/>Criar equipe</Button>
    </form></section><section className="card stack admin-management-card"><div className="section-title"><Users size={20}/><h2>Equipes sob sua gestão</h2></div>
      {teams.length?<div className="users-directory">{teams.map(t=><div key={t.id} className="users-directory-item"><strong>{t.name}</strong><p className="muted small">Equipe disponível para atribuição de contas</p></div>)}</div>:<p className="muted">Nenhuma equipe delegada. Crie a primeira.</p>}
      <Button variant="ghost" onClick={()=>navigate('users')}>Ir para Usuários e atribuir membros</Button></section></div>
    {error&&<p className="error-text" role="alert">{error}</p>}
  </>;
}
