import { useEffect, useRef } from 'react';

/* Water for the login ice-cream tub (v2: realistic pass).
 *
 *  - Water: spring-mesh surface (+ slosh and meniscus climbing the glass), depth tint, wall darkening, moving caustics,
 *    a thin "surface band" seen through the glass, foam that sits on the surface and fades.
 *  - Pour: a tapering ribbon with rim light, flowing streaks, an entry cavity, entrained bubbles and a splash crown.
 *  - Ice: real 3D cubes (rotated + projected) with rounded edges, bevel, frosty core, cracks and trapped air.
 *    They tumble, hit the water, sink, then bob up and settle with ~8% showing above the waterline. Underwater the
 *    ice is drawn almost clear (ice and water have nearly the same refractive index) with a small offset at the waterline.
 *  - Bubbles: rise at a speed that depends on their size, wobble, and pop into foam at the surface.
 *  - Drops: teardrop-stretched, with a tiny highlight, and ripple the surface where they land.
 *
 * Timeline (seconds): pour .2-1.3, ice .22-1.0, drain 1.45-2.25, fade 1.9-2.25. Keep in step with openTub() in Login.jsx
 * (END must stay below the 2350ms timeout there) and with the reveal delays in styles.css. */
const PAD = 90;                 // canvas overhang around the tub, so spray can leave the glass
const N = 84;                   // surface springs
const END = 2.3;
const G = 1900;                 // px/s^2 (slightly slow-motion on purpose: it reads as a luxury pour)
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (v) => { const x = clamp(v); return x * x * (3 - 2 * x); };
const rnd = (a, b) => a + Math.random() * (b - a);
const sgn = () => (Math.random() < .5 ? -1 : 1);

function tubPath(c, w, h) {     // same outline as #vlTubClip
  c.beginPath(); c.moveTo(.01 * w, 0); c.lineTo(.99 * w, 0); c.lineTo(.933 * w, .95 * h);
  c.quadraticCurveTo(.93 * w, h, .87 * w, h); c.lineTo(.13 * w, h);
  c.quadraticCurveTo(.07 * w, h, .067 * w, .95 * h); c.closePath();
}

/* ---------- ice cube geometry ---------- */
const V = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const F = [
  { i: [4, 5, 6, 7], n: [0, 0, 1] }, { i: [0, 3, 2, 1], n: [0, 0, -1] }, { i: [1, 2, 6, 5], n: [1, 0, 0] },
  { i: [0, 4, 7, 3], n: [-1, 0, 0] }, { i: [0, 1, 5, 4], n: [0, -1, 0] }, { i: [3, 7, 6, 2], n: [0, 1, 0] },
];
const LIGHT = (() => { const l = [-.42, -.72, .55], m = Math.hypot(...l); return l.map((x) => x / m); })();

const rotM = (ax, ay, az) => {   // Rz * Ry * Rx
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
};
const mul = (R, x, y, z) => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];

function roundPoly(c, p, r) {    // polygon with softened corners (melted-edge ice)
  const n = p.length; c.beginPath();
  for (let i = 0; i < n; i += 1) {
    const a = p[(i + n - 1) % n], b = p[i], d = p[(i + 1) % n];
    const la = Math.hypot(a.x - b.x, a.y - b.y) || 1, ld = Math.hypot(d.x - b.x, d.y - b.y) || 1;
    const ka = Math.min(.5, r / la), kd = Math.min(.5, r / ld);
    const sx = b.x + (a.x - b.x) * ka, sy = b.y + (a.y - b.y) * ka, ex = b.x + (d.x - b.x) * kd, ey = b.y + (d.y - b.y) * kd;
    if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy);
    c.quadraticCurveTo(b.x, b.y, ex, ey);
  }
  c.closePath();
}

function makeCube(x, at, s, tilt) {
  const pts = (k, spread) => Array.from({ length: k }, () => [rnd(-spread, spread), rnd(-spread, spread), rnd(-spread, spread)]);
  const cracks = Array.from({ length: 2 }, () => {
    const a = pts(1, .45)[0], b = a.map((q) => q + rnd(-.38, .38)), d = b.map((q) => q + rnd(-.3, .3));
    return [a, b, d];
  });
  return {
    x, y: -70, vx: rnd(-28, 28), vy: rnd(320, 420), at, s,
    ax: rnd(0, TAU), ay: rnd(0, TAU), az: rnd(-.5, .5),
    wx: sgn() * rnd(2.2, 4.2), wy: sgn() * rnd(2, 4), wz: sgn() * rnd(.8, 2),
    tx: tilt[0], ty: tilt[1], ph: rnd(0, TAU), wet: false, sub: 0, ey: s * .62, bub: 0,
    cracks, air: pts(5, .62).map((p) => [...p, rnd(.025, .075)]),
  };
}

