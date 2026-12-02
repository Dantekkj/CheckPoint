import {useEffect,useRef,type CSSProperties} from 'react';
export function Starfield({enabled=true,converge=false}:{enabled?:boolean;converge?:boolean}){
  const ref=useRef<HTMLCanvasElement>(null);
  const convergeRef=useRef(converge);
  convergeRef.current=converge;
  useEffect(()=>{
    if(!enabled)return;
    const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
    const canvas=ref.current;if(!canvas)return;
    const ctx=canvas.getContext('2d');if(!ctx)return;
    let frame=0,w=0,h=0,tick=0,x=0,y=0,targetX=0,targetY=0;
    const count=innerWidth<600?42:95;
    const stars=Array.from({length:count},(_,i)=>({
      x:((i*7919)%1000)/1000,
      y:((i*6271)%1000)/1000,
      z:0.3+(i%3)*0.3,
      r:0.5+(i%4)*0.25,
      originX:((i*7919)%1000)/1000,
      originY:((i*6271)%1000)/1000
    }));
    const resize=()=>{w=innerWidth;h=innerHeight;const ratio=Math.min(devicePixelRatio,1.5);canvas.width=w*ratio;canvas.height=h*ratio;canvas.style.width=`${w}px`;canvas.style.height=`${h}px`;ctx.setTransform(ratio,0,0,ratio,0,0);};
    const move=(e:PointerEvent)=>{targetX=(e.clientX/w-.5)*25;targetY=(e.clientY/h-.5)*25;};
    const draw=()=>{
      tick+=.008;x+=(targetX-x)*.025;y+=(targetY-y)*.025;ctx.clearRect(0,0,w,h);
      const light=document.documentElement.dataset.theme==='light';
      const isConverging=convergeRef.current && !reducedMotion.matches;
      stars.forEach((s,i)=>{
        if(isConverging){
          // Move smoothly towards center
          s.x += (0.5 - s.x) * 0.045;
          s.y += (0.5 - s.y) * 0.045;
          if(Math.hypot(s.x-0.5, s.y-0.5) < 0.03){
            s.x = Math.random() < 0.5 ? (Math.random() < 0.5 ? 0.02 : 0.98) : Math.random();
            s.y = Math.random() < 0.5 ? (Math.random() < 0.5 ? 0.02 : 0.98) : Math.random();
          }
        }
        ctx.fillStyle=light?`rgba(200,137,55,${.2+Math.sin(tick+i)*.1})`:`rgba(189,204,255,${.25+Math.sin(tick+i)*.12})`;
        const currentX = isConverging ? s.x * w : (s.x*w+x*s.z);
        const currentY = isConverging ? s.y * h : ((s.y*h+y*s.z+tick*s.z*2)%h);
        ctx.beginPath();
        ctx.arc(currentX, currentY, isConverging ? s.r * 1.5 : s.r, 0, Math.PI*2);
        ctx.fill();
        if(isConverging){
          // Draw subtle celestial streak towards center
          ctx.strokeStyle = light ? 'rgba(200,137,55,0.2)' : 'rgba(168,140,255,0.25)';
          ctx.lineWidth = s.r * 0.8;
          ctx.beginPath();
          ctx.moveTo(currentX, currentY);
          ctx.lineTo(currentX + (w/2 - currentX)*0.08, currentY + (h/2 - currentY)*0.08);
          ctx.stroke();
        }
      });
      const halo=ctx.createRadialGradient(w/2+x/25*w,h/2+y/25*h,0,w/2+x/25*w,h/2+y/25*h,isConverging ? 450 : 350);
      halo.addColorStop(0,light?(isConverging?'rgba(255,181,84,.12)':'rgba(255,181,84,.035)'):(isConverging?'rgba(128,90,240,.15)':'rgba(109,93,211,.035)'));
      halo.addColorStop(1,'transparent');
      ctx.fillStyle=halo;
      ctx.fillRect(0,0,w,h);
      frame=requestAnimationFrame(draw);
    };
    const visibility=()=>{cancelAnimationFrame(frame);if(!document.hidden&&!reducedMotion.matches)frame=requestAnimationFrame(draw);};
    resize();visibility();addEventListener('resize',resize);addEventListener('pointermove',move,{passive:true});
    document.addEventListener('visibilitychange',visibility);reducedMotion.addEventListener('change',visibility);
    return()=>{cancelAnimationFrame(frame);removeEventListener('resize',resize);removeEventListener('pointermove',move);document.removeEventListener('visibilitychange',visibility);reducedMotion.removeEventListener('change',visibility);};
  },[enabled]);
  return enabled?<canvas className="starfield" ref={ref} aria-hidden="true"/>:null;
}
export function Planet({progress=0,onClick,large=false}:{progress?:number;onClick?:()=>void;large?:boolean}){
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;let frame=0;const scroll=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>ref.current?.style.setProperty('--scroll-turn',`${window.scrollY*.025}deg`));};addEventListener('scroll',scroll,{passive:true});return()=>{cancelAnimationFrame(frame);removeEventListener('scroll',scroll);};},[]);
  const content=<><div className="planet-orbit orbit-back"/><div className="planet-sphere"><div className="planet-texture"/><div className="planet-shadow"/></div><div className="planet-orbit orbit-front"/><svg className="planet-progress" viewBox="0 0 300 300" aria-hidden="true"><circle className="orbit-track" cx="150" cy="150" r="133"/><circle className="orbit-value" cx="150" cy="150" r="133" pathLength="100" strokeDasharray={`${progress} 100`} transform="rotate(-90 150 150)"/><circle className="orbital-moon" cx="150" cy="17" r="5"/></svg><span className="planet-star star-one">✦</span><span className="planet-star star-two">+</span></>;
  return <div ref={ref} className={`planet-scene ${large?'planet-large':''}`} style={{'--progress':progress} as CSSProperties}>{onClick?<button className="planet-hit" onClick={onClick} aria-label={`${progress}% das tarefas aprovadas. Ver tarefas.`}>{content}</button>:<div className="planet-hit" role="img" aria-label="Planeta com anéis orbitais, identidade CheckPoint COSMOS">{content}</div>}</div>;
}
