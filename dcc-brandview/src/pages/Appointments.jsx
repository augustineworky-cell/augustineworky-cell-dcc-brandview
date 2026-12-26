import { useEffect, useMemo, useState } from 'react';
import { supabase, logActivity } from '../supabase.js';
import { inr, iso, daysBetween } from '../lib/format.js';
import { downloadPoXlsx, poTitle } from '../lib/poExcel.js';
import TruckStage from '../components/TruckStage.jsx';
import { useLoad, LoadingCard, Empty, ErrorState, Icon, Count } from '../components/ui.jsx';
import { Freshness } from '../components/SyncInfo.jsx';
import { trackDownload } from '../components/DownloadProgress.jsx';

// PLUCK BIBLE Google Sheet (must be shared as "Anyone with the link: Viewer"). Export = all tabs as .xlsx, live data.
const PLUCK_BIBLE_XLSX = 'https://docs.google.com/spreadsheets/d/1zhgJTbP5kq-PNnnNgae-CQVCQIptYfT6SC4IyedWioo/export?format=xlsx';

/*
 * PO & Appointments: the PO appointment sheet, synced into the database every 10 minutes in office hours.
 * Brand logins see only their own brand's POs (row level security); admins can pick a brand.
 */
const COLS = 'brand_id, location, po_status, party_name, po_number, po_date, po_expiry, tentative_appt, appt_date, item_code, item_desc, po_qty, dispatched_qty, balance_qty, remark1, remark2, po_key';
const dmy = (s) => { const d = String(s || '').slice(0, 10).split('-'); return d.length === 3 ? `${d[2]}-${d[1]}-${d[0]}` : '—'; };

// Loads only what is on screen (status + warehouse filtered in the database) and pulls the pages in parallel.
async function fetchPo(brand, status, loc, onProgress) {
  const page = (start, withCount) => {
    let q = supabase.from('po_lines').select(COLS, withCount ? { count: 'exact' } : undefined);
    if (brand) q = q.eq('brand_id', brand);
    if (status) q = q.eq('po_status', status);
    if (loc) q = q.eq('location', loc);
    return q.order('po_expiry', { ascending: false }).order('po_key').order('item_code').range(start, start + 999);
  };
  const first = await page(0, true);
  if (first.error) throw new Error(first.error.message);
  const total = first.count || first.data.length;
  if (total <= 1000) return first.data;
  const starts = [];
  for (let s = 1000; s < total; s += 1000) starts.push(s);
  let got = first.data.length;
  onProgress?.(got, total);
  const rest = await Promise.all(starts.map((s) => page(s, false).then((r) => { got += r.data?.length || 0; onProgress?.(got, total); return r; })));
  const out = [...first.data];
  for (const r of rest) { if (r.error) throw new Error(r.error.message); out.push(...r.data); }
  return out;
}


