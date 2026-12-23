import * as XLSX from 'xlsx';

/*
 * Reads the finished "SFA vs TALLY" report workbook and turns it into rows for the sfa_tally_* tables.
 * Sheets used: Summary, Recon_Okhla, Recon_Gurgaon, Returns, Waiting for Tally, Tally_*, SFA_*.
 * The matching itself is done in the workbook; nothing is re-matched here.
 */
const LOCS = ['Okhla', 'Gurgaon'];
const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round(num(v) * 100) / 100;
const txt = (v) => (v === null || v === undefined || v === '' ? null : String(v).trim());
const uniq = (a) => [...new Set(a.filter(Boolean))];
const list = (v) => (txt(v) ? txt(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
const day = (v) => {
  if (!(v instanceof Date)) return null;
  const d = new Date(v.getTime() + 12 * 3600e3); // guards against the few-seconds-before-midnight dates Excel files produce
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export async function parseSfaWorkbook(file, aliases) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const need = ['Summary', ...LOCS.flatMap((l) => [`Recon_${l}`, `Tally_${l}`, `SFA_${l}`]), 'Returns'];
  const missing = need.filter((n) => !wb.Sheets[n]);
  if (missing.length) throw new Error(`This is not the SFA vs Tally report. Missing tabs: ${missing.join(', ')}`);
  const grid = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null, raw: true });
  const table = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: null, raw: true });

  const brandOf = new Map(aliases.map((a) => [`${a.source_system}|${a.source_brand_name.trim().toLowerCase()}`, a.brand_id]));
  const brandId = (sys, name) => brandOf.get(`${sys}|${String(name || '').trim().toLowerCase()}`) || null;

  /* item lines: Tally (only the brands that are in SFA) and SFA */
  const lines = [];
  const groups = new Map(); // "location|group key" -> { brandId: amount }
  const note = (loc, key, id, amt) => {
    if (!key || !id) return;
    const g = groups.get(`${loc}|${key}`) || {};
    g[id] = (g[id] || 0) + Math.abs(amt);
    groups.set(`${loc}|${key}`, g);
  };
  for (const loc of LOCS) {
    table(`Tally_${loc}`).forEach((r, i) => {
      if (r['In SFA Scope'] !== 'Yes' || !txt(r['Doc No'])) return;
      const id = brandId('TALLY', r.Brand);
      note(loc, txt(r['Group Key']), id, num(r['Amount used (no GST)']));
      lines.push({
        source_system: 'TALLY', source_sheet: `Tally_${loc}`, source_row: i + 2, location: loc,
        source_brand_name: txt(r.Brand), brand_id: id, document_no: txt(r['Doc No']), document_date: day(r['Doc Date']),
        party_name: txt(r.Party), common_party_name: txt(r['Party (common name)']), item_code: txt(r['Item Code']), item_name: txt(r['Item Name']),
        qty: num(r.Qty), taxable_amount: r2(r.Taxable), gst_amount: r2(r.GST), amount_no_gst: r2(r['Amount used (no GST)']),
        po_ref: txt(r['PO / GR No']), is_return: r['Is Return'] === 'Yes', in_sfa_scope: true, group_key: txt(r['Group Key']),
        match_basis: txt(r['Match Basis']), source_doc_type: txt(r['Trans Type']), return_type: txt(r['Return type']), is_credit_note: false
      });
    });
    table(`SFA_${loc}`).forEach((r, i) => {
      if (!txt(r['Invoice No'])) return;
      const id = brandId('SFA', r.Brand);
      const credit = r['Is Credit Note'] === 'Yes';
      note(loc, txt(r['Group Key']), id, num(r['Amount used (no GST)']));
      lines.push({
        source_system: 'SFA', source_sheet: `SFA_${loc}`, source_row: i + 2, location: loc,
        source_brand_name: txt(r.Brand), brand_id: id, document_no: txt(r['Invoice No']), document_date: day(r['Inv Date']),
        party_name: txt(r.Retailer), common_party_name: txt(r['Party (common name)']), item_code: txt(r.SKU), item_name: txt(r.Product),
        qty: num(r.Pcs), taxable_amount: r2(r.Taxable), gst_amount: r2(r.GST), amount_no_gst: r2(r['Amount used (no GST)']),
        po_ref: txt(r['PO Ref']), is_return: credit, in_sfa_scope: true, group_key: txt(r['Group Key']),
        match_basis: txt(r['Match Basis']), source_status: txt(r.Status), is_credit_note: credit
      });
    });
  }

  /* one row per bill */
  const recon = [];
  const noBrand = [];
  for (const loc of LOCS) {
    for (const r of table(`Recon_${loc}`)) {
      const key = txt(r['Group key']);
      if (!key) continue;
      const ids = Object.entries(groups.get(`${loc}|${key}`) || {}).sort((a, b) => b[1] - a[1]).map(([id]) => id);
      if (!ids.length) { noBrand.push(`${loc} ${key}`); continue; }
      const names = String(r['Party (Tally)  /  SFA name if different'] || '').split('  /  SFA: ');
      const onlySfa = r.Status === 'Only in SFA';
      recon.push({
        brand_id: ids[0], brand_ids: ids, location: loc, group_key: key, match_basis: txt(r['How matched']),
        tally_document_nos: list(r['Tally bill no.']), sfa_invoice_nos: list(r['SFA invoice no.']),
        tally_party_names: onlySfa ? [] : uniq([names[0]]), sfa_party_names: onlySfa ? uniq([names[0]]) : uniq([names[1] || (txt(r['SFA invoice no.']) ? names[0] : null)]),
        party_display: txt(r['Party (Tally)  /  SFA name if different']),
        tally_qty: num(r['Tally pcs']), sfa_qty: num(r['SFA pcs']),
        tally_amount: r2(r['Tally amount (no GST)']), sfa_amount: r2(r['SFA amount (no GST)']),
        difference_amount: r2(r['Difference (Tally - SFA)']), difference_qty: num(r['Tally pcs']) - num(r['SFA pcs']),
        status: r.Status, problem_type: r['Problem type'],
        tally_dates: uniq([day(r['Tally date'])]), sfa_dates: uniq([day(r['SFA date'])]), po_refs: list(r['PO no.']),
        what_happened: txt(r['What happened (in simple words)']), possible_same_bill: txt(r['Possible same bill (check this)']),
        action_required: txt(r['What to do']), owner: txt(r['Who fixes']),
        since_dec19: txt(r['Since 19 Dec'] ?? r['Since yesterday']), workbook_raw: {}
      });
    }
  }
  if (noBrand.length) throw new Error(`Could not find the brand for ${noBrand.length} bills (first: ${noBrand[0]}). Check the brand names in sfa_tally_brand_aliases.`);
  if (!recon.length) throw new Error('No bills found in the Recon tabs.');

  /* returns (one row per document + return type) */
  const ret = new Map();
  for (const r of table('Returns')) {
    const loc = txt(r.Location), doc = txt(r['Doc No']);
    if (!LOCS.includes(loc) || !doc) continue;
    const k = `${loc}|${doc}|${r['Return type']}`;
    const x = ret.get(k) || { location: loc, document_no: doc, document_date: day(r.Date), party_name: txt(r.Party), amount_no_gst: 0, return_type: txt(r['Return type']), po_ref: txt(r['PO / GR No']) };
    x.amount_no_gst = r2(x.amount_no_gst + num(r['Amount (no GST)']));
    ret.set(k, x);
  }

  /* headline numbers come straight from the Summary tab so the app always agrees with the report */
  const s = grid('Summary');
  const row = (label) => {
    const x = s.find((r) => String(r[0] || '').startsWith(label));
    if (!x) throw new Error(`Summary tab: row "${label}" not found.`);
    return x;
  };
  const pick = (i) => ({
    tallySales: num(row('Tally sales (BR')[i]), sfaSales: num(row('SFA sales')[i]),
    tallyNet: num(row('Tally NET')[i]), sfaNet: num(row('SFA NET')[i]), netGap: num(row('NET GAP (Tally')[i])
  });

  /* invoices that cannot be compared yet */
  const waiting = [];
  if (wb.Sheets['Waiting for Tally']) {
    let on = false;
    for (const r of grid('Waiting for Tally')) {
      if (r[0] === 'Location') { on = r[1] === 'SFA retailer'; continue; }
      if (on && LOCS.includes(r[0])) waiting.push({ location: r[0], party: r[1], invoice: r[2], po: r[3], date: day(r[4]), qty: num(r[5]), amount: r2(r[6]), why: r[7], brandIds: uniq(lines.filter((l) => l.document_no === r[2]).map((l) => l.brand_id)) });
    }
  }

  const dates = lines.map((l) => l.document_date).filter(Boolean).sort();
  return {
    lines, recon, returns: [...ret.values()],
    from: dates[0] || null, to: dates[dates.length - 1] || null,
    metadata: { asOf: txt(s[1]?.[0]), summary: { Okhla: pick(1), Gurgaon: pick(3) }, waiting }
  };
}
