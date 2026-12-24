import { useEffect, useRef, useState } from 'react';

/*
 * Drag-to-rotate view made from frames of your clip.
 * Frames: public/stock360/f001.webp, f002.webp ...
 * spots: [{ id, label, value, onClick, keys: [[frame, x%, y%], ...] }]  keys in rising frame order
 * To find positions: set EDIT = true, rotate, click the picture, copy [frame, x, y] from the console.
 */
const EDIT = false;
const src = (i) => `/stock360/f${String(i + 1).padStart(3, '0')}.webp`;

function place(keys, f) {
  for (let i = 0; i < keys.length - 1; i++) {
    const [a, ax, ay] = keys[i], [b, bx, by] = keys[i + 1];
    if (f >= a && f <= b) {
      const t = (f - a) / (b - a || 1);
      return { left: `${ax + (bx - ax) * t}%`, top: `${ay + (by - ay) * t}%` };
    }
  }
  return null; // hidden at this angle
}

export default function Stock360({ count = 72, loop = true, spots = [], auto = false }) {
  const [f, setF] = useState(0);
  const [ready, setReady] = useState(0);
  const drag = useRef(null);
  const [touched, setTouched] = useState(false);

  // turn once by itself; stops as soon as the user drags or uses the arrow keys
  useEffect(() => {
    if (!auto || touched || ready < count || f >= count - 1) return undefined;
    const t = setTimeout(() => setF(f + 1), 90);
    return () => clearTimeout(t);
  }, [auto, touched, ready, count, f]);

  useEffect(() => {
    setReady(0);
    for (let i = 0; i < count; i++) {
      const im = new Image();
      im.onload = im.onerror = () => setReady((r) => r + 1);
      im.src = src(i);
    }
  }, [count]);

  const go = (n) => setF(loop ? ((n % count) + count) % count : Math.min(count - 1, Math.max(0, n)));
  const down = (e) => {
    if (e.target.closest('button')) return;
    if (EDIT) {
      const r = e.currentTarget.getBoundingClientRect();
      console.log([f, Math.round((100 * (e.clientX - r.left)) / r.width), Math.round((100 * (e.clientY - r.top)) / r.height)]);
    }
    setTouched(true);
    drag.current = { x: e.clientX, f };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => { if (drag.current) go(drag.current.f + Math.round((e.clientX - drag.current.x) / 8)); };
  const up = () => { drag.current = null; };

  return (
    <div
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onKeyDown={(e) => { setTouched(true); if (e.key === 'ArrowLeft') go(f - 1); if (e.key === 'ArrowRight') go(f + 1); }}
      tabIndex={0} aria-label="360 degree stock view. Drag or use arrow keys."
      style={{ position: 'relative', cursor: 'grab', touchAction: 'pan-y', userSelect: 'none', borderRadius: 16, overflow: 'hidden' }}
    >
      <img src={src(f)} alt="" draggable={false} style={{ display: 'block', width: '100%' }} />
      {spots.map((s) => {
        const pos = place(s.keys, f);
        return pos && (
          <button key={s.id} onClick={s.onClick}
            style={{ position: 'absolute', ...pos, transform: 'translate(-50%,-50%)', background: '#fff', color: '#111', border: 0, borderRadius: 999, padding: '8px 14px', boxShadow: '0 4px 14px #0004', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {s.value != null && <b style={{ marginRight: 6 }}>{s.value}</b>}{s.label}
          </button>
        );
      })}
      {auto && ready >= count && <span style={{ position: 'absolute', right: 12, top: 12, background: '#000a', color: '#fff', padding: '4px 10px', borderRadius: 8, pointerEvents: 'none' }}>Drag to rotate</span>}
      {ready < count && <span style={{ position: 'absolute', left: 12, bottom: 12, background: '#000a', color: '#fff', padding: '4px 10px', borderRadius: 8 }}>Loading {ready}/{count}</span>}
    </div>
  );
}
