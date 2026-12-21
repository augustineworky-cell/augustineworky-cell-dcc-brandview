import xmasGlass from '../assets/xmas-glass.webp';
import { useEffect, useRef, useState } from 'react';
import { supabase, configMissing } from '../supabase.js';
import { DccMark, Icon } from '../components/ui.jsx';

/* White sign-in page with a looping brand film on the left (v2, Nov 2026).
 * Add more brands to FILMS (clip in public/brand/, poster = first good frame). The page rotates through them;
 * ?brand=<key> in the link pins one brand (e.g. ?brand=baskin-robbins for a brand's own login link). */
const CLASSIC_FILMS = [
  { key: 'baskin-robbins', brand: 'Baskin Robbins', dot: '#d63a7a', src: '/brand/baskin-robbins.mp4', poster: '/brand/baskin-robbins.jpg',
    line: 'Every scoop you sell through DCC, in one place.' }
];

/* ---- Dr Doom login (Dec 2026). Set DOOM_LOGIN = false to bring the classic page back instantly. ----
 * src = portrait clip (phones, 9:16), wide = landscape clip (desktop, 16:9). Both optional but at least one needed.
 * To add a brand: drop its clips in public/brand/ and uncomment/add its line below. */
const DOOM_LOGIN = false;
const DOOM_FILMS = [
  { key: 'doom', brand: 'DCC', dot: '#d4af37', src: '/brand/doom-login.mp4', poster: '/brand/doom-login-poster.jpg',
    line: 'Welcome home. Every brand, ruled from one throne.' },
  // { key: 'baskin-robbins', brand: 'Baskin Robbins', dot: '#d63a7a', wide: '/brand/doom-baskin-robbins-wide.mp4', wideposter: '/brand/doom-baskin-robbins-wide.jpg', src: '/brand/doom-baskin-robbins.mp4', poster: '/brand/doom-baskin-robbins.jpg', line: 'Every scoop you sell, ruled from one place.' },
  // { key: 'london-dairy', brand: 'London Dairy', dot: '#c9a24a', wide: '/brand/doom-london-dairy-wide.mp4', wideposter: '/brand/doom-london-dairy-wide.jpg', src: '/brand/doom-london-dairy.mp4', poster: '/brand/doom-london-dairy.jpg', line: 'Every tub, every outlet, under one crown.' },
  // { key: 'pluckk', brand: 'Pluckk', dot: '#5fbf6a', wide: '/brand/doom-pluckk-wide.mp4', wideposter: '/brand/doom-pluckk-wide.jpg', src: '/brand/doom-pluckk.mp4', poster: '/brand/doom-pluckk.jpg', line: 'Fresh from the field, tracked to the last crate.' },
];

/* ---- Christmas login. Set CHRISTMAS_LOGIN = false after the season to get the previous page back. ---- */
const CHRISTMAS_LOGIN = true;
const CHRISTMAS_FILMS = [
  { key: 'christmas', brand: 'DCC', dot: '#c8102e', src: '/brand/christmas-login.mp4', poster: '/brand/christmas-login.jpg',
    line: 'Merry Christmas. Every brand, in one place.' }
];
const FILMS = CHRISTMAS_LOGIN ? CHRISTMAS_FILMS : DOOM_LOGIN ? DOOM_FILMS : CLASSIC_FILMS;
/* water droplets thrown out when the Login button is pressed: [dx, dy, size, delay(s)] */
const DROPS = [[-130,-40,16,0],[-95,-100,12,.04],[-40,-130,18,.02],[30,-125,13,.06],[95,-95,17,.01],[130,-35,12,.05],[110,55,14,.03],[50,100,10,.07],[-60,95,15,.02],[-120,45,11,.05]];
const isSplitScreen = () => { try { return window.matchMedia('(min-aspect-ratio: 1/1) and (min-width: 1100px)').matches; } catch { return false; } };
const isWide = () => { try { return window.matchMedia('(min-aspect-ratio: 1/1)').matches; } catch { return true; } };

