import { useMemo, useRef, useState } from 'react';
import { supabase, logActivity } from '../supabase.js';
import { rs, inr, fmtD } from '../lib/format.js';
import { parseSfaWorkbook } from '../lib/sfaRecon.js';
import SfaCharts from '../components/SfaCharts.jsx';
import { useLoad, LoadingCard, Empty, ErrorState, Icon } from '../components/ui.jsx';
import './sfaGlass.css';

const CHUNK = 500;
const PAGE = 100;
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

async function fetchRows(uploadId) {
  const out = [];
  for (let start = 0; ; start += 1000) {
    const data = check(await supabase.from('sfa_tally_reconciliation').select('*').eq('upload_id', uploadId).order('id').range(start, start + 999));
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

async function sha256(file) {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* The uploaded workbook is kept with the upload, so "Download report" returns it exactly as it was made. */
const toBase64 = (file) => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]);
  r.onerror = () => fail(new Error('Could not read the file.'));
  r.readAsDataURL(file);
});

function saveBlob(data, name) {
  const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* Same columns and look as the Recon tabs of the report. */
const COLUMNS = [
  ['How matched', 14, (r) => r.match_basis], ['Party (Tally)  /  SFA name if different', 42, (r) => r.party_display],
  ['Tally bill no.', 17, (r) => r.tally_document_nos.join(', ')], ['SFA invoice no.', 18, (r) => r.sfa_invoice_nos.join(', ')],
  ['PO no.', 18, (r) => r.po_refs.join(', ')], ['Tally date', 12, (r) => toDate(r.tally_dates[0]), 'date'], ['SFA date', 12, (r) => toDate(r.sfa_dates[0]), 'date'],
  ['Tally pcs', 10, (r) => Number(r.tally_qty), 'num'], ['SFA pcs', 10, (r) => Number(r.sfa_qty), 'num'],
  ['Tally amount (no GST)', 15, (r) => Number(r.tally_amount), 'num'], ['SFA amount (no GST)', 15, (r) => Number(r.sfa_amount), 'num'],
  ['Difference (Tally - SFA)', 15, (r) => Number(r.difference_amount), 'num'], ['Status', 17, (r) => r.status], ['Problem type', 24, (r) => r.problem_type],
  ['What happened (in simple words)', 60, (r) => r.what_happened], ['Possible same bill (check this)', 34, (r) => r.possible_same_bill],
  ['What to do', 60, (r) => r.action_required], ['Who fixes', 26, (r) => r.owner], ['Since 19 Dec', 22, (r) => r.since_dec19], ['Warehouse', 11, (r) => r.location]
];
const toDate = (s) => (s ? new Date(`${s}T00:00:00Z`) : null);

async function downloadList(rows, name) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('SFA vs Tally', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMNS.map(([header, width]) => ({ header, width }));
  rows.forEach((r) => ws.addRow(COLUMNS.map(([, , get]) => get(r) ?? null)));
  COLUMNS.forEach(([, , , kind], i) => {
    if (kind) ws.getColumn(i + 1).numFmt = kind === 'date' ? 'dd-mm-yyyy' : '#,##0.00;[Red]-#,##0.00';
  });
  ws.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
    c.alignment = { wrapText: true, vertical: 'middle' };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };
  saveBlob(await wb.xlsx.writeBuffer(), name);
}

async function saveUpload(file, parsed, step) {
  const received = parsed.lines.length + parsed.recon.length + parsed.returns.length;
  const up = check(await supabase.from('sfa_tally_uploads').insert({
    file_name: file.name.slice(0, 200), file_sha256: await sha256(file), status: 'processing',
    source_period_from: parsed.from, source_period_to: parsed.to, rows_received: received, metadata: { ...parsed.metadata, file: await toBase64(file) }
  }).select('id').single());
  try {
    let done = 0;
    for (const [table, rows] of [['sfa_tally_source_lines', parsed.lines], ['sfa_tally_reconciliation', parsed.recon], ['sfa_tally_returns', parsed.returns]]) {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK).map((r) => ({ ...r, upload_id: up.id }));
        check(await supabase.from(table).insert(part));
        done += part.length;
        step(`Saving ${done.toLocaleString('en-IN')} of ${received.toLocaleString('en-IN')} rows…`);
      }
    }
    check(await supabase.from('sfa_tally_uploads').update({
      status: 'completed', completed_at: new Date().toISOString(), rows_imported: done,
      rows_unmapped: parsed.lines.filter((l) => !l.brand_id).length
    }).eq('id', up.id));
    return up.id;
  } catch (e) {
    await supabase.from('sfa_tally_uploads').delete().eq('id', up.id); // child rows are removed with it
    throw e;
  }
}

