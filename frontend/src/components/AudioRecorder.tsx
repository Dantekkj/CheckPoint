import { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Square, Trash2, FolderOpen, ShieldCheck } from 'lucide-react';
import { Button } from './ui';

type Props={value:File|null;onChange:(file:File|null)=>void;onRecordingChange?:(recording:boolean)=>void;maxBytes?:number;maxSeconds?:number};
export default function AudioRecorder({value,onChange,onRecordingChange,maxBytes=12*1024*1024,maxSeconds=180}:Props) {
  const [state,setState]=useState<'idle'|'requesting'|'recording'|'paused'>('idle');
  const [seconds,setSeconds]=useState(0);
  const [error,setError]=useState('');
  const [url,setUrl]=useState('');
  const recorder=useRef<MediaRecorder|null>(null);
  const stream=useRef<MediaStream|null>(null);
  const context=useRef<AudioContext|null>(null);
  const analyser=useRef<AnalyserNode|null>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const filePickerInput=useRef<HTMLInputElement>(null);
  const elapsed=useRef(0);
  const started=useRef(0);
  const timer=useRef<ReturnType<typeof setInterval>|null>(null);
  const raf=useRef<number>(0);
  const mounted=useRef(true);
  const change=useRef(onChange);change.current=onChange;
  const supported=typeof MediaRecorder!=='undefined'&&!!navigator.mediaDevices?.getUserMedia;
  const secure=typeof window!=='undefined' && window.isSecureContext;
  const recording=state==='recording'||state==='paused';
  useEffect(()=>{onRecordingChange?.(recording||state==='requesting');},[state,onRecordingChange,recording]);

  function release() {
    if(timer.current){clearInterval(timer.current);timer.current=null;}
    cancelAnimationFrame(raf.current);
    stream.current?.getTracks().forEach(track=>track.stop());stream.current=null;
    if(context.current&&context.current.state!=='closed')void context.current.close();
    context.current=null;analyser.current=null;
  }
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(recorder.current?.state!=='inactive')recorder.current?.stop();release();};},[]);
  useEffect(()=>{
    if(!value){setUrl('');return;}
    const next=URL.createObjectURL(value);setUrl(next);
    return()=>URL.revokeObjectURL(next);
  },[value]);
  function stop() {
    if(recorder.current&&recorder.current.state!=='inactive')recorder.current.stop();
    if(timer.current){clearInterval(timer.current);timer.current=null;}
  }
  useEffect(()=>{
    function paint() {
      const el=canvas.current;const node=analyser.current;
      if(!el||!node||document.hidden||state!=='recording')return;
      const ctx=el.getContext('2d');if(!ctx)return;
      const values=new Uint8Array(node.frequencyBinCount);node.getByteTimeDomainData(values);
      ctx.clearRect(0,0,el.width,el.height);
      ctx.strokeStyle=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#7c5cff';ctx.lineWidth=2;ctx.beginPath();
      values.forEach((value,index)=>{const x=index/(values.length-1)*el.width,y=value/255*el.height;index?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)raf.current=requestAnimationFrame(paint);
    }
    function resumePaint(){cancelAnimationFrame(raf.current);if(!document.hidden)paint();}
    resumePaint();document.addEventListener('visibilitychange',resumePaint);
    return()=>{cancelAnimationFrame(raf.current);document.removeEventListener('visibilitychange',resumePaint);};
  },[state]);

  async function start() {
    if(!supported){setError(!secure?'Para gravar diretamente pelo celular, abra o COSMOS usando HTTPS confiável. O navegador bloqueia o microfone em endereços HTTP da rede Wi-Fi.':'Este navegador não oferece gravação direta. Use o Chrome ou Safari atualizado.');return;}
    setError('');setState('requesting');elapsed.current=0;setSeconds(0);
    try {
      const media=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!mounted.current){media.getTracks().forEach(t=>t.stop());return;}
      stream.current=media;
      const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
      const rec=new MediaRecorder(media,mime?{mimeType:mime,audioBitsPerSecond:96000}:undefined);
      recorder.current=rec;const chunks:BlobPart[]=[];let bytes=0;let tooLarge=false;
      rec.ondataavailable=e=>{if(e.data.size){bytes+=e.data.size;chunks.push(e.data);if(bytes>maxBytes){tooLarge=true;stop();}}};
      rec.onerror=()=>{if(mounted.current)setError('A gravação foi interrompida. Verifique o microfone e tente novamente.');stop();};
      rec.onstop=()=>{
        const type=rec.mimeType||mime||'audio/webm';const blob=new Blob(chunks,{type});
        release();
        if(!mounted.current)return;
        setState('idle');
        if(tooLarge||blob.size>maxBytes){setError(`A gravação ultrapassou ${Math.round(maxBytes/1024/1024)} MB. Grave um áudio mais curto.`);return;}
        if(!blob.size){setError('Nenhum áudio foi capturado. Tente novamente.');return;}
        const extension=type.includes('mp4')?'m4a':type.includes('ogg')?'ogg':'webm';
        change.current(new File([blob],`gravacao-${Date.now()}.${extension}`,{type}));
      };
      try {const AudioCtx=window.AudioContext||(window as any).webkitAudioContext;if(AudioCtx){context.current=new AudioCtx();analyser.current=context.current!.createAnalyser();analyser.current.fftSize=256;context.current!.createMediaStreamSource(media).connect(analyser.current);}}catch{/* O áudio ainda pode ser gravado sem analisador. */}
      rec.start(300);started.current=Date.now();setState('recording');
      timer.current=setInterval(()=>{
        const current=elapsed.current+(rec.state==='recording'?Date.now()-started.current:0);
        if(mounted.current)setSeconds(Math.floor(current/1000));
        if(current>=maxSeconds*1000)stop();
      },200);
    } catch(e:any) {
      release();setState('idle');
      setError(e.name==='NotAllowedError'?'Acesso ao microfone não permitido. Autorize o microfone no navegador ou escreva sua solicitação.':e.name==='NotFoundError'?'Nenhum microfone foi encontrado neste dispositivo.':'Não foi possível iniciar a gravação. Verifique o microfone e tente novamente.');
    }
  }
  function selectAudio(event:React.ChangeEvent<HTMLInputElement>) {
    const file=event.target.files?.[0];
    // Permit choosing the same audio again after discarding it.
    event.target.value='';
    if(!file)return;
    const ext=file.name.split('.').pop()?.toLowerCase();
    if(!['m4a','mp3','wav','ogg','webm','mp4','aac','flac'].includes(ext||'')) {
      setError('Formato não aceito. Selecione um áudio M4A, MP3, WAV, OGG, WebM, MP4, AAC ou FLAC.');return;
    }
    if(!file.size||file.size>maxBytes) {
      setError(`Escolha um áudio de até ${Math.round(maxBytes/1024/1024)} MB.`);return;
    }
    setError('');setSeconds(0);change.current(file);
  }
  function pause() {
    const rec=recorder.current;if(!rec)return;
    if(rec.state==='recording'){elapsed.current+=Date.now()-started.current;rec.pause();setState('paused');}
    else if(rec.state==='paused'){started.current=Date.now();rec.resume();setState('recording');}
  }
  return <div className={`audio-recorder ${recording?'is-recording':''}`}>
    <div className="row spread"><div className="row"><span className="audio-icon"><Mic size={20}/></span><div><strong>Conte em voz alta</strong><p className="muted small">Até {Math.floor(maxSeconds/60)} minutos · {Math.round(maxBytes/1024/1024)} MB</p></div></div>{recording&&<span className="recording-time" role="timer" aria-label="Tempo gravado">{String(Math.floor(seconds/60)).padStart(2,'0')}:{String(seconds%60).padStart(2,'0')}</span>}</div>
    {!supported&&<div className="audio-secure-help" role="status"><ShieldCheck size={18}/><p><strong>Microfone direto indisponível neste endereço.</strong> {secure?'Experimente o Chrome ou Safari atualizado.':'No celular, use o endereço HTTPS confiável do CheckPoint; em HTTP pela rede o navegador bloqueia a gravação.'} O mesmo gravador funciona no computador e no celular quando a conexão permite.</p></div>}
    <input ref={filePickerInput} className="sr-only" style={{display:'none'}} type="file" accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm,.mp4,.aac,.flac" aria-label="Selecionar áudio salvo no dispositivo" onChange={selectAudio}/>

    {recording&&<><canvas ref={canvas} className="audio-waveform" width={600} height={64} aria-hidden="true"/><p className="small" role="status">{state==='paused'?'Gravação pausada':'Gravando seu áudio'}</p></>}
    {value&&url&&!recording&&<audio controls src={url} preload="metadata" aria-label="Ouvir áudio da solicitação"/>}
    <div className="row wrap">
      {!recording?<Button type="button" variant="secondary" onClick={start} disabled={!supported||state==='requesting'}><Mic size={16}/>{state==='requesting'?'Aguardando microfone...':value?'Gravar novamente':'Iniciar gravação'}</Button>:<><Button type="button" variant="secondary" onClick={pause}>{state==='paused'?<Play size={16}/>:<Pause size={16}/>} {state==='paused'?'Continuar':'Pausar'}</Button><Button type="button" onClick={stop}><Square size={15}/> Parar gravação</Button></>}
      {!recording&&!value&&<details className="audio-import-optional"><summary>Já tenho uma gravação pronta</summary><Button type="button" variant="ghost" onClick={()=>filePickerInput.current?.click()}><FolderOpen size={16}/> Importar gravação</Button></details>}
      {value&&!recording&&<Button type="button" variant="ghost" onClick={()=>{change.current(null);setSeconds(0);}}><Trash2 size={15}/> Descartar</Button>}
    </div>
    <p className="muted small">Grave aqui mesmo e escolha entre ouvir, enviar ou transcrever. O áudio só será transmitido quando você confirmar uma dessas ações.</p>
    {error&&<p className="error-text" role="alert">{error}</p>}
  </div>;
}