export default function TubWater({ active }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!active || !cv) return undefined;
    const c = cv.getContext('2d');
    const w = cv.parentElement.offsetWidth, h = cv.parentElement.offsetHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = (w + PAD * 2) * dpr; cv.height = (h + PAD * 2) * dpr;

    const y = new Float32Array(N), v = new Float32Array(N), S = new Float32Array(N);
    const drops = [], bubbles = [], foam = [];
    const sc = clamp(w / 396, .75, 1.1);           // cube size follows the tub width (phones)
    const cubes = [makeCube(w * .3, .22, 54 * sc, [-.36, .42]), makeCube(w * .7, .36, 48 * sc, [-.3, -.5]), makeCube(w * .5, .5, 42 * sc, [-.42, .15])];
    let base = h * 1.04, simT = 0, slo = 0;

    const level = (t) => h * (1.04 - .72 * ease((t - .2) / 1.1) + .76 * ease((t - 1.45) / .8));
    const wl = (yy) => w * (.01 + .057 * clamp(yy / (.95 * h)));          // inner glass edges at a given height
    const wr = (yy) => w * (.99 - .057 * clamp(yy / (.95 * h)));
    const surfAt = (x) => {         // surface offset from `base`: springs + slosh + meniscus climbing the glass
      const p = clamp(x / w) * (N - 1), i = Math.min(N - 2, p | 0);
      let s = y[i] + (y[i + 1] - y[i]) * (p - i);
      s += slo * Math.sin(simT * 8.5) * ((x / w - .5) * 2);
      s -= 4.4 * Math.exp(-Math.max(0, x - wl(base)) / 5.5) + 4.4 * Math.exp(-Math.max(0, wr(base) - x) / 5.5);
      return s;
    };
    const sy = (x) => { const p = clamp(x / w) * (N - 1), i = Math.min(N - 2, p | 0); return S[i] + (S[i + 1] - S[i]) * (p - i); };
    const kick = (x, f, k = 6) => {           // soft, rounded dent (cosine falloff), never a sharp V
      const i = Math.round(clamp(x / w) * (N - 1));
      for (let j = -k; j <= k; j += 1) if (v[i + j] !== undefined) v[i + j] += f * .5 * (1 + Math.cos(Math.PI * j / (k + 1)));
    };
    const addFoam = (x, r, life = .9) => { if (foam.length < 120) foam.push({ x, r, off: rnd(-.5, 1.4), life, max: life, dx: rnd(-6, 6) }); };
    const addBubble = (x, yy, r, vy, vx, life = 0) => {
      if (bubbles.length < 320) bubbles.push({ x, y: yy, r, vy, vx, ph: rnd(0, TAU), age: 0, life, max: life });
    };
    const addDrop = (x, yy, vx, vy, r) => { if (drops.length < 240) drops.push({ x, y: yy, vx, vy, r }); };
    const splash = (x, force, n, spread = 12, up = 1) => {          // surface dent + crown of droplets + foam
      kick(x, force);
      const top = Math.min(base + surfAt(x) - 2, h - 3);
      for (let k = 0; k < n; k += 1) {
        const a = -Math.PI / 2 + rnd(-.8, .8), sp = rnd(80, 330) * up * (.7 + force * .06);
        addDrop(x + rnd(-.5, .5) * spread, top, Math.cos(a) * sp * .8, Math.sin(a) * sp, .5 + Math.random() ** 3 * 2.2);
      }
      for (let k = 0; k < Math.min(6, 1 + n * .3); k += 1) addFoam(x + rnd(-1, 1) * spread, rnd(1.4, 3.6), rnd(.6, 1.3));
    };
    const bounds = (yy) => [wl(yy) + 3, wr(yy) - 3];

    const CW = 120, CH = Math.max(60, Math.round(120 * h / w));
    const cc = document.createElement('canvas'); cc.width = CW; cc.height = CH; const ccx = cc.getContext('2d');
    let raf = 0, start = null, sim = 0, spray = 0, splat = false, stray = 0, fr = 0;
    const dt = 1 / 60;

    const step = (s) => {
      simT = s; base = level(s);
      slo *= Math.exp(-dt * 3.2);
      for (let k = 0; k < 2; k += 1) {          // spring surface with neighbour spread
        for (let i = 0; i < N; i += 1) { v[i] += -.018 * y[i] - .03 * v[i]; y[i] += v[i]; }
        for (let i = 0; i < N; i += 1) {
          if (i > 0) v[i - 1] += .22 * (y[i] - y[i - 1]);
          if (i < N - 1) v[i + 1] += .22 * (y[i] - y[i + 1]);
        }
      }
      const px = w * .57 + Math.sin(s * 7) * 3, wv = (base - level(s - dt)) / dt;
      if (s > .2 && s < 1.3) {
        if (!splat && s > .38) { splat = true; splash(px, 1.6, 16, 18, 1.2); }     // first splat on the tub floor
        spray += dt; if (spray > .085) { spray = 0; splash(px, .45, 1, 8, .8); }
        const wet = base < h - 14, top = base + surfAt(px);
        if (wet) {                                                                // air dragged under by the pour
          for (let k = 0; k < 2; k += 1) if (Math.random() < .55) addBubble(px + rnd(-6, 6), top + 4, .7 + Math.random() ** 2 * 2.6, rnd(70, 190), rnd(-45, 45));
          for (let k = 0; k < 2; k += 1) addBubble(px + rnd(-9, 9), top + 4, rnd(.45, 1), rnd(40, 120), rnd(-60, 60), rnd(.7, 1.3));
        }
      }
      if (s > 1.1 && s < 1.32) { stray += dt; if (stray > .035) { stray = 0; addDrop(px + rnd(-2, 2), -PAD + (base + PAD) * clamp((s - 1.12) / .18), 0, 380, rnd(.8, 1.6)); } }

      for (const q of cubes) {
        if (s < q.at) continue;
        const R = rotM(q.ax, q.ay, q.az);
        q.ey = q.s * .5 * (Math.abs(R[3]) + Math.abs(R[4]) + Math.abs(R[5])) * .92 + q.s * .08;
        q.ex = q.s * .5 * (Math.abs(R[0]) + Math.abs(R[1]) + Math.abs(R[2])) * .9;
        const surf = base + surfAt(q.x);
        const sub = clamp((q.y + q.ey - surf) / (2 * q.ey));
        if (!q.wet && sub > 0 && q.vy > 0) {                                      // impact
          q.wet = true;
          const sp = q.vy; splash(q.x, sp * .0042, 9 + sp * .013, q.s * .9, .8 + sp / 1300);
          for (let k = 0; k < 10; k += 1) addBubble(q.x + rnd(-.5, .5) * q.s, q.y + q.ey * .7, .8 + Math.random() ** 2 * 2.6, rnd(10, 90), rnd(-50, 50));
          q.vy *= .55; slo += sp * .00025;
        }
        q.vy += G * dt;
        q.vy -= (G / .92) * sub * dt;                                             // buoyancy (ice floats ~92% submerged)
        q.vy -= G * 1.5 * clamp((q.y - q.ey - surf) / q.s) * dt;                  // extra lift while fully under, so it surfaces briskly
        q.vy += (wv * sub - q.vy) * (1 - Math.exp(-dt * (.4 + 8 * sub)));          // drag relative to the moving water: it carries the ice up and down
        q.vx *= Math.exp(-dt * (.2 + 3.5 * sub));
        q.y += q.vy * dt; q.x += q.vx * dt;
        const wob = Math.sin(s * 2.4 + q.ph);
        if (sub > .05) {                                                          // water takes the spin away and levels the cube
          const damp = Math.exp(-dt * (.3 + 6 * sub));
          q.wx *= damp; q.wy *= damp; q.wz *= damp;
          const k = 1 - Math.exp(-dt * 3.2 * sub), hp = Math.PI / 2;
          q.ax += (Math.round(q.ax / hp) * hp + q.tx + wob * .05 - q.ax) * k;
          q.ay += (Math.round(q.ay / hp) * hp + q.ty - wob * .04 - q.ay) * k;
          q.az += (wob * .07 + q.tx * .12 - q.az) * k;
          if (sub < .95 && Math.abs(q.vy) > 40) kick(q.x + rnd(-1, 1) * q.s * .5, q.vy * .0006 * (sub > .5 ? 1 : -1), 3);  // meniscus bump as it bobs
        } else { q.wz += (-q.az * .8) * dt; }
        q.ax += q.wx * dt; q.ay += q.wy * dt; q.az += q.wz * dt;
        q.sub = sub;
        if (sub > .2) { q.bub += dt; if (q.bub > .16 && Math.random() < .5) { q.bub = 0; addBubble(q.x + rnd(-.45, .45) * q.s, q.y + q.ey * rnd(.1, .8), rnd(.6, 1.7), rnd(-20, 10), rnd(-10, 10)); } }
        if (s > 1.42 && wv > 0) {                                                 // draining: the ice rides the surface down instead of hanging in the air
          const eq = surf - q.ey + 1.84 * q.ey, k = 1 - Math.exp(-dt * 12);
          if (q.y < eq + 2) { q.y += (eq - q.y) * k; q.vy += (wv - q.vy) * k; }
        }
        const floor = h - 5 - q.ey;                                               // resting on the tub floor as it drains
        if (q.y > floor) { q.y = floor; q.vy = Math.min(q.vy, 0) * .2; }
        const [lo, hi] = bounds(q.y); const half = q.s * .55;
        if (q.x < lo + half) { q.x = lo + half; q.vx = Math.abs(q.vx) * .3; }
        if (q.x > hi - half) { q.x = hi - half; q.vx = -Math.abs(q.vx) * .3; }
      }
      for (let i = 0; i < cubes.length; i += 1) for (let j = i + 1; j < cubes.length; j += 1) {   // cubes shoulder each other aside
        const a = cubes[i], b = cubes[j]; if (s < a.at || s < b.at) continue;
        const dx = b.x - a.x, dy = b.y - a.y, md = ((a.ex || a.s * .6) + (b.ex || b.s * .6)) * .92;
        if (Math.abs(dx) < md && Math.abs(dy) < ((a.ey || a.s * .6) + (b.ey || b.s * .6)) * .9) {
          const push = (md - Math.abs(dx)) * (dx < 0 ? -1 : 1) || md * .25;
          a.x -= push * .35; b.x += push * .35; a.vx -= push * 5; b.vx += push * 5;
          if (Math.abs(dy) < md * .55) { a.wz -= push * .02; b.wz += push * .02; }
        }
      }
      for (let i = bubbles.length - 1; i >= 0; i -= 1) {
        const b = bubbles[i]; b.age += dt;
        b.vy += (-(34 + b.r * 30) - b.vy) * (1 - Math.exp(-dt * 2.8));
        b.vx *= Math.exp(-dt * 2.4);
        b.x += (b.vx + Math.sin(b.age * 7 + b.ph) * 9 * Math.min(1, b.r / 1.6)) * dt; b.y += b.vy * dt;
        const [lo, hi] = bounds(b.y); b.x = clamp(b.x, lo + b.r, hi - b.r);
        if (b.y > h - 6) { b.y = h - 6; b.vy = Math.min(b.vy, -8); }
        const top = base + surfAt(b.x);
        if (b.y < top + b.r * .4 || (b.life && b.age > b.max)) {
          if (b.y < top + b.r * .4 && s < 1.45 && b.y > top - 30) {                // pops into foam
            addFoam(b.x, b.r * 1.2 + .8, rnd(.5, 1)); kick(b.x, .08 * b.r, 2);
            if (b.r > 2.1 && Math.random() < .6) for (let k = 0; k < 2; k += 1) addDrop(b.x, top - 1, rnd(-40, 40), -rnd(60, 120), rnd(.5, .9));
          }
          bubbles.splice(i, 1);
        }
      }
      for (let i = foam.length - 1; i >= 0; i -= 1) { const f = foam[i]; f.life -= dt; f.x += f.dx * dt; if (f.life <= 0 || s > 1.5) foam.splice(i, 1); }
      for (let i = drops.length - 1; i >= 0; i -= 1) {
        const d = drops[i];
        d.vy += 1300 * dt; d.x += d.vx * dt; d.y += d.vy * dt;
        const inside = d.x > wl(Math.max(0, d.y)) && d.x < wr(Math.max(0, d.y));
        if (d.vy > 0 && inside && d.y > base + surfAt(d.x)) {                      // lands: ripple, sometimes a bead of foam
          if (base < h - 6) { kick(d.x, .1 * d.r, 2); if (d.r > 1.2 && Math.random() < .35) addFoam(d.x, d.r * .9, .6); }
          drops.splice(i, 1);
        } else if (d.y > h + PAD) drops.splice(i, 1);
      }
    };

    const frame = (now) => {
      if (start === null) start = now;
      const t = (now - start) / 1000;
      if (t - sim > .25) sim = t - .25;
      while (sim < t) { sim += dt; step(sim); }                // fixed step: a slow phone sees the same motion as a fast one
      base = level(t); simT = t;
      for (let i = 0; i < N; i += 1) S[i] = base + surfAt((i / (N - 1)) * w) + Math.sin(i * .33 + t * 4.2) * .8 + Math.sin(i * .12 - t * 2.6) * .7;
      const px = w * .57 + Math.sin(t * 7) * 3;

      c.setTransform(dpr, 0, 0, dpr, PAD * dpr, PAD * dpr);
      c.clearRect(-PAD, -PAD, w + PAD * 2, h + PAD * 2);
      const fade = 1 - ease((t - 1.9) / .35);
      c.globalAlpha = fade;
      const line = (dy = 0) => { c.beginPath(); for (let i = 0; i < N; i += 1) { const x = (i / (N - 1)) * w; if (i) c.lineTo(x, S[i] + dy); else c.moveTo(x, S[i] + dy); } };
      const pourK = ease((t - .25) / .3) * (1 - ease((t - 1.2) / .5));

      c.save(); tubPath(c, w, h); c.clip();

      /* ---- the water body ---- */
      c.save();
      line(); c.lineTo(w, h + 4); c.lineTo(0, h + 4); c.closePath(); c.clip();
      const top = Math.min(...S);
      let g = c.createLinearGradient(0, top - 6, 0, h);
      g.addColorStop(0, 'rgba(238,250,255,.30)'); g.addColorStop(.07, 'rgba(188,226,246,.23)'); g.addColorStop(.38, 'rgba(138,194,226,.16)');
      g.addColorStop(.78, 'rgba(78,140,186,.22)'); g.addColorStop(1, 'rgba(28,78,124,.42)');
      c.fillStyle = g; c.fillRect(0, top - 8, w, h - top + 12);
      g = c.createLinearGradient(0, 0, w, 0);        // glass edge darkening, like looking through a cylinder
      g.addColorStop(0, 'rgba(6,22,40,.34)'); g.addColorStop(.1, 'rgba(6,22,40,.07)'); g.addColorStop(.5, 'rgba(6,22,40,0)');
      g.addColorStop(.9, 'rgba(6,22,40,.07)'); g.addColorStop(1, 'rgba(6,22,40,.34)');
      c.fillStyle = g; c.fillRect(0, top - 8, w, h - top + 12);
      c.globalCompositeOperation = 'lighter';        // caustics: slow bright ribbons, stronger towards the floor
      {                                              // caustics: warped interference -> fine, faint light networks near the floor
        if ((fr += 1) % 2 === 1) {
          const id = ccx.createImageData(CW, CH), d = id.data;
          for (let j = 0; j < CH; j += 1) {
            const Y0 = (j / CH) * h, dep = clamp((Y0 - top) / Math.max(40, h - top)), amp = Y0 < top ? 0 : Math.pow(dep, 1.5);
            for (let i = 0; i < CW; i += 1) {
              const o = (j * CW + i) * 4;
              if (!amp) { d[o + 3] = 0; continue; }
              const X = i / CW * w + 7 * Math.sin(Y0 * .05 + t * .9), Y = Y0 + 7 * Math.sin(i / CW * w * .045 - t * .7);
              const n = (Math.sin(X * .1 + Y * .06 + t * 1.1) + Math.sin(-X * .07 + Y * .1 - t * .9) + Math.sin(X * .045 - Y * .12 + t * .8 + 2) + Math.sin(X * .13 + Y * .035 - t * 1.4)) / 4;
              d[o] = 210; d[o + 1] = 240; d[o + 2] = 255; d[o + 3] = Math.min(255, Math.pow(1 - Math.abs(n), 7) * 255 * (.012 + .09 * amp));
            }
          }
          ccx.putImageData(id, 0, 0);
        }
        c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(cc, 0, 0, w, h);
      }
      for (let k = 0; k < 4; k += 1) {               // soft light shafts
        const x = w * (.14 + k * .24) + Math.sin(t * 1.6 + k * 1.7) * 16;
        const sg = c.createLinearGradient(x - 26, 0, x + 26, 0);
        sg.addColorStop(0, 'rgba(190,230,255,0)'); sg.addColorStop(.5, 'rgba(190,230,255,.05)'); sg.addColorStop(1, 'rgba(190,230,255,0)');
        c.fillStyle = sg; c.beginPath(); c.moveTo(x - 10, top); c.lineTo(x + 12, top); c.lineTo(x + 56, h); c.lineTo(x - 4, h); c.fill();
      }
      c.globalCompositeOperation = 'source-over';
      if (pourK > .02) {                             // aerated plume under the pour
        c.save(); c.translate(px, S[Math.round(clamp(px / w) * (N - 1))] + 34); c.scale(1, 1.7);
        const pg = c.createRadialGradient(0, 0, 0, 0, 0, 30);
        pg.addColorStop(0, `rgba(235,248,255,${.34 * pourK})`); pg.addColorStop(.6, `rgba(220,242,255,${.14 * pourK})`); pg.addColorStop(1, 'rgba(220,242,255,0)');
        c.fillStyle = pg; c.fillRect(-32, -32, 64, 64); c.restore();
      }
      for (const [x0, ww, aa] of [[wl(h * .5) + 7, 6, .22], [wl(h * .5) + 17, 2, .12], [wr(h * .5) - 12, 3, .10]]) {   // glass reflections on the inside wall
        const sg = c.createLinearGradient(0, top, 0, h);
        sg.addColorStop(0, `rgba(255,255,255,${aa})`); sg.addColorStop(.7, `rgba(255,255,255,${aa * .35})`); sg.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = sg; c.fillRect(x0, top, ww, h - top);
      }
      g = c.createLinearGradient(0, h - 22, 0, h);   // thick glass floor
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.16)');
      c.fillStyle = g; c.fillRect(0, h - 22, w, 22);
      c.beginPath(); c.moveTo(0, h - 17); c.quadraticCurveTo(w / 2, h - 20, w, h - 17); c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.16)'; c.stroke();
      c.restore();

      /* ---- the surface, seen from just above: a thin bright band, a crisp edge, a soft underside ---- */
      line(-9); for (let i = N - 1; i >= 0; i -= 1) c.lineTo((i / (N - 1)) * w, S[i]); c.closePath();
      g = c.createLinearGradient(0, top - 9, 0, top + 2);
      g.addColorStop(0, 'rgba(235,248,255,0)'); g.addColorStop(1, 'rgba(235,248,255,.30)');
      c.fillStyle = g; c.fill();
      line(2); c.lineWidth = 3.5; c.strokeStyle = 'rgba(110,180,215,.09)'; c.stroke();
      line(); c.lineWidth = 2.2; c.strokeStyle = 'rgba(210,240,255,.16)'; c.stroke();
      line(); c.lineWidth = 1.1; c.strokeStyle = 'rgba(255,255,255,.88)'; c.stroke();
      for (const x of [wl(base) + 1.5, wr(base) - 1.5]) {   // meniscus where water meets glass
        const yy = sy(x); c.beginPath(); c.moveTo(x, yy - 1); c.lineTo(x, yy + 14);
        const mg = c.createLinearGradient(0, yy, 0, yy + 14); mg.addColorStop(0, 'rgba(255,255,255,.6)'); mg.addColorStop(1, 'rgba(255,255,255,0)');
        c.lineWidth = 1.2; c.strokeStyle = mg; c.stroke();
      }

      /* ---- bubbles ---- */
      for (const b of bubbles) {
        const fl = b.life ? clamp((b.max - b.age) / (b.max * .5)) : 1;
        if (b.r < 1.05) { c.fillStyle = `rgba(240,250,255,${.5 * fl})`; c.beginPath(); c.arc(b.x, b.y, b.r, 0, TAU); c.fill(); continue; }
        c.beginPath(); c.arc(b.x, b.y, b.r, 0, TAU); c.fillStyle = `rgba(215,238,252,${.09 * fl})`; c.fill();
        c.lineWidth = Math.max(.7, b.r * .24); c.strokeStyle = `rgba(245,252,255,${.58 * fl})`; c.stroke();
        c.beginPath(); c.arc(b.x, b.y, b.r * .72, .15 * Math.PI, .75 * Math.PI); c.lineWidth = Math.max(.5, b.r * .14); c.strokeStyle = `rgba(160,210,240,${.35 * fl})`; c.stroke();
        c.fillStyle = `rgba(255,255,255,${.95 * fl})`; c.beginPath(); c.arc(b.x - b.r * .36, b.y - b.r * .38, Math.max(.5, b.r * .27), 0, TAU); c.fill();
      }

      /* ---- ice ---- */
      for (const q of cubes) {
        if (t < q.at) continue;
        const R = rotM(q.ax, q.ay, q.az), m = q.s / 2;
        const P = V.map(([x, yy, z]) => { const [X, Y, Z] = mul(R, x, yy, z), f = 1 + Z * m / 650; return { x: X * m * f, y: Y * m * f, z: Z }; });
        const faces = F.map((f) => {
          const n = mul(R, ...f.n), p = f.i.map((i) => P[i]);
          const xs = p.map((o) => o.x), ys = p.map((o) => o.y);
          return { n, p, d: Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]), x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys),
            cx: xs.reduce((a, b) => a + b) / 4, cy: ys.reduce((a, b) => a + b) / 4 };
        }).sort((a, b) => a.n[2] - b.n[2]);
        const ex = Math.max(...P.map((o) => Math.abs(o.x))), ey = Math.max(...P.map((o) => Math.abs(o.y)));
        const wy = sy(q.x);
        const under = q.y - ey > wy, above = q.y + ey < wy;

        const paint = (u) => {         // u = the part below the waterline: ice is nearly invisible in water except its frosty core
          const k = u ? .78 : 1, rr = m * .2;
          c.save(); c.translate(q.x + (u ? -1.4 : 0), q.y); if (u) c.scale(1.03, 1.03);
          for (const f of faces) {
            const back = f.n[2] < 0;
            roundPoly(c, f.p, rr);
            if (back) { c.fillStyle = `rgba(205,232,250,${u ? .035 : .06})`; c.fill(); c.lineWidth = .8; c.strokeStyle = `rgba(255,255,255,${u ? .2 : .2})`; c.stroke(); continue; }
            const gr = c.createLinearGradient(f.x0, f.y0, f.x1, f.y1);
            gr.addColorStop(0, `rgba(252,254,255,${(.16 + .5 * f.d) * k})`); gr.addColorStop(.55, `rgba(205,233,250,${(.07 + .17 * f.d) * k})`); gr.addColorStop(1, `rgba(236,248,255,${(.12 + .3 * f.d) * k})`);
            c.fillStyle = gr; c.fill();
            c.lineWidth = 1.15; c.strokeStyle = `rgba(255,255,255,${(.34 + .5 * f.d) * k})`; c.stroke();
            c.save(); c.translate(f.cx, f.cy); c.scale(.78, .78); c.translate(-f.cx, -f.cy);   // bevel
            roundPoly(c, f.p, rr * .8); c.lineWidth = .9; c.strokeStyle = `rgba(255,255,255,${(.16 + .22 * f.d) * k})`; c.stroke(); c.restore();
          }
          for (const [ox, oy, rr2, aa] of [[-.08, .06, .95, 1], [.3, -.25, .5, .55], [-.3, .32, .45, .5]]) {   // frosty, cloudy core (white, not glassy)
            const cg = c.createRadialGradient(ox * m, oy * m, 0, ox * m, oy * m, m * rr2);
            cg.addColorStop(0, `rgba(255,255,255,${(u ? .55 : .4) * aa})`); cg.addColorStop(.55, `rgba(240,250,255,${(u ? .22 : .15) * aa})`); cg.addColorStop(1, 'rgba(255,255,255,0)');
            c.fillStyle = cg; c.beginPath(); c.arc(ox * m, oy * m, m * rr2, 0, TAU); c.fill();
          }
          c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = 1.4; c.strokeStyle = `rgba(255,255,255,${u ? .2 : .14})`;
          for (const cr of q.cracks) {                                                          // internal fractures
            c.beginPath();
            cr.forEach(([x, yy, z], i) => { const [X, Y] = mul(R, x, yy, z); if (i) c.lineTo(X * m, Y * m); else c.moveTo(X * m, Y * m); });
            c.stroke();
          }
          for (const [x, yy, z, r] of q.air) {                                                  // trapped air
            const [X, Y] = mul(R, x, yy, z); c.beginPath(); c.arc(X * m, Y * m, Math.max(.5, r * m), 0, TAU);
            c.fillStyle = 'rgba(255,255,255,.12)'; c.fill(); c.lineWidth = .6; c.strokeStyle = `rgba(255,255,255,${u ? .5 : .36})`; c.stroke();
          }
          if (!u) {                                                                             // specular glints on the best-lit faces
            for (const f of faces) {
              if (f.n[2] < 0 || f.d < .35) continue;
              const corner = f.p.reduce((a, b) => (a.x + a.y < b.x + b.y ? a : b)), hx = corner.x + (f.cx - corner.x) * .3, hy = corner.y + (f.cy - corner.y) * .3;
              const sg = c.createRadialGradient(hx, hy, 0, hx, hy, m * .42);
              sg.addColorStop(0, `rgba(255,255,255,${.5 * f.d})`); sg.addColorStop(1, 'rgba(255,255,255,0)');
              c.fillStyle = sg; c.beginPath(); c.arc(hx, hy, m * .42, 0, TAU); c.fill();
              c.fillStyle = `rgba(255,255,255,${.95 * f.d})`; c.beginPath(); c.ellipse(hx, hy, m * .09, m * .05, -.6, 0, TAU); c.fill();
            }
          }
          c.restore();
        };
        const region = (below) => {
          c.beginPath(); c.moveTo(q.x - ex - 8, below ? q.y + ey + 30 : q.y - ey - 30);
          for (let x = q.x - ex - 8; x <= q.x + ex + 8; x += 4) c.lineTo(x, sy(x));
          c.lineTo(q.x + ex + 8, below ? q.y + ey + 30 : q.y - ey - 30); c.closePath();
        };
        if (!above) { c.save(); if (!under) { region(true); c.clip(); } paint(true); c.restore(); }
        if (!under) { c.save(); if (!above) { region(false); c.clip(); } paint(false); c.restore(); }
        if (!above && !under) {        // the waterline across the cube, plus a tiny lift of water on the ice
          c.beginPath(); for (let x = q.x - ex * .9; x <= q.x + ex * .9; x += 4) { if (x > q.x - ex * .9) c.lineTo(x, sy(x)); else c.moveTo(x, sy(x)); }
          c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.55)'; c.stroke();
        }
      }

      /* ---- foam resting on the surface ---- */
      for (const f of foam) {
        const a = clamp(f.life / f.max) * .62, yy = sy(f.x) + f.off;
        c.fillStyle = `rgba(248,253,255,${a})`; c.beginPath(); c.ellipse(f.x, yy, f.r * 1.5, f.r * .8, 0, 0, TAU); c.fill();
        c.fillStyle = `rgba(255,255,255,${a * .7})`; c.beginPath(); c.arc(f.x - f.r * .3, yy - f.r * .2, f.r * .35, 0, TAU); c.fill();
      }
      c.restore();                                      // leave the tub clip: the pour and the spray may go outside the glass

      /* ---- the pour: a tapering ribbon, lit from its edges ---- */
      if (t > .2 && t < 1.3) {
        const endY = Math.min(base + surfAt(px), h - 2);
        const head = Math.min(endY, -PAD + (base + PAD) * clamp((t - .2) / .18));
        const tail = -PAD + (base + PAD) * clamp((t - 1.12) / .18);
        if (head > tail) {
          const cx = (yy) => px + Math.sin(yy * .012 - t * 9) * 1.3 + Math.sin(yy * .05 - t * 22) * .45;
          const half = (yy) => {
            const k = clamp((yy + PAD) / (base + PAD)); let hw = (6.2 - 2.4 * k) * (1 + .08 * Math.sin(yy * .085 - t * 30));
            hw *= 1 + .5 * Math.exp(-Math.max(0, endY - yy) / 12);          // flares where it lands
            if (t > 1.12) hw *= clamp((yy - tail) / 34 + .55);                        // tail thins out when the pour stops
            hw *= clamp((head - yy) / 6 + .35) ** .5;
            return Math.max(.4, hw);
          };
          const ys = []; for (let yy = tail; yy < head; yy += 6) ys.push(yy); ys.push(head);
          const L = ys.map((yy) => [cx(yy) - half(yy), yy]), Rr = ys.map((yy) => [cx(yy) + half(yy), yy]);
          c.globalAlpha = fade * (.55 + .45 * clamp((t - .2) / .1)) * (1 - .7 * ease((t - 1.12) / .18));
          c.beginPath(); L.forEach(([x, yy], i) => (i ? c.lineTo(x, yy) : c.moveTo(x, yy)));
          for (let i = Rr.length - 1; i >= 0; i -= 1) c.lineTo(Rr[i][0], Rr[i][1]); c.closePath();
          const sg = c.createLinearGradient(px - 7, 0, px + 7, 0);
          sg.addColorStop(0, 'rgba(255,255,255,.78)'); sg.addColorStop(.22, 'rgba(206,238,252,.36)'); sg.addColorStop(.5, 'rgba(176,220,244,.22)');
          sg.addColorStop(.78, 'rgba(206,238,252,.4)'); sg.addColorStop(1, 'rgba(255,255,255,.68)');
          c.fillStyle = sg; c.fill();
          c.lineJoin = 'round'; c.lineCap = 'round';
          for (const [pts, aa, lw] of [[L, .72, 1], [Rr, .55, .9]]) { c.beginPath(); pts.forEach(([x, yy], i) => (i ? c.lineTo(x, yy) : c.moveTo(x, yy))); c.lineWidth = lw; c.strokeStyle = `rgba(255,255,255,${aa})`; c.stroke(); }
          c.save(); c.beginPath(); L.forEach(([x, yy], i) => (i ? c.lineTo(x, yy) : c.moveTo(x, yy)));
          for (let i = Rr.length - 1; i >= 0; i -= 1) c.lineTo(Rr[i][0], Rr[i][1]); c.closePath(); c.clip();
          for (let k = 0; k < 5; k += 1) {                                         // glints racing down the stream
            const seg = 70 + k * 13, y0 = tail + (((t * 620 + k * 113) % (head - tail + seg)) - seg);
            const a0 = Math.max(tail, y0), a1 = Math.min(head, y0 + seg); if (a1 <= a0) continue;
            const gx = cx(a0) + (k - 2) * 1.35, lg = c.createLinearGradient(0, a0, 0, a1);
            lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(.5, 'rgba(255,255,255,.85)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
            c.beginPath(); c.moveTo(gx, a0); c.lineTo(gx + Math.sin(a1 * .05 - t * 22) * .5, a1); c.lineWidth = 1; c.strokeStyle = lg; c.stroke();
          }
          c.restore();
          c.save(); c.globalCompositeOperation = 'destination-out';
          const tf = c.createLinearGradient(0, -PAD, 0, -PAD + 55); tf.addColorStop(0, 'rgba(0,0,0,1)'); tf.addColorStop(1, 'rgba(0,0,0,0)');
          c.fillStyle = tf; c.fillRect(px - 24, -PAD, 48, 55); c.restore();
          c.globalAlpha = fade;
          if (head >= endY - 1 && base < h - 6) {                                 // entry: a bright collar of foam and a short jet
            const x = px, yy = endY, ca = pourK * .8;
            const fg = c.createRadialGradient(x, yy, 0, x, yy, 16); fg.addColorStop(0, `rgba(255,255,255,${.7 * ca})`); fg.addColorStop(1, 'rgba(255,255,255,0)');
            c.fillStyle = fg; c.beginPath(); c.ellipse(x, yy, 17, 5, 0, 0, TAU); c.fill();
          }
        }
      }
      c.globalAlpha = fade;

      /* ---- spray ---- */
      for (const d of drops) {
        const sp = Math.hypot(d.vx, d.vy), ang = Math.atan2(d.vy, d.vx), tail = d.r * (1 + clamp(sp * .0042, 0, 2.2));
        c.save(); c.translate(d.x, d.y); c.rotate(ang);                         // round head, tapering tail behind it
        c.beginPath(); c.arc(0, 0, d.r, -Math.PI / 2, Math.PI / 2); c.quadraticCurveTo(-d.r * .8, d.r * .5, -tail, 0); c.quadraticCurveTo(-d.r * .8, -d.r * .5, 0, -d.r); c.closePath();
        c.fillStyle = 'rgba(224,243,255,.5)'; c.fill();
        if (d.r > .9) { c.lineWidth = .5; c.strokeStyle = 'rgba(255,255,255,.55)'; c.stroke(); c.fillStyle = 'rgba(255,255,255,.95)'; c.beginPath(); c.arc(d.r * .3, -d.r * .35, Math.max(.45, d.r * .26), 0, TAU); c.fill(); }
        c.restore();
      }
      c.globalAlpha = 1;
      if (t < END) raf = requestAnimationFrame(frame); else c.clearRect(-PAD, -PAD, w + PAD * 2, h + PAD * 2);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); };
  }, [active]);
  return <canvas ref={ref} className="vl-water" aria-hidden="true" style={{ left: -PAD, top: -PAD, width: `calc(100% + ${PAD * 2}px)`, height: `calc(100% + ${PAD * 2}px)` }} />;
}
