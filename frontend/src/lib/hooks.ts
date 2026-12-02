import {useEffect,useState} from 'react';
export function useData<T>(loader:()=>Promise<T>,deps:unknown[]=[]){
  const [data,setData]=useState<T|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[version,setVersion]=useState(0);
  useEffect(()=>{let alive=true;setLoading(true);setError('');loader().then(d=>{if(alive)setData(d);}).catch(e=>{if(alive)setError(e.message||'Falha de conexão.');}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[...deps,version]);
  // When a phone regains Wi-Fi or the user returns from the authenticator,
  // retry a previously failed read automatically. Never retry writes here.
  useEffect(()=>{
    if(!error)return;
    const recover=()=>setVersion(version=>version+1);
    const whenVisible=()=>{if(document.visibilityState==='visible' && navigator.onLine)recover();};
    window.addEventListener('online',recover);
    document.addEventListener('visibilitychange',whenVisible);
    return()=>{window.removeEventListener('online',recover);document.removeEventListener('visibilitychange',whenVisible);};
  },[error]);
  return {data,error,loading,reload:()=>setVersion(v=>v+1)};
}
