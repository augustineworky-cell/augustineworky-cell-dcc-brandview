import { useEffect, useMemo, useState } from 'react';
import { downloadStockXlsx } from '../lib/stockExcel.js';
import { supabase, logActivity } from '../supabase.js';
import { inr, fmtDY, cleanItem, daysBetween } from '../lib/format.js';
import { useLoad, LoadingCard, Empty, ErrorState, Icon } from '../components/ui.jsx';
import { trackDownload } from '../components/DownloadProgress.jsx';
import Stock360 from '../components/Stock360.jsx';
import TruckStage from '../components/TruckStage.jsx';

/*
 * Stock (GoodsGuru look): Dashboard / Warehouses / Stock tabs in ONE file.
 * Data: stock_snapshots (latest "as on" day) - same query as before, nothing to change in Supabase.
 * Health (same rule as GoodsGuru): daily usage = outwards / days in the period,
 *   target level = daily usage x lead time x 1.2,  health = closing / target
 *   out (<=0) | critical (<=33%) | low (<=66%) | healthy (<=100%) | over (>100%) | no usage (no outwards).
 * Optional: put warehouse photos at public/stock/wh1.webp ... wh4.webp to get the banner slideshow.
 */
const COLS = 'as_on, period_from, location, item_code, item_name, brand_id, opening, inwards, outwards, closing';
const n = (v) => Number(v) || 0;
const SAFETY = 1.2;

const PAGE = 1000;

/*
 * scopeBrand: admin's chosen brand (or '' / null = all brands) | brand user's own brand id (ctx.myBrandId).
 * Every query carries .eq('brand_id', ...) - RLS stays the main protection, this is the second layer.
 * Each brand is read at ITS OWN newest as_on, so a brand synced a day later/earlier still shows.
 */
