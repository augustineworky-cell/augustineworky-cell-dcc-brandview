import { cloneElement, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/* Full-screen opening of the Stock page: entry clip first, then the 360 view (children). */
const pill = { background: '#111', color: '#fff', border: 0, borderRadius: 999, padding: '10px 20px', cursor: 'pointer' };

export default function TruckStage({ onClose, children }) {
  const [intro, setIntro] = useState(true);
  const end = () => setIntro(false);

  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, []);

  const box = { position: 'relative', width: 'min(100vw, 177.78vh)', aspectRatio: '16 / 9' };
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: '#dcd8cf', display: 'grid', placeItems: 'center' }}>
      <div style={box}>
        {cloneElement(children, { auto: !intro })}
        {intro && (
          <video src="/truck-intro.mp4" autoPlay muted playsInline onEnded={end} onError={end}
            ref={(v) => { if (v) { v.muted = true; const p = v.play(); if (p) p.catch((e) => { if (e.name === 'NotAllowedError') end(); }); } }}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
        )}
      </div>
      <div style={{ position: 'absolute', bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))', display: 'flex', gap: 10 }}>
        {intro && <button style={pill} onClick={end}>Skip</button>}
        <button style={pill} onClick={onClose}>Open dashboard</button>
      </div>
    </div>,
    document.body
  );
}
