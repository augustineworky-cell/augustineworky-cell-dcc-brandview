/*
 * Stock Excel - SAME layout as "Stock_Summary_with_Shelf_Life.xlsx":
 *  tab "Summary": per-warehouse totals + check, then SHELF LIFE SUMMARY BY WAREHOUSE
 *  tab "Stock"  : Report From | Report To | Warehouse | Item Code | Item Name | Item Group / Brand |
 *                 Opening | Inwards | Outwards | Closing | Check | MFD | EXPIRY | REMAINING SHELF LIFE | Shelf Life Status
 * MFD / EXPIRY come from the item_shelf_life table (shelf = { ITEMCODE: {mfd, expiry} }).
 * One brand in the file: Summary is one block (as before). More than one brand: one block per brand + a grand total.
 * exceljs is loaded only when someone clicks Download.
 */
const toDate = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
};
const num = (v) => Number(v) || 0;
const DAY = 86400000;

export async function downloadStockXlsx(filename, rows, brandName, brandOf, shelf = {}) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'DCC BrandView';
  const F = (o = {}) => ({ name: 'Calibri', size: 11, ...o });
  const BLUE = 'FF1F4E78';
  const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const list = [...rows].sort((a, b) => String(b.location).localeCompare(String(a.location)) || String(a.item_code).localeCompare(String(b.item_code)));
  const N = list.length, last = N + 1;
  const today = new Date(); const t0 = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const asOn = list.map((r) => r.as_on).filter(Boolean).sort().pop();
  const from = list.map((r) => r.period_from).filter(Boolean).sort()[0];
  const KNOWN = ['Okhla', 'Gurgaon'];
  const locs = [...KNOWN.filter((l) => list.some((r) => r.location === l)), ...[...new Set(list.map((r) => r.location))].filter((l) => l && !KNOWN.includes(l)).sort()];
  const brandNames = [...new Set(list.map((r) => brandOf(r.brand_id)))].sort((a, b) => String(a).localeCompare(String(b)));
  const multi = brandNames.length > 1;
  const asOnMin = list.map((r) => r.as_on).filter(Boolean).sort()[0];
  const crit = (v) => '"=' + String(v).replace(/([~*?])/g, '~$1').replace(/"/g, '""') + '"';   // exact-match criteria text
  const bc = (name) => (name == null ? '' : `,${'Stock!$F$2:$F$' + last},${crit(name)}`);

  /* per-row shelf life (cached results; Excel recalculates with TODAY() on open) */
  const sl = list.map((r) => {
    const s = shelf[String(r.item_code || '').trim().toUpperCase()] || {};
    const m = toDate(s.mfd), e = toDate(s.expiry);
    const pct = m && e && e > m ? 1 - (t0 - m) / (e - m) : null;
    const status = pct === null ? 'No Data' : pct <= 0 ? 'Expired' : pct < 0.25 ? 'Critical (<25%)' : pct < 0.5 ? 'Watch (25%-50%)' : 'Healthy (>=50%)';
    return { m, e, pct, status };
  });

  /* ---------------- Summary ---------------- */
  const ws = wb.addWorksheet('Summary');
  [26, 18, 22, 20, 22, 15, 26, 22].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.getCell('A1').value = `STOCK SUMMARY - ${String(brandName).toUpperCase()}`; ws.getCell('A1').font = F({ size: 14, bold: true });
  ws.getCell('A2').value = 'Stock as on'; ws.getCell('B2').value = toDate(asOn);
  ws.getCell('A3').value = 'Period from'; ws.getCell('B3').value = toDate(from);
  ['B2', 'B3'].forEach((a) => { ws.getCell(a).numFmt = 'dd-mmm-yy'; ws.getCell(a).font = F(); ws.getCell(a).alignment = { horizontal: 'left' }; });
  ['A2', 'A3'].forEach((a) => { ws.getCell(a).font = F({ bold: true }); });
  if (asOnMin && asOnMin !== asOn) { ws.getCell('C2').value = 'Latest date shown - brands are on different dates, see each brand block'; ws.getCell('C2').font = F({ italic: true, color: { argb: 'FF595959' } }); }
  const head = ['Warehouse', 'Items (SKUs)', 'Opening', 'Inwards (Received)', 'Outwards (Dispatched)', 'Closing', 'Items with negative closing', 'Check (should be 0)'];
  const putHead = (row) => {
    head.forEach((h, i) => { const c = ws.getCell(row, i + 1); c.value = h; c.font = F({ bold: true, color: { argb: 'FFFFFFFF' } }); c.fill = fill(BLUE); c.alignment = { wrapText: true, vertical: 'middle', horizontal: i ? 'center' : 'left' }; });
    ws.getRow(row).height = 30;
  };
  const R = (col) => `Stock!$${col}$2:$${col}$${last}`;
  /* one warehouse row per location starting at row r0; name = brand (null = whole file) */
  const putWh = (r0, name) => {
    locs.forEach((l, i) => {
      const r = r0 + i, rs = list.filter((x) => x.location === l && (name == null || brandOf(x.brand_id) === name));
      const sum = (k) => rs.reduce((a, x) => a + num(x[k]), 0);
      ws.getCell(r, 1).value = l;
      ws.getCell(r, 2).value = { formula: `COUNTIFS(${R('C')},A${r}${bc(name)})`, result: rs.length };
      [['C', 'G', 'opening'], ['D', 'H', 'inwards'], ['E', 'I', 'outwards'], ['F', 'J', 'closing']].forEach(([out, src, k]) => {
        ws.getCell(`${out}${r}`).value = { formula: `SUMIFS(${R(src)},${R('C')},$A${r}${bc(name)})`, result: sum(k) };
      });
      ws.getCell(r, 7).value = { formula: `COUNTIFS(${R('C')},A${r},${R('J')},"<0"${bc(name)})`, result: rs.filter((x) => num(x.closing) < 0).length };
      ws.getCell(r, 8).value = { formula: `C${r}+D${r}-E${r}-F${r}`, result: sum('opening') + sum('inwards') - sum('outwards') - sum('closing') };
      for (let c = 1; c <= 8; c++) ws.getCell(r, c).font = F();
    });
  };
  const totLabel = locs.length > 1 ? 'Total - both warehouses' : 'Total';
  let tr;
  if (!multi) {
    putHead(5);
    putWh(6, null);
    tr = 6 + locs.length;
    ws.getCell(tr, 1).value = totLabel;
    for (let c = 2; c <= 8; c++) {
      const L = String.fromCharCode(64 + c); let result = 0;
      for (let r = 6; r < tr; r++) { const v = ws.getCell(r, c).value; result += (v && v.result) || 0; }
      ws.getCell(tr, c).value = { formula: `SUM(${L}6:${L}${tr - 1})`, result };
    }
  } else {
    /* one block per brand: brand title row, header, one row per warehouse */
    const spans = [];
    let r = 5;
    brandNames.forEach((name) => {
      const mine = list.filter((x) => brandOf(x.brand_id) === name);
      const d = mine.map((x) => x.as_on).filter(Boolean).sort().pop();
      for (let c = 1; c <= 8; c++) { const cell = ws.getCell(r, c); cell.fill = fill('FFD9E1F2'); cell.font = F({ bold: true, color: { argb: BLUE } }); }
      ws.getCell(r, 1).value = String(name).toUpperCase();
      ws.getCell(r, 2).value = 'Stock as on'; ws.getCell(r, 3).value = toDate(d); ws.getCell(r, 3).numFmt = 'dd-mmm-yy'; ws.getCell(r, 3).alignment = { horizontal: 'left' };
      putHead(r + 1);
      putWh(r + 2, name);
      spans.push([r + 2, r + 1 + locs.length]);
      r += locs.length + 3;
    });
    ws.getCell(r, 1).value = 'GRAND TOTAL - ALL BRANDS'; ws.getCell(r, 1).font = F({ size: 12, bold: true, color: { argb: BLUE } });
    putHead(r + 1);
    tr = r + 2;
    ws.getCell(tr, 1).value = locs.length > 1 ? 'Total - all brands, both warehouses' : 'Total - all brands';
    for (let c = 2; c <= 8; c++) {
      const L = String.fromCharCode(64 + c); let result = 0;
      spans.forEach(([a, z]) => { for (let q = a; q <= z; q++) { const v = ws.getCell(q, c).value; result += (v && v.result) || 0; } });
      ws.getCell(tr, c).value = { formula: `SUM(${spans.map(([a, z]) => `${L}${a}:${L}${z}`).join(',')})`, result };
    }
  }
  for (let c = 1; c <= 8; c++) { ws.getCell(tr, c).font = F({ bold: true }); ws.getCell(tr, c).border = { top: { style: 'thin' } }; }
  ws.getCell(tr + 2, 1).value = 'Closing = Opening + Inwards - Outwards. Negative closing (red in Stock tab) is as Tally shows it - correct it in Tally. Quantities in pieces.';
  ws.getCell(tr + 2, 1).font = F({ italic: true, color: { argb: 'FF595959' } });

  /* shelf life summary */
  const s0 = tr + 4;
  ws.getCell(s0, 1).value = 'SHELF LIFE SUMMARY BY WAREHOUSE'; ws.getCell(s0, 1).font = F({ size: 12, bold: true, color: { argb: BLUE } });
  ['Warehouse', 'Total SKUs', 'SKUs with MFD/Expiry', 'SKUs Missing Data', 'Expired (<=0%)', 'Active (>0%)', 'Active % of Tracked'].forEach((h, i) => {
    const c = ws.getCell(s0 + 1, i + 1); c.value = h; c.font = F({ bold: true, color: { argb: 'FFFFFFFF' } }); c.fill = fill(BLUE); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  ws.getRow(s0 + 1).height = 26;
  const idx = (l) => list.map((x, i) => (x.location === l ? i : -1)).filter((i) => i >= 0);
  const sr = (i) => s0 + 2 + i;
  locs.forEach((l, i) => {
    const r = sr(i), ids = idx(l);
    const tracked = ids.filter((k) => sl[k].m).length, exp = ids.filter((k) => sl[k].status === 'Expired').length;
    ws.getCell(r, 1).value = l;
    ws.getCell(r, 2).value = { formula: `COUNTIFS(${R('C')},A${r})`, result: ids.length };
    ws.getCell(r, 3).value = { formula: `COUNTIFS(${R('C')},A${r},${R('L')},">0")`, result: tracked };
    ws.getCell(r, 4).value = { formula: `B${r}-C${r}`, result: ids.length - tracked };
    ws.getCell(r, 5).value = { formula: `COUNTIFS(${R('C')},A${r},${R('O')},"Expired")`, result: exp };
    ws.getCell(r, 6).value = { formula: `C${r}-E${r}`, result: tracked - exp };
    ws.getCell(r, 7).value = { formula: `IF(C${r}>0,F${r}/C${r},0)`, result: tracked ? (tracked - exp) / tracked : 0 };
  });
  const st2 = sr(locs.length);
  ws.getCell(st2, 1).value = totLabel;
  for (let c = 2; c <= 6; c++) { const L = String.fromCharCode(64 + c); let result = 0; locs.forEach((_, i) => { result += ws.getCell(sr(i), c).value.result; }); ws.getCell(st2, c).value = { formula: `SUM(${L}${sr(0)}:${L}${st2 - 1})`, result }; }
  { const t = ws.getCell(st2, 3).value.result, a = ws.getCell(st2, 6).value.result; ws.getCell(st2, 7).value = { formula: `IF(C${st2}>0,F${st2}/C${st2},0)`, result: t ? a / t : 0 }; }
  for (let r = sr(0); r <= st2; r++) for (let c = 1; c <= 7; c++) {
    const cell = ws.getCell(r, c); const tot = r === st2;
    cell.font = F({ bold: tot }); cell.alignment = { horizontal: c === 1 ? 'left' : 'center' };
    if (c === 7) cell.numFmt = '0.0%'; if (tot) cell.fill = fill('FFD9E1F2');
  }
  const nt = st2 + 2;
  ws.getCell(nt, 1).value = 'Notes:'; ws.getCell(nt, 1).font = F({ size: 10, bold: true, color: { argb: BLUE } });
  ['1. MFD & EXPIRY are matched by Item Code (same dates apply to both warehouses). Items with no dates show "No Data".',
    '2. Remaining Shelf Life formula: 1 - (TODAY() - MFD) / (EXPIRY - MFD). Updates dynamically when opened.'].forEach((t, i) => {
    const c = ws.getCell(nt + 1 + i, 1); c.value = t; c.font = F({ size: 10, color: { argb: 'FF595959' } });
  });

  /* ---------------- Stock ---------------- */
  const st = wb.addWorksheet('Stock', { views: [{ state: 'frozen', ySplit: 1 }] });
  const H = ['Report From', 'Report To (As On)', 'Warehouse', 'Item Code', 'Item Name', 'Item Group / Brand', 'Opening', 'Inwards', 'Outwards', 'Closing', 'Check', 'MFD', 'EXPIRY', 'REMAINING SHELF LIFE', 'Shelf Life Status'];
  [12, 16, 11, 10, 58, 14, 10, 10, 10, 10, 8, 13, 13, 22, 18].forEach((w, i) => { st.getColumn(i + 1).width = w; });
  const hr = st.addRow(H);
  hr.eachCell((c) => { c.font = F({ bold: true, color: { argb: 'FFFFFFFF' } }); c.fill = fill(BLUE); c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }; });
  hr.height = 28;
  list.forEach((r, i) => {
    const n = i + 2, s = sl[i];
    const row = st.addRow([toDate(r.period_from), toDate(r.as_on), r.location, r.item_code, r.item_name, brandOf(r.brand_id), num(r.opening), num(r.inwards), num(r.outwards), num(r.closing), null, s.m, s.e, null, null]);
    row.getCell(11).value = { formula: `G${n}+H${n}-I${n}-J${n}`, result: num(r.opening) + num(r.inwards) - num(r.outwards) - num(r.closing) };
    row.getCell(14).value = { formula: `IF(AND(ISNUMBER(L${n}),ISNUMBER(M${n})),1-(TODAY()-L${n})/(M${n}-L${n}),"")`, result: s.pct === null ? '' : s.pct };
    row.getCell(15).value = { formula: `IF(N${n}="","No Data",IF(N${n}<=0,"Expired",IF(N${n}<0.25,"Critical (<25%)",IF(N${n}<0.5,"Watch (25%-50%)","Healthy (>=50%)"))))`, result: s.status };
    row.eachCell({ includeEmpty: true }, (c, k) => {
      c.font = F(); if (k <= 2 || k === 12 || k === 13) c.numFmt = 'dd-mmm-yy';
      if (k >= 12) { c.fill = fill('FFF7F9FC'); c.alignment = { horizontal: 'center' }; }
    });
    row.getCell(14).numFmt = '0.00%';
    if (num(r.closing) < 0) row.getCell(10).font = F({ color: { argb: 'FFC00000' } });
  });
  st.autoFilter = { from: 'A1', to: `O${last}` };
  const cf = (ref, rules) => st.addConditionalFormatting({ ref, rules });
  const sty = (fg, bg) => ({ font: { color: { argb: fg } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: bg } } });
  const RED = ['FF9C0006', 'FFFFC7CE'], YEL = ['FF9C6500', 'FFFFEB9C'], GRN = ['FF006100', 'FFC6EFCE'];
  cf(`N2:N${last}`, [
    { type: 'cellIs', operator: 'lessThanOrEqual', formulae: ['0'], priority: 1, style: sty(...RED) },
    { type: 'cellIs', operator: 'between', formulae: ['0.000001', '0.499999'], priority: 2, style: sty(...YEL) },
    { type: 'cellIs', operator: 'greaterThanOrEqual', formulae: ['0.5'], priority: 3, style: sty(...GRN) }]);
  cf(`O2:O${last}`, [
    { type: 'cellIs', operator: 'equal', formulae: ['"Expired"'], priority: 4, style: sty(...RED) },
    { type: 'cellIs', operator: 'equal', formulae: ['"Critical (<25%)"'], priority: 5, style: sty(...YEL) },
    { type: 'cellIs', operator: 'equal', formulae: ['"Watch (25%-50%)"'], priority: 6, style: sty(...YEL) },
    { type: 'cellIs', operator: 'equal', formulae: ['"Healthy (>=50%)"'], priority: 7, style: sty(...GRN) }]);

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
