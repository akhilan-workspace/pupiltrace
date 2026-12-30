/* PupilTrace core v3 — eye renderer (ground truth) + pupil detector + PLR analysis. No DOM.
 * Browser: window.PupilCore.  Node: require('./core.js').
 * Every number in README.md / CRITIQUE.md is produced by validation/run.js using this file.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PupilCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const VERSION = '3.1.0';
  const HVID_MM = 11.7; // mean horizontal visible iris diameter

  /* ---------------- utilities ---------------- */
  function mulberry32(seed) { let t = seed >>> 0; return function () { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(rng) { let u = 0, v = 0; while (u === 0) u = rng(); while (v === 0) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN;
  function sd(a) { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); }
  function quantile(a, q) { const b = Array.from(a).filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return NaN;
    const h = (b.length - 1) * q, lo = Math.floor(h), hi = Math.ceil(h); return b[lo] + (h - lo) * (b[hi] - b[lo]); }
  const median = a => quantile(a, 0.5);
  const mad = a => { const m = median(a); return 1.4826 * median(a.map(v => Math.abs(v - m))); };
  const cov = d => clamp(0.5 - d, 0, 1);            // anti-aliased coverage from a signed distance (px)

  /* ---------------- physiological PLR model ----------------
   * D(t) = D0 − A·g(t − tFlash − L),  g(u) = (1 − e^{−u/τc})^k · (r∞ + (1 − r∞)·e^{−u/τr}),  u > 0.
   * k = 2 gives the smooth (S-shaped) onset seen in real recordings; k = 1 is v2's pure exponential.
   */
  const PROFILES = {
    brisk:       { label: 'Brisk', D0: 5.2, A: 2.4, L: 0.23, tauC: 0.13, k: 2, tauR: 1.4, rInf: 0.55 },
    sluggish:    { label: 'Sluggish', D0: 5.2, A: 1.1, L: 0.38, tauC: 0.30, k: 2, tauR: 2.5, rInf: 0.6 },
    nonreactive: { label: 'Non-reactive', D0: 5.2, A: 0.12, L: 0.45, tauC: 0.40, k: 2, tauR: 3.0, rInf: 0.6 },
  };
  function plrDiameter(p, tF, t) { const u = t - tF - p.L; if (u <= 0) return p.D0;
    return p.D0 - p.A * Math.pow(1 - Math.exp(-u / p.tauC), p.k) * (p.rInf + (1 - p.rInf) * Math.exp(-u / p.tauR)); }
  function plrTruth(p, tF, T) { let dMin = p.D0, tMin = tF, mcv = 0, prev = p.D0;
    for (let t = tF; t <= T; t += 0.0005) { const d = plrDiameter(p, tF, t); if (d < dMin) { dMin = d; tMin = t; } mcv = Math.max(mcv, (prev - d) / 0.0005); prev = d; }
    return { latency: p.L, ampPct: (p.D0 - dMin) / p.D0 * 100, mcvPct: mcv / p.D0 * 100, D0mm: p.D0, Dminmm: dMin, tMin }; }

  /* ---------------- eye renderer ----------------
   * Grey-level image of one eye (size S×S) with anti-aliased pupil, textured iris, sclera, curved
   * eyelids (blinks sweep the upper lid), eyelashes, a corneal glint, an illumination gradient,
   * the flash (with partial-exposure frames), camera auto-exposure and sensor noise.
   */
  const IRIS = { light: 150, brown: 95, dark: 62, verydark: 45 };
  function makeScene(o) {
    const s = Object.assign({ S: 150, irisGray: IRIS.brown, pupilGray: 16, scleraGray: 205, skinGray: 170, irisR: 55,
      lidOpen: 52, lowOpen: 48, glint: true, lashes: true, gaze: true, noise: 5, blur: 0.8, jpegStep: 0, flashGain: 0.25, ae: true,
      yawDeg: 0, irreg: null, seed: 1 }, o);
    s.squash = Math.cos(s.yawDeg * Math.PI / 180); // camera off to the side: the eye disc looks narrower horizontally
    const rng = mulberry32(s.seed ^ 0x9e3779b9);
    s.lashX = Array.from({ length: 14 }, (_, k) => -0.75 + 1.5 * k / 13 + (rng() - 0.5) * 0.05);
    s.lashLen = s.lashX.map(() => 7 + rng() * 7); s.lashTilt = s.lashX.map(() => (rng() - 0.5) * 0.5);
    s.texPhase = Array.from({ length: 5 }, () => rng() * 6.283); s.texAmp = 0.18;
    s.pxPerMm = 2 * s.irisR / HVID_MM; return s;
  }
  function renderEye(sc, st, rng) {
    const S = sc.S, img = new Float32Array(S * S), cx = S / 2 + (st.gx || 0), cy = S / 2 + (st.gy || 0), Rp = st.dPx / 2, Ri = sc.irisR;
    const lit = 1 + sc.flashGain * (st.lit || 0), gain = st.gain == null ? 1 : st.gain, blink = st.blink || 0;
    const up0 = sc.lidOpen * (1 - blink) - blink * (sc.lowOpen + 4);       // upper lid height above centre
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx0 = x + 0.5 - cx, dy = y + 0.5 - cy, dx = dx0 / sc.squash, r = Math.hypot(dx, dy), nx = dx0 / Ri;
      const yUp = cy - up0 + 22 * nx * nx, yLo = cy + sc.lowOpen - 16 * nx * nx;
      const open = Math.min(cov(yUp - (y + 0.5)), cov((y + 0.5) - yLo));
      const ang = Math.atan2(dy, dx); let tex = 1;
      for (let k = 0; k < 5; k++) tex += sc.texAmp / 5 * Math.sin((7 + 5 * k) * ang + sc.texPhase[k]);
      tex *= 1 - 0.35 * clamp((r - 0.82 * Ri) / (0.18 * Ri), 0, 1);       // limbal darkening
      let v = sc.irisGray * tex;
      let Rpa = Rp; if (sc.irreg) for (const [k, a, ph] of sc.irreg) Rpa += Rp * a * Math.cos(k * ang + ph); // irregular outline
      v = v + (sc.pupilGray - v) * cov(r - Rpa);                           // pupil
      const eye = sc.scleraGray + (v - sc.scleraGray) * cov(r - Ri);       // iris inside sclera
      let p = sc.skinGray + (eye - sc.skinGray) * open;
      if (sc.lashes) for (let k = 0; k < sc.lashX.length; k++) {          // lashes hang from the upper lid edge
        const lx = cx + sc.lashX[k] * Ri, ly = cy - up0 + 22 * sc.lashX[k] * sc.lashX[k], t = clamp(((y + 0.5) - ly) / sc.lashLen[k], 0, 1);
        if ((y + 0.5) >= ly - 1 && t < 1) { const d = Math.abs((x + 0.5) - (lx + sc.lashTilt[k] * t * sc.lashLen[k])) - 0.9; p = p + (28 - p) * cov(d) * 0.85; } }
      if (sc.glint && blink < 0.5) {                                       // corneal reflection
        const gxp = cx - 0.32 * Ri * 0.35 + (st.glx || 0), gyp = cy - 0.30 * Ri * 0.35 + (st.gly || 0);
        const gd = Math.hypot((x + 0.5 - gxp) / 1.15, (y + 0.5 - gyp)) - 3.2; p = p + (252 - p) * cov(gd) * (y + 0.5 > yUp ? 1 : 0); }
      const illum = 1 + 0.18 * ((x - S / 2) + (y - S / 2)) / S;            // illumination gradient
      img[y * S + x] = p * illum * lit * gain * (st.rowGain ? st.rowGain[y] : 1);
    }
    let out = sc.blur > 0 ? blurImg(img, S, S, sc.blur) : img;
    if (sc.noise > 0) for (let i = 0; i < out.length; i++) out[i] += gauss(rng) * sc.noise;
    if (sc.jpegStep > 0) for (let i = 0; i < out.length; i++) out[i] = Math.round(out[i] / sc.jpegStep) * sc.jpegStep; // crude compression banding
    for (let i = 0; i < out.length; i++) out[i] = clamp(Math.round(out[i]), 0, 255);
    return out;
  }
  function blurImg(img, w, h, sig) { const R = Math.ceil(2.5 * sig), k = []; let ks = 0; for (let i = -R; i <= R; i++) { const v = Math.exp(-i * i / (2 * sig * sig)); k.push(v); ks += v; }
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -R; i <= R; i++) s += img[y * w + clamp(x + i, 0, w - 1)] * k[i + R]; tmp[y * w + x] = s / ks; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -R; i <= R; i++) s += tmp[clamp(y + i, 0, h - 1) * w + x] * k[i + R]; out[y * w + x] = s / ks; }
    return out; }
  /** Downsample an S×S image by an integer factor (a camera further away / lower resolution). */
  function downsample(img, S, f) { const s2 = Math.floor(S / f), o = new Float32Array(s2 * s2);
    for (let y = 0; y < s2; y++) for (let x = 0; x < s2; x++) { let a = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) a += img[(y * f + j) * S + x * f + i]; o[y * s2 + x] = a / (f * f); } return { img: o, S: s2 }; }
  /** Simulate a whole clip: frames carry the image plus the ground truth. */
  function simulateClip(o) {
    const c = Object.assign({ profile: 'brisk', fps: 30, T: 7, tFlash: null, flashes: null, lightOn: Infinity, latJitter: 0, blinkAt: null, seed: 1, keepImages: false, render: null }, o);
    const rng = mulberry32(c.seed), P = Object.assign({}, typeof c.profile === 'string' ? PROFILES[c.profile] : c.profile, c.plr || {});
    const sc = makeScene(Object.assign({ seed: c.seed }, c.scene || {}));
    const tF = c.tFlash != null ? c.tFlash : 1.4 + 0.2 * rng(), n = Math.round(c.T * c.fps), Texp = 0.9 / c.fps;
    const blinkAt = c.blinkAt === undefined ? null : (c.blinkAt != null ? c.blinkAt : null);
    // hippus: slow spontaneous pupil oscillation; true → 0.04 mm at 0.4 Hz, or { amp (mm), f (Hz) }
    const hp = c.hippus === true ? { amp: 0.04, f: 0.4 } : c.hippus || null, hph = rng() * 6.283;
    const hip = t => hp ? hp.amp * Math.sin(2 * Math.PI * hp.f * t + hph) + (hp.f2 ? hp.amp * 0.6 * Math.sin(2 * Math.PI * hp.f2 * t + 2 * hph) : 0) : 0;
    const eqF = Math.sqrt(sc.squash * (1 + 0.5 * (sc.irreg || []).reduce((a, q) => a + q[1] * q[1], 0))); // area-equivalent / physical diameter in px
    const FL = c.flashes ? c.flashes.slice() : [tF], Lk = FL.map(() => P.L + c.latJitter * gauss(rng));
    const frames = [];
    for (let i = 0; i < n; i++) {
      const t = i / c.fps;
      // flash train: light k switches on at FL[k] for c.lightOn seconds; the pupil redilates in the dark between flashes
      let kf = 0; for (let q = 0; q < FL.length; q++) if (t + Texp >= FL[q]) kf = q;
      const tFk = FL[kf], tOff = tFk + c.lightOn, Pk = Object.assign({}, P, { L: Lk[kf] });
      let dMm = plrDiameter(Pk, tFk, Math.min(t, tOff)); if (t > tOff) dMm = P.D0 - (P.D0 - dMm) * Math.exp(-(t - tOff) / (0.6 * P.tauR));
      dMm += hip(t);
      const lit = clamp((t + Texp / 2 - tFk) / Texp, 0, 1) * (t + Texp / 2 > tOff ? clamp(1 - (t + Texp / 2 - tOff) / Texp, 0, 1) : 1);
      let gain = 1; if (sc.ae && t > tFk + 0.1) { const on = Math.min(t, tOff) - tFk - 0.1; gain = 1 / (1 + 0.8 * sc.flashGain * (1 - Math.exp(-Math.max(0, on) / 0.25)) * (t > tOff ? Math.exp(-(t - tOff) / 0.25) : 1)); }
      let blink = 0; if (blinkAt != null) { const u = t - blinkAt; blink = u < 0 ? 0 : u < 0.08 ? u / 0.08 : u < 0.23 ? 1 - (u - 0.08) / 0.15 : 0; }
      const gx = sc.gaze ? 5 * Math.sin(t * 0.9) : 0, gy = sc.gaze ? 3 * Math.sin(t * 0.6 + 1) : 0;
      const st = { dPx: dMm * sc.pxPerMm, lit, gain, blink, gx, gy, glx: 1.5 * Math.sin(t * 1.3), gly: Math.cos(t) };
      // room-light flicker: mains lighting pulses at twice the mains frequency (100 Hz in India and Europe). A rolling
      // shutter reads each row slightly later, so a short exposure shows moving dark and bright bands; a long exposure
      // averages them out. flicker = { depth (0–1), f (Hz, default 100), exp (exposure in s, default 1/fps), readout (s) }
      if (c.flicker) { const fk = c.flicker, ff = fk.f || 100, E = fk.exp || 0.9 / c.fps, ro = fk.readout == null ? 0.8 / c.fps : fk.readout, w = 2 * Math.PI * ff, ph0 = fk.phase || 0;
        st.rowGain = new Float32Array(sc.S); for (let y = 0; y < sc.S; y++) { const a = t + ro * y / sc.S;
          st.rowGain[y] = 1 + fk.depth * (Math.sin(w * (a + E) + ph0) - Math.sin(w * a + ph0)) / (w * E); } }
      const img = renderEye(sc, st, rng);
      frames.push({ t, img: c.keepImages || c.render ? img : null, truth: { dMm, dPx: st.dPx, dPxEq: st.dPx * eqF, blink, cx: sc.S / 2 + gx, cy: sc.S / 2 + gy } });
      if (c.render) { c.render(frames[i], i); if (!c.keepImages) frames[i].img = null; }
    }
    return { frames, scene: sc, profile: P, tFlash: FL[0], flashes: FL, fps: c.fps, truth: Object.assign(plrTruth(P, FL[0], c.T), { eqF, mmEqFactor: eqF / Math.sqrt(sc.squash), latencies: Lk, meanLatency: mean(Lk) }), blinkAt };
  }

  /* ---------------- flicker banding ---------------- */
  /** Room lights on mains power pulse 100 times a second; a phone's rolling shutter with a short exposure turns that into
   *  dark and bright horizontal bands that drift from frame to frame. The bands are smooth across rows and the same along
   *  each row, so each row's median grey level, divided by a reference made from the median over recent frames (where the
   *  drifting bands average out), gives the banding. Dividing it out leaves the pupil, and the overall frame brightness
   *  (which carries the flash), untouched. apply() returns the corrected frame; level() the typical band depth (fraction). */
  function makeDeflicker(w, h, opts) {
    const o = Object.assign({ hist: 15, smooth: 4 }, opts), H = [], depths = [];
    const rowMed = g => { const m = new Float32Array(h), row = new Float32Array(w); for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) row[x] = g[y * w + x]; m[y] = median(row); } return m; };
    return {
      apply(g) { const m = rowMed(g); H.push(m); if (H.length > o.hist) H.shift();
        if (H.length < 3) { depths.push(0); return g; }
        const ref = new Float32Array(h); for (let y = 0; y < h; y++) ref[y] = median(H.map(a => a[y]));
        const r = new Float32Array(h); for (let y = 0; y < h; y++) r[y] = ref[y] > 4 ? m[y] / ref[y] : 1;
        const q = new Float32Array(h); for (let y = 0; y < h; y++) { let s = 0, k = 0; for (let j = Math.max(0, y - o.smooth); j <= Math.min(h - 1, y + o.smooth); j++) { s += r[j]; k++; } q[y] = s / k; }
        const mq = median(q); let dev = 0; for (let y = 0; y < h; y++) { q[y] /= mq; dev = Math.max(dev, Math.abs(q[y] - 1)); }
        depths.push(dev);
        // flicker bands are there in frame after frame; a single frame with a larger value comes from the eye moving, so
        // correct only while the typical band depth over recent frames is above 4%, and leave clean video untouched
        if (dev < 0.04 || quantile(depths.slice(-o.hist), 0.5) < 0.04) return g;
        const out = new Float32Array(g.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = g[y * w + x] / q[y];
        return out; },
      level() { return depths.length ? quantile(depths, 0.5) : 0; }
    };
  }

  /* ---------------- detector ---------------- */
  function erode(m, w, h) { const o = new Uint8Array(w * h); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; o[i] = m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0; } return o; }
  function dilate(m, w, h) { const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x;
    o[i] = m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w]) ? 1 : 0; } return o; }
  function components(mask, w, h) { const lab = new Int32Array(w * h).fill(-1), comps = [], st = [];
    for (let p = 0; p < w * h; p++) { if (!mask[p] || lab[p] >= 0) continue; const id = comps.length; let n = 0, sx = 0, sy = 0, border = 0; st.push(p); lab[p] = id;
      while (st.length) { const q = st.pop(), x = q % w, y = (q / w) | 0; n++; sx += x; sy += y; if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border++;
        for (const nb of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, y > 0 ? q - w : -1, y < h - 1 ? q + w : -1]) if (nb >= 0 && mask[nb] && lab[nb] < 0) { lab[nb] = id; st.push(nb); } }
      comps.push({ id, n, cx: sx / n, cy: sy / n, border }); }
    return { lab, comps }; }
  function kmeans1d(g, c) { c = c.slice(); const step = Math.max(1, Math.floor(g.length / 6000));
    for (let it = 0; it < 15; it++) { const sum = c.map(() => 0), cnt = c.map(() => 0);
      for (let i = 0; i < g.length; i += step) { let k = 0, bd = Infinity; for (let j = 0; j < c.length; j++) { const d = Math.abs(g[i] - c[j]); if (d < bd) { bd = d; k = j; } } sum[k] += g[i]; cnt[k]++; }
      c = c.map((v, j) => cnt[j] ? sum[j] / cnt[j] : v); }
    return c.sort((a, b) => a - b); }
  function bilinear(g, w, h, x, y) { if (x < 0 || y < 0 || x > w - 1.001 || y > h - 1.001) return NaN; const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return g[i] * (1 - fx) * (1 - fy) + g[i + 1] * fx * (1 - fy) + g[i + w] * (1 - fx) * fy + g[i + w + 1] * fx * fy; }
  function fitCircle(pts) { // algebraic (Kåsa) least squares
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0; const n = pts.length;
    for (const [x, y] of pts) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z; }
    const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], b = [sxz, syz, sz];
    const det3 = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det3(M); if (Math.abs(D) < 1e-9) return null;
    const sol = [0, 1, 2].map(k => det3(M.map((row, i) => row.map((v, j) => j === k ? b[i] : v))) / D);
    const cx = sol[0] / 2, cy = sol[1] / 2, r2 = sol[2] + cx * cx + cy * cy; return r2 > 0 ? { cx, cy, r: Math.sqrt(r2) } : null; }
  /** Solve the normal equations of a small linear least-squares problem (rows: [features...], y). */
  function lsq(X, y, w) { const p = X[0].length, A = Array.from({ length: p }, () => new Float64Array(p + 1));
    for (let i = 0; i < X.length; i++) { const wi = w ? w[i] : 1; for (let a = 0; a < p; a++) { A[a][p] += wi * X[i][a] * y[i]; for (let b = 0; b < p; b++) A[a][b] += wi * X[i][a] * X[i][b]; } }
    for (let c = 0; c < p; c++) { let piv = c; for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r; [A[c], A[piv]] = [A[piv], A[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null; for (let r = 0; r < p; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]; } }
    return Array.from({ length: p }, (_, c) => A[c][p] / A[c][c]); }
  const harmRow = (a, H) => { const r = [1]; for (let k = 1; k <= H; k++) r.push(Math.cos(k * a), Math.sin(k * a)); return r; };
  const harmEval = (c, a) => { let v = c[0]; for (let k = 1; 2 * k < c.length; k++) v += c[2 * k - 1] * Math.cos(k * a) + c[2 * k] * Math.sin(k * a); return v; };
  /**
   * Pupil outline as a radius-vs-angle curve r(a) = c0 + Σ (ck cos ka + sk sin ka), fitted to starburst edge points.
   * Handles oval pupils (camera off-axis: 2nd harmonic) and mildly irregular ones (3rd, 4th) where a circle cannot.
   * RANSAC on the 2-harmonic model rejects lid, lash and glint points; the inliers are refitted with 4 harmonics.
   */
  function fitOutline(polar, seed) {
    const rng = mulberry32(seed), n = polar.length; if (n < 12) return null; let best = null;
    for (let it = 0; it < 120; it++) { const idx = new Set(); while (idx.size < 6) idx.add((rng() * n) | 0);
      const sub = [...idx].map(i => polar[i]), c = lsq(sub.map(p => harmRow(p.a, 2)), sub.map(p => p.r)); if (!c || c[0] <= 1) continue;
      const inl = polar.filter(p => Math.abs(harmEval(c, p.a) - p.r) < 1.0); if (!best || inl.length > best.length) best = inl; }
    if (!best || best.length < 10) return null;
    // 2 harmonics (circle + oval) unless 4 harmonics fit clearly better (BIC), which keeps round pupils as steady as a circle fit
    const fitH = pts => { const y = pts.map(p => p.r), c2 = lsq(pts.map(p => harmRow(p.a, 2)), y); if (!c2) return null; if (pts.length < 30) return c2;
      const c4 = lsq(pts.map(p => harmRow(p.a, 4)), y); if (!c4) return c2; const rss = c => pts.reduce((a, p) => a + (harmEval(c, p.a) - p.r) ** 2, 0) + 1e-9;
      return pts.length * Math.log(rss(c2) / rss(c4)) > 4 * Math.log(pts.length) ? c4 : c2; };
    let c = fitH(best); if (!c) return null;
    let inl = polar.filter(p => Math.abs(harmEval(c, p.a) - p.r) < 0.9); if (inl.length >= 10) { const c2 = fitH(inl); if (c2) c = c2; }
    inl = polar.filter(p => Math.abs(harmEval(c, p.a) - p.r) < 0.9);
    let area = 0, minR = Infinity; for (let k = 0; k < 360; k++) { const r = harmEval(c, 2 * Math.PI * k / 360); minR = Math.min(minR, r); area += 0.5 * r * r * (2 * Math.PI / 360); }
    if (!(minR > 0.5)) return null;
    const m2 = c.length > 4 ? Math.hypot(c[3], c[4]) : 0, hi = c.length > 5 ? Math.hypot(...c.slice(5)) / c[0] : 0;
    return { c, inliers: inl.length, dEq: 2 * Math.sqrt(area / Math.PI), aspect: (c[0] - m2) / (c[0] + m2), irregular: hi, shift: [c[1], c[2]] };
  }
  /**
   * Detect the pupil in a grey ROI (Float32Array w×h). Threshold → opening → component nearest the prior
   * centre → rays from its centre find sub-pixel pupil-edge points (starburst) → RANSAC circle, which
   * ignores edge points created by the glint, lashes or an eyelid → least-squares refit on inliers.
   */
  function detectPupil(g, w, h, opts) {
    const o = Object.assign({ thrFrac: 0.5, prior: null, rays: 72, seed: 1, model: 'outline' }, opts);
    // grey-level classes by 1-D k-means (pupil, iris, skin, sclera); threshold between the two darkest
    const cls = kmeans1d(g, [quantile(g, 0.02), quantile(g, 0.25), quantile(g, 0.6), quantile(g, 0.95)]);
    const p1 = cls[0], p50 = median(g), thr = cls[0] + o.thrFrac * (cls[1] - cls[0]);
    let bright = 0; for (let i = 0; i < g.length; i++) bright += g[i]; bright /= g.length;
    const fail = (why) => ({ found: false, why, bright, contrast: (p50 - p1) / 255 });
    let m = new Uint8Array(w * h); for (let i = 0; i < g.length; i++) m[i] = g[i] < thr ? 1 : 0;
    m = dilate(erode(m, w, h), w, h);
    const { lab, comps } = components(m, w, h); if (!comps.length) return fail('no dark region');
    const pc = o.prior || { x: w / 2, y: h / 2 }, sig = 0.3 * w;
    let best = null, bs = 0;
    for (const c of comps) { if (c.n < 12) continue; const d2 = (c.cx - pc.x) ** 2 + (c.cy - pc.y) ** 2;
      const s = c.n * Math.exp(-d2 / (2 * sig * sig)) * (c.border > 0.05 * Math.sqrt(c.n) * 4 ? 0.25 : 1); if (s > bs) { bs = s; best = c; } }
    if (!best) return fail('no pupil-sized region');
    const rEq = Math.sqrt(best.n / Math.PI);
    // pupil and iris grey levels for the edge criterion
    const inside = [], ann = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, d = Math.hypot(x - best.cx, y - best.cy);
      if (lab[i] === best.id) inside.push(g[i]); else if (d > 1.35 * rEq && d < 1.9 * rEq) ann.push(g[i]); }
    const pupL = median(inside), irisL = median(ann), edge = (pupL + irisL) / 2, contrast = (irisL - pupL) / 255;
    if (!(contrast > 0.025)) return fail('pupil and iris too similar');
    // starburst rays
    const rMax = Math.min(2.2 * rEq + 4, 0.6 * w);
    const burst = (x0, y0) => { const out = [];
      for (let k = 0; k < o.rays; k++) { const a = 2 * Math.PI * k / o.rays, ca = Math.cos(a), sa = Math.sin(a); let prev = bilinear(g, w, h, x0, y0);
        for (let r = Math.max(1, 0.25 * rEq); r < rMax; r += 0.25) { const v = bilinear(g, w, h, x0 + r * ca, y0 + r * sa); if (!Number.isFinite(v)) break;
          if (prev < edge && v >= edge) { const f = (edge - prev) / (v - prev || 1), rr = r - 0.25 + 0.25 * f; out.push({ x: x0 + rr * ca, y: y0 + rr * sa, a, r: rr }); break; } prev = v; } }
      return out; };
    const P0 = burst(best.cx, best.cy), pts = P0.map(p => [p.x, p.y]);
    if (pts.length < 12) return fail('too few edge points');
    if (o.model === 'outline') return finishOutline(g, w, h, best, P0, burst, o, contrast, bright, fail);
    // RANSAC circle
    const rng = mulberry32(o.seed); let bestIn = null;
    for (let it = 0; it < 80; it++) { const s = [pts[(rng() * pts.length) | 0], pts[(rng() * pts.length) | 0], pts[(rng() * pts.length) | 0]]; const c = fitCircle(s);
      if (!c || c.r < 1.5 || c.r > 0.5 * w) continue; const inl = pts.filter(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) < 0.9);
      if (!bestIn || inl.length > bestIn.length) bestIn = inl; }
    if (!bestIn || bestIn.length < 8) return fail('no consistent circle');
    let c = fitCircle(bestIn); if (!c) return fail('fit failed');
    const in2 = pts.filter(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) < 0.9); const c2 = fitCircle(in2); if (c2) c = c2;
    const inlierFrac = in2.length / o.rays;
    // iris edge: near-horizontal rays only (eyelids cover the top and bottom of the iris)
    const irisRs = [];
    for (const side of [0, Math.PI]) for (let da = -0.6; da <= 0.6; da += 0.1) { const a = side + da, ca = Math.cos(a), sa = Math.sin(a); let bestGrad = 0, br = NaN;
      for (let r = 1.4 * c.r; r < 0.5 * w; r += 0.5) { const v1 = bilinear(g, w, h, c.cx + (r - 1.5) * ca, c.cy + (r - 1.5) * sa), v2 = bilinear(g, w, h, c.cx + (r + 1.5) * ca, c.cy + (r + 1.5) * sa);
        if (!Number.isFinite(v2) || !Number.isFinite(v1)) break; if (v2 - v1 > bestGrad) { bestGrad = v2 - v1; br = r; } }
      if (bestGrad > 25) irisRs.push(br); }
    const irisR = irisRs.length >= 6 ? median(irisRs) : NaN;
    const found = inlierFrac >= 0.4 && c.r >= 2 && c.r < 0.45 * w;
    return { found, why: found ? '' : 'pupil edge not circular (blink, lid or lashes)', cx: c.cx, cy: c.cy, r: c.r, dPx: 2 * c.r, diaFrac: 2 * c.r / w,
      irisR, contrast, inlierFrac, bright, edgePts: pts.length };
  }

  function irisEdges(g, w, h, cx, cy, r0) { const out = [];
    for (const side of [0, Math.PI]) for (let da = -0.6; da <= 0.6001; da += 0.1) { const a = side + da, ca = Math.cos(a), sa = Math.sin(a); let bestGrad = 0, br = NaN;
      for (let r = 1.4 * r0; r < 0.5 * w; r += 0.5) { const v1 = bilinear(g, w, h, cx + (r - 1.5) * ca, cy + (r - 1.5) * sa), v2 = bilinear(g, w, h, cx + (r + 1.5) * ca, cy + (r + 1.5) * sa);
        if (!Number.isFinite(v2) || !Number.isFinite(v1)) break; if (v2 - v1 > bestGrad) { bestGrad = v2 - v1; br = r; } }
      if (bestGrad > 25) out.push({ a, r: br }); }
    return out; }
  function finishOutline(g, w, h, best, P0, burst, o, contrast, bright, fail) {
    let fit = fitOutline(P0, o.seed), cx = best.cx, cy = best.cy, P = P0;
    if (!fit) return fail('no consistent outline');
    // recentre on the fitted outline (1st harmonic = offset of the ray origin) and cast the rays again
    for (let pass = 0; pass < 2 && Math.hypot(fit.shift[0], fit.shift[1]) > 0.3; pass++) {
      const nx = cx + fit.shift[0], ny = cy + fit.shift[1], P2 = burst(nx, ny), f2 = P2.length >= 12 ? fitOutline(P2, o.seed + pass + 1) : null;
      if (!f2 || f2.inliers < fit.inliers * 0.9) break; cx = nx; cy = ny; P = P2; fit = f2; }
    const inlierFrac = fit.inliers / o.rays, r0 = fit.c[0];
    // iris scale: compare iris and pupil radii along the same rays, so a sideways camera squashes both alike
    const ie = irisEdges(g, w, h, cx, cy, r0), ratios = ie.map(e => e.r / harmEval(fit.c, e.a)).filter(Number.isFinite);
    const irisR = ratios.length >= 6 ? median(ratios) * fit.dEq / 2 : NaN;
    // a real pupil seen from up to ~50° off-axis is no flatter than 0.6, and is nearly smooth; a lash line or lid crease is not
    const plausible = fit.aspect >= 0.6 && fit.irregular < 0.15;
    const found = inlierFrac >= 0.4 && fit.dEq >= 4 && fit.dEq < 0.9 * w && plausible;
    return { found, why: found ? '' : plausible ? 'pupil edge not consistent (blink, lid or lashes)' : 'outline too flat or ragged to be a pupil (blink or lid)', cx: cx + fit.shift[0], cy: cy + fit.shift[1], r: fit.dEq / 2, dPx: fit.dEq, diaFrac: fit.dEq / w,
      aspect: fit.aspect, irisR, contrast, inlierFrac, bright, edgePts: P.length, outline: fit.c };
  }

  /* ---------------- analysis ---------------- */
  function hampel(t, y, valid, half = 3, k = 3) { const out = valid.slice(); for (let i = 0; i < y.length; i++) { if (!valid[i]) continue; const w = [];
    for (let j = Math.max(0, i - half); j <= Math.min(y.length - 1, i + half); j++) if (valid[j]) w.push(y[j]); if (w.length < 4) continue;
    const m = median(w), s = mad(w); if (s > 0 && Math.abs(y[i] - m) > k * s) out[i] = false; } return out; }
  /** Reject frames far from a robust (Theil–Sen) line through their ±0.25 s neighbourhood: catches runs of
   *  false detections during a blink that a short median filter misses at high frame rates. */
  function localLineFilter(t, y, valid, half = 0.2) { const out = valid.slice(), med = median(y.filter((v, i) => valid[i])), lim = 0.15 * med;
    for (let i = 0; i < y.length; i++) { if (!valid[i]) continue; const xs = [], ys = [];
      for (let j = 0; j < y.length; j++) if (j !== i && valid[j] && Math.abs(t[j] - t[i]) <= half) { xs.push(t[j] - t[i]); ys.push(y[j]); }
      if (xs.length < 6) continue; const sl = []; for (let a = 0; a < xs.length; a++) for (let b = a + 1; b < xs.length; b++) if (xs[b] !== xs[a]) sl.push((ys[b] - ys[a]) / (xs[b] - xs[a]));
      const m = median(sl), c = median(ys.map((v, k) => v - m * xs[k])); if (Math.abs(y[i] - c) > lim) out[i] = false; }
    return out; }
  function detectFlash(t, b) { const n = b.length; if (n < 8) return null; const pre = Math.max(5, Math.min(Math.floor(n * 0.15), 15));
    // skip the first frames of a long clip (camera exposure settling, stripe remover warming up)
    const s0 = n >= 60 ? 3 : 0, d = []; for (let i = s0 + 1; i < pre + s0; i++) d.push(b[i] - b[i - 1]);
    // frame-to-frame differences double white noise but can be inflated much more by a residual flicker that repeats every
    // few frames; each frame's distance from the running median of the frames before it is not, so use the smaller
    const dv = []; for (let i = s0 + 4; i < pre + s0 + 4 && i < n; i++) dv.push(b[i] - median(b.slice(Math.max(s0, i - 8), i)));
    const noise = Math.max(Math.min(mad(d), 1.25 * mad(dv)), 0.2), base0 = median(b.slice(s0, pre + s0));
    for (let i = 2; i < n - 2; i++) { const base = median(b.slice(Math.max(0, i - 8), i)), step = b[i] - base;
      if (step > Math.max(8 * noise, 0.04 * base0) && b[i + 1] - base > 0.8 * step && b[i + 2] - base > 0.6 * step) {
        const top = Math.max(b[i], b[i + 1], b[i + 2]), level = base + 0.5 * (top - base);
        let k = i; while (k > 1 && b[k - 1] >= level) k--; const f = (level - b[k - 1]) / ((b[k] - b[k - 1]) || 1);
        return { i, t: t[k - 1] + clamp(f, 0, 1) * (t[k] - t[k - 1]), step: top - base }; } }
    return null; }
  /** Constriction-phase fit: D0 before the flash; D0 + δ from the flash (the light step shifts the apparent edge
   *  slightly); then D0 + δ − A(1 − e^{−(t−t0)/τ})^k after onset t0. δ and A are solved by linear least squares.
   *  The shape exponent k ∈ {1,2,3} is weakly identified for slow responses, so the onset is model-averaged over k
   *  with Akaike weights, and its 95% interval is the union of each plausible k's profile-likelihood interval. */
  function fitConstriction(t, y, D0, tLo, tHi, tSearchLo, tFlash) {
    const idx = []; for (let i = 0; i < t.length; i++) if (Number.isFinite(y[i]) && t[i] >= tLo && t[i] <= tHi) idx.push(i);
    if (idx.length < 8) return null;
    const tf = tFlash != null ? tFlash : tSearchLo, taus = []; for (let q = 0; q < 26; q++) taus.push(0.03 * Math.pow(1.0 / 0.03, q / 25));
    const evalFit = (t0, tau, k) => { let s11 = 0, s12 = 0, s22 = 0, b1 = 0, b2 = 0; const f = new Float64Array(idx.length), st = new Float64Array(idx.length);
      for (let j = 0; j < idx.length; j++) { const ti = t[idx[j]], u = ti - t0, r = y[idx[j]] - D0; st[j] = ti >= tf ? 1 : 0; f[j] = u > 0 ? -Math.pow(1 - Math.exp(-u / tau), k) : 0;
        s11 += st[j]; s12 += st[j] * f[j]; s22 += f[j] * f[j]; b1 += st[j] * r; b2 += f[j] * r; }
      const det = s11 * s22 - s12 * s12; let dl = 0, A = 0;
      if (Math.abs(det) > 1e-12) { dl = (b1 * s22 - b2 * s12) / det; A = (s11 * b2 - s12 * b1) / det; } else if (s22 > 0) A = b2 / s22;
      if (A < 0) { A = 0; dl = s11 ? b1 / s11 : 0; }
      let sse = 0; for (let j = 0; j < idx.length; j++) { const e = y[idx[j]] - (D0 + dl * st[j] + A * f[j]); sse += e * e; } return { t0, tau, k, A, delta: dl, sse }; };
    const perK = {};
    for (const k of [1, 2, 3]) { let best = null; const prof = new Map();
      for (let t0 = tSearchLo; t0 < tHi - 0.02; t0 += 0.004) { const key = Math.round(t0 * 1000);
        for (const tau of taus) { const r = evalFit(t0, tau, k); if (!best || r.sse < best.sse) best = r; if (!prof.has(key) || r.sse < prof.get(key)) prof.set(key, r.sse); } }
      if (!best) continue;
      for (let t0 = best.t0 - 0.006; t0 <= best.t0 + 0.006; t0 += 0.0005) for (let tau = best.tau * 0.85; tau <= best.tau * 1.15; tau *= 1.01) { const r = evalFit(t0, tau, k); if (r.sse < best.sse) best = r; }
      // residuals that run in long same-sign stretches (hippus, slow drift) carry less information than white noise:
      // shrink n to an effective n from their lag-1 autocorrelation before setting the likelihood bound
      const res = idx.map(i => { const u = t[i] - best.t0; return y[i] - (D0 + (t[i] >= tf ? best.delta : 0) - (u > 0 ? best.A * Math.pow(1 - Math.exp(-u / best.tau), best.k) : 0)); });
      let num = 0, den = 0; for (let j = 0; j < res.length; j++) { den += res[j] * res[j]; if (j) num += res[j] * res[j - 1]; }
      const rho = Math.max(0, Math.min(0.9, den > 0 ? num / den : 0)), nEff = Math.max(8, idx.length * (1 - rho) / (1 + rho));
      best.rho = rho; best.nEff = nEff;
      const lim = best.sse * (1 + 3.84 / Math.max(1, nEff - 5)); let lo = Infinity, hi = -Infinity;
      for (const [key, v] of prof) if (v <= lim) { lo = Math.min(lo, key / 1000); hi = Math.max(hi, key / 1000); }
      best.t0CI = [Math.min(lo, best.t0) - 0.002, Math.max(hi, best.t0) + 0.002]; perK[k] = best; }
    const ks = Object.keys(perK).map(Number); if (!ks.length) return null;
    const n = idx.length, aic = ks.map(k => n * Math.log(perK[k].sse / n + 1e-18)), amin = Math.min(...aic), w = aic.map(a => Math.exp(-(a - amin) / 2)), ws = w.reduce((p, q) => p + q, 0);
    const weights = {}; ks.forEach((k, i) => weights[k] = w[i] / ws);
    const best = perK[ks[aic.indexOf(amin)]], out = Object.assign({}, best);
    out.t0 = ks.reduce((s, k) => s + weights[k] * perK[k].t0, 0);
    let lo = Infinity, hi = -Infinity; for (const k of ks) if (weights[k] >= 0.05) { lo = Math.min(lo, perK[k].t0CI[0]); hi = Math.max(hi, perK[k].t0CI[1]); }
    out.t0CI = [lo, hi]; out.weights = weights; out.perK = perK;
    const mcvOf = f => { let m = 0; for (let u = 0.0005; u < 5 * f.tau; u += 0.0005) { const v = f.A * f.k * Math.pow(1 - Math.exp(-u / f.tau), f.k - 1) * Math.exp(-u / f.tau) / f.tau; if (v > m) m = v; } return m; };
    out.mcv = ks.reduce((s, k) => s + weights[k] * mcvOf(perK[k]), 0); out.n = n; out.rmse = Math.sqrt(best.sse / n); return out; }
  function fitExp(t, s, i0, iEnd) { // s = C − A·exp(−(t−t0)/τ) on the redilation phase
    const ii = []; for (let i = i0; i <= iEnd; i++) if (Number.isFinite(s[i])) ii.push(i); if (ii.length < 5) return null; const t0 = t[i0];
    const solve = tau => { let s00 = 0, s01 = 0, s11 = 0, b0 = 0, b1 = 0; for (const i of ii) { const e = -Math.exp(-(t[i] - t0) / tau); s00++; s01 += e; s11 += e * e; b0 += s[i]; b1 += e * s[i]; }
      const det = s00 * s11 - s01 * s01; if (Math.abs(det) < 1e-12) return null; const C = (b0 * s11 - b1 * s01) / det, A = (s00 * b1 - s01 * b0) / det;
      let sse = 0; for (const i of ii) sse += (s[i] - (C - A * Math.exp(-(t[i] - t0) / tau))) ** 2; return { C, A, tau, sse }; };
    let best = null; for (let q = 0; q <= 60; q++) { const r = solve(0.1 * Math.pow(100, q / 60)); if (r && r.A > 0 && (!best || r.sse < best.sse)) best = r; } return best ? Object.assign(best, { t0 }) : null; }

  /**
   * frames: [{t, found, dPx, bright, irisR, cx, cy, contrast, inlierFrac}] → PLR metrics.
   * opts: { manualFlashT, irisMm (default 11.7), boot (residual-bootstrap resamples for the latency CI) }
   */
  function analyze(frames, opts) {
    const o = Object.assign({ manualFlashT: null, irisMm: HVID_MM, boot: 0, seed: 3, fitFrac: 0.85, flickerLevel: 0 }, opts);
    const n = frames.length, t = frames.map(f => f.t), fps = (n - 1) / (t[n - 1] - t[0] + 1e-9);
    const dRaw = frames.map(f => f.found ? f.dPx : NaN);
    let valid = frames.map(f => !!f.found);
    // blinks: runs of ≥2 missing frames; distrust the 2 frames either side (partially closed lid)
    const blinkMask = new Array(n).fill(false); let blinks = 0;
    for (let i = 0; i < n;) { if (valid[i]) { i++; continue; } let j = i; while (j < n && !valid[j]) j++; if (j - i >= 2) { blinks++; for (let k = Math.max(0, i - 2); k < Math.min(n, j + 2); k++) blinkMask[k] = true; } i = j; }
    valid = valid.map((v, i) => v && !blinkMask[i]);
    valid = hampel(t, dRaw, valid);
    valid = localLineFilter(t, dRaw, valid);
    // count blinks again on the final mask: runs of ≥ 2 rejected frames (some blinks fool the detector)
    // a run counts as a blink only if the pupil was lost or read far off in it; two frames trimmed as mild outliers are not a blink
    const localMed = k => { const w = []; for (let q = Math.max(0, k - 10); q <= Math.min(n - 1, k + 10); q++) if (valid[q]) w.push(dRaw[q]); return w.length ? median(w) : NaN; };
    blinks = 0; for (let i = 0; i < n;) { if (valid[i]) { i++; continue; } let j = i; while (j < n && !valid[j]) j++;
      let lost = false; for (let k = i; k < j && !lost; k++) { const m = localMed(k); lost = !frames[k].found || !(Math.abs(dRaw[k] - m) <= 0.15 * m); }
      if (j - i >= 2 && lost) { blinks++; for (let k = i; k < j; k++) blinkMask[k] = true; } i = j; }
    let d = dRaw.map((v, i) => valid[i] ? v : NaN);
    const res = { version: VERSION, n, t, fps, d, dRaw, used: valid, blinkMask, blinks, detRate: mean(frames.map(f => f.found ? 1 : 0)),
      contrast: median(frames.filter(f => f.found).map(f => f.contrast)), inlier: median(frames.filter(f => f.found).map(f => f.inlierFrac)) };
    const cxs = frames.filter((f, i) => valid[i]).map(f => f.cx), cys = frames.filter((f, i) => valid[i]).map(f => f.cy);
    res.motionPx = cxs.length > 3 ? Math.hypot(sd(cxs), sd(cys)) : NaN;
    // flash
    const fl = o.manualFlashT != null ? { t: o.manualFlashT, manual: true } : detectFlash(t, frames.map(f => f.bright));
    res.flashT = fl ? fl.t : null; res.flashManual = !!(fl && fl.manual);
    const tF = res.flashT != null ? res.flashT : t[Math.floor(n * 0.2)];
    // is the pupil still settling (e.g. recovering from an earlier flash)? change over the last second, relative to the response
    { const a = d.filter((v, i) => Number.isFinite(v) && t[i] >= tF - 1.0 && t[i] < tF - 0.7), b = d.filter((v, i) => Number.isFinite(v) && t[i] >= tF - 0.3 && t[i] < tF);
      res.preDriftPx = a.length >= 3 && b.length >= 3 ? median(b) - median(a) : NaN; }
    const pre = d.filter((v, i) => Number.isFinite(v) && t[i] >= tF - 1.0 && t[i] < tF);
    res.D0 = median(pre.length >= 3 ? pre : d.filter((v, i) => Number.isFinite(v) && t[i] < tF));
    const preDiff = []; { let last = null; for (let i = 0; i < n && t[i] < tF; i++) if (Number.isFinite(d[i])) { if (last != null) preDiff.push(d[i] - last); last = d[i]; } }
    res.noisePx = preDiff.length > 3 ? mad(preDiff) / Math.SQRT2 : NaN;
    // smoothed series (median-of-5 then mean-of-3 over valid frames) for locating the minimum
    const med5 = d.map((_, i) => { const w = []; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < n && Number.isFinite(d[j])) w.push(d[j]); return w.length >= 2 ? median(w) : NaN; });
    const sm = med5.map((_, i) => { const w = []; for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < n && Number.isFinite(med5[j])) w.push(med5[j]); return w.length ? mean(w) : NaN; });
    res.sm = sm;
    let miI = -1; for (let i = 0; i < n; i++) if (t[i] > tF + 0.1 && t[i] < tF + 3 && Number.isFinite(sm[i]) && (miI < 0 || sm[i] < sm[miI])) miI = i;
    if (miI < 0 || !Number.isFinite(res.D0)) { res.valid = false; res.quality = { level: 'Poor', reasons: ['the pupil could not be followed through the light response'] }; return res; }
    res.miI = miI; res.tMin = t[miI];
    const near = []; for (let i = Math.max(0, miI - 2); i <= Math.min(n - 1, miI + 2); i++) if (Number.isFinite(d[i])) near.push(d[i]);
    res.Dmin = near.length ? mean(near) : sm[miI];
    res.ampPx = res.D0 - res.Dmin; res.ampPct = res.ampPx / res.D0 * 100;
    // spontaneous wobble before the flash (hippus, gaze or focus changes), relative to the response size
    { const pre = sm.filter((v, i) => Number.isFinite(v) && t[i] >= tF - 1.2 && t[i] < tF - 0.05); res.baselineWobblePct = pre.length >= 5 && res.ampPx > 0 ? (Math.max(...pre) - Math.min(...pre)) / res.ampPx * 100 : NaN; }
    { const asp = frames.filter((f, i) => valid[i] && f.aspect).map(f => f.aspect); res.aspect = asp.length ? median(asp) : NaN; }
    // constriction model fit → latency and maximum constriction velocity
    let iFit = miI; for (let i = 0; i <= miI; i++) if (t[i] > tF && Number.isFinite(sm[i]) && sm[i] <= res.D0 - o.fitFrac * res.ampPx) { iFit = i; break; }
    res.tFitEnd = t[iFit];
    const fit = res.ampPct >= 5 ? fitConstriction(t, d, res.D0, tF - 0.4, t[iFit], tF + 0.05, res.flashT) : null; res.fit = fit;
    if (fit && res.flashT != null && res.ampPct >= 5) { res.latency = fit.t0 - res.flashT; res.onsetT = fit.t0;
      // add the flash-timing uncertainty (± a quarter frame) to the onset interval
      // frame times that wobble (a phone's variable timing, or timestamps off by a few ms) add their own spread: estimate
      // each frame's timing error from the scatter of the intervals between frames (gaps left out) and widen by it
      const dts = []; for (let i = 1; i < n; i++) dts.push(t[i] - t[i - 1]); const mdt = median(dts), dOK = dts.filter(v => v < 1.5 * mdt);
      res.timingJitterMs = 1000 * mad(dOK) / Math.SQRT2;
      const q = 0.25 / fps + 2.5 * res.timingJitterMs / 1000; res.latencyCI = [fit.t0CI[0] - res.flashT - q, fit.t0CI[1] - res.flashT + q]; }
    else res.latency = null;
    res.mcvPct = fit ? fit.mcv / res.D0 * 100 : NaN;
    // redilation
    const ex = fitExp(t, d, miI, n - 1); res.redil = ex;
    res.redilTau = ex ? ex.tau : null; res.t75 = ex ? ex.tau * Math.log(4) : null; res.recoveryPlateauPct = ex ? (ex.C - res.Dmin) / (res.D0 - res.Dmin) * 100 : null;
    // optional residual bootstrap (replaces the profile interval when requested)
    if (o.boot > 0 && fit && res.flashT != null) { const rng = mulberry32(o.seed), lat = [];
      const model = t.map(tt => { const u = tt - fit.t0; return res.D0 + (tt >= res.flashT ? fit.delta : 0) - (u > 0 ? fit.A * Math.pow(1 - Math.exp(-u / fit.tau), fit.k) : 0); });
      const resid = []; for (let i = 0; i < n; i++) if (Number.isFinite(d[i]) && t[i] >= tF - 0.4 && t[i] <= res.tFitEnd) resid.push(d[i] - model[i]);
      for (let b = 0; b < o.boot; b++) { const y = model.map((m, i) => Number.isFinite(d[i]) ? m + resid[(rng() * resid.length) | 0] : NaN);
        const f2 = fitConstriction(t, y, res.D0, tF - 0.4, res.tFitEnd, tF + 0.05, res.flashT); if (f2) lat.push(f2.t0 - res.flashT); }
      res.latencyCI = [quantile(lat, 0.025), quantile(lat, 0.975)]; }
    // absolute size from the iris (HVID ≈ 11.7 mm)
    const irisRs = frames.filter((f, i) => valid[i] && Number.isFinite(f.irisR)).map(f => f.irisR);
    res.irisPx = irisRs.length >= 5 ? 2 * median(irisRs) : NaN; res.mmPerPx = Number.isFinite(res.irisPx) ? o.irisMm / res.irisPx : NaN;
    res.D0mm = res.D0 * res.mmPerPx; res.Dminmm = res.Dmin * res.mmPerPx;
    res.snr = Number.isFinite(res.noisePx) && res.noisePx > 0 ? res.ampPx / res.noisePx : Infinity;
    res.valid = res.detRate >= 0.55 && res.ampPx > 0 && res.ampPct < 90;
    // frames missing from the video itself (a phone dropping frames under load, variable frame rate): gaps longer than
    // 1.5 typical intervals; the ones in the 0.5 s after the flash are where the onset is read, so they matter most
    { const dt = []; for (let i = 1; i < n; i++) dt.push(t[i] - t[i - 1]); const md = median(dt); res.frameGaps = 0; res.gapAfterFlashMs = 0;
      for (let i = 1; i < n; i++) if (dt[i - 1] > 1.5 * md) { res.frameGaps++;
        if (res.flashT != null && t[i] > res.flashT && t[i - 1] < res.flashT + 0.5) res.gapAfterFlashMs = Math.max(res.gapAfterFlashMs, 1000 * (Math.min(t[i], res.flashT + 0.5) - Math.max(t[i - 1], res.flashT) - md)); } }
    res.flickerPct = 100 * (o.flickerLevel || 0); res.quality = score(res); return res;
  }
  /** Every rising light step in the clip (one per flash), at least 1.5 s apart. */
  function detectFlashes(t, b) { const out = []; let s = 0;
    while (s < t.length - 8) { const f = detectFlash(t.slice(s), b.slice(s)); if (!f) break;
      // a camera re-brightening after the light goes off is a slow rise out of an unsettled baseline, not a flash
      const pre = b.filter((v, i) => t[i] >= f.t - 0.5 && t[i] < f.t - 0.04);
      // a blink also brightens the eye box (skin covers the dark iris), but only for a fraction of a second: a flash stays lit
      const base = median(pre), post = b.filter((v, i) => t[i] >= f.t + 0.05 && t[i] <= f.t + 0.45);
      const sustained = post.length >= 3 && post.every(v => v >= base + 0.3 * f.step);
      if (pre.length >= 5 && Math.max(...pre) - Math.min(...pre) < 0.5 * f.step && sustained) out.push(f.t);
      let j = s + f.i; while (j < t.length && t[j] < f.t + (out.length && out[out.length - 1] === f.t ? 1.5 : 0.1)) j++; s = Math.max(j, s + 1); }
    return out; }
  const T975 = [NaN, 12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23];
  /**
   * Several flashes in one clip (light on, off, on again...). Each flash is analysed on its own window, then latency
   * and constriction are averaged. The 95% interval comes from the spread between flashes (t distribution), so slow
   * pupil wobble (hippus), which differs from flash to flash, is part of the uncertainty rather than hidden.
   */
  function analyzeTrain(frames, opts) {
    const o = Object.assign({ pre: 1.2, post: 4.5 }, opts), t = frames.map(f => f.t);
    const fl = o.flashes || detectFlashes(t, frames.map(f => f.bright)), per = [];
    for (let k = 0; k < fl.length; k++) {
      const lo = Math.max(k ? fl[k - 1] + 1.0 : -Infinity, fl[k] - o.pre), hi = Math.min(k < fl.length - 1 ? fl[k + 1] - 0.2 : Infinity, fl[k] + o.post);
      const seg = frames.filter(f => f.t >= lo && f.t <= hi); if (seg.length < 20) continue;
      const r = analyze(seg, Object.assign({}, opts, { manualFlashT: fl[k] }));
      const settling = r.ampPx > 0 && Math.abs(r.preDriftPx) > 0.1 * r.ampPx; // pupil still moving by >10% of the response before this flash
      per.push({ flashT: fl[k], latency: r.latency, latencyCI: r.latencyCI, ampPct: r.ampPct, mcvPct: r.mcvPct, D0: r.D0, valid: r.valid && r.latency != null, settling, quality: r.quality.level, blinks: r.blinks });
    }
    let ok = per.filter(p => p.valid); const steady = ok.filter(p => !p.settling);
    const dropped = steady.length >= 2 ? ok.length - steady.length : 0; if (steady.length >= 2) ok = steady;
    const L = ok.map(p => p.latency), n = L.length;
    const res = { flashes: fl, per, n, dropped, latency: n ? mean(L) : null, latencySD: n > 1 ? sd(L) : NaN, ampPct: n ? mean(ok.map(p => p.ampPct)) : NaN, mcvPct: n ? mean(ok.map(p => p.mcvPct)) : NaN };
    if (n >= 3) { const tq = T975[Math.min(n - 1, 10)] || 1.96, h = tq * res.latencySD / Math.sqrt(n); res.latencyCI = [res.latency - h, res.latency + h];
      // averaging shrinks flash-to-flash scatter but not the uncertainty about the onset's shape, which every flash
      // shares; so the interval is never narrower than the typical single-flash interval centred on the mean
      const ci = ok.filter(p => p.latencyCI); if (ci.length) { const lo = median(ci.map(p => p.latency - p.latencyCI[0])), hi = median(ci.map(p => p.latencyCI[1] - p.latency));
        res.latencyCI = [Math.min(res.latencyCI[0], res.latency - lo), Math.max(res.latencyCI[1], res.latency + hi)]; } }
    else if (n >= 1) res.latencyCI = [Math.min(...ok.map(p => p.latencyCI ? p.latencyCI[0] : p.latency)), Math.max(...ok.map(p => p.latencyCI ? p.latencyCI[1] : p.latency))];
    return res;
  }
  /**
   * Standard error of a measurement's constriction (%). The pre-flash diameters give the scatter; slow wobble
   * (gaze drift, hippus) makes neighbouring frames alike, so the number of frames is shrunk to an effective number
   * from their lag-1 autocorrelation. D0 averages the pre-flash second, Dmin averages 5 frames.
   */
  function ampSE(r) { if (!(r.D0 > 0) || r.flashT == null) return NaN;
    const pre = []; for (let i = 0; i < r.n; i++) if (Number.isFinite(r.d[i]) && r.t[i] >= r.flashT - 1.0 && r.t[i] < r.flashT) pre.push(r.d[i]);
    if (pre.length < 6) return NaN; const m = mean(pre), s = sd(pre); let num = 0, den = 0;
    for (let i = 0; i < pre.length; i++) { den += (pre[i] - m) ** 2; if (i) num += (pre[i] - m) * (pre[i - 1] - m); }
    const rho = Math.max(0, Math.min(0.95, den ? num / den : 0)), f = (1 - rho) / (1 + rho);
    const se0 = s / Math.sqrt(Math.max(1, pre.length * f)), seMin = s / Math.sqrt(Math.max(1, 5 * f));
    return 100 * Math.hypot(se0, seMin) / r.D0; }
  /**
   * Compare two measurements (left vs right eye, or before vs after): change in latency and in constriction
   * (B − A) with 95% intervals. Each latency interval is turned into a standard error (width / 3.92) and the two
   * are combined as independent; constriction uses the frame-noise standard error.
   */
  function compareMeasurements(A, B) {
    const out = {};
    if (A.latency != null && B.latency != null && A.latencyCI && B.latencyCI) {
      const se = Math.hypot((A.latencyCI[1] - A.latencyCI[0]) / 3.92, (B.latencyCI[1] - B.latencyCI[0]) / 3.92), d = B.latency - A.latency;
      out.latency = { change: d, ci: [d - 1.96 * se, d + 1.96 * se], changed: Math.abs(d) > 1.96 * se, minDetectable: 2.8 * se }; }
    if (Number.isFinite(A.ampPct) && Number.isFinite(B.ampPct) && Number.isFinite(A.ampSE) && Number.isFinite(B.ampSE)) {
      const se = Math.hypot(A.ampSE, B.ampSE), d = B.ampPct - A.ampPct;
      // differences under 1 point are below what lighting differences between two recordings can explain, so they
      // are never called a change, however tight the interval (the simulation also shows the interval is too narrow)
      out.amp = { change: d, ci: [d - 1.96 * se, d + 1.96 * se], changed: Math.abs(d) > 1.96 * se && Math.abs(d) >= 1, minMeaningful: 1 }; }
    return out;
  }
  const RANK = { Good: 0, Fair: 1, Poor: 2 }, worse = (a, b) => RANK[b] > RANK[a] ? b : a;
  function score(r) {
    if (!r.valid) return { level: 'Poor', reasons: ['the pupil was not found in enough frames, or no constriction was seen'] };
    let lvl = 'Good'; const reasons = [];
    if (r.gapAfterFlashMs > 60) { reasons.push('the video is missing ' + Math.round(r.gapAfterFlashMs) + ' ms of frames just after the flash, where the onset is read; the latency interval is wider for it (close other apps while recording)'); lvl = worse(lvl, 'Fair'); }
    else if (r.frameGaps > 0.05 * r.n) reasons.push(r.frameGaps + ' gaps in the video where frames were dropped; timing uses the real frame times, so results stay valid');
    if (r.flickerPct > 4) reasons.push('the room light flickers and the camera showed striped frames (bands up to ' + r.flickerPct.toFixed(0) + '% darker or brighter); the stripes were removed before measuring, but daylight or a lamp on a battery or DC supply avoids them');
    if (r.detRate < 0.8) { reasons.push('pupil found in only ' + Math.round(r.detRate * 100) + '% of frames'); lvl = worse(lvl, 'Fair'); }
    if (r.contrast < 0.08) { reasons.push('low pupil–iris contrast (dark iris or dim light): infrared imaging would help'); lvl = worse(lvl, 'Fair'); }
    if (r.inlier < 0.6) { reasons.push('part of the pupil edge is hidden (eyelid, lashes or glint)'); lvl = worse(lvl, 'Fair'); }
    if (r.flashT == null) { reasons.push('light flash not found, so there is no latency: set it on the chart'); lvl = worse(lvl, 'Fair'); }
    if (r.fps < 25) { reasons.push('low frame rate (' + r.fps.toFixed(0) + ' fps): latency and velocity are less precise'); lvl = worse(lvl, 'Fair'); }
    if (r.snr < 4) { reasons.push('constriction is small compared with frame-to-frame noise'); lvl = worse(lvl, 'Fair'); }
    if (r.latencyCI && r.latencyCI[1] - r.latencyCI[0] > 0.1) { reasons.push('latency is uncertain (95% CI wider than 100 ms)'); lvl = worse(lvl, 'Fair'); }
    if (r.baselineWobblePct > 10) { reasons.push('the pupil was already changing size before the flash (by ' + r.baselineWobblePct.toFixed(0) + '% of the response): hippus, a gaze shift or refocusing makes the onset less certain; keep the gaze on a far target'); lvl = worse(lvl, 'Fair'); }
    if (r.aspect < 0.85) reasons.push('the pupil looks oval (width/height ' + r.aspect.toFixed(2) + '), so the camera is to one side; size is measured from the area and the mm scale corrects for the angle');
    if (r.blinks > 0) reasons.push(r.blinks + ' blink' + (r.blinks > 1 ? 's' : '') + ' detected and excluded');
    return { level: lvl, reasons };
  }

  return { VERSION, HVID_MM, PROFILES, IRIS, mulberry32, mean, sd, median, quantile, mad, plrDiameter, plrTruth, makeScene, renderEye, simulateClip,
    detectPupil, fitOutline, analyze, analyzeTrain, compareMeasurements, ampSE, detectFlashes, fitConstriction, detectFlash, downsample, blurImg, makeDeflicker };
});
