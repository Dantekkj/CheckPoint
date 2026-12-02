import {useState,type ChangeEvent,type FormEvent} from 'react';
import {Camera,KeyRound,UserRound} from 'lucide-react';
import {api} from '../lib/api';
import {Avatar,Button,Spinner,useToast} from './ui';

export default function ProfileSettings({user,onUserChange}:{user:any;onUserChange?:(fields:any)=>void}){
  const [name,setName]=useState(user.name||'');
  const [current,setCurrent]=useState('');
  const [next,setNext]=useState('');
  const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const toast=useToast();
  async function saveName(e:FormEvent){
    e.preventDefault();setBusy(true);setError('');
    try{const result=await api.patch('/auth/profile',{name:name.trim()});onUserChange?.({name:result.name});toast('Seu perfil foi atualizado.','success');}
    catch(err:any){setError(err.message||'Não foi possível atualizar o perfil.');}
    finally{setBusy(false);}
  }
  async function uploadPhoto(e:ChangeEvent<HTMLInputElement>){
    const image=e.target.files?.[0];e.target.value='';if(!image)return;
    if(!['image/png','image/jpeg','image/webp'].includes(image.type)||image.size>1024*1024){
      setError('Selecione uma imagem PNG, JPEG ou WebP de até 1 MB.');return;
    }
    setBusy(true);setError('');
    try{
      const form=new FormData();form.append('avatar',image);
      const result=await api.upload('/auth/avatar',form);
      onUserChange?.({avatar_url:result.avatar_url});
      toast('Foto de perfil atualizada.','success');
    }catch(err:any){setError(err.message||'Falha ao enviar a foto.');}
    finally{setBusy(false);}
  }
  async function changePassword(e:FormEvent){
    e.preventDefault();setError('');
    if(next.length<8||new TextEncoder().encode(next).length>72){setError('A senha deve ter 8 a 72 bytes.');return;}
    if(next!==confirm){setError('As senhas novas não coincidem.');return;}
    if(next===current){setError('Escolha uma senha diferente da atual.');return;}
    setBusy(true);
    try{
      await api.patch('/auth/change-password',{current_password:current,new_password:next});
      setCurrent('');setNext('');setConfirm('');toast('Senha alterada. Outras sessões foram encerradas.','success');
    }catch(err:any){setError(err.message||'Não foi possível alterar a senha.');}
    finally{setBusy(false);}
  }
  return <section className="card settings-card profile-settings">
    <div className="section-title"><UserRound size={20}/><h2>Minha conta</h2></div>
    <div className="row" style={{gap:14,margin:'16px 0',alignItems:'center'}}>
      <Avatar name={user.name} src={user.avatar_url}/>
      <div><strong>{user.name}</strong><p className="muted small">{user.email}</p></div>
    </div>
    <label className="field"><span>Foto de perfil (PNG, JPEG ou WebP, até 1 MB)</span>
      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>void uploadPhoto(e)} disabled={busy}/>
    </label>
    {error&&<p className="error-text" role="alert">{error}</p>}
    <form className="stack" onSubmit={saveName} style={{marginTop:18}}>
      <label className="field"><span>Nome de exibição</span><input className="input" value={name} maxLength={120} required onChange={e=>setName(e.target.value)}/></label>
      <Button type="submit" disabled={busy||!name.trim()}>{busy?<Spinner/>:'Salvar meu perfil'}</Button>
    </form>
    <div className="section-title" style={{marginTop:25}}><KeyRound size={19}/><h3>Alterar minha senha</h3></div>
    <form className="stack" onSubmit={changePassword} style={{marginTop:12}}>
      <label className="field"><span>Senha atual</span><input className="input" type="password" autoComplete="current-password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label>
      <label className="field"><span>Nova senha (mínimo 8 caracteres)</span><input className="input" type="password" autoComplete="new-password" minLength={8} value={next} onChange={e=>setNext(e.target.value)} required/></label>
      <label className="field"><span>Confirmar nova senha</span><input className="input" type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={e=>setConfirm(e.target.value)} required/></label>
      <Button type="submit" disabled={busy||!current||next.length<8}>{busy?<Spinner/>:'Atualizar minha senha'}</Button>
    </form>
  </section>;
}
