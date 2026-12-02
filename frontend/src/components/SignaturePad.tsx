import { useEffect, useRef, useState } from 'react';
import { Eraser, PenLine, Type } from 'lucide-react';
import { Button, Field } from './ui';

export default function SignaturePad({ onChange }: { onChange: (value: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [name, setName] = useState('');
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    if (mode === 'type' && name.trim()) {
      ctx.fillStyle = '#142448';
      ctx.font = 'italic 36px Georgia, serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(name.trim(), 24, el.height / 2, el.width - 48);
      change.current(el.toDataURL('image/png'));
    } else change.current('');
  }, [mode, name]);

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * event.currentTarget.width / bounds.width, y: (event.clientY - bounds.top) * event.currentTarget.height / bounds.height };
  }

  function clear() {
    const el = canvas.current;
    el?.getContext('2d')?.clearRect(0, 0, el.width, el.height);
    setName('');
    onChange('');
  }

  return <div className="signature-control stack">
    <div className="row spread">
      <span className="field-label">Sua assinatura visual</span>
      <div className="tabs" aria-label="Forma da assinatura">
        <button type="button" className={`tab ${mode === 'draw' ? 'active' : ''}`} aria-pressed={mode === 'draw'} onClick={() => setMode('draw')}><PenLine size={14}/> Desenhar</button>
        <button type="button" className={`tab ${mode === 'type' ? 'active' : ''}`} aria-pressed={mode === 'type'} onClick={() => setMode('type')}><Type size={14}/> Digitar</button>
      </div>
    </div>
    {mode === 'type' && <Field label="Nome para assinatura"><input className="input" maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder="Digite seu nome completo"/></Field>}
    <canvas ref={canvas} width={800} height={180} className={`signature-canvas ${mode === 'type' ? 'typed' : ''}`} aria-label="Área de desenho da assinatura. Para usar o teclado, selecione Digitar."
      onPointerDown={e => {
        if (mode !== 'draw') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const ctx = e.currentTarget.getContext('2d');
        if (!ctx) return;
        const p = point(e);
        ctx.strokeStyle = '#142448'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(p.x, p.y); drawing.current = true;
      }}
      onPointerMove={e => {
        if (!drawing.current) return;
        const ctx = e.currentTarget.getContext('2d'); const p = point(e);
        ctx?.lineTo(p.x, p.y); ctx?.stroke();
      }}
      onPointerUp={e => { if (drawing.current) { drawing.current = false; onChange(e.currentTarget.toDataURL('image/png')); } }}
      onPointerCancel={() => { drawing.current = false; }} />
    <div className="row spread"><p className="muted small">Registro visual de concordância. Não é uma assinatura digital certificada.</p><Button type="button" variant="ghost" onClick={clear}><Eraser size={15}/> Limpar</Button></div>
  </div>;
}
