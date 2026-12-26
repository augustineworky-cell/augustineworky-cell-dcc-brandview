import { useEffect, useRef, useState } from 'react';

/* Stock intro played inside the page, where the banner sits, so it reads as part of the app. */
const ICONS = {
  sales: 'M4 20V10M10 20V4M16 20v-7M3 20h18',
  brand: 'M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6L3.200 9.4l6.1-.8z',
  week: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  stock: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  out: 'M12 3a9 9 0 100 18 9 9 0 000-18zM5.6 5.6l12.8 12.8',
  critical: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  wh: 'M3 20V9l9-5 9 5v11M7 20v-7h10v7M7 16.500h10'
};
const CSS = `
.tk{position:relative;width:min(100%,calc((100vh - 130px) * 16 / 9));margin:0 auto 22px;container-type:inline-size}
.tk-box{position:relative;border-radius:20px;overflow:hidden;background:#fff;border:1px solid #e6e8ee;box-shadow:0 10px 30px #0f172a14;animation:tk-in .35s ease both}
.tk-box video{display:block;width:100%;aspect-ratio:16/9}
.tk-glass{color:#fff;background:rgba(20,24,28,.28);border:1px solid rgba(255,255,255,.4);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);cursor:pointer;transition:background .2s,transform .2s}
.tk-glass:hover,.tk-glass:focus-visible{background:rgba(15,23,42,.6);transform:translateY(-4px)}
.tk.dark .tk-glass{background:rgba(20,24,28,.58)}
.tk.dark .tk-glass:hover{background:rgba(15,23,42,.8)}
.tk-row{position:absolute;left:0;right:0;bottom:57%;display:flex;justify-content:center;gap:1cqw}
.tk-card{display:flex;align-items:center;gap:1cqw;padding:1.1cqw 1.5cqw;border-radius:16px;min-width:13cqw;text-align:left;animation:tk-up .45s cubic-bezier(.2,.8,.2,1) both}
.tk-card svg{width:2cqw;height:2cqw;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.tk-card b{display:block;font-size:max(16px,1.9cqw);line-height:1.1}
.tk-card small{font-size:max(11px,.95cqw)}
.tk-skip{position:absolute;bottom:14px;padding:8px 16px;border-radius:12px}
@container (max-width:640px){
.tk-row{position:static;display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.tk-row .tk-card,.tk.dark .tk-row .tk-card{background:#fff;color:#0f172a;border-color:#e6e8ee;padding:12px;gap:10px}
.tk-card svg{width:22px;height:22px}}
@keyframes tk-in{from{opacity:0;transform:translateY(10px)}}
@keyframes tk-up{0%{opacity:0;translate:0 -30px;scale:.7;filter:blur(8px)}70%{scale:1.05}}
`;

export default function TruckStage({ options, onClose, src = '/truck-cut.mp4', rate = 1.3, tone = 'saturate(.35) brightness(1.06)', dark = false, rowAt }) {
  const video = useRef(null);
  const [inside, setInside] = useState(false);
  const arrive = () => setInside(true);

  useEffect(() => {
    const v = video.current;
    v.muted = true;
    v.defaultPlaybackRate = v.playbackRate = rate;
    v.play()?.catch((e) => { if (e.name === 'NotAllowedError') onClose(); });
  }, []);

  const skip = () => { const v = video.current; v.pause(); if (v.duration) v.currentTime = v.duration - 0.05; arrive(); };

  return (
    <section className={'tk' + (dark ? ' dark' : '')}>
      <style>{CSS}</style>
      <div className="tk-box">
        <video ref={video} src={src} style={{ filter: tone }} muted playsInline preload="auto" onError={onClose} onEnded={arrive}
          onTimeUpdate={(e) => { if (!inside && e.target.duration - e.target.currentTime < 0.35) arrive(); }} />
        {!inside && <button className="tk-glass tk-skip" style={{ right: 14 }} onClick={skip}>Skip</button>}
        <button className="tk-glass tk-skip" style={{ left: 14 }} onClick={onClose}>Dashboard</button>
      </div>
      {inside && (
        <div className="tk-row" style={rowAt ? { bottom: rowAt } : undefined}>
          {options.map((o, i) => (
            <button key={o.label} className="tk-glass tk-card" style={{ animationDelay: i * 0.08 + 's' }} onClick={o.onClick}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[o.icon]} /></svg>
              <span><b>{o.value}</b><small>{o.label}</small></span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
