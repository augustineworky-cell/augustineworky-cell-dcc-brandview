import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* Full-screen Stock intro: one fast video straight into the truck, then glass options. */
const ICONS = {
  stock: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  out: 'M12 3a9 9 0 100 18 9 9 0 000-18zM5.6 5.6l12.8 12.8',
  critical: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  wh: 'M3 20V9l9-5 9 5v11M7 20v-7h10v7M7 16.500h10'
};
const CSS = `
.tk{position:fixed;inset:0;z-index:80;background:#111;display:grid;place-items:center;transition:opacity .3s,transform .3s}
.tk.bye{opacity:0;transform:scale(1.06)}
.tk-box{position:relative;width:min(100vw,177.78vh);aspect-ratio:16/9}
.tk-box video{position:absolute;inset:0;width:100%;height:100%}
.tk-glass{color:#fff;background:rgba(20,24,28,.22);border:1px solid rgba(255,255,255,.4);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);text-shadow:0 1px 4px #0008;cursor:pointer;transition:background .2s,transform .2s}
.tk-glass:hover,.tk-glass:focus-visible{background:rgba(255,255,255,.22);transform:translateY(-4px)}
.tk-row{position:absolute;left:0;right:0;bottom:calc(5vh + env(safe-area-inset-bottom,0px));display:flex;flex-wrap:wrap;justify-content:center;gap:12px;padding:0 12px}
.tk-card{display:flex;align-items:center;gap:12px;padding:14px 20px;border-radius:18px;min-width:158px;text-align:left;animation:tk-up .45s cubic-bezier(.2,.8,.2,1) both}
.tk-card svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.tk-card b{display:block;font-size:24px;line-height:1.1;font-weight:600}
.tk-card small{font-size:12px;letter-spacing:.04em}
.tk-top{position:absolute;top:calc(14px + env(safe-area-inset-top,0px));right:14px;padding:9px 18px;border-radius:12px}
@keyframes tk-up{0%{opacity:0;translate:0 -36px;scale:.7;filter:blur(8px)}70%{scale:1.06}}
.tk-row.above{bottom:56.5%}
@media(max-aspect-ratio:1/1){.tk-row.above{position:fixed;bottom:calc(5vh + env(safe-area-inset-bottom,0px))}}
@media(max-height:500px){.tk-card{padding:8px 12px;min-width:120px}.tk-card b{font-size:18px}}
`;

export default function TruckStage({ options, onClose }) {
  const video = useRef(null);
  const [inside, setInside] = useState(false);
  const [bye, setBye] = useState(false);
  const leave = (action) => { setBye(true); setTimeout(action, 300); };

  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const v = video.current;
    v.muted = true;
    v.play()?.catch((e) => { if (e.name === 'NotAllowedError') onClose(); });
    return () => { document.body.style.overflow = old; };
  }, []);

  const skip = () => { const v = video.current; v.pause(); if (v.duration) v.currentTime = v.duration - 0.05; setInside(true); };

  return createPortal(
    <div className={'tk' + (bye ? ' bye' : '')}>
      <style>{CSS}</style>
      <div className="tk-box">
        <video ref={video} src="/truck-cut.mp4" muted playsInline preload="auto" onError={onClose} onEnded={() => setInside(true)}
          onTimeUpdate={(e) => { if (e.target.duration - e.target.currentTime < 0.35) setInside(true); }} />
      <div className={'tk-row' + (inside ? ' above' : '')}>
        {!inside && <button className="tk-glass tk-card" style={{ minWidth: 0, justifyContent: 'center' }} onClick={skip}>Skip</button>}
        {inside && options.map((o, i) => (
          <button key={o.label} className="tk-glass tk-card" style={{ animationDelay: i * 0.08 + 's' }} onClick={() => leave(o.onClick)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[o.icon]} /></svg>
            <span><b>{o.value}</b><small>{o.label}</small></span>
          </button>
        ))}
      </div>
      </div>
      <button className="tk-glass tk-top" onClick={() => leave(onClose)}>Dashboard</button>
    </div>,
    document.body
  );
}