const CSS = `
.dp-top{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.dp-live{display:inline-flex;align-items:center;gap:7px;padding:5px 12px;border-radius:999px;background:#E7F8EF;color:#166534;font-size:12.5px;font-weight:500;border:1px solid #B7E8CB}
.dp-live i{width:8px;height:8px;border-radius:50%;background:#12B76A;box-shadow:0 0 0 3px #12B76A33}
.dp-dl{background:#101828!important;color:#fff!important;border:0!important}
.dp-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}
.dp-k{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;display:flex;flex-direction:column;gap:6px;box-shadow:0 1px 2px rgba(15,18,30,.04)}
.dp-k .l{font-size:14px;color:var(--text-2)}.dp-k .v{font-size:30px;font-weight:700;letter-spacing:-.035em;display:flex;align-items:center;gap:10px;flex-wrap:wrap}.dp-k .s{font-size:13px;color:var(--muted)}
.dp-pill{font-size:12px;font-weight:600;padding:3px 10px;border-radius:999px;display:inline-flex;align-items:center;gap:5px}
.dp-pill.r{background:#FEE4E2;color:#B42318}.dp-pill.a{background:#E8EAFB;color:#3F4BB8}
.dp-ring{width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;margin-left:auto}.dp-ring b{width:34px;height:34px;border-radius:50%;background:var(--card);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600}
.dp-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
.dp-chip{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:13px;font-weight:500}
.dp-chip:hover{background:var(--hover)}.dp-chip.on{border-color:#3F4BB8;color:#3F4BB8;background:#E8EAFB}.dp-chip.red{background:#FEE4E2;color:#B42318;border-color:#FDA29B}
.dp-sw{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--text-2)}.dp-sw button{width:34px;height:20px;border-radius:999px;border:0;background:#D0D5DD;position:relative;padding:0}.dp-sw button:after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}.dp-sw button.on{background:#3F4BB8}.dp-sw button.on:after{left:16px}
.dp-party{margin:14px 4px 2px;font-size:12.5px;font-weight:600;color:var(--text-2);letter-spacing:.04em;text-transform:uppercase}
.dp-po{border:1px solid var(--line);border-left-width:6px;border-radius:16px;background:var(--card);overflow:hidden;animation:rise .4s var(--ease) both;transition:box-shadow .2s}
.dp-po:hover{box-shadow:0 8px 22px -14px rgba(15,18,30,.35)}
.dp-red{border-left-color:#D92D20}.dp-amb{border-left-color:#F79009}.dp-grn{border-left-color:#12B76A}.dp-gry{border-left-color:#98A2B3}
.dp-h{display:grid;grid-template-columns:minmax(0,1.6fr) auto minmax(150px,.8fr) 22px;gap:22px;align-items:center;width:100%;padding:16px 20px;border:0;background:transparent;color:inherit;text-align:left}
.dp-h:hover{background:var(--card-2)}
.dp-t{font-size:16px;font-weight:700;letter-spacing:-.01em}.dp-s{font-size:13px;color:var(--muted);margin-top:2px}
.dp-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
.dp-tg{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500;padding:3px 10px;border-radius:8px;border:1px solid var(--line);color:var(--text-2);background:var(--card);max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dp-tg.r{background:#FEE4E2;color:#B42318;border-color:#FDA29B}.dp-tg.w{background:#FEF0C7;color:#92400E;border-color:#FEC84B}.dp-tg.g{background:#DCFCE7;color:#166534;border-color:#86EFAC}.dp-tg.a{background:#E8EAFB;color:#3F4BB8;border-color:#C3C8F2}
.dp-n{display:flex;gap:26px}.dp-n div{display:flex;flex-direction:column;align-items:flex-end;min-width:64px}.dp-n span{font-size:12px;color:var(--muted)}.dp-n b{font-size:18px;font-weight:700;font-variant-numeric:tabular-nums}.dp-n b.bal{color:#3F4BB8}
.dp-p{display:flex;flex-direction:column;gap:7px}.dp-p .bar{height:7px;border-radius:999px;background:#E6E9F2;overflow:hidden}.dp-p .bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#12B76A,#32D583)}.dp-p span{font-size:12.5px;color:var(--muted)}
.dp-b{display:grid;grid-template-rows:0fr;transition:grid-template-rows .35s var(--ease)}.dp-po.open .dp-b{grid-template-rows:1fr}.dp-b>div{overflow:hidden;min-height:0;opacity:0;transition:opacity .25s;border-top:1px solid transparent}.dp-po.open .dp-b>div{opacity:1;border-top-color:var(--line-2)}
.dp-ch{width:9px;height:9px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg);transition:transform .25s}.dp-po.open .dp-ch{transform:rotate(-135deg)}
@media (max-width:900px){.dp-h{grid-template-columns:minmax(0,1fr) 22px;row-gap:12px}.dp-n{grid-column:1;justify-content:space-between;gap:10px}.dp-n div{align-items:flex-start}.dp-p{grid-column:1}}

/* calm */
.dp-po{border-left-width:4px;transition:transform .22s ease,box-shadow .22s ease,border-color .22s ease}
.dp-po:hover{transform:translateY(-3px);box-shadow:0 14px 28px -16px rgba(16,24,40,.30);border-top-color:#D0D5DD;border-right-color:#D0D5DD;border-bottom-color:#D0D5DD}
.dp-red{border-left-color:#E5776F}.dp-amb{border-left-color:#F2B35E}.dp-grn{border-left-color:#7FD1A4}.dp-gry{border-left-color:#CBD0D8}
.dp-h:hover{background:transparent}
.dp-tg,.dp-tg.a,.dp-tg.g,.dp-tg.w,.dp-tg.r{background:#F4F5F7;border-color:transparent;color:#475467;border-radius:999px}
.dp-tg.r{color:#B42318}.dp-tg.w{color:#B54708}.dp-tg.g{color:#067647}
.dp-n b.bal{color:#101828}
.dp-p .bar{background:#EAECF0}.dp-p .bar i{background:#475467}
.dp-pill.r{background:transparent;color:#B42318;padding:0}
.dp-chip.on{background:#101828;color:#fff;border-color:#101828}
.dp-chip.red{background:#fff;color:#B42318;border-color:#D0D5DD}
.dp-k .v[style]{color:#101828!important}
.dp-k:hover{transform:translateY(-2px);box-shadow:0 12px 24px -16px rgba(16,24,40,.28)}
.dp-k{transition:transform .2s,box-shadow .2s}

/* mono */
.dp-red{border-left-color:#475467}.dp-amb{border-left-color:#98A2B3}.dp-grn{border-left-color:#D0D5DD}.dp-gry{border-left-color:#E4E7EC}
.dp-tg.r{color:#101828;font-weight:600}.dp-tg.w{color:#344054}.dp-tg.g{color:#475467}
.dp-pill.r{color:#101828;font-weight:600}
.dp-chip.red{color:#101828;border-color:#D0D5DD}
.dp-live{background:#F4F5F7;color:#344054;border-color:#E4E7EC}
`;

