export class ApiError extends Error { constructor(message:string, public status:number) { super(message); } }
async function request<T = any>(path:string, method='GET', body?:unknown):Promise<T> {
  let response:Response|undefined;
  // A phone can briefly lose LAN connectivity when switching networks or apps.
  // Retry ONLY idempotent reads; never replay writes, payments, check-ins or uploads.
  const maxAttempts=method==='GET'?3:1;
  for(let attempt=0;attempt<maxAttempts;attempt++){
    const controller=new AbortController();
    const timeout=window.setTimeout(()=>controller.abort(),12000);
    try {
      response=await fetch(`/api${path}`, {
        method, credentials:'same-origin', cache:method==='GET'?'no-store':'default', signal:controller.signal,
        headers:body instanceof FormData ? {} : {'Content-Type':'application/json'},
        ...(body === undefined ? {} : {body:body instanceof FormData ? body : JSON.stringify(body)}),
      });
    } catch (error) {
      if(attempt<maxAttempts-1 && (error instanceof TypeError || (error instanceof DOMException && error.name==='AbortError'))){
        await new Promise(resolve=>window.setTimeout(resolve,350*(attempt+1)));continue;
      }
      if(error instanceof TypeError || (error instanceof DOMException && error.name==='AbortError')){
        throw new ApiError('Sem conexão com o COSMOS neste dispositivo. Confira o servidor, Wi-Fi e endereço da rede. Se continuar, abra /api/health no mesmo endereço.',0);
      }
      throw error;
    } finally {window.clearTimeout(timeout);}
    if(method==='GET' && [502,503,504].includes(response.status) && attempt<maxAttempts-1){
      await new Promise(resolve=>window.setTimeout(resolve,350*(attempt+1)));continue;
    }
    break;
  }
  if(!response)throw new ApiError('O servidor não respondeu.',0);
  const data=response.status===204?null:await response.json().catch(()=>({error:'O servidor retornou uma resposta inválida.'}));
  if(!response.ok){
    if(response.status===401&&!path.startsWith('/auth/'))window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(data?.error||`Operação não concluída (HTTP ${response.status}).`,response.status);
  }
  return data;
}
export const api = {
  get:<T=any>(path:string)=>request<T>(path),
  post:<T=any>(path:string,body?:unknown)=>request<T>(path,'POST',body),
  put:<T=any>(path:string,body?:unknown)=>request<T>(path,'PUT',body),
  patch:<T=any>(path:string,body?:unknown)=>request<T>(path,'PATCH',body),
  delete:<T=any>(path:string)=>request<T>(path,'DELETE'),
  upload:<T=any>(path:string,body:FormData,onProgress?:(percent:number)=>void):Promise<T> => new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest(); xhr.open('POST',`/api${path}`); xhr.withCredentials=true; xhr.timeout=120000;
    xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress?.(Math.round(e.loaded/e.total*100));};
    xhr.onload=()=>{let data;try{data=JSON.parse(xhr.responseText);}catch{reject(new Error('Resposta inválida.'));return;} if(xhr.status>=200&&xhr.status<300)resolve(data);else {if(xhr.status===401)window.dispatchEvent(new Event('session-expired'));reject(new ApiError(data.error||'Falha no envio.',xhr.status));}};
    xhr.onerror=()=>reject(new Error('Sem conexão. Verifique sua rede.')); xhr.ontimeout=()=>reject(new Error('O envio excedeu o tempo limite.')); xhr.send(body);
  })
};
export const navigate=(page:string,id?:string)=>{window.location.hash=`/${page}${id?`?id=${encodeURIComponent(id)}`:''}`;};
export const dateLabel=(value?:string|null,options?:Intl.DateTimeFormatOptions)=>value?new Date(value.length===10?`${value}T12:00:00`:value.includes('T')?value:`${value.replace(' ','T')}Z`).toLocaleDateString('pt-BR',options||{day:'2-digit',month:'short'}):'Sem prazo';
export const todayLocal=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
export const statusLabels:Record<string,string>={pending:'Pendente',executor_done:'Em validação',final_review:'Aprovação final',approved:'Aprovada',returned:'Devolvida',low:'Baixa',medium:'Média',high:'Alta',critical:'Crítica',pending_signature:'Aguardando assinatura',partially_signed:'Assinatura parcial',signed:'Assinado',rejected:'Recusado',submitted:'Enviada',reviewing:'Em an?lise',needs_info:'Precisa de informa??es',open:'Aberta',in_review:'Em análise',answered:'Respondida',converted:'Tarefa criada',closed:'Encerrada'};