export default function SfaTally({ ctx }) {
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState('');
  const [loc, setLoc] = useState(null);
  const [type, setType] = useState('problems');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState(null);
  const input = useRef(null);
  const list = useRef(null);
  const showList = () => { setLimit(PAGE); list.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  const uploads = useLoad(async () => check(await supabase.from('sfa_tally_uploads')
    .select('id, file_name, created_at, asOf:metadata->>asOf, summary:metadata->summary, waiting:metadata->waiting').eq('status', 'completed').order('created_at', { ascending: false }).limit(12)), []);
  const current = (uploads.data || []).find((u) => u.id === pick) || uploads.data?.[0];
  const bills = useLoad(() => (current ? fetchRows(current.id) : Promise.resolve([])), [current?.id]);

  async function onFile(file) {
    if (!file || busy) return;
    try {
      setBusy('Reading the report…');
      const aliases = check(await supabase.from('sfa_tally_brand_aliases').select('source_system, source_brand_name, brand_id'));
      const parsed = await parseSfaWorkbook(file, aliases);
      if (!window.confirm(`${file.name}\n\n${parsed.recon.length.toLocaleString('en-IN')} bills found. Save to the app?`)) return;
      const id = await saveUpload(file, parsed, setBusy);
      setPick(id); uploads.reload();
      ctx.notify('SFA vs Tally report saved');
    } catch (e) {
      ctx.notify(e.message, true);
    } finally { setBusy(''); }
  }

  /* bills for the chosen warehouse + brand (brand picker is in the top bar) */
  const scope = useMemo(() => (bills.data || []).filter((r) => (!loc || r.location === loc) && (!ctx.brand || (r.brand_ids || []).includes(ctx.brand))), [bills.data, loc, ctx.brand]);
  const types = useMemo(() => {
    const m = {};
    for (const r of scope) if (r.problem_type !== 'Matched') { m[r.problem_type] = m[r.problem_type] || { n: 0, amt: 0 }; m[r.problem_type].n++; m[r.problem_type].amt += Number(r.difference_amount); }
    return Object.entries(m).sort((a, b) => Math.abs(b[1].amt) - Math.abs(a[1].amt));
  }, [scope]);
  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return scope
      .filter((r) => (type === 'all' ? true : type === 'problems' ? r.problem_type !== 'Matched' : r.problem_type === type))
      .filter((r) => !ql || [r.party_display, ...r.tally_document_nos, ...r.sfa_invoice_nos, ...r.po_refs].join(' ').toLowerCase().includes(ql))
      .sort((a, b) => Math.abs(b.difference_amount) - Math.abs(a.difference_amount));
  }, [scope, type, q]);

  async function downloadReport() {
    try {
      const data = check(await supabase.from('sfa_tally_uploads').select('file:metadata->>file').eq('id', current.id).single());
      if (!data.file) { ctx.notify('This upload has no saved file. Upload the report once more.', true); return; }
      saveBlob(Uint8Array.from(atob(data.file), (c) => c.charCodeAt(0)), current.file_name);
      logActivity('export', { page: 'sfa' });
    } catch (e) { ctx.notify(e.message, true); }
  }

  async function exportRows() {
    try {
      await downloadList(rows, `SFA vs Tally list ${loc || 'All'}.xlsx`);
      logActivity('export', { page: 'sfa' });
    } catch (e) { ctx.notify(e.message, true); }
  }

  const head = (
    <header className="ph">
      <div>
        <div className="crumb">Admin · {ctx.brand ? ctx.brandName : 'Baskin Robbins + TBC'} · amounts without GST</div>
        <h1>SFA vs Tally</h1>
      </div>
      <div className="controls">
        <div className="seg" role="group" aria-label="Warehouse">
          {[[null, 'All'], ['Okhla', 'Okhla'], ['Gurgaon', 'Gurgaon']].map(([v, l]) => <button key={l} className={loc === v ? 'on' : ''} onClick={() => { setLoc(v); setLimit(PAGE); }}>{l}</button>)}
        </div>
        {uploads.data?.length > 1 && (
          <select aria-label="Report version" className="btn" value={current?.id || ''} onChange={(e) => setPick(e.target.value)}>
            {uploads.data.map((u) => <option key={u.id} value={u.id}>{new Date(u.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</option>)}
          </select>
        )}
        <button className="btn" disabled={!current} onClick={downloadReport}>{Icon.download()} Download report</button>
        <button className="btn" disabled={!rows.length} onClick={exportRows}>{Icon.download()} This list</button>
        <button className="btn btn-pri" disabled={!!busy} onClick={() => input.current.click()}>{busy ? <span className="spinner" /> : Icon.upload(15)} {busy || 'Upload report'}</button>
        <input ref={input} type="file" accept=".xlsx" style={{ display: 'none' }} onChange={(e) => { onFile(e.target.files[0]); e.target.value = ''; }} />
      </div>
    </header>
  );

  const error = uploads.error || bills.error;
  if (error) return <main className="page sg">{head}<div className="card"><ErrorState message={error} onRetry={() => { uploads.reload(); bills.reload(); }} /></div></main>;
  if (uploads.loading || (current && bills.loading)) return <main className="page sg">{head}<LoadingCard rows={10} /></main>;
  if (!current) return <main className="page sg">{head}<div className="card"><Empty title="No report uploaded yet" text="Use Upload report and choose the updated SFA vs TALLY Excel file." /></div></main>;

  const sum = current.summary || {};
  const total = (k) => (loc ? [loc] : ['Okhla', 'Gurgaon']).reduce((s, l) => s + (sum[l]?.[k] || 0), 0);
  const billSum = (k) => scope.reduce((s, r) => s + Number(r[k]), 0);
  const matched = scope.filter((r) => r.problem_type === 'Matched').length;
  // the Summary figures (with returns) cover both brands; one brand is shown bill-wise, before returns
  const tally = ctx.brand ? billSum('tally_amount') : total('tallyNet');
  const sfa = ctx.brand ? billSum('sfa_amount') : total('sfaNet');
  const basis = ctx.brand ? 'Bill total, before returns' : 'After returns / credit notes';
  const waiting = (current.waiting || []).filter((w) => (!loc || w.location === loc) && (!ctx.brand || w.brandIds.includes(ctx.brand)));

  // per warehouse, worked out the same way as the Tally and SFA cards
  const locations = loc ? [loc] : ['Okhla', 'Gurgaon'];
  const byLoc = (l, col, key) => (ctx.brand ? scope.filter((r) => r.location === l).reduce((s, r) => s + Number(r[col]), 0) : sum[l]?.[key] || 0);
  const totals = Object.fromEntries(locations.map((l) => [l, { tally: byLoc(l, 'tally_amount', 'tallyNet'), sfa: byLoc(l, 'sfa_amount', 'sfaNet') }]));

  return (
    <main className="page sg">
      {head}
      <p className="sub">{current.asOf} · File: {current.file_name}</p>
      <section className="sg-hero">
        <div className="card sg-gap">
          <div>
            <span className="sg-lbl">Gap (Tally − SFA)</span>
            <strong>{rs(tally - sfa)}</strong>
            <span className="sg-lbl">{tally >= sfa ? 'Tally is higher' : 'SFA is higher'}</span>
          </div>
          <div className="sg-vs" aria-hidden="true">
            <span>Tally</span><span><i style={{ width: `${Math.max(tally, 0) / Math.max(tally, sfa, 1) * 100}%` }} /></span>
            <span>SFA</span><span><i className="b" style={{ width: `${Math.max(sfa, 0) / Math.max(tally, sfa, 1) * 100}%` }} /></span>
          </div>
        </div>
        <div className="card sg-tile"><span className="sg-lbl">Tally</span><b>{rs(tally)}</b><span className="sub">{basis}</span></div>
        <div className="card sg-tile"><span className="sg-lbl">SFA</span><b>{rs(sfa)}</b><span className="sub">{basis}</span></div>
        <div className="card sg-tile sg-wide"><span className="sg-lbl">Bills with a problem</span><b>{inr(scope.length - matched)}</b><span className="sub">out of {inr(scope.length)} bills</span></div>
      </section>

      <SfaCharts rows={scope} locations={locations} totals={totals} gap={tally - sfa} type={type}
        onType={(k) => { setType(k); setQ(''); showList(); }}
        onParty={(name) => { setType('problems'); setQ(name); showList(); }} />

      <section className="card" ref={list} style={{ scrollMarginTop: 80 }}>
        <div className="card-h">
          <div className="chips">
            <button className={'chip' + (type === 'problems' ? ' on' : '')} onClick={() => { setType('problems'); setLimit(PAGE); }}>All problems {scope.length - matched}</button>
            {types.map(([k, v]) => <button key={k} className={'chip' + (type === k ? ' on' : '')} title={rs(v.amt)} onClick={() => { setType(k); setLimit(PAGE); }}>{k} {v.n}</button>)}
            <button className={'chip' + (type === 'all' ? ' on' : '')} onClick={() => { setType('all'); setLimit(PAGE); }}>All bills {scope.length}</button>
          </div>
          <label className="search">{Icon.search(14)}<input placeholder="Search party, bill, invoice or PO" aria-label="Search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} /></label>
        </div>
        <div className="tblwrap">
          <table className="tbl" style={{ minWidth: 980 }}>
            <thead><tr><th>Party</th><th>Warehouse</th><th>Tally bill</th><th>SFA invoice</th><th className="r">Tally</th><th className="r">SFA</th><th className="r">Difference</th><th>Problem</th></tr></thead>
            <tbody>
              {rows.slice(0, limit).map((r) => [
                <tr key={r.id} className="click" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <td style={{ fontWeight: 500 }}>{r.party_display}</td>
                  <td className="t2">{r.location}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{r.tally_document_nos.join(', ') || '—'}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{r.sfa_invoice_nos.join(', ') || '—'}</td>
                  <td className="r t2 nowrap">{rs(r.tally_amount)}</td>
                  <td className="r t2 nowrap">{rs(r.sfa_amount)}</td>
                  <td className="r nowrap" style={{ fontWeight: 600 }}>{rs(r.difference_amount)}</td>
                  <td><span className="pill">{r.problem_type}</span></td>
                </tr>,
                open === r.id && (
                  <tr key={r.id + '-d'}>
                    <td colSpan={8}>
                      <div>{r.what_happened}</div>
                      <div><b>What to do:</b> {r.action_required} <span className="muted">({r.owner})</span></div>
                      {r.possible_same_bill && <div><b>Check:</b> {r.possible_same_bill}</div>}
                      <div className="sub">Pieces: Tally {inr(r.tally_qty)} · SFA {inr(r.sfa_qty)}{r.po_refs.length ? ` · PO ${r.po_refs.join(', ')}` : ''}{r.since_dec19 ? ` · ${r.since_dec19}` : ''}</div>
                    </td>
                  </tr>
                )
              ])}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty title="No bills match" text="Clear the search or pick another filter." />}
        {rows.length > limit && <button className="btn" onClick={() => setLimit(limit + PAGE)}>Show more ({rows.length - limit} left)</button>}
      </section>

      {waiting.length > 0 && (
        <section className="card">
          <div className="card-h"><div><h2>Waiting for Tally data</h2><span className="sub">{waiting.length} SFA invoices · not counted in the gap</span></div></div>
          <div className="tblwrap">
            <table className="tbl" style={{ minWidth: 720 }}>
              <thead><tr><th>Party</th><th>Warehouse</th><th>SFA invoice</th><th>PO ref</th><th>Date</th><th className="r">Amount</th><th>Why</th></tr></thead>
              <tbody>
                {waiting.map((w) => (
                  <tr key={w.invoice}><td>{w.party}</td><td className="t2">{w.location}</td><td className="mono" style={{ fontSize: 12 }}>{w.invoice}</td><td className="t2">{w.po}</td><td className="t2">{w.date ? fmtD(w.date) : '—'}</td><td className="r nowrap">{rs(w.amount)}</td><td className="t2">{w.why}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
