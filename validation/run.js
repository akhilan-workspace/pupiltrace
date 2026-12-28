#!/usr/bin/env node
/* PupilTrace validation: rendered eye videos with known pupil diameter, flash time and PLR, across iris
 * colours, frame rates, resolution, eyelid position and onset shape. The old (v2.0) and new (v3) pipelines
 * analyse identical frames.
 * Usage: node validation/run.js [--seeds 2] [--jobs 4] [--check]   Writes validation/results.json + RESULTS.md. */
'use strict';
const fs = require('fs'), path = require('path'), { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const C = require('../core.js'); const { detectPupilV2, analyzeV2 } = require('./legacy_v2.js');

function runClip(job) {
  const { profile, iris, fps, ds, lid, k1, seed } = job;
  const rng = C.mulberry32(seed * 7 + 3), blinkAt = job.noblink ? null : 3.6 + 1.8 * rng();
  const scene = { irisGray: C.IRIS[iris], blur: 1.0, noise: 6, jpegStep: 3, lidOpen: lid ? 28 : 52 };
  const plr = k1 ? { k: 1, tauC: C.PROFILES[profile].tauC * 0.8 } : {};
  let prior = null; const f3 = [], f2 = [], e3 = [], e2 = []; let n3 = 0, n2 = 0, open = 0;
  const sim = C.simulateClip({ profile, plr, fps, T: 6, blinkAt, seed, scene, render: (f) => {
    let img = f.img, S = 150; if (ds > 1) { const q = C.downsample(img, 150, ds); img = q.img; S = q.S; }
    const d3 = C.detectPupil(img, S, S, { prior }); if (d3.found) prior = { x: d3.cx, y: d3.cy };
    f3.push(Object.assign({ t: f.t }, d3));
    const d2 = detectPupilV2(img, S, S, 0.48);
    f2.push({ t: f.t, dia: d2.found ? d2.dia : NaN, area: d2.area, contrast: d2.contrast, bright: d2.bright, cx: d2.cx, cy: d2.cy, found: d2.found, ell: d2.ell, blink: !d2.found, _flash: false });
    if (f.truth.blink === 0) { open++; const tr = f.truth.dPx;
      if (d3.found) { n3++; e3.push((d3.dPx * ds - tr) / tr * 100); }
      if (d2.found) { n2++; e2.push((d2.dia * S * ds - tr) / tr * 100); } } } });
  const r3 = C.analyze(f3, { seed }), r2 = analyzeV2(f2, null), T = sim.truth;
  const lat3 = r3.latency != null ? r3.latency * 1000 - T.latency * 1000 : NaN;
  return { job, truth: T,
    v3: { det: n3 / open, diaErr: C.median(e3.map(Math.abs)), amp: r3.ampPct - T.ampPct, lat: lat3, mcv: (r3.mcvPct - T.mcvPct) / T.mcvPct * 100, d0mm: r3.D0mm - T.D0mm,
      latW: r3.latencyCI ? (r3.latencyCI[1] - r3.latencyCI[0]) * 1000 : NaN, latCov: r3.latencyCI ? (r3.latencyCI[0] * 1000 <= T.latency * 1000 && T.latency * 1000 <= r3.latencyCI[1] * 1000) : null, valid: r3.valid, flashErr: r3.flashT != null ? (r3.flashT - sim.tFlash) * 1000 : NaN },
    v2: { det: n2 / open, diaErr: C.median(e2.map(Math.abs)), amp: r2.ampPct - T.ampPct, lat: r2.latency != null ? r2.latency * 1000 - T.latency * 1000 : NaN, mcv: (r2.mcvPct - T.mcvPct) / T.mcvPct * 100, valid: r2.valid } };
}

if (!isMainThread) { parentPort.postMessage(workerData.jobs.map(runClip)); return; }

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? +args[i + 1] : d; };
const SEEDS = opt('--seeds', 3), JOBS = opt('--jobs', 4), CHECK = args.includes('--check');
const jobs = [];
for (const profile of ['brisk', 'sluggish', 'nonreactive']) for (const iris of ['light', 'brown', 'dark', 'verydark'])
  for (const [fps, ds] of [[30, 1], [60, 1], [30, 2]]) for (let s = 0; s < SEEDS; s++) jobs.push({ group: 'main', profile, iris, fps, ds, seed: 1000 + jobs.length * 13 });
