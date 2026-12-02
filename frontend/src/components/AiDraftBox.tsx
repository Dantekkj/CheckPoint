import {useState} from 'react';
import {Sparkles, Mic, AudioLines} from 'lucide-react';
import AudioRecorder from './AudioRecorder';
import {api} from '../lib/api';
import {Button} from './ui';
import {AiConsentNotice,useAiConsent} from './AiConsent';

const localNow=()=>{const d=new Date(),pad=(n:number)=>String(n).padStart(2,'0');return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;};
export type VoiceBriefing={audio:File;transcript:string};
export default function AiDraftBox({kind,onDraft}:{kind:'task'|'calendar';onDraft:(draft:any,voice?:VoiceBriefing)=>void}){
  const [open,setOpen]=useState(false),[text,setText]=useState(''),[audio,setAudio]=useState<File|null>(null),[transcript,setTranscript]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const consent=useAiConsent();
  async function prepare(){
    if(!text.trim()||busy)return;
    setBusy(true);setError('');
    try{
      const result=await api.post<{draft:any}>('/ai/draft',{kind,text:text.trim(),today_local:localNow()});
      onDraft(result.draft,kind==='task'&&audio&&transcript ? {audio,transcript}:undefined);setOpen(false);setText('');setAudio(null);setTranscript('');
    }catch(e:any){setError(e.message||'Não foi possível gerar o rascunho.');}
    finally{setBusy(false);}
  }
  async function transcribeAudio(){
    if(!audio||busy||!consent.approved)return;
    setBusy(true);setError('');
    try{
      const data=new FormData();data.append('audio',audio);
      const result=await api.upload<{text:string}>('/ai/transcribe',data);
      if(!result.text?.trim())throw new Error('Nenhuma fala identificada no áudio.');
      setText(v=>[v,result.text.trim()].filter(Boolean).join('\n'));
      setTranscript(result.text.trim());
    }catch(e:any){setError(e.message||'Não foi possível transcrever.');}
    finally{setBusy(false);}
  }
  async function draftAudio(){
    if(!audio||busy||!consent.approved)return;
    setBusy(true);setError('');
    try{
      const data=new FormData();data.append('audio',audio);data.append('kind',kind);
      data.append('today_local',localNow());
      if(text.trim())data.append('context',text.trim());
      const result=await api.upload<{draft:any;transcript:string}>('/ai/draft-audio',data);
      onDraft(result.draft,kind==='task'&&result.transcript ? {audio,transcript:result.transcript}:undefined);setAudio(null);setTranscript('');setText('');setOpen(false);
    }catch(e:any){setError(e.message||'Não foi possível interpretar a gravação.');}
    finally{setBusy(false);}
  }
  return <div className="cosmos-ai-draft">
    <Button type="button" variant="secondary" onClick={()=>setOpen(v=>!v)}><Sparkles size={15}/> {open?'Fechar assistente':'Preencher com Gemini'}</Button>
    {open&&<div className="cosmos-ai-draft-content">
      <p className="muted small">Descreva {kind==='task'?'a tarefa':'o evento'} em português. O Gemini só preenche o formulário: você revisa e confirma antes de salvar.</p>
      <AiConsentNotice consent={consent}/>
      <textarea className="textarea" rows={3} maxLength={1500} value={text} onChange={e=>setText(e.target.value)} placeholder={kind==='task'?'Ex.: Revisar o relatório financeiro amanhã, prioridade alta.':'Ex.: Reunião de planejamento amanhã às 10h por uma hora.'}/>
      <details className="ai-draft-voice"><summary><AudioLines size={16}/> Usar minha voz com o Gemini</summary>
        <p className="muted small">Grave até 3 minutos. Você pode transformar o áudio em texto para revisar ou enviá-lo diretamente à IA para preencher um rascunho. Em Tarefas, o áudio original e a transcrição ficam anexados à tarefa quando você salvar. Somente quem pode ver a tarefa poderá acessá-los. Em Eventos, o áudio não é armazenado.</p>
        <AudioRecorder value={audio} onChange={file=>{setAudio(file);setTranscript('');}} maxSeconds={180}/>
        {audio&&<div className="row wrap">
          <Button type="button" disabled={busy||!consent.approved} onClick={()=>void transcribeAudio()}><Mic size={16}/> Transcrever para texto</Button>
          <Button type="button" disabled={busy||!consent.approved} variant="secondary" onClick={()=>void draftAudio()}><Sparkles size={16}/> Criar rascunho com áudio</Button>
        </div>}
        {kind==='task'&&transcript&&<p className="muted small">A transcrição e esta gravação serão anexadas à tarefa ao salvar. Você poderá vê-las depois nos detalhes.</p>}
      </details>
      {error&&<p className="error-text" role="alert">{error}</p>}
      <Button type="button" variant="primary" disabled={!consent.approved||!text.trim()||busy} onClick={()=>void prepare()}>{busy?'Gerando rascunho...':'Gerar rascunho para revisar'}</Button>
    </div>}
  </div>;
}