export async function fetchStock(scopeBrand, isAdmin, brandIds = []) {
  if (!isAdmin && !scopeBrand) throw new Error('Your login is not linked to a brand yet. Ask the DCC MIS team to enable it.');
  const ids = scopeBrand ? [scopeBrand] : [...new Set(brandIds)];
  if (!ids.length) return { asOn: null, asOnMin: null, dates: {}, rows: [] };

  // 1) newest as_on for each brand
  const dates = {};
  await Promise.all(ids.map(async (id) => {
    const { data: top, error } = await supabase.from('stock_snapshots').select('as_on').eq('brand_id', id).order('as_on', { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    if (top && top.length) dates[id] = top[0].as_on;
  }));

  // 2) that brand's rows for that brand's date, 1000 at a time
  const parts = await Promise.all(ids.filter((id) => dates[id]).map(async (id) => {
    const out = [];
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await supabase.from('stock_snapshots').select(COLS)
        .eq('brand_id', id).eq('as_on', dates[id])
        .order('location').order('item_name').order('item_code')   // item_code = tie-breaker so paging never skips/repeats a row
        .range(start, start + PAGE - 1);
      if (error) throw new Error(error.message);
      out.push(...data);
      if (data.length < PAGE) break;
    }
    return out.filter((r) => r.brand_id === id);                   // never keep a row of another brand
  }));

  const rows = parts.flat();
  const ds = Object.values(dates).sort();
  if (!ds.length) return { asOn: null, asOnMin: null, dates: {}, rows: [] };
  return { asOn: ds[ds.length - 1], asOnMin: ds[0], dates, rows };
}

/* Warehouse filter value is "has:<loc>" (in stock there) or "no:<loc>" (not in stock there) */
const parseWh = (wh) => { if (!wh) return null; const p = wh.indexOf(':'); return { k: wh.slice(0, p), l: wh.slice(p + 1) }; };
const whOk = (i, wh) => {
  const w = parseWh(wh); if (!w) return true;
  const x = (i.wh[w.l] || {}).closing || 0;
  return w.k === 'has' ? x > 0 : !(x > 0);
};

/*
 * The rows for Excel = what the Brand dropdown (grp) and Warehouse filter (wh) show.
 * Search box and health band are NOT applied. A brand user is always pinned to their own brand.
 * items = buildItems() result already narrowed by grp (same list the screen uses).
 */
export function pickExportRows({ rows, items, grp, wh, brand, isAdmin, myBrandId }) {
  if (!isAdmin && !myBrandId) throw new Error('Your login is not linked to a brand yet.');
  const only = isAdmin ? (grp || brand || '') : myBrandId;
  const w = parseWh(wh);
  const codes = w ? new Set(items.filter((i) => whOk(i, wh)).map((i) => i.code)) : null;
  const out = rows.filter((r) => (!only || r.brand_id === only) && (!w || (r.location === w.l && codes.has(r.item_code))));
  return { rows: out, only };
}

/* MFD / EXPIRY lookup, 1000 rows at a time, for the exported brand (or all brands for admin "All brands") */
export async function fetchShelf(brandId, codes) {
  const shelf = {};
  const put = (x) => { shelf[String(x.item_code).trim().toUpperCase()] = { mfd: x.mfd, expiry: x.expiry }; };
  const page = async (mk) => {
    for (let s = 0; ; s += PAGE) {
      const { data, error } = await mk().order('item_code').range(s, s + PAGE - 1);
      if (error) return error;
      (data || []).forEach(put);
      if (!data || data.length < PAGE) return null;
    }
  };
  let err = await page(() => { let q = supabase.from('item_shelf_life').select('item_code,mfd,expiry'); if (brandId) q = q.eq('brand_id', brandId); return q; });
  if (err && brandId) {
    // item_shelf_life has no brand_id column here: ask only for the item codes being exported (still never another brand's items)
    for (const k of Object.keys(shelf)) delete shelf[k];
    const list = [...new Set(codes)];
    for (let i = 0; i < list.length; i += 150) {
      const { data, error } = await supabase.from('item_shelf_life').select('item_code,mfd,expiry').in('item_code', list.slice(i, i + 150));
      if (error) { err = error; break; }
      (data || []).forEach(put); err = null;
    }
  }
  if (err) console.warn('item_shelf_life:', err.message);      // dates stay blank, the stock itself still downloads
  return shelf;
}

/* ---------- health ---------- */
const BAND = {
  out: ['Out', '#c4314b', '#fdecef'], critical: ['Critical', '#d9480f', '#fff0e6'], low: ['Low', '#b7791f', '#fff6dd'],
  healthy: ['Healthy', '#1f9d6b', '#e6f6ee'], over: ['Over', '#3b6fd8', '#e8effd'], 'no-usage': ['No usage', '#7b8494', '#eef0f3']
};
const ORDER = { out: 0, critical: 1, low: 2, healthy: 3, over: 4, 'no-usage': 5 };
function bandOf(stock, max) {
  if (stock <= 0) return 'out';
  if (max <= 0) return 'no-usage';
  const p = (100 * stock) / max;
  return p <= 33 ? 'critical' : p <= 66 ? 'low' : p <= 100 ? 'healthy' : 'over';
}

export function buildItems(rows, lead) {
  const m = new Map();
  for (const r of rows) {
    let it = m.get(r.item_code);
    if (!it) { it = { code: r.item_code, raw: r.item_name, name: cleanItem(r.item_name), brand_id: r.brand_id, wh: {}, opening: 0, inwards: 0, outwards: 0, closing: 0, days: 1 }; m.set(r.item_code, it); }
    const w = it.wh[r.location] || (it.wh[r.location] = { opening: 0, inwards: 0, outwards: 0, closing: 0 });
    for (const k of ['opening', 'inwards', 'outwards', 'closing']) { w[k] += n(r[k]); it[k] += n(r[k]); }
    const days = r.period_from && r.as_on ? Math.max(1, daysBetween(r.period_from, r.as_on) + 1) : 30;
    if (days > it.days) it.days = days;
  }
  return [...m.values()].map((it) => {
    const avg = it.outwards > 0 ? it.outwards / it.days : 0;
    const max = Math.ceil(avg * lead * SAFETY);
    return { ...it, avg, max, pct: max > 0 ? Math.round((100 * it.closing) / max) : null, band: bandOf(it.closing, max), cover: avg > 0 ? it.closing / avg : null };
  });
}

/* ---------- little pictures (no photos in BrandView yet): shape by item type, tint by brand ---------- */
const SHAPES = {
  cone: <><circle cx="50" cy="34" r="21" /><path d="M31 48h38L50 90z" /></>,
  tub: <><rect x="20" y="26" width="60" height="13" rx="5" /><path d="M25 42h50l-6 44H31z" /></>,
  bar: <><rect x="33" y="12" width="34" height="58" rx="15" /><rect x="46" y="68" width="8" height="22" rx="3" /></>,
  bottle: <><rect x="41" y="9" width="18" height="14" rx="3" /><path d="M35 26h30l4 13v46a6 6 0 0 1-6 6H37a6 6 0 0 1-6-6V39z" /></>,
  pack: <><path d="M24 20h52l-4 10 4 10-4 10 4 10-4 10 4 10H24l4-10-4-10 4-10-4-10 4-10z" /></>,
  box: <><rect x="20" y="26" width="60" height="54" rx="7" /><rect x="44" y="26" width="12" height="54" fill="rgba(0,0,0,.18)" /></>
};
function kindOf(name) {
  const s = String(name || '').toLowerCase();
  if (/cone|cornet/.test(s)) return 'cone';
  if (/\b(bar|stick|candy|kulfi|bite)\b/.test(s)) return 'bar';
  if (/\b(tub|cup|tray|family|jar|brick|ice cream|scoop)\b/.test(s)) return 'tub';
  if (/bottle|shake|water|juice|drink|milk|\bml\b|\bltr\b|\bl\b/.test(s)) return 'bottle';
  if (/pack|pouch|chips|fries|momo|frozen|\bgm?\b|\bkg\b/.test(s)) return 'pack';
  return 'box';
}
const hue = (s) => { let h = 7; s = String(s || 'x'); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; };
/* Real photos: public/items/<item code>.webp (or .jpg / .png), from download-photos.js. Missing -> drawn picture. */
const PHOTO_EXT = ['webp', 'jpg', 'png'];
const noPhoto = new Set();
/* the IMS photo is named by the D-code: use item_code, and also any D-code found inside the Tally item name */
function photoCodes(item) {
  const c = [String(item.code || '').trim(), (String(item.raw || '').match(/\bD\d{3,5}\b/i) || [])[0], (String(item.code || '').match(/D\d{3,5}/i) || [])[0]];
  return [...new Set(c.filter(Boolean).map((x) => x.toUpperCase()))];
}
function Pic({ item, brandColor }) {
  const [x, setX] = useState(0);
  const codes = photoCodes(item);
  const combos = codes.flatMap((c) => PHOTO_EXT.map((e) => [c, e]));
  const key = codes.join('|');
  if (codes.length && !noPhoto.has(key) && x < combos.length) {
    const [c, e] = combos[x];
    return (
      <span className="sk-pic photo">
        <img key={x} src={`/items/${encodeURIComponent(c)}.${e}`} alt="" loading="lazy" decoding="async"
          onError={() => { if (x + 1 >= combos.length) noPhoto.add(key); setX(x + 1); }} />
      </span>
    );
  }
  const h = hue(item.name);
  const bg = brandColor ? `linear-gradient(145deg, ${brandColor}33, ${brandColor}12)` : `linear-gradient(145deg, hsl(${h} 70% 90%), hsl(${h} 60% 80%))`;
  const fill = brandColor || `hsl(${h} 55% 48%)`;
  return (
    <span className="sk-pic" style={{ background: bg }}>
      <svg viewBox="0 0 100 100" aria-hidden="true" style={{ fill }}>{SHAPES[kindOf(item.name)]}</svg>
    </span>
  );
}

const Chip = ({ band }) => <span className="sk-chip" style={{ color: BAND[band][1], background: BAND[band][2] }}>{BAND[band][0]}</span>;
function Bar({ it }) {
  const pct = it.pct == null ? 0 : Math.max(0, Math.min(100, it.pct));
  return <span className="sk-bar" title={it.pct == null ? 'No usage yet' : `${it.pct}% of target ${inr(it.max)}`}><i style={{ width: pct + '%', background: BAND[it.band][1] }} /></span>;
}
const coverTxt = (it) => (it.closing <= 0 ? '0 d' : it.cover == null ? '-' : it.cover >= 999 ? '999+ d' : `${Math.round(it.cover)} d`);

const Svg = {
  dash: <path d="M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z" />,
  home: <path d="M3 21V9l9-6 9 6v12M9 21v-7h6v7" />,
  box: <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8" />
};
const Ic = ({ d, s = 22 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;

const HERO = {
  dash: { t: 'Dashboard', s: 'What needs attention across your warehouses today.', a: '#0b1530', b: '#1d3f8f', c: '#8fb4ff', i: Svg.dash },
  wh: { t: 'Warehouses', s: 'Each location side by side: how many items are on the shelf, how many units, and what holds the most.', a: '#0c1a2b', b: '#1c5d99', c: '#6fd0ff', i: Svg.home },
  stock: { t: 'Stock', s: 'Every item and how much is in each warehouse. Health compares stock with what you normally need for the supplier lead time.', a: '#06231c', b: '#0f7a5f', c: '#7be0bf', i: Svg.box }
};

/* ============================================================ */
export default function Stock({ ctx }) {
  const [tab, setTab] = useState('dash');
  const [truck, setTruck] = useState(true);       // full-screen truck view shown first
  const [lead, setLead] = useState(7);
  const [grp, setGrp] = useState('');           // brand (only useful for admins)
  const [lvl, setLvl] = useState('oc');
  const [top, setTop] = useState(10);
  const [q, setQ] = useState('');
  const [wh, setWh] = useState('');
  const [band, setBand] = useState('all');
  const [sort, setSort] = useState('health');
  const [view, setView] = useState('grid');
  const [lim, setLim] = useState(60);
  const [open, setOpen] = useState(null);
  const [dlBusy, setDlBusy] = useState(false);
  const scopeBrand = ctx.isAdmin ? ctx.brand : ctx.myBrandId;           // admin: chosen brand (or all) | brand user: own brand
  const brandKey = (ctx.brands || []).map((b) => b.id).join(',');
  const { data, error, loading, reload } = useLoad(() => fetchStock(scopeBrand, ctx.isAdmin, (ctx.brands || []).map((b) => b.id)), [scopeBrand, ctx.isAdmin, brandKey]);

  const brandById = useMemo(() => Object.fromEntries((ctx.brands || []).map((b) => [b.id, b])), [ctx.brands]);
  const locs = useMemo(() => (data ? [...new Set(data.rows.map((r) => r.location))].sort() : []), [data]);
  const all = useMemo(() => (data ? buildItems(data.rows, lead) : []), [data, lead]);
  const groups = useMemo(() => {
    const m = {}; all.forEach((i) => { m[i.brand_id] = (m[i.brand_id] || 0) + 1; });
    return Object.keys(m).map((id) => [id, `${(brandById[id] || {}).name || 'Other'} (${m[id]})`]);
  }, [all, brandById]);
  const items = useMemo(() => all.filter((i) => !grp || i.brand_id === grp), [all, grp]);

  useEffect(() => { setLim(60); }, [q, wh, band, sort, view, grp, lead]);
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);

  async function download() {
    setDlBusy(true);
    await trackDownload('Stock', async (job) => {
      const { rows, only } = pickExportRows({ rows: data.rows, items, grp, wh, brand: ctx.brand, isAdmin: ctx.isAdmin, myBrandId: ctx.myBrandId });
      if (!rows.length) throw new Error('No stock rows match the Brand / Warehouse selection.');
      const brandName = only ? ((brandById[only] || {}).name || ctx.brandName) : 'All brands';
      const brandOf = (id) => (brandById[id] || {}).name || (only ? brandName : 'Other');
      const asOn = rows.map((r) => r.as_on).filter(Boolean).sort().pop();
      job.step('load', 'Stock rows ready', { done: rows.length, total: rows.length }); await job.paint();
      job.step('load', 'Loading shelf life…'); await job.paint();
      const shelf = await fetchShelf(only, rows.map((r) => r.item_code));
      job.step('build', `Building Excel · ${rows.length.toLocaleString('en-IN')} items`); await job.paint();
      const file = `${brandName} stock as on ${asOn}.xlsx`.replace(/[\\/:*?"<>|]/g, '-');
      await downloadStockXlsx(file, rows, brandName, brandOf, shelf);
      job.step('save', 'Saving file'); await job.paint();
      logActivity('export', { page: 'stock' });
      return `${rows.length.toLocaleString('en-IN')} items · as on ${asOn}`;
    });
    setDlBusy(false);
  }

  const asOnTxt = () => {
    if (!data || !data.asOn) return '';
    const ds = (grp ? [data.dates[grp]] : Object.values(data.dates || {})).filter(Boolean).sort();
    if (!ds.length) return '';
    return ds[0] === ds[ds.length - 1] ? ` · as on ${fmtDY(ds[0])}` : ` · as on ${fmtDY(ds[0])} to ${fmtDY(ds[ds.length - 1])}`;
  };
  const H = HERO[tab];
  const hero = (chips, tiles) => (
    <section className="sk-hx" style={{ '--a': H.a, '--b': H.b, '--c': H.c }}>
      <div className="sk-hx-l">
        <div className="sk-hx-t">
          <span className="sk-hx-i"><Ic d={H.i} s={26} /></span>
          <div>
            <small>{ctx.brandName} · {locs.join(' + ') || 'Stock'}{asOnTxt()}</small>
            <h1>{H.t}</h1>
            <p>{H.s}</p>
          </div>
        </div>
        <div className="sk-hx-s">{chips.map(([a, b]) => <span key={b} className="sk-hx-c"><b>{a}</b>{b}</span>)}</div>
      </div>
      {tab === 'wh' ? <WhSlides /> : <Tiles items={tiles} brandById={brandById} />}
    </section>
  );

  const tabs = (
    <div className="sk-tabs">
      <div className="sk-seg" role="tablist">
        {[['dash', 'Dashboard', Svg.dash], ['wh', 'Warehouses', Svg.home], ['stock', 'Stock', Svg.box]].map(([k, l, d]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Ic d={d} s={16} />{l}</button>
        ))}
      </div>
      <button className="sk-btn dark" disabled={dlBusy || !data || !data.rows.length} onClick={download}>{dlBusy ? <span className="spinner" /> : Icon.download()} {Icon.download()} {dlBusy ? 'Preparing…' : 'Download Excel'}</button>
      <button className="sk-btn dark" onClick={() => { setTab('dash'); setTruck(true); }}>Truck view</button>
    </div>
  );

  if (loading && !data) return <main className="page sk"><style>{CSS}</style>{tabs}<LoadingCard rows={8} /></main>;
  if (error) return <main className="page sk"><style>{CSS}</style>{tabs}<div className="card"><ErrorState message={error} onRetry={reload} /></div></main>;
  if (!data.rows.length) return <main className="page sk"><style>{CSS}</style>{tabs}<div className="card"><Empty title="No stock yet" text="Stock appears here after the stock sheet is synced." /></div></main>;

  const fastest = [...items].sort((a, b) => b.avg - a.avg).filter((i) => i.avg > 0);
  const tilePool = (fastest.length >= 6 ? fastest : [...items].sort((a, b) => b.closing - a.closing)).slice(0, 24);
  const cnt = { all: items.length, instock: 0, neg: 0 };
  items.forEach((i) => { cnt[i.band] = (cnt[i.band] || 0) + 1; if (i.closing > 0) cnt.instock++; if (i.closing < 0 || Object.values(i.wh).some((w) => w.closing < 0)) cnt.neg++; });
  const hasNeg = (i) => i.closing < 0 || Object.values(i.wh).some((w) => w.closing < 0);

  /* ---------------- DASHBOARD ---------------- */
  let body;
  if (tab === 'dash') {
    const bands = lvl === 'out' ? ['out'] : lvl === 'critical' ? ['critical'] : lvl === 'ocl' ? ['out', 'critical', 'low'] : ['out', 'critical'];
    const needs = fastest.filter((i) => bands.includes(i.band));
    const shown = needs.slice(0, Number(top));
    const cc = (b) => items.filter((i) => i.band === b && (b !== 'out' || i.avg > 0)).length;
    const K = [
      ['Items tracked', items.length, '#0f172a'], ['In stock', cnt.instock, BAND.healthy[1]], ['Out of stock', cc('out'), BAND.out[1]],
      ['Critical', cnt.critical || 0, BAND.critical[1]], ['Low', cnt.low || 0, BAND.low[1]], ['Negative', cnt.neg, cnt.neg ? BAND.out[1] : '#0f172a']
    ];
    body = (
      <>
        {hero([[items.length, 'items'], [locs.length, 'warehouses'], [cc('out') + (cnt.critical || 0), 'need reorder']], tilePool)}
        {tabs}
        {truck && (
          <TruckStage onClose={() => setTruck(false)}>
          <Stock360 count={72} loop={false} spots={[
            { id: 'xl1', label: 'Download Excel', onClick: () => { if (!dlBusy) download(); },
              keys: [[0,33,59],[9,31,57],[18,30,56],[27,25,56],[32,27,55]] },
            { id: 'xl2', label: 'Download Excel', onClick: () => { if (!dlBusy) download(); },
              keys: [[49,76,50],[58,79,50],[71,75,52]] },
            { id: 'st', label: 'Stock list', value: items.length, onClick: () => { setBand('all'); setTab('stock'); setTruck(false); },
              keys: [[32,80,39],[36,70,35],[40,52,39],[45,32,39],[49,26,39],[54,21,37]] },
            { id: 'wh1', label: 'Warehouses', value: locs.length, onClick: () => { setTab('wh'); setTruck(false); },
              keys: [[0,43,20],[9,40,20],[18,37,22],[23,36,23]] },
            { id: 'wh2', label: 'Warehouses', value: locs.length, onClick: () => { setTab('wh'); setTruck(false); },
              keys: [[58,72,23],[71,66,22]] },
          ]} />
          </TruckStage>
        )}
        <div className="sk-fbar">
          {groups.length > 1 && <Sel value={grp} onChange={setGrp} label="Brand" opts={[['', 'All brands'], ...groups]} />}
          <Sel value={lvl} onChange={setLvl} label="Show" opts={[['oc', 'Out + Critical'], ['out', 'Out only'], ['critical', 'Critical only'], ['ocl', 'Out, Critical + Low']]} />
          <Sel value={top} onChange={(v) => setTop(Number(v))} label="How many" opts={[[10, 'Top 10'], [25, 'Top 25'], [50, 'Top 50'], [9999, 'All']]} />
          <Sel value={lead} onChange={(v) => setLead(Number(v))} label="Lead time" opts={[[7, 'Lead time 7 days'], [15, 'Lead time 15 days'], [30, 'Lead time 30 days']]} />
        </div>
        <div className="sk-kpis">{K.map(([l, v, c]) => <div key={l} className="sk-kpi"><small>{l}</small><b style={{ color: c }}>{inr(v)}</b></div>)}</div>
        <div className="sk-cols">
          <section className="sk-card">
            <div className="sk-tag">Needs attention · fastest sellers first · showing {shown.length} of {needs.length}</div>
            {shown.length ? (
              <div className="sk-tw"><table className="sk-t"><tbody>
                {shown.map((i) => (
                  <tr key={i.code} onClick={() => setOpen(i.code)} className="click">
                    <td><ItemCell it={i} brandById={brandById} /></td>
                    <td className="r"><b>{inr(i.closing)}</b> <span className="mu">pcs</span></td>
                    <td className="r mu hide-s">sells {inr(Math.round(i.avg))}/day</td>
                    <td className="hide-s"><Bar it={i} /></td>
                    <td><Chip band={i.band} /></td>
                  </tr>
                ))}
              </tbody></table></div>
            ) : <div className="sk-empty">Nothing here. Good.</div>}
          </section>
          <section className="sk-card">
            <div className="sk-tag">Items in stock, by warehouse</div>
            <div className="sk-whs">
              {locs.map((l) => (
                <div key={l} className="sk-wc"><b>{inr(items.filter((i) => (i.wh[l] || {}).closing > 0).length)}</b><span>{l.slice(0, 3).toUpperCase()}</span><small>{l}</small></div>
              ))}
            </div>
          </section>
        </div>
      </>
    );
  }

  /* ---------------- WAREHOUSES ---------------- */
  if (tab === 'wh') {
    const cards = locs.map((l) => {
      const inW = items.filter((i) => (i.wh[l] || {}).closing > 0).sort((a, b) => b.wh[l].closing - a.wh[l].closing);
      const units = inW.reduce((s, i) => s + i.wh[l].closing, 0);
      const low = inW.filter((i) => i.band === 'critical' || i.band === 'low').length;
      const neg = items.filter((i) => (i.wh[l] || {}).closing < 0).length;
      return { l, n: inW.length, units, low, neg, top: inW.slice(0, 5) };
    });
    const tot = cards.reduce((s, c) => s + c.units, 0);
    body = (
      <>
        {hero([[locs.length, 'locations'], [inr(tot), 'units in total']], [])}
        {tabs}
        <div className="sk-wgrid">
          {cards.map((x, k) => {
            const pct = tot ? Math.round((x.units / tot) * 100) : 0;
            return (
              <section key={x.l} className="sk-card sk-wh" style={{ animationDelay: k * 70 + 'ms' }}>
                <div className="sk-wh-h"><span className="sk-wh-c">{x.l.slice(0, 3).toUpperCase()}</span><div><b>{x.l}</b><small>WAREHOUSE</small></div></div>
                <div className="sk-wh-k">
                  <div><small>Items</small><b>{inr(x.n)}</b></div><div><small>Units</small><b>{inr(x.units)}</b></div>
                  <div><small>Low / critical</small><b>{inr(x.low)}</b></div>
                </div>
                {x.neg > 0 && <div className="sk-neg">{inr(x.neg)} item{x.neg > 1 ? 's' : ''} below zero here</div>}
                <div className="sk-wh-s"><span>{pct}% of all units</span><div className="sk-sbar"><i style={{ width: pct + '%' }} /></div></div>
                <div className="sk-tag" style={{ marginTop: 16 }}>Most stocked</div>
                {x.top.length ? x.top.map((i) => (
                  <div key={i.code} className="sk-wh-r click" onClick={() => setOpen(i.code)}>
                    <Pic item={i} brandColor={(brandById[i.brand_id] || {}).color} />
                    <span className="sk-wh-n"><b>{i.code}</b> <span className="mu">{i.name}</span></span>
                    <b>{inr(i.wh[x.l].closing)}</b>
                  </div>
                )) : <div className="sk-empty">Nothing on the shelf.</div>}
              </section>
            );
          })}
        </div>
      </>
    );
  }

  /* ---------------- STOCK ---------------- */
  if (tab === 'stock') {
    const s = q.trim().toLowerCase();
    const rows = items.filter((i) => {
      if (band === 'instock') { if (!(i.closing > 0)) return false; } else if (band === 'neg') { if (!hasNeg(i)) return false; } else if (band !== 'all' && i.band !== band) return false;
      if (!whOk(i, wh)) return false;
      return !s || `${i.code} ${i.name}`.toLowerCase().includes(s);
    }).sort({
      health: (a, b) => (ORDER[a.band] - ORDER[b.band]) || ((a.pct == null ? 999 : a.pct) - (b.pct == null ? 999 : b.pct)) || (b.avg - a.avg),
      sales: (a, b) => b.avg - a.avg, stockdesc: (a, b) => b.closing - a.closing, stockasc: (a, b) => a.closing - b.closing,
      name: (a, b) => a.name.localeCompare(b.name), code: (a, b) => String(a.code).localeCompare(String(b.code))
    }[sort]);
    const shown = rows.slice(0, lim);
    const CH = [['all', 'All'], ['instock', 'In stock'], ['out', 'Out'], ['critical', 'Critical'], ['low', 'Low'], ['healthy', 'Healthy'], ['over', 'Over'], ['no-usage', 'No usage'], ['neg', 'Negative stock']];
    const filtered = s || wh || band !== 'all';
    body = (
      <>
        {hero([[items.length, 'items'], [inr(items.reduce((a, i) => a + Math.max(0, i.closing), 0)), 'pcs in stock']], tilePool)}
        {tabs}
        <div className="sk-fbar">
          <input className="sk-inp grow" type="search" placeholder="Search code or name" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
          {groups.length > 1 && <Sel value={grp} onChange={setGrp} label="Brand" opts={[['', 'All brands'], ...groups]} />}
          <Sel value={wh} onChange={setWh} label="Warehouse" opts={[['', 'All warehouses'], ...locs.flatMap((l) => [[`has:${l}`, `In stock at ${l}`], [`no:${l}`, `Not in stock at ${l}`]])]} />
          <Sel value={sort} onChange={setSort} label="Sort" opts={[['health', 'Sort: needs attention first'], ['sales', 'Sort: fastest selling'], ['stockdesc', 'Sort: most stock'], ['stockasc', 'Sort: least stock'], ['name', 'Sort: name A to Z'], ['code', 'Sort: item code']]} />
          <Sel value={lead} onChange={(v) => setLead(Number(v))} label="Lead time" opts={[[7, 'Lead time 7 days'], [15, 'Lead time 15 days'], [30, 'Lead time 30 days']]} />
          {filtered && <button className="sk-lnk" onClick={() => { setQ(''); setWh(''); setBand('all'); }}>Clear filters</button>}
          <div className="sk-seg sm" role="group" aria-label="View">
            <button className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')}>Photos</button>
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>List</button>
          </div>
        </div>
        <div className="sk-chips">
          {CH.map(([k, l]) => <button key={k} className={'sk-fchip' + (band === k ? ' on' : '')} onClick={() => setBand(k)}>{l} <em>{inr(cnt[k] || 0)}</em></button>)}
        </div>
        <div className="mu sk-count">Showing {inr(shown.length)} of {inr(rows.length)} item{rows.length === 1 ? '' : 's'}{filtered ? ` (filtered from ${inr(items.length)})` : ''}</div>
        {!rows.length ? <div className="sk-card"><div className="sk-empty">No items match these filters.</div></div> : view === 'grid' ? (
          <div className="sk-pg">
            {shown.map((i) => (
              <button key={i.code} className="sk-pc" onClick={() => setOpen(i.code)}>
                <span className="sk-pp"><Pic item={i} brandColor={(brandById[i.brand_id] || {}).color} /></span>
                <span className="sk-pv">{coverTxt(i)}</span>
                <span className="sk-pn">{i.name}</span>
                <span className="sk-pm"><b className={i.closing < 0 ? 'neg' : i.closing === 0 ? 'zero' : ''}>{inr(i.closing)}</b> <span className="mu">pcs</span><Chip band={i.band} /></span>
                <span className="sk-pw">{locs.map((l) => { const x = (i.wh[l] || {}).closing || 0; return <span key={l} className={x < 0 ? 'neg' : x === 0 ? 'zero' : ''}><i>{l.slice(0, 3).toUpperCase()}</i> {inr(x)}</span>; })}</span>
                <span className="mu sk-pcd">{i.code}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="sk-card flush"><div className="sk-tw"><table className="sk-t">
            <thead><tr><th>Item</th>{locs.map((l) => <th key={l} className="r">{l}</th>)}<th className="r">Total</th><th className="r">Cover</th><th>Health</th></tr></thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.code} className="click" onClick={() => setOpen(i.code)}>
                  <td><ItemCell it={i} brandById={brandById} /></td>
                  {locs.map((l) => { const x = (i.wh[l] || {}).closing || 0; return <td key={l} className={'r ' + (x < 0 ? 'neg' : x === 0 ? 'zero' : '')}>{inr(x)}</td>; })}
                  <td className="r"><b>{inr(i.closing)}</b></td>
                  <td className="r">{coverTxt(i)}</td>
                  <td className="hcell"><Bar it={i} /><div className="hl"><Chip band={i.band} /><span className="mu">{i.pct == null ? 'no usage yet' : `${i.pct}% of ${inr(i.max)}`}</span></div></td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
        )}
        {rows.length > shown.length && <div className="sk-more"><button className="sk-btn" onClick={() => setLim(lim + 60)}>Show more ({inr(rows.length - shown.length)} left)</button></div>}
      </>
    );
  }

  const sel = open ? all.find((i) => i.code === open) : null;
  return (
    <main className="page sk">
      <style>{CSS}</style>
      {body}
      {sel && <Drawer it={sel} locs={locs} lead={lead} brand={brandById[sel.brand_id]} onClose={() => setOpen(null)} />}
    </main>
  );
}

/* ---------- small parts ---------- */
function Sel({ value, onChange, opts, label }) {
  return <select className="sk-inp" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}
function ItemCell({ it, brandById }) {
  return (
    <span className="sk-cell">
      <Pic item={it} brandColor={(brandById[it.brand_id] || {}).color} />
      <span><b>{it.code}</b><small>{it.name}</small></span>
    </span>
  );
}
function Tiles({ items, brandById }) {
  if (!items || items.length < 6) return <div className="sk-hx-sl" aria-hidden="true" />;
  const half = Math.ceil(items.length / 2);
  const row = (a, rev) => {
    const t = a.map((i) => <span key={i.code} className="sk-tile"><Pic item={i} brandColor={(brandById[i.brand_id] || {}).color} /></span>);
    return <div className={'sk-row' + (rev ? ' rev' : '')}><div className="sk-track">{t}{a.map((i) => <span key={i.code + 'b'} className="sk-tile"><Pic item={i} brandColor={(brandById[i.brand_id] || {}).color} /></span>)}</div></div>;
  };
  return <div className="sk-hx-sl" aria-hidden="true">{row(items.slice(0, half), false)}{row(items.slice(half).concat(items.slice(0, 3)), true)}</div>;
}
function WhSlides() {
  const [k, setK] = useState(0);
  const urls = ['/stock/wh1.webp', '/stock/wh2.webp', '/stock/wh3.webp', '/stock/wh4.webp'];
  useEffect(() => { const t = setInterval(() => setK((x) => (x + 1) % urls.length), 3600); return () => clearInterval(t); }, []);
  return (
    <div className="sk-hx-sl ph" aria-hidden="true">
      {urls.map((u, i) => <div key={u} className={'sk-ph' + (i === k ? ' on' : '')} style={{ backgroundImage: `url(${u})` }} />)}
      <div className="sk-dots">{urls.map((u, i) => <i key={u} className={i === k ? 'on' : ''} />)}</div>
    </div>
  );
}
function Drawer({ it, locs, lead, brand, onClose }) {
  const T = { opening: it.opening, inwards: it.inwards, outwards: it.outwards, closing: it.closing };
  return (
    <div className="sk-ov" onClick={onClose}>
      <aside className="sk-dr" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={it.name}>
        <button className="sk-x" onClick={onClose} aria-label="Close">{Icon.close()}</button>
        <div className="sk-dr-h"><Pic item={it} brandColor={(brand || {}).color} /><div><small>{it.code}{brand ? ` · ${brand.name}` : ''}</small><h3>{it.name}</h3></div></div>
        <div className="sk-dr-k">
          <div><small>In stock</small><b className={it.closing < 0 ? 'neg' : ''}>{inr(it.closing)}</b></div>
          <div><small>Cover</small><b>{coverTxt(it)}</b></div>
          <div><small>Sells / day</small><b>{it.avg ? inr(Math.round(it.avg)) : '-'}</b></div>
        </div>
        <div className="sk-dr-b"><Chip band={it.band} /><Bar it={it} /><span className="mu">{it.pct == null ? 'no usage yet' : `${it.pct}% of target ${inr(it.max)} (${lead}-day lead time)`}</span></div>
        <div className="sk-tag" style={{ marginTop: 18 }}>By warehouse · closing = opening + inwards − outwards</div>
        <table className="sk-t sm">
          <thead><tr><th>Warehouse</th><th className="r">Opening</th><th className="r">In</th><th className="r">Out</th><th className="r">Closing</th></tr></thead>
          <tbody>
            {locs.map((l) => { const w = it.wh[l]; return w ? <tr key={l}><td>{l}</td><td className="r">{inr(w.opening)}</td><td className="r">{inr(w.inwards)}</td><td className="r">{inr(w.outwards)}</td><td className={'r ' + (w.closing < 0 ? 'neg' : '')}><b>{inr(w.closing)}</b></td></tr> : null; })}
            <tr className="tot"><td>Total</td><td className="r">{inr(T.opening)}</td><td className="r">{inr(T.inwards)}</td><td className="r">{inr(T.outwards)}</td><td className="r"><b>{inr(T.closing)}</b></td></tr>
          </tbody>
        </table>
      </aside>
    </div>
  );
}

/* ---------- styles (scoped to .sk, light) ---------- */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Instrument+Serif&display=swap');
.sk{--ink:#0f172a;--mu:#64748b;--ln:#e6e8ec;--cd:#fff;--sf:'Instrument Serif',Georgia,serif;--mo:'JetBrains Mono',ui-monospace,monospace;color:var(--ink);font-family:Inter,system-ui,sans-serif}
.sk *{box-sizing:border-box}
.sk .mu{color:var(--mu)} .sk .neg{color:#c4314b} .sk .zero{color:#9aa3b2} .sk .r{text-align:right} .sk .click{cursor:pointer}
.sk-hx{position:relative;display:flex;overflow:hidden;border-radius:22px;min-height:236px;color:#fff;margin-bottom:16px;background:linear-gradient(120deg,var(--a),var(--b));box-shadow:0 18px 40px -22px rgba(15,23,42,.6);animation:skin .5s both}
.sk-hx::before{content:'';position:absolute;inset:0;background:radial-gradient(60% 90% at 85% 0%,color-mix(in srgb,var(--c) 38%,transparent),transparent 70%),repeating-linear-gradient(115deg,rgba(255,255,255,.04) 0 2px,transparent 2px 14px)}
.sk-hx-l{position:relative;z-index:2;flex:1 1 52%;padding:28px 30px;display:flex;flex-direction:column;justify-content:space-between;gap:20px;min-width:0}
.sk-hx-t{display:flex;gap:18px;align-items:flex-start}
.sk-hx-i{flex:none;width:58px;height:58px;border-radius:16px;display:grid;place-items:center;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18)}
.sk-hx small{font-family:var(--mo);font-size:11px;letter-spacing:.14em;text-transform:uppercase;opacity:.75}
.sk-hx h1{margin:4px 0 6px;font-family:var(--sf);font-weight:400;font-size:46px;line-height:1;letter-spacing:-.01em}
.sk-hx p{margin:0;max-width:460px;font-size:15px;line-height:1.45;opacity:.9}
.sk-hx-s{display:flex;gap:10px;flex-wrap:wrap}
.sk-hx-c{display:flex;flex-direction:column;gap:2px;min-width:92px;padding:10px 14px;border-radius:14px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16);font-family:var(--mo);font-size:11px;letter-spacing:.08em}
.sk-hx-c b{font-family:var(--sf);font-weight:400;font-size:34px;letter-spacing:0;line-height:1.05}
.sk-hx-sl{position:relative;z-index:1;flex:1 1 48%;display:flex;flex-direction:column;gap:10px;justify-content:center;padding:14px 0;min-width:0;-webkit-mask-image:linear-gradient(90deg,transparent,#000 14%);mask-image:linear-gradient(90deg,transparent,#000 14%)}
.sk-hx-sl.ph{padding:0;-webkit-mask-image:linear-gradient(90deg,transparent,#000 22%);mask-image:linear-gradient(90deg,transparent,#000 22%)}
.sk-row{overflow:hidden}.sk-track{display:flex;gap:10px;width:max-content;animation:sktrack 46s linear infinite}.sk-row.rev .sk-track{animation-direction:reverse}
.sk-tile{flex:none;width:118px;height:118px;border-radius:16px;background:#fff;padding:5px;box-shadow:0 8px 20px -10px rgba(0,0,0,.5)}
.sk-tile .sk-pic{width:100%;height:100%;border-radius:12px}
.sk-ph{position:absolute;inset:0;background-size:cover;background-position:center;opacity:0;transition:opacity 1s}.sk-ph.on{opacity:1}
.sk-dots{position:absolute;right:16px;bottom:12px;display:flex;gap:5px}.sk-dots i{width:6px;height:6px;border-radius:9px;background:rgba(255,255,255,.45)}.sk-dots i.on{width:18px;background:#fff}
.sk-pic{display:grid;place-items:center;width:40px;height:40px;border-radius:11px;flex:none}.sk-pic svg{width:70%;height:70%}
.sk-pic.photo{background:#fff;border:1px solid #eef0f3;overflow:hidden}.sk-pic.photo img{width:100%;height:100%;object-fit:contain;padding:8%;display:block}
.sk-tabs{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin:0 0 14px}
.sk-seg{display:inline-flex;gap:2px;padding:3px;border-radius:13px;background:#eef0f4;border:1px solid var(--ln)}
.sk-seg button{display:inline-flex;align-items:center;gap:7px;border:0;background:transparent;color:var(--mu);font-weight:500;font-size:13.5px;padding:8px 14px;border-radius:10px}
.sk-seg button.on{background:#fff;color:var(--ink);box-shadow:0 1px 3px rgba(15,23,42,.14)}
.sk-seg.sm button{padding:6px 11px;font-size:12.5px}
.sk-btn{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--ln);background:#fff;color:var(--ink);padding:9px 15px;border-radius:11px;font-weight:500;font-size:13.5px}
.sk-btn.dark{background:#0f172a;color:#fff;border-color:#0f172a}.sk-btn:disabled{opacity:.5;cursor:default}
.sk-fbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px}
.sk-inp{height:40px;padding:0 12px;border-radius:11px;border:1px solid var(--ln);background:#fff;color:var(--ink);font:inherit;font-size:13.5px;max-width:100%}
.sk-inp.grow{flex:1 1 220px;min-width:180px}
.sk-lnk{border:0;background:none;color:#3b6fd8;font-weight:500;font-size:13px}
.sk-chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px}
.sk-fchip{border:1px solid var(--ln);background:#fff;color:var(--ink);border-radius:999px;padding:6px 13px;font-size:13px;font-weight:500}
.sk-fchip em{font-style:normal;color:var(--mu);margin-left:3px}.sk-fchip.on{background:#0f172a;color:#fff;border-color:#0f172a}.sk-fchip.on em{color:#cbd5e1}
.sk-count{font-size:12.5px;margin:4px 2px 12px}
.sk-kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;margin-bottom:14px}
.sk-kpi{background:var(--cd);border:1px solid var(--ln);border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:6px}
.sk-kpi small,.sk-tag{font-family:var(--mo);font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--mu)}
.sk-kpi b{font-family:var(--sf);font-weight:400;font-size:42px;line-height:1}
.sk-cols{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);gap:14px;align-items:start}
.sk-card{background:var(--cd);border:1px solid var(--ln);border-radius:18px;padding:18px 20px;animation:skin .5s both}.sk-card.flush{padding:6px 8px}
.sk-empty{padding:34px 10px;text-align:center;color:var(--mu)}
.sk-tw{overflow-x:auto}
.sk-t{width:100%;border-collapse:collapse;font-size:13.5px}
.sk-t th{font-family:var(--mo);font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--mu);font-weight:500;text-align:left;padding:10px 10px;border-bottom:1px solid var(--ln);white-space:nowrap}
.sk-t th.r{text-align:right}
.sk-t td{padding:10px;border-bottom:1px solid #f0f1f4;vertical-align:middle}
.sk-t tr:last-child td{border-bottom:0}.sk-t tr.click:hover td{background:#f8fafc}
.sk-t.sm td,.sk-t.sm th{padding:8px 6px}.sk-t .tot td{background:#f8fafc;font-weight:600}
.sk-cell{display:flex;align-items:center;gap:11px;min-width:200px}.sk-cell b{display:block;font-size:13.5px}.sk-cell small{display:block;font-size:12.5px;color:var(--mu);font-family:inherit;letter-spacing:0;text-transform:none;opacity:1;max-width:260px}
.sk-chip{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:600;white-space:nowrap}
.sk-bar{display:inline-block;width:92px;height:7px;border-radius:9px;background:#eceff3;overflow:hidden;vertical-align:middle}.sk-bar i{display:block;height:100%;border-radius:9px}
.hcell{min-width:170px}.hl{display:flex;gap:8px;align-items:center;margin-top:5px;font-size:12px}
.sk-whs{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:12px}
.sk-wc{border:1px solid var(--ln);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column}
.sk-wc b{font-family:var(--sf);font-weight:400;font-size:36px;line-height:1}.sk-wc span{font-family:var(--mo);font-size:11px;letter-spacing:.1em;margin-top:6px}.sk-wc small{color:var(--mu);font-size:12px}
.sk-wgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.sk-wh-h{display:flex;align-items:center;gap:12px;margin-bottom:16px}.sk-wh-h b{font-family:var(--sf);font-weight:400;font-size:26px;display:block;line-height:1.1}.sk-wh-h small{font-family:var(--mo);font-size:10.5px;letter-spacing:.1em;color:var(--mu)}
.sk-wh-c{width:46px;height:46px;border-radius:13px;background:#0f172a;color:#fff;display:grid;place-items:center;font-family:var(--mo);font-size:12px;font-weight:500}
.sk-wh-k{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.sk-wh-k small{display:block;font-family:var(--mo);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--mu)}.sk-wh-k b{font-family:var(--sf);font-weight:400;font-size:30px}
.sk-neg{margin-top:8px;font-size:12px;color:#c4314b;background:#fdecef;border-radius:8px;padding:5px 9px;display:inline-block}
.sk-wh-s{margin-top:12px;font-size:12.5px;color:var(--mu)}.sk-sbar{height:6px;border-radius:9px;background:#eceff3;margin-top:6px;overflow:hidden}.sk-sbar i{display:block;height:100%;background:linear-gradient(90deg,#2ab3c9,#3ecf8e);border-radius:9px}
.sk-wh-r{display:flex;align-items:center;gap:11px;padding:8px 0;border-bottom:1px solid #f0f1f4;font-size:13px}.sk-wh-r:last-child{border:0}.sk-wh-r .sk-pic{width:34px;height:34px}
.sk-wh-n{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sk-pg{display:grid;grid-template-columns:repeat(auto-fill,minmax(212px,1fr));gap:14px}
.sk-pc{position:relative;display:flex;flex-direction:column;gap:6px;text-align:left;background:#fff;border:1px solid var(--ln);border-radius:16px;padding:10px 10px 12px;color:var(--ink);transition:transform .18s,box-shadow .18s}
.sk-pc:hover{transform:translateY(-3px);box-shadow:0 14px 26px -16px rgba(15,23,42,.45)}
.sk-pp{display:block;border-radius:12px;overflow:hidden}.sk-pp .sk-pic{width:100%;height:196px;border-radius:12px}.sk-pp .sk-pic svg{width:50%;height:50%}.sk-pp .sk-pic.photo{border:0}.sk-pp .sk-pic.photo img{padding:2%}
.sk-pv{position:absolute;top:18px;left:18px;font-family:var(--mo);font-size:11px;font-weight:500;background:rgba(255,255,255,.92);border-radius:999px;padding:2px 8px}
.sk-pn{font-size:13px;font-weight:500;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:34px}
.sk-pm{display:flex;align-items:center;gap:5px;justify-content:space-between}.sk-pm b{font-family:var(--sf);font-weight:400;font-size:26px;line-height:1}.sk-pm .sk-chip{margin-left:auto}
.sk-pw{display:flex;gap:7px;flex-wrap:wrap;font-family:var(--mo);font-size:10.5px}.sk-pw i{font-style:normal;color:var(--mu)}
.sk-pcd{font-family:var(--mo);font-size:10.5px}
.sk-more{display:flex;justify-content:center;margin:18px 0 6px}
.sk-ov{position:fixed;inset:0;z-index:80;background:rgba(15,23,42,.42);display:flex;justify-content:flex-end;animation:skfade .2s both}
.sk-dr{position:relative;width:min(440px,100%);height:100%;overflow-y:auto;background:#fff;padding:26px 24px;box-shadow:-20px 0 40px -20px rgba(0,0,0,.35);animation:skslide .28s both}
.sk-x{position:absolute;top:16px;right:16px;border:1px solid var(--ln);background:#fff;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:var(--ink)}
.sk-dr-h{display:flex;gap:14px;align-items:center;margin-bottom:18px;padding-right:40px}.sk-dr-h .sk-pic{width:68px;height:68px;border-radius:16px}
.sk-dr-h small{font-family:var(--mo);font-size:11px;color:var(--mu);letter-spacing:.08em}.sk-dr-h h3{margin:3px 0 0;font-size:17px;font-weight:600;line-height:1.25}
.sk-dr-k{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.sk-dr-k>div{border:1px solid var(--ln);border-radius:13px;padding:10px 12px}.sk-dr-k small{display:block;font-family:var(--mo);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--mu)}.sk-dr-k b{font-family:var(--sf);font-weight:400;font-size:28px}
.sk-dr-b{display:flex;align-items:center;gap:10px;margin-top:14px;flex-wrap:wrap;font-size:12.5px}
@keyframes sktrack{to{transform:translateX(-50%)}}@keyframes skin{from{opacity:0;transform:translateY(8px)}}@keyframes skfade{from{opacity:0}}@keyframes skslide{from{transform:translateX(40px);opacity:0}}
@media(max-width:980px){.sk-kpis{grid-template-columns:repeat(3,1fr)}.sk-cols{grid-template-columns:1fr}.sk-hx-sl{display:none}.sk-hx h1{font-size:38px}}
@media(max-width:760px){.sk-hx-l{padding:20px}.sk-hx-i{display:none}.sk-kpis{grid-template-columns:repeat(2,1fr)}.hide-s{display:none}.sk-pg{grid-template-columns:repeat(2,1fr)}.sk-pp .sk-pic{height:140px}.sk-tabs{flex-direction:column;align-items:stretch}.sk-seg{width:100%}.sk-seg button{flex:1;justify-content:center;padding:8px 6px}}
@media(prefers-reduced-motion:reduce){.sk *{animation:none!important}}
`;
