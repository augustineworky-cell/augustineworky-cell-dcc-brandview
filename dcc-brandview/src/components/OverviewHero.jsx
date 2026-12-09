const CSS = `
.ov-hero{position:relative;display:flex;align-items:center;min-height:150px;max-height:190px;margin:4px 0 16px;border-radius:16px;overflow:hidden;background:#DCEAF9;border:1px solid #C5D8EE}
.ov-hero-l{padding:20px 24px;max-width:46%;color:#14243A;position:relative;z-index:2}
.ov-hero-k{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#3C4F66}
.ov-hero-l h2{margin:6px 0 0;font-size:clamp(18px,2.4vw,26px);line-height:1.2;font-weight:500;color:#14243A}
.ov-hero-img{position:absolute;right:210px;bottom:0;height:92%;max-height:176px;width:auto;z-index:1}
.ov-hero-c{position:absolute;right:16px;width:180px;background:#fff;border:1px solid #B9CCE3;border-radius:12px;padding:9px 12px;color:#14243A;z-index:2;animation:ovf 6s ease-in-out infinite}
.ov-hero-c small{display:block;font-size:11px;color:#5A6B80}
.ov-hero-c b{font-size:18px;font-weight:600}
.ov-hero-c1{top:14px}
.ov-hero-c2{bottom:14px;animation-delay:1.5s}
.ov-bar{display:flex;height:5px;border-radius:3px;overflow:hidden;margin-top:6px}
@keyframes ovf{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
@media (max-width:900px){.ov-hero-img,.ov-hero-c{display:none}.ov-hero-l{max-width:100%}}
@media (max-height:800px){.ov-hero{min-height:130px}}
@media (prefers-reduced-motion:reduce){.ov-hero-c{animation:none}}
`;

export default function OverviewHero({ brand, netText, change, okhlaPct, gurgaonPct }) {
  return (
    <section className="ov-hero">
      <style>{CSS}</style>
      <div className="ov-hero-l">
        <span className="ov-hero-k">{brand}</span>
        <h2>Your brand. Live sales, stock and outlets.</h2>
      </div>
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