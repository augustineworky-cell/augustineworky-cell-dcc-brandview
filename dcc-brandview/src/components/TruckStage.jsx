import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* Full-screen Stock intro: one video. Plays to the open doors, waits, then goes inside to the crates. */
const DOORS = 6.0;                              // seconds: doors fully open
const CRATES = [32.2, 45.3, 57.5];              // left edge (%) of the three stacks in the last frame
const pill = { background: '#111', color: '#fff', border: '1px solid #fff5', borderRadius: 999, padding: '10px 20px', cursor: 'pointer' };

export default function TruckStage({ options, onClose }) {
  const video = useRef(null);
  const [step, setStep] = useState('arrive');   // arrive → doors → enter → inside
  const [tall, setTall] = useState(() => window.matchMedia('(max-aspect-ratio: 1/1)').matches);

  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const m = window.matchMedia('(max-aspect-ratio: 1/1)');
    const change = () => setTall(m.matches);
    m.addEventListener('change', change);
    const v = video.current;
    v.muted = true;
    v.play()?.catch((e) => { if (e.name === 'NotAllowedError') onClose(); });
    return () => { document.body.style.overflow = old; m.removeEventListener('change', change); };
  }, []);

  useEffect(() => {
    if (step !== 'arrive') return undefined;
    let id;
    const watch = () => {
      const v = video.current;
      if (v.currentTime >= DOORS) { v.pause(); setStep('doors'); } else id = requestAnimationFrame(watch);
    };
    id = requestAnimationFrame(watch);
    return () => cancelAnimationFrame(id);
  }, [step]);

  const enter = () => { setStep('enter'); video.current.play()?.catch(() => {}); };
  const skip = () => { const v = video.current; v.pause(); if (v.duration) v.currentTime = v.duration - 0.05; setStep('inside'); };
  const inside = step === 'inside';

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: '#111', display: 'grid', placeItems: 'center' }}>
      <div style={{ position: 'relative', width: 'min(100vw, 177.78vh)', aspectRatio: '16 / 9' }}>
        <video ref={video} src="/truck-story.mp4" muted playsInline preload="auto" onEnded={() => setStep('inside')} onError={onClose}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
        {inside && !tall && options.map((o, i) => (
          <button key={o.label} onClick={o.onClick} aria-label={o.label + ': ' + o.value}
            style={{ position: 'absolute', left: CRATES[i] + '%', top: '27%', width: '10.2%', height: '55%', background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'flex-start' }}>
            <span style={{ background: '#fff', color: '#111', borderRadius: 12, padding: '6px 10px', boxShadow: '0 6px 18px #0006', fontSize: 'clamp(10px, 1vw, 14px)' }}>
              <b style={{ display: 'block', fontSize: '2em', color: o.color }}>{o.value}</b>{o.label}
            </span>
          </button>
        ))}
      </div>
      <div style={{ position: 'absolute', bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, padding: '0 12px' }}>
        {inside && tall && options.map((o) => <button key={o.label} style={pill} onClick={o.onClick}>{o.label} · {o.value}</button>)}
        {step === 'doors' && <button style={{ ...pill, background: '#fff', color: '#111' }} onClick={enter}>Enter truck</button>}
        {!inside && <button style={pill} onClick={skip}>Skip</button>}
        <button style={pill} onClick={onClose}>Dashboard</button>
      </div>
    </div>,
    document.body
  );
}