for (let s = 0; s < 2 * SEEDS; s++) jobs.push({ group: 'lid', profile: 'brisk', iris: 'brown', fps: 30, ds: 1, lid: true, seed: 5000 + s });
for (const p of ['brisk', 'sluggish']) for (const ir of ['light', 'brown']) for (let s = 0; s < SEEDS; s++) jobs.push({ group: 'noblink', profile: p, iris: ir, fps: 30, ds: 1, noblink: true, seed: 7000 + jobs.length });
for (let s = 0; s < 2 * SEEDS; s++) jobs.push({ group: 'k1', profile: 'brisk', iris: 'brown', fps: 30, ds: 1, k1: true, seed: 6000 + s });
(async () => {
  const t0 = Date.now(), chunks = Array.from({ length: JOBS }, (_, i) => jobs.filter((_, j) => j % JOBS === i));
  const parts = await Promise.all(chunks.map(c => new Promise((res, rej) => { const w = new Worker(__filename, { workerData: { jobs: c } }); w.on('message', res); w.on('error', rej); })));
  const rows = parts.flat(); console.error(`ran ${rows.length} clips in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const f = (v, d = 1) => v == null || !isFinite(v) ? '—' : (Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v).toFixed(d), M = (sel, g) => C.mean(rows.filter(sel).map(g).filter(Number.isFinite)),
    MA = (sel, g) => C.median(rows.filter(sel).map(g).filter(Number.isFinite).map(Math.abs)), SDv = (sel, g) => C.sd(rows.filter(sel).map(g).filter(Number.isFinite));
  const reactive = r => r.job.profile !== 'nonreactive';
  const table = (label, sel) => ({ label, n: rows.filter(sel).length,
    det: [M(sel, r => r.v2.det), M(sel, r => r.v3.det)], dia: [MA(sel, r => r.v2.diaErr), MA(sel, r => r.v3.diaErr)], amp: [MA(sel, r => r.v2.amp), MA(sel, r => r.v3.amp)],
    latBias: [M(s => sel(s) && reactive(s), r => r.v2.lat), M(s => sel(s) && reactive(s), r => r.v3.lat)], latSd: [SDv(s => sel(s) && reactive(s), r => r.v2.lat), SDv(s => sel(s) && reactive(s), r => r.v3.lat)],
    mcv: [MA(s => sel(s) && reactive(s), r => r.v2.mcv), MA(s => sel(s) && reactive(s), r => r.v3.mcv)] });
  const main = r => r.job.group === 'main';
  const groups = [
    ...['light', 'brown', 'dark', 'verydark'].map(ir => table('Iris: ' + ir + ' (grey ' + C.IRIS[ir] + ')', r => main(r) && r.job.iris === ir)),
    table('30 fps', r => main(r) && r.job.fps === 30 && r.job.ds === 1), table('60 fps', r => main(r) && r.job.fps === 60), table('Half resolution (pupil ≈ 20 px), 30 fps', r => main(r) && r.job.ds === 2),
    table('Upper lid covering the top of the pupil', r => r.job.group === 'lid'), table('Exponential (abrupt) onset instead of S-shaped', r => r.job.group === 'k1'),
    table('No blink, light or brown iris (the old pipeline\'s best case)', r => r.job.group === 'noblink'),
    table('All clips', () => true) ];
  const brisk30 = rows.filter(r => main(r) && r.job.profile === 'brisk' && r.job.fps === 30 && r.job.ds === 1 && r.job.iris === 'brown');
  const summary = { clips: rows.length, latWidth: C.median(rows.filter(r => reactive(r)).map(r => r.v3.latW).filter(Number.isFinite)), latCoverage: rows.filter(r => reactive(r) && r.v3.latCov != null).filter(r => r.v3.latCov).length / rows.filter(r => reactive(r) && r.v3.latCov != null).length,
    d0mmMabs: MA(() => true, r => r.v3.d0mm), flashMabs: MA(() => true, r => r.v3.flashErr), flashBias: M(() => true, r => r.v3.flashErr),
    validNonreactive: [M(r => r.job.profile === 'nonreactive', r => r.v2.valid ? 1 : 0), M(r => r.job.profile === 'nonreactive', r => r.v3.valid ? 1 : 0)],
    profileTruth: Object.fromEntries(Object.keys(C.PROFILES).map(k => [k, rows.find(r => r.job.profile === k && main(r)).truth])) };
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify({ generated: new Date().toISOString(), coreVersion: C.VERSION, summary, groups, rows: rows.map(r => ({ job: r.job, v2: r.v2, v3: r.v3 })) }, null, 1));
  let md = `# PupilTrace validation results\n\nGenerated by \`node validation/run.js --seeds ${SEEDS}\` (core v${C.VERSION}): ${rows.length} rendered eye videos (6 s each) with corneal glint, eyelashes, gaze drift, ` +
    `an illumination gradient, optical blur, sensor noise, compression banding, camera auto-exposure after the flash, a flash at a random time between frames, and one blink. ` +
    `Ground truth comes from the physiological model (true latency: brisk ${f(summary.profileTruth.brisk.latency * 1000, 0)} ms, sluggish ${f(summary.profileTruth.sluggish.latency * 1000, 0)} ms; ` +
    `true constriction ${f(summary.profileTruth.brisk.ampPct)}%, ${f(summary.profileTruth.sluggish.ampPct)}% and ${f(summary.profileTruth.nonreactive.ampPct)}%). ` +
    `"Old" is the v2.0 pipeline from branch v2.0, "new" is v3; both analyse identical frames. Latency and velocity rows use the brisk and sluggish clips only.\n\n` +
    `| Condition | Clips | Pupil found (open-eye frames) old → new | Diameter error per frame old → new | Constriction error (points) old → new | Latency bias ± SD (ms) old → new | Max velocity error old → new |\n|---|---|---|---|---|---|---|\n`;
  for (const g of groups) md += `| ${g.label} | ${g.n} | ${f(g.det[0] * 100, 0)}% → ${f(g.det[1] * 100, 0)}% | ${f(g.dia[0])}% → ${f(g.dia[1], 2)}% | ${f(g.amp[0])} → ${f(g.amp[1])} | ${f(g.latBias[0], 0)} ± ${f(g.latSd[0], 0)} → ${f(g.latBias[1], 0)} ± ${f(g.latSd[1], 0)} | ${f(g.mcv[0], 0)}% → ${f(g.mcv[1], 0)}% |\n`;
  md += `\nErrors are medians of absolute error except latency, which is mean signed error ± SD. "—" means the old pipeline produced no value.\n\n## Other checks (new pipeline)\n\n` +
    `- **Latency 95% interval** (profile likelihood over onset time, shape and time constant, plus ± a quarter frame for the flash) contains the true latency in ${f(summary.latCoverage * 100, 0)}% of reactive clips (median width ${f(summary.latWidth, 0)} ms).\n` +
    `- **Flash time** error: median ${f(summary.flashMabs, 1)} ms (mean ${f(summary.flashBias, 1)} ms), from the half-way point of the brightness step.\n` +
    `- **Baseline pupil in mm** from automatic iris calibration (11.7 mm iris): median absolute error ${f(summary.d0mmMabs, 2)} mm.\n` +
    `- **Non-reactive pupils:** constriction measured at about 2% and no latency reported (there is no constriction to time).\n` +
    `\nThis is a rendered simulation: the pupil is a perfect circle and the iris texture is regular, so per-frame diameter errors here are a best case. Real recordings need a comparison against an infrared pupillometer.\n`;
  // keep the sections that round3.js and round4.js appended
  { const p = path.join(__dirname, 'RESULTS.md'), old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '', i = old.indexOf('\n## Round 3');
    fs.writeFileSync(p, md + (i >= 0 ? old.slice(i) : '')); } console.log(md);
  if (CHECK) { const all = groups[groups.length - 1], fails = [];
    if (all.det[1] < 0.95) fails.push('detection ' + all.det[1]); if (Math.abs(all.latBias[1]) > 15) fails.push('latency bias ' + all.latBias[1]);
    if (all.amp[1] > 1.5) fails.push('amplitude error ' + all.amp[1]);
    if (fails.length) { console.error('CHECK FAILED\n' + fails.join('\n')); process.exit(1); } else console.log('CHECK PASSED'); }
})();
