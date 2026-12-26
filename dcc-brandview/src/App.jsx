import { useEffect, useState, useCallback } from 'react';
import { supabase, configMissing, logActivity } from './supabase.js';
import { presetRange } from './lib/format.js';
import { TopBar, TabBar } from './components/Shell.jsx';
import { DccMark, Toast, Icon } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import Products from './pages/Products.jsx';
import Outlets from './pages/Outlets.jsx';
import Invoices from './pages/Invoices.jsx';
import SalesReport from './pages/SalesReport.jsx';
import Appointments from './pages/Appointments.jsx';
import Stock from './pages/Stock.jsx';
import Admin from './pages/Admin.jsx';
import SfaTally from './pages/SfaTally.jsx';
import { DownloadProgress } from './components/DownloadProgress.jsx';

const pageFromHash = () => (window.location.hash.replace(/^#\/?/, '') || 'overview').split('?')[0];

function Splash({ text }) {
  return (
    <div className="app" data-theme="light" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16, background: 'var(--bg)' }}>
      <div className="mark" style={{ animation: 'none', background: 'transparent', boxShadow: 'none', border: 0 }}><DccMark size={44} /></div>
      <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span className="spinner" />{text}</span>
    </div>
  );
}

function Notice({ title, text, onSignOut }) {
  return (
    <div className="app" data-theme="light" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'var(--bg)' }}>
      <div className="card state" style={{ maxWidth: 460 }}>
        <div className="ic err">{Icon.alert()}</div>
        <h3>{title}</h3>
        <p>{text}</p>
        {onSignOut && <button className="btn" onClick={onSignOut}>Sign out</button>}
      </div>
    </div>
  );
}

function SetPassword({ done }) {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  async function save(e) {
    e.preventDefault();
    if (pw.length < 8) { setMsg('Use at least 8 characters.'); return; }
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) setMsg(error.message); else done();
  }
  return (
    <div className="vl-solo">
      <form className="vl-form" onSubmit={save}>
        <div style={{ display: 'flex', justifyContent: 'center' }}><DccMark size={40} /></div>
        <h2>Set a new password</h2>
        <label htmlFor="np">New password
          <span className="vl-field">{Icon.lock()}<input id="np" type="password" autoComplete="new-password" required placeholder="At least 8 characters" value={pw} onChange={(e) => setPw(e.target.value)} /></span>
        </label>
        {msg && <div className="vl-msg" role="alert">{Icon.alert(14)}{msg}</div>}
        <button className="vl-btn" type="submit">Save password {Icon.arrow()}</button>
      </form>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);
  const [profile, setProfile] = useState(undefined);
  const [brands, setBrands] = useState([]);
  const [brandId, setBrandId] = useState(null);
  const [page, setPage] = useState(pageFromHash());
  const [stockVisit, setStockVisit] = useState(0);   // each click on Stock, Sales or PO replays its clip
  const [toast, setToast] = useState(null);
  const [invSearch, setInvSearch] = useState('');
  const theme = 'light';   // BrandView is white-only (dark theme removed Nov 2026)
  const [f, setF] = useState(() => { const [from, to] = presetRange('month'); return { preset: 'month', from, to, loc: null }; });

  const notify = useCallback((msg, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    if (configMissing) return;
    supabase.auth.getSession().then(({ data }) => { if (!data.session) localStorage.setItem('dcc_go_overview', '1'); setSession(data.session); });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') localStorage.setItem('dcc_go_overview', '1');
      if (event === 'SIGNED_IN' && s && localStorage.getItem('dcc_go_overview')) { localStorage.removeItem('dcc_go_overview'); window.location.hash = '/overview'; setPage('overview'); }
      setSession(s);
    });
    const onHash = () => setPage(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => { data.subscription.unsubscribe(); window.removeEventListener('hashchange', onHash); };
  }, []);

  useEffect(() => {
    if (!session) { setProfile(session === null ? null : undefined); return; }
    let live = true;
    (async () => {
      // Google sign-in: link this login to its profile if the admin added this email (no-op otherwise)
      await supabase.rpc('claim_profile');
      const { data: p, error } = await supabase.from('profiles').select('user_id, full_name, role, brand_id, active').eq('user_id', session.user.id).maybeSingle();
      if (!live) return;
      if (error || !p || !p.active) { setProfile(false); return; }
      const { data: b } = await supabase.from('brands').select('id, name, slug, color, active').order('name');
      if (!live) return;
      setBrands((b || []).filter((x) => x.active || p.role === 'admin'));
      setProfile({ ...p, email: session.user.email });
      logActivity('login', { email: session.user.email });
    })();
    return () => { live = false; };
  }, [session]);

  // which tab each person opens (shown in Admin → Activity)
  useEffect(() => { if (profile && profile.user_id) logActivity('view', { page }); }, [page, profile && profile.user_id]);

  const go = (p) => { if (p === 'stock' || p === 'report' || p === 'po') setStockVisit((v) => v + 1); window.location.hash = '/' + p; setPage(p); window.scrollTo({ top: 0 }); };
  const signOut = async () => { await supabase.auth.signOut(); setProfile(null); setBrands([]); setBrandId(null); };

  if (configMissing) return <Notice title="Not connected yet" text="Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in Vercel (Settings → Environment Variables) and redeploy." />;
  if (recovery && session) return <SetPassword done={() => { setRecovery(false); notify('Password updated'); }} />;
  if (session === undefined) return <Splash text="Loading…" />;
  if (!session) return <Login />;
  if (profile === undefined) return <Splash text="Loading your brand…" />;
  if (profile === false) return <Notice title="Access not set up" text={`You're signed in as ${session.user.email}, but this login isn't linked to a brand yet. Ask the DCC MIS team to enable it.`} onSignOut={signOut} />;
  if (!profile) return <Splash text="Signing out…" />;

  const isAdmin = profile.role === 'admin';
  const ctx = {
    ...f,
    brand: isAdmin ? brandId : null,
    myBrandId: isAdmin ? null : profile.brand_id,   // brand users: their own brand (2nd layer on top of RLS)
    brandName: isAdmin ? (brands.find((b) => b.id === brandId)?.name || 'All brands') : (brands[0]?.name || 'My brand'),
    isAdmin, setF, notify, go, brands,
    userName: profile.full_name || '',
    invSearch, setInvSearch,
    openInvoices: (party) => { setInvSearch(party); go('invoices'); },
    viewAs: (id) => { setBrandId(id); go('overview'); }
  };
  const view = (page === 'admin' || page === 'sfa') && isAdmin ? page : (['overview', 'products', 'outlets', 'invoices', 'report', 'po', 'stock'].includes(page) ? page : 'overview');

  return (
    <div className="app" data-theme={theme}>
      <TopBar page={view} go={go} profile={profile} brands={brands} brandId={brandId} setBrandId={setBrandId} onSignOut={signOut} />
      {view === 'overview' && <Overview ctx={ctx} />}
      {view === 'products' && <Products ctx={ctx} />}
      {view === 'outlets' && <Outlets ctx={ctx} />}
      {view === 'invoices' && <Invoices ctx={ctx} />}
      {view === 'report' && <SalesReport ctx={ctx} visit={stockVisit} />}
      {view === 'po' && <Appointments ctx={ctx} visit={stockVisit} />}
      {view === 'stock' && <Stock ctx={ctx} visit={stockVisit} />}
      {view === 'admin' && <Admin ctx={ctx} />}
      {view === 'sfa' && <SfaTally ctx={ctx} />}
      <TabBar page={view} go={go} isAdmin={isAdmin} />
      <Toast toast={toast} />
      <DownloadProgress />
    </div>
  );
}