const Ic = ({ d, s = 14 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const I = { warn: 'M12 3l9 16H3L12 3zM12 10v4M12 17v.5', cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', clock: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2', trend: 'M3 17l6-6 4 4 8-8', chat: 'M4 5h16v11H9l-5 4z', check: 'M5 12l5 5 9-10', sync: 'M20 11a8 8 0 10-2 6M20 4v7h-7' };

export default function Appointments({ ctx, visit }) {
  const [intro, setIntro] = useState(true);       // dock clip plays each time PO & Appointments is opened
  useEffect(() => { setIntro(true); }, [visit]);
  const [status, setStatus] = useState('open');
  const [loc, setLoc] = useState(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('soon');
  const [chip, setChip] = useState(null);
  const [byParty, setByParty] = useState(false);
  const [openKeys, setOpenKeys] = useState(() => new Set());
  const [limit, setLimit] = useState(40);
  const { data, error, loading, reload } = useLoad(() => fetchPo(ctx.brand, status, loc), [ctx.brand, status, loc]);

  const names = useMemo(() => Object.fromEntries((ctx.brands || []).map((b) => [b.id, b.name])), [ctx.brands]);
  const brandName = (id) => names[id] || ctx.brandName;

  const shown = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.filter((l) => (!status || l.po_status === status) && (!loc || l.location === loc) &&
      (!s || `${poTitle(l)} ${l.item_code} ${l.item_desc} ${l.remark1 || ''}`.toLowerCase().includes(s)));
  }, [data, status, loc, q]);

  const T = useMemo(() => {
    const pos = new Set(shown.map((l) => l.po_key));
    const sum = (k) => shown.reduce((a, l) => a + (Number(l[k]) || 0), 0);
    return { pos: pos.size, lines: shown.length, qty: sum('po_qty'), disp: sum('dispatched_qty'), bal: sum('balance_qty') };
  }, [shown]);

  const today = iso(new Date());
  const groups = useMemo(() => {
    const m = new Map();
    for (const l of shown) { const k = l.po_key + '|' + l.location + '|' + l.po_status; if (!m.has(k)) m.set(k, { key: k, lines: [] }); m.get(k).lines.push(l); }
    return [...m.values()].map((g) => {
      const f = g.lines[0];
      const qty = g.lines.reduce((a, l) => a + (Number(l.po_qty) || 0), 0);
      const disp = g.lines.reduce((a, l) => a + (Number(l.dispatched_qty) || 0), 0);
      const bal = g.lines.reduce((a, l) => a + (Number(l.balance_qty) || 0), 0);
      const exp = f.po_expiry ? String(f.po_expiry).slice(0, 10) : null;
      const appt = (f.appt_date || f.tentative_appt) ? String(f.appt_date || f.tentative_appt).slice(0, 10) : null;
      return { ...g, f, qty, disp, bal, exp, appt, days: exp ? daysBetween(today, exp) : null };
    });
  }, [shown, today]);

  const S = useMemo(() => {
    const isOpen = (g) => g.f.po_status !== 'closed';
    return {
      expired: groups.filter((g) => isOpen(g) && g.days != null && g.days < 0).length,
      sched: groups.filter((g) => g.appt && g.appt >= today).length,
      todayN: groups.filter((g) => g.appt === today).length,
      overdue: groups.filter((g) => isOpen(g) && g.appt && g.appt < today && g.bal > 0).length,
    };
  }, [groups, today]);

  const view = useMemo(() => {
    let arr = groups;
    if (chip === 'expired') arr = arr.filter((g) => g.f.po_status !== 'closed' && g.days != null && g.days < 0);
    if (chip === 'today') arr = arr.filter((g) => g.appt === today);
    arr = [...arr];
    const far = '9999-12-31';
    const by = sort === 'soon' ? (a, b) => (a.exp || far).localeCompare(b.exp || far)
      : sort === 'new' ? (a, b) => (b.exp || '').localeCompare(a.exp || '') : (a, b) => b.bal - a.bal;
    if (byParty) arr.sort((a, b) => String(a.f.party_name || '').localeCompare(String(b.f.party_name || '')) || by(a, b));
    else arr.sort(by);
    return arr;
  }, [groups, chip, sort, byParty, today]);

  const toggle = (k) => setOpenKeys((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const allOpen = view.length > 0 && view.slice(0, limit).every((g) => openKeys.has(g.key));
  const toggleAll = () => setOpenKeys(allOpen ? new Set() : new Set(view.slice(0, limit).map((g) => g.key)));

  const [dlBusy, setDlBusy] = useState(false);
  async function download() {
    // Pluckk: download the live PLUCK BIBLE Google Sheet directly (always current, no sync needed).
    // Every other brand keeps the Excel built from the database.
    if (ctx.brandName === 'Pluckk') {
      logActivity('export', { page: 'po-appointments', source: 'pluckk-bible' });
      const a = document.createElement('a');
      a.href = PLUCK_BIBLE_XLSX; a.target = '_blank'; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      return;
    }
    setDlBusy(true);
    await trackDownload('PO & Appointments', async (job) => {
      job.step('load', 'Loading every PO line (Open + Closed, Delhi + Gurgaon)');
      const full = await fetchPo(ctx.brand, null, null, (d, t) => job.progress(d, t));   // the Excel always has every tab
      job.step('build', `Building Excel · 4 tabs · ${full.length.toLocaleString('en-IN')} lines`); await job.paint();
      await downloadPoXlsx(`${ctx.brandName} PO appointments.xlsx`, full, brandName);
      job.step('save', 'Saving file'); await job.paint();
      logActivity('export', { page: 'po-appointments' });
      return `${new Set(full.map((r) => r.po_key)).size.toLocaleString('en-IN')} POs · ${full.length.toLocaleString('en-IN')} lines`;
    });
    setDlBusy(false);
  }

  const head = (
    <header className="ph">
      <style>{CSS}</style>
      <div>
        <div className="crumb">{ctx.brandName} · Delhi + Gurgaon · PO appointments</div>
        <div className="dp-top"><h1>PO &amp; Appointments</h1>
          <span className="dp-live"><i />Live syncing</span>
          <button className="btn" onClick={reload}><Ic d={I.sync} />Sync</button>
        </div>
        <Freshness source="po" />
      </div>
      <div className="controls">
        <div className="seg" role="group" aria-label="PO status">
          {[['open', 'Open'], ['closed', 'Closed'], [null, 'All']].map(([v, l]) => <button key={l} className={status === v ? 'on' : ''} onClick={() => setStatus(v)}>{l}{status === v ? ` (${T.pos})` : ''}</button>)}
        </div>
        <div className="seg" role="group" aria-label="Warehouse">
          {[[null, 'All'], ['Delhi', 'Delhi'], ['Gurgaon', 'Gurgaon']].map(([v, l]) => <button key={l} className={loc === v ? 'on' : ''} onClick={() => setLoc(v)}>{l}</button>)}
        </div>
        <button className="btn btn-pri dp-dl" disabled={dlBusy} onClick={download}>{dlBusy ? <span className="spinner" /> : Icon.download()} {dlBusy ? 'Preparing…' : 'Download Excel'}</button>
      </div>
    </header>
  );

  if (loading && !data) return <main className="page">{head}<LoadingCard rows={8} /></main>;
  if (error) return <main className="page">{head}<div className="card"><ErrorState message={error} onRetry={reload} /></div></main>;
  if (!data.length) return <main className="page">{head}<div className="card"><Empty title="No POs here" text="Nothing for these filters. PO data syncs from the appointment sheet every 10 minutes in office hours." /></div></main>;

  const pctAll = T.qty ? T.disp / T.qty * 100 : 0;
  const tone = (g) => g.f.po_status === 'closed' ? 'gry' : g.days != null && g.days <= 3 ? 'red' : g.days != null && g.days <= 7 ? 'amb' : 'grn';
  const expTag = (g) => {
    if (g.days == null) return <span className="dp-tg">No expiry date</span>;
    if (g.f.po_status === 'closed') return <span className="dp-tg"><Ic d={I.clock} />Expiry {dmy(g.exp)}</span>;
    if (g.days < 0) return <span className="dp-tg r"><Ic d={I.warn} />Expired {Math.abs(g.days)}d ago · {dmy(g.exp)}</span>;
    if (g.days <= 3) return <span className="dp-tg r"><Ic d={I.warn} />Expires in {g.days}d · {dmy(g.exp)}</span>;
    if (g.days <= 7) return <span className="dp-tg w"><Ic d={I.clock} />Expires in {g.days}d · {dmy(g.exp)}</span>;
    return <span className="dp-tg g"><Ic d={I.check} />On track · {g.days}d left</span>;
  };
  // only the clip is on the page until the user picks an option
  const show = (change) => { setIntro(false); change?.(); setTimeout(() => (change ? document.getElementById('po-list')?.scrollIntoView({ behavior: 'smooth' }) : window.scrollTo(0, 0)), 60); };
  if (intro) return (
    <main className="page">
      <style>{CSS}</style>
      <TruckStage key={visit} src="/po-fast.mp4" rate={1} tone="saturate(.7)" dark rowAt="84%" onClose={() => show()} options={[
        { label: status === 'closed' ? 'Closed POs' : status ? 'Open POs' : 'All POs', icon: 'stock', value: inr(T.pos), onClick: () => show() },
        { label: 'Appointments', icon: 'week', value: S.sched, onClick: () => show(() => setChip(null)) },
        { label: 'Expired', icon: 'critical', value: S.expired, onClick: () => show(() => setChip('expired')) },
        { label: 'Dispatched', icon: 'sales', value: pctAll.toFixed(0) + '%', onClick: () => show() },
        { label: 'Excel', icon: 'download', value: 'Download', onClick: () => { if (!dlBusy) download(); } },
      ]} />
    </main>
  );
  let lastParty = null;
  return (
    <main className="page">
      {head}
      <section className="dp-kpis">
        <div className="dp-k"><span className="l">Total POs</span><span className="v"><Count v={inr(T.pos)} />{S.expired > 0 && <span className="dp-pill r"><Ic d={I.warn} s={12} />{S.expired} Expired</span>}</span><span className="s">{inr(T.lines)} item lines</span></div>
        <div className="dp-k"><span className="l">Total PO qty</span><span className="v"><Count v={inr(T.qty)} /></span><span className="s">pcs ordered</span></div>
        <div className="dp-k"><span className="l">Dispatched</span><span className="v"><Count v={inr(T.disp)} /><span className="dp-ring" style={{ background: `conic-gradient(#12B76A ${pctAll * 3.6}deg, #E6E9F2 0)` }}><b>{pctAll.toFixed(1)}%</b></span></span><span className="s">{pctAll.toFixed(1)}% of total PO qty</span></div>
        <div className="dp-k"><span className="l">Balance to dispatch</span><span className="v" style={{ color: '#3F4BB8' }}><Count v={inr(T.bal)} /></span><span className="s">still to dispatch ({(100 - pctAll).toFixed(1)}%)</span></div>
        <div className="dp-k"><span className="l">Appointments</span><span className="v">{S.sched} <span style={{ fontSize: 16, fontWeight: 600 }}>Scheduled</span></span><span className="s"><b style={{ color: '#3F4BB8', fontWeight: 600 }}>{S.todayN} Today</b>{S.overdue > 0 && <> · <b style={{ color: '#B42318', fontWeight: 600 }}>{S.overdue} Overdue</b></>}</span></div>
      </section>
      <section className="card">
        <div className="card-h">
          <div><h2 id="po-list" style={{ scrollMarginTop: 90 }}>Purchase orders ({view.length})</h2><span className="sub">Tap a PO card to view item details and dispatch timeline</span></div>
        </div>
        <div className="dp-bar">
          <button className={'dp-chip' + (chip === 'expired' ? ' red' : '')} onClick={() => setChip(chip === 'expired' ? null : 'expired')}><Ic d={I.warn} />{S.expired} Expired</button>
          <button className={'dp-chip' + (sort === 'soon' ? ' on' : '')} onClick={() => setSort('soon')}><Ic d={I.clock} />Expiring soon</button>
          <button className={'dp-chip' + (sort === 'bal' ? ' on' : '')} onClick={() => setSort('bal')}><Ic d={I.trend} />Biggest balance</button>
          <button className={'dp-chip' + (chip === 'today' ? ' on' : '')} onClick={() => setChip(chip === 'today' ? null : 'today')}><Ic d={I.cal} />Appointments today</button>
          <button className="dp-chip" onClick={toggleAll}>{allOpen ? 'Collapse all' : 'Expand all'}</button>
          <span className="dp-sw"><button className={byParty ? 'on' : ''} onClick={() => setByParty(!byParty)} aria-label="Group by party" />Group by party</span>
          <input aria-label="Search POs" placeholder="Search party, PO no, item or remark…" value={q} onChange={(e) => setQ(e.target.value)}
            style={{ marginLeft: 'auto', minWidth: 260, padding: '8px 12px', border: '1px solid var(--line)', borderRadius: 10, background: 'transparent', color: 'var(--text)' }} />
        </div>
        {!view.length ? <Empty title="No POs match" text="Change the filters or the search." /> : (
          <div className="polist">
            {view.slice(0, limit).map((g, gi) => {
              const open = openKeys.has(g.key);
              const pct = g.qty ? Math.min(100, g.disp / g.qty * 100) : 0;
              const party = g.f.party_name || '—';
              const showParty = byParty && party !== lastParty; lastParty = party;
              return (
                <div key={g.key} style={{ display: 'contents' }}>
                  {showParty && <div className="dp-party">{party}</div>}
                  <article className={'dp-po dp-' + tone(g) + (open ? ' open' : '')} style={{ animationDelay: Math.min(gi, 12) * 30 + 'ms' }}>
                    <button className="dp-h" aria-expanded={open} onClick={() => toggle(g.key)}>
                      <div>
                        <div className="dp-t">{party}</div>
                        <div className="dp-s">PO {g.f.po_number || '—'} · {dmy(g.f.po_date)} · {g.f.location}</div>
                        <div className="dp-tags">
                          {g.f.po_status === 'closed' && <span className="dp-tg">Closed</span>}
                          {expTag(g)}
                          {g.appt && <span className="dp-tg a"><Ic d={I.cal} />Appointment · {dmy(g.appt)}</span>}
                          {g.f.remark1 && <span className="dp-tg" title={g.f.remark1}><Ic d={I.chat} />Remark: {g.f.remark1}</span>}
                        </div>
                      </div>
                      <div className="dp-n">
                        <div><span>PO qty</span><b>{inr(g.qty)}</b></div>
                        <div><span>Dispatched</span><b>{inr(g.disp)}</b></div>
                        <div><span>Balance</span><b className={g.bal > 0 ? 'bal' : ''}>{inr(g.bal)}</b></div>
                      </div>
                      <div className="dp-p">
                        <div className="bar"><i style={{ width: pct + '%' }} /></div>
                        <span>{pct.toFixed(0)}% dispatched · {g.lines.length} item{g.lines.length > 1 ? 's' : ''}</span>
                      </div>
                      <span className="dp-ch" aria-hidden="true" />
                    </button>
                    <div className="dp-b"><div>
                      <div className="tblwrap" style={{ padding: '0 16px 14px' }}>
                        <table className="tbl" style={{ minWidth: 640 }}>
                          <thead><tr><th>Item</th><th className="r">PO qty</th><th className="r">Dispatched</th><th className="r">Balance</th><th>Remarks</th></tr></thead>
                          <tbody>
                            {g.lines.map((l, i) => (
                              <tr key={l.item_code + i}>
                                <td>{l.item_desc}<span className="sub" style={{ marginLeft: 6 }}>{l.item_code}</span></td>
                                <td className="r">{inr(l.po_qty)}</td><td className="r">{inr(l.dispatched_qty)}</td>
                                <td className="r" style={{ fontWeight: 600 }}>{inr(l.balance_qty)}</td>
                                <td className="t2">{[l.remark1, l.remark2].filter(Boolean).join(' · ')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div></div>
                  </article>
                </div>
              );
            })}
          </div>
        )}
        {view.length > limit && (
          <div style={{ padding: '14px 4px 4px', display: 'flex', gap: 12, alignItems: 'center' }}>
            <button className="btn" onClick={() => setLimit(limit + 40)}>Show 40 more</button>
            <span className="sub">Showing {limit} of {view.length} POs. Use search or download the Excel for everything.</span>
          </div>
        )}
      </section>
    </main>
  );
}
