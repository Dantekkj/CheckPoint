import {useEffect,useState} from 'react';
import {ShieldCheck} from 'lucide-react';
import {api} from '../lib/api';
import {Button} from './ui';

type ConsentStatus={approved:boolean;disclosure:string;provider:string;accepted_at:string|null};
export function useAiConsent(){
  const [status,setStatus]=useState<ConsentStatus|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let mounted=true;
    const refresh=()=>{api.get<ConsentStatus>('/ai/consent').then(value=>{if(mounted)setStatus(value);}).catch(e=>{if(mounted)setError(e.message||'Não foi possível verificar a autorização da IA.');});};
    refresh();addEventListener('cosmos-ai-consent-changed',refresh);
    return()=>{mounted=false;removeEventListener('cosmos-ai-consent-changed',refresh);};
  },[]);
  async function approve(){
    setBusy(true);setError('');
    try{
      const next=await api.post<ConsentStatus>('/ai/consent',{accept:true});
      setStatus(next);dispatchEvent(new Event('cosmos-ai-consent-changed'));
    }catch(e:any){setError(e.message||'Não foi possível autorizar a IA.');}finally{setBusy(false);}
  }
  async function revoke(){
    setBusy(true);setError('');
    try{await api.delete('/ai/consent');setStatus(v=>v?{...v,approved:false,accepted_at:null}:null);dispatchEvent(new Event('cosmos-ai-consent-changed'));}
    catch(e:any){setError(e.message||'Não foi possível revogar a autorização.');}finally{setBusy(false);}
  }
  return {approved:!!status?.approved,loading:!status&&!error,busy,error,disclosure:status?.disclosure||'',approve,revoke};
}
export function AiConsentNotice({consent}:{consent:ReturnType<typeof useAiConsent>}){
  const [accepted,setAccepted]=useState(false);
  if(consent.approved)return null;
  if(consent.loading)return <p className="muted small">Verificando sua autorização de privacidade da IA...</p>;
  return <div className="card cosmos-ai-consent" role="group" aria-label="Autorização de uso de inteligência artificial">
    <div className="row"><ShieldCheck size={18}/><strong>Autorizar IA uma única vez</strong></div>
    <p className="muted small">{consent.disclosure||'Textos e áudios enviados para a IA serão processados pelo provedor externo configurado. Não inclua dados confidenciais.'}</p>
    <label className="consent-check"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/><span>Li o aviso e autorizo o envio dos meus próximos pedidos à IA. Posso revogar depois.</span></label>
    {consent.error&&<p role="alert" className="error-text">{consent.error}</p>}
    <Button type="button" variant="primary" disabled={!accepted||consent.busy} onClick={()=>void consent.approve()}>{consent.busy?'Salvando autorização...':'Autorizar IA'}</Button>
  </div>;
}
