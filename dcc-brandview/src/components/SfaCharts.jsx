import { useMemo } from 'react';
import { rs, rsShort, inr, fmtD, parseIso, iso } from '../lib/format.js';
import './sfaCharts.css';

/* Charts for the SFA vs Tally page only. Blue = Tally (higher), green = SFA (higher).
   Every figure is added up from the same bills the table below shows. */
const num = (v) => Number(v) || 0;
const sum = (rows, k) => rows.reduce((s, r) => s + num(r[k]), 0);
const signed = (v) => (v > 0 ? '+' : '') + rs(v);

/* bars that grow left (SFA higher) or right (Tally higher) from a centre line */
function Diverging({ items, onPick, active }) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.amt)));
  return (
    <ul className="sx-div">
      {items.map((i) => (
        <li key={i.key}>
          <button className={active === i.key ? 'on' : ''} onClick={() => onPick(i.key)} title={`${i.label}: ${signed(i.amt)} (${i.n} bills)`}>
            <span className="sx-name">{i.label}<small>{i.n} {i.n === 1 ? 'bill' : 'bills'}</small></span>
            <span className="sx-track">
              <i className={i.amt < 0 ? 'neg' : 'pos'} style={{ width: `${(Math.abs(i.amt) / max) * 50}%` }} />
            </span>
            <span className="sx-amt">{signed(i.amt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function group(rows, keyOf) {
  const m = new Map();
  for (const r of rows) {
    const key = keyOf(r);
    const g = m.get(key) || { key, label: key, n: 0, amt: 0 };
    g.n++; g.amt += num(r.difference_amount);
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => Math.abs(b.amt) - Math.abs(a.amt));
}

/* Tally amount sits on the Tally bill date, SFA amount on the SFA invoice date. Weekly if the range is long. */
function byDate(rows) {
  const days = new Map();
  const add = (d, k, v) => {
    if (!d) return;
    const x = days.get(d) || { tally: 0, sfa: 0 };
    x[k] += v; days.set(d, x);
  };
  for (const r of rows) {
    add(r.tally_dates?.[0], 'tally', num(r.tally_amount));
    add(r.sfa_dates?.[0], 'sfa', num(r.sfa_amount));
  }
  const weekly = days.size > 45;
  if (weekly) {
    const weeks = new Map();
    for (const [k, v] of days) {
      const d = parseIso(k);
      const mon = iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
      const w = weeks.get(mon) || { tally: 0, sfa: 0 };
      w.tally += v.tally; w.sfa += v.sfa; weeks.set(mon, w);
    }
    return { weekly, list: [...weeks].sort(([a], [b]) => a.localeCompare(b)) };
  }
  return { weekly, list: [...days].sort(([a], [b]) => a.localeCompare(b)) };
}

export default function SfaCharts({ rows, locations, totals, gap, type, onType, onParty }) {
  const matched = rows.filter((r) => r.problem_type === 'Matched').length;
  const share = rows.length ? (matched / rows.length) * 100 : 0;
  const billGap = sum(rows, 'difference_amount');
  const adjust = gap - billGap;
  const causes = useMemo(() => group(rows, (r) => r.problem_type), [rows]);
  const parties = useMemo(
    () => group(rows.filter((r) => r.problem_type !== 'Matched'), (r) => (r.party_display || 'No name').split('  /  SFA: ')[0]).slice(0, 8),
    [rows]
  );
  const trend = useMemo(() => byDate(rows), [rows]);

  const locMax = Math.max(1, ...locations.flatMap((l) => [totals[l].tally, totals[l].sfa]));
  const dayMax = Math.max(1, ...trend.list.flatMap(([, v]) => [v.tally, v.sfa]));
  const every = Math.ceil(trend.list.length / 10) || 1;
  const height = (v) => `${(Math.max(v, 0) / dayMax) * 100}%`;

  if (!rows.length) return null;

  return (
    <div className="sx">
      <section className="card sx-8">
        <div className="card-h">
          <div><h2>Where the gap comes from</h2><span className="sub">Tap a bar to filter the bills below</span></div>
          <div className="legend sx-legend"><span><i className="pos" />Tally higher</span><span><i className="neg" />SFA higher</span></div>
        </div>
        <Diverging items={causes} active={type} onPick={(k) => onType(k)} />
        <p className="sx-tie">
          Bill differences <b>{rs(billGap)}</b>
          {Math.abs(adjust) >= 1 && <> {adjust < 0 ? '−' : '+'} returns and credit notes <b>{rs(Math.abs(adjust))}</b></>}
          {' '}= gap <b>{rs(gap)}</b>
        </p>
      </section>

      <section className="card sx-4">
        <div className="card-h"><h2>Bills matched</h2></div>
        <div className="sx-donut">
          <svg viewBox="0 0 120 120" role="img" aria-label={`${matched} of ${rows.length} bills matched`}>
            <circle cx="60" cy="60" r="50" className="bg" />
            <circle cx="60" cy="60" r="50" className="fg" pathLength="100" strokeDasharray={`${share} 100`} transform="rotate(-90 60 60)" />
            <text x="60" y="66">{share.toFixed(1)}%</text>
          </svg>
          <dl>
            <div><dt>Matched</dt><dd>{inr(matched)}</dd></div>
            <div><dt>With a problem</dt><dd>{inr(rows.length - matched)}</dd></div>
            <div><dt>Total bills</dt><dd>{inr(rows.length)}</dd></div>
          </dl>
        </div>
      </section>

      <section className="card sx-4">
        <div className="card-h"><h2>Warehouse wise</h2></div>
        {locations.map((l) => (
          <div className="sx-loc" key={l}>
            <div className="sx-loc-h"><b>{l}</b><span className="sub">Gap {rs(totals[l].tally - totals[l].sfa)}</span></div>
            {[['Tally', totals[l].tally, 'pos'], ['SFA', totals[l].sfa, 'neg']].map(([n, v, c]) => (
              <div className="sx-row" key={n}>
                <span>{n}</span>
                <span className="sx-bar"><i className={c} style={{ width: `${(Math.max(v, 0) / locMax) * 100}%` }} /></span>
                <span title={rs(v)}>{rsShort(v)}</span>
              </div>
            ))}
          </div>
        ))}
      </section>

      <section className="card sx-8">
        <div className="card-h">
          <div><h2>{trend.weekly ? 'Week by week' : 'Day by day'}</h2><span className="sub">Bill totals before returns, highest {rsShort(dayMax)}</span></div>
          <div className="legend sx-legend"><span><i className="pos" />Tally</span><span><i className="neg" />SFA</span></div>
        </div>
        <div className="sx-cols">
          {trend.list.map(([d, v], i) => (
            <div className="sx-col" key={d} title={`${trend.weekly ? 'Week of ' : ''}${fmtD(d)}\nTally ${rs(v.tally)}\nSFA ${rs(v.sfa)}`}>
              <div><i className="pos" style={{ height: height(v.tally) }} /><i className="neg" style={{ height: height(v.sfa) }} /></div>
              <span>{i % every === 0 ? fmtD(d) : ''}</span>
            </div>
          ))}
        </div>
      </section>

      {parties.length > 0 && (
        <section className="card sx-12">
          <div className="card-h"><div><h2>Parties with the biggest difference</h2><span className="sub">Top {parties.length}, problem bills only. Tap to see their bills.</span></div></div>
          <Diverging items={parties} onPick={onParty} />
        </section>
      )}
    </div>
  );
}