function pickStart() {
  try { const q = new URLSearchParams(window.location.search).get('brand'); const i = FILMS.findIndex((f) => f.key === q); return i < 0 ? 0 : i; } catch { return 0; }
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState('login');
  const [shake, setShake] = useState(0);
  const [idx, setIdx] = useState(pickStart);
  const [playing, setPlaying] = useState(false);
  const vid = useRef(null);
  const film = FILMS[idx];
  const [wide, setWide] = useState(isWide);
  const [wideScreen, setWideScreen] = useState(isSplitScreen);
  const [failed, setFailed] = useState(false);

  /* Christmas tub: idle (floating button) -> forming (water animation) -> open (form) -> closing -> idle */
  const [phase, setPhase] = useState(CHRISTMAS_LOGIN ? 'idle' : 'open');
  const [shaking, setShaking] = useState(false);
  const emailRef = useRef(null);
  const tm = useRef([]);
  const later = (fn, ms) => { tm.current.push(setTimeout(fn, ms)); };
  useEffect(() => () => tm.current.forEach(clearTimeout), []);
  function openTub() {
    if (phase !== 'idle') return;
    let reduce = false; try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* ignore */ }
    if (reduce) { setPhase('open'); return; }
    setPhase('open');
  }
  function closeTub() { if (phase !== 'open') return; setPhase('closing'); later(() => setPhase('idle'), 520); }
  useEffect(() => {
    if (phase !== 'open') return undefined;
    let fine = true; try { fine = window.matchMedia('(pointer: fine)').matches; } catch { /* ignore */ }
    const t = setTimeout(() => { if (fine && emailRef.current) emailRef.current.focus({ preventScroll: true }); }, 60);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (!CHRISTMAS_LOGIN) return undefined;
    const k = (e) => { if (e.key === 'Escape') closeTub(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [phase]);
  useEffect(() => { if (!shake) return undefined; setShaking(true); const t = setTimeout(() => setShaking(false), 450); return () => clearTimeout(t); }, [shake]);
  useEffect(() => { const on = () => { setWide(isWide()); setWideScreen(isSplitScreen()); }; window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const useWide = wide && !!film.wide && !failed;
  const vsrc = useWide ? film.wide : (film.src || film.wide);
  const vposter = useWide ? (film.wideposter || film.poster) : (film.poster || film.wideposter);

  /* desktop + portrait-only film: show it uncropped at full height, blurred copy fills the sides (see .split in styles.css) */
  const split = DOOM_LOGIN && wideScreen && !film.wide;

  /* one film plays twice, then the next brand (only when there is more than one and no ?brand= pin) */
  useEffect(() => {
    const v = vid.current; if (!v) return;
    setPlaying(false);
    let loops = 0;
    const pinned = new URLSearchParams(window.location.search).has('brand');
    const onEnd = () => { loops += 1; if (FILMS.length > 1 && !pinned && loops >= 2) setIdx((i) => (i + 1) % FILMS.length); else { v.currentTime = 0; v.play().catch(() => {}); } };
    v.addEventListener('ended', onEnd);
    v.play().catch(() => {});
    return () => v.removeEventListener('ended', onEnd);
  }, [idx, vsrc]);

  async function google() {
    if (configMissing) { setErr('App is not connected to Supabase yet (missing environment variables).'); return; }
    setErr(''); setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (error) { setBusy(false); setErr(error.message); }
  }

  async function submit(e) {
    e.preventDefault();
    if (configMissing) { setErr('App is not connected to Supabase yet (missing environment variables).'); return; }
    setErr(''); setBusy(true);
    if (mode === 'reset') {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
      setBusy(false);
      if (error) setErr(error.message); else setErr('ok:Password reset link sent. Check your email.');
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw });
    setBusy(false);
    if (error) {
      setErr(/invalid login credentials/i.test(error.message) ? 'Wrong email or password.' : error.message);
      setShake((n) => n + 1);
    }
  }

  const ok = err.startsWith('ok:');
  return (
    <div className={'vlogin' + (CHRISTMAS_LOGIN ? ' xmas' : DOOM_LOGIN ? ' doom' : '') + (split ? ' split' : '')}>
      <div className="vl-bg" aria-hidden="true">
        {split && <video className="vl-blur" key={'b' + film.key + vsrc} src={vsrc} poster={vposter} autoPlay muted loop playsInline preload="auto" />}
        <div className="vl-stage">
          <img className={'vl-poster' + (playing ? ' gone' : '')} src={vposter} alt="" />
          <video key={film.key + vsrc} ref={vid} src={vsrc} poster={vposter} autoPlay muted playsInline preload="auto"
            onPlaying={() => setPlaying(true)} onError={() => { if (useWide) setFailed(true); }} />
        </div>
        <div className="vl-shade" />
      </div>

      <header className="vl-top">
        <div className="vl-logo"><DccMark size={34} /><span className="w">DCC</span><span className="p">BrandView</span></div>
        <div className="vl-tag"><i style={{ background: film.dot }} />{film.brand} · Okhla &amp; Gurgaon</div>
      </header>

      <main className="vl-center">
        <div key={CHRISTMAS_LOGIN ? 'tub' : shake}
          className={'vl-formwrap' + (CHRISTMAS_LOGIN ? ' tub' + (phase !== 'idle' && phase !== 'closing' ? ' shown' : '') : '') + ((CHRISTMAS_LOGIN ? shaking : shake) ? ' shake' : '')}
          data-phase={CHRISTMAS_LOGIN ? phase : undefined}>
          {CHRISTMAS_LOGIN && (
            <>
              <svg className="vl-defs" aria-hidden="true" focusable="false">
                <defs>
                  <clipPath id="vlTubClip" clipPathUnits="objectBoundingBox"><path d="M0.045,0.03 H0.955 L0.83,0.93 Q0.5,0.96 0.17,0.93 Z" /></clipPath>
                  <filter id="vlGoo" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="b" />
                    <feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" />
                  </filter>
                </defs>
              </svg>
              <div className="vl-water" aria-hidden="true"><i className="lvl" /></div>
              <svg className="vl-tubline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <defs><linearGradient id="vlStroke" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset=".35" stopColor="#fff" stopOpacity=".2" />
                  <stop offset=".7" stopColor="#fff" stopOpacity=".12" /><stop offset="1" stopColor="#fff" stopOpacity=".65" />
                </linearGradient></defs>
                <path d="M1,0 H99 L93.3,95 Q93,100 87,100 H13 Q7,100 6.7,95 Z" fill="none" stroke="url(#vlStroke)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              </svg>
              <div className="vl-frost" aria-hidden="true" />
              <img className="vl-glassimg" src={xmasGlass} alt="" aria-hidden="true" />
              <div className="vl-rim" aria-hidden="true" />
              <button type="button" className="vl-x" aria-label="Close login" onClick={closeTub}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 2l8 8M10 2l-8 8" /></svg>
              </button>
              <div className="vl-splash" aria-hidden="true">
                <i className="core" />
                {DROPS.map(([dx, dy, sz, d], n) => <i key={n} className="dr" style={{ '--dx': dx + 'px', '--dy': dy + 'px', '--sz': sz + 'px', '--d': d + 's' }} />)}
                <b className="rip r1" /><b className="rip r2" /><b className="rip r3" />
              </div>
              <button type="button" className="vl-fab" onClick={openTub} aria-label="Open login">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3s6 6.2 6 10.5A6 6 0 0 1 6 13.5C6 9.2 12 3 12 3z" /></svg>
                Login
              </button>
            </>
          )}
          <form className={'vl-form' + (CHRISTMAS_LOGIN ? ' tubform' : '')} onSubmit={submit}>
            {CHRISTMAS_LOGIN && <div className="vl-eyebrow"><i />Season&apos;s greetings<i /></div>}
            <h2>{mode === 'reset' ? 'Reset password' : 'Welcome back'}</h2>
            <p className="vl-sub">{mode === 'reset' ? "We'll email you a reset link." : 'Sign in with the login shared by DCC MIS.'}</p>

            {mode === 'login' && (
              <>
                <button type="button" className="vl-btn" disabled={busy} onClick={google}
                  style={{ background: '#fff', color: '#1f2937', border: '1px solid #d1d5db', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.5-4.1 7-10.2 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.100 0 24s.9 7.600 2.600 10.800l7.900-6.100z"/><path fill="#34A853" d="M24 48c6.500 0 12-2.100 16-5.800l-7.600-5.900c-2.100 1.400-4.900 2.300-8.400 2.300-6.300 0-11.600-4.100-13.500-9.800l-7.900 6.100C6.500 42.600 14.600 48 24 48z"/></svg>
                  Sign in with Google
                </button>
                <p className="vl-sub">or use email</p>
              </>
            )}

            <label htmlFor="em">Work email
              <span className={'vl-field' + (err && !ok ? ' bad' : '')}>
                {Icon.mail()}
                <input id="em" ref={emailRef} type="email" autoComplete="username" required placeholder="name@yourbrand.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              </span>
            </label>
            {mode === 'login' && (
              <label htmlFor="pw">
                <span className="vl-row"><span>Password</span><a href="#" onClick={(e) => { e.preventDefault(); setMode('reset'); setErr(''); }}>Forgot password?</a></span>
                <span className={'vl-field' + (err && !ok ? ' bad' : '')}>
                  {Icon.lock()}
                  <input id="pw" type={show ? 'text' : 'password'} autoComplete="current-password" required placeholder="Enter your password" value={pw} onChange={(e) => setPw(e.target.value)} />
                  <button type="button" className="vl-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{Icon.eye()}</button>
                </span>
              </label>
            )}
            {err && <div className={'vl-msg' + (ok ? ' ok' : '')} role="alert">{ok ? Icon.check(14) : Icon.alert(14)}{ok ? err.slice(3) : err}</div>}

            <button className="vl-btn" type="submit" disabled={busy}>
              {busy ? <span className="spinner" /> : null}
              {mode === 'reset' ? 'Send reset link' : 'Sign in'}
              {!busy && Icon.arrow()}
            </button>
            {mode === 'reset' && <a href="#" className="vl-back" onClick={(e) => { e.preventDefault(); setMode('login'); setErr(''); }}>Back to sign in</a>}
            <div className="vl-note">{Icon.shield()} You only ever see your own brand's data</div>
          </form>
        </div>
      </main>

      <footer className="vl-foot">
        <h1 key={film.key}>{film.line}</h1>
        <span>DCC Supply Chain &amp; Distribution LLP · New brand partner? <a href="mailto:info@dccorp.in">Request access</a></span>
      </footer>
    </div>
  );
}
