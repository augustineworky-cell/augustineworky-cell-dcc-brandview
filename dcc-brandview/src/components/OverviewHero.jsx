const CSS = `
.ov-hero{position:relative;display:flex;align-items:center;min-height:150px;max-height:190px;margin:4px 0 16px;border-radius:16px;overflow:hidden;border:1px solid #C5D8EE;background:
radial-gradient(ellipse 230px 58px at 10% 26%,rgba(255,255,255,.95),transparent 72%),
radial-gradient(ellipse 320px 70px at 38% 80%,rgba(255,255,255,.92),transparent 72%),
radial-gradient(ellipse 270px 62px at 66% 20%,rgba(255,255,255,.9),transparent 72%),
radial-gradient(ellipse 360px 80px at 94% 84%,rgba(255,255,255,.88),transparent 72%),
radial-gradient(ellipse 190px 50px at 54% 52%,rgba(255,255,255,.65),transparent 72%),
linear-gradient(180deg,#B9D5F3 0%,#D3E4F8 55%,#E7F0FB 100%)}
.ov-hero-l{padding:20px 24px;max-width:44%;color:#14243A;position:relative;z-index:2}
.ov-hero-k{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#3C4F66}
.ov-hero-l h2{margin:6px 0 0;font-size:clamp(18px,2.4vw,26px);line-height:1.2;font-weight:500;color:#14243A}
.ov-hero-img{position:absolute;right:210px;bottom:0;height:92%;max-height:176px;width:auto;z-index:1}
.ov-think{position:absolute;right:372px;top:14px;width:178px;padding:12px 14px;background:#fff;border-radius:40px;text-align:center;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.25;color:#14243A;box-shadow:0 2px 12px rgba(70,110,165,.25);z-index:2;animation:ovf 7s ease-in-out infinite}
.ov-dot{position:absolute;background:#fff;border-radius:50%;box-shadow:0 1px 6px rgba(70,110,165,.25);z-index:2}
.ov-d1{right:352px;top:68px;width:11px;height:11px}
.ov-d2{right:340px;top:82px;width:8px;height:8px}
.ov-d3{right:331px;top:93px;width:6px;height:6px}
.ov-hero-c{position:absolute;right:16px;width:180px;background:#fff;border:1px solid #B9CCE3;border-radius:12px;padding:9px 12px;color:#14243A;z-index:2;animation:ovf 6s ease-in-out infinite}
.ov-hero-c small{display:block;font-size:11px;color:#5A6B80}
.ov-hero-c b{font-size:18px;font-weight:600}
.ov-hero-c1{top:14px}
.ov-hero-c2{bottom:14px;animation-delay:1.5s}
.ov-bar{display:flex;height:5px;border-radius:3px;overflow:hidden;margin-top:6px}
@keyframes ovf{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
@media (max-width:900px){.ov-hero-img,.ov-hero-c,.ov-think,.ov-dot{display:none}.ov-hero-l{max-width:100%}}
@media (max-height:800px){.ov-hero{min-height:130px}}
@media (prefers-reduced-motion:reduce){.ov-hero-c,.ov-think{animation:none}}
`;

export default function OverviewHero({ brand, netText, change, okhlaPct, gurgaonPct, thought }) {
  return (
    <section className="ov-hero">
      <style>{CSS}</style>
      <div className="ov-hero-l">
        <span className="ov-hero-k">{brand}</span>
        <h2>Your brand. Live sales, stock and outlets.</h2>
      </div>
      <div className="ov-think">{thought || <>Your numbers, <i>live</i> and clear.</>}</div>
      <span className="ov-dot ov-d1" />
      <span className="ov-dot ov-d2" />
      <span className="ov-dot ov-d3" />
      <img className="ov-hero-img" src="/sidharth.webp" alt="" />
      <div className="ov-hero-c ov-hero-c1">
        <small>Net sales this period</small>
        <b>{netText}</b>
        <div style={{ fontSize: 12 }}>{change}</div>
      </div>
      <div className="ov-hero-c ov-hero-c2">
        <small>Warehouse split</small>
        <div style={{ fontSize: 13 }}>Okhla {okhlaPct}% / Gurgaon {gurgaonPct}%</div>
        <div className="ov-bar"><div style={{ width: okhlaPct + '%', background: '#534AB7' }} /><div style={{ width: gurgaonPct + '%', background: '#D85A30' }} /></div>
      </div>
    </section>
  );
}