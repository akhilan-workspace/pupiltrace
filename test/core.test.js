'use strict';
const test = require('node:test'), assert = require('node:assert');
const C = require('../core.js');

test('detector: sub-pixel diameter on a rendered dark-brown eye', () => {
  const sc = C.makeScene({ irisGray: C.IRIS.dark, seed: 4 });
  const img = C.renderEye(sc, { dPx: 44.4, lit: 0, gain: 1 }, C.mulberry32(4));
  const d = C.detectPupil(img, sc.S, sc.S);
  assert.ok(d.found); assert.ok(Math.abs(d.dPx - 44.4) < 0.5, 'dPx ' + d.dPx);
  assert.ok(Math.abs(2 * d.irisR - 2 * sc.irisR) < 3, 'iris ' + d.irisR);
});
test('detector: closed eye is not a pupil', () => {
  const sc = C.makeScene({ seed: 5 });
  const img = C.renderEye(sc, { dPx: 44, blink: 1 }, C.mulberry32(5));
  assert.strictEqual(C.detectPupil(img, sc.S, sc.S).found, false);
});
test('end to end: brisk response, latency within 30 ms and amplitude within 1 point', () => {
  let prior = null; const fr = [];
  const sim = C.simulateClip({ profile: 'brisk', fps: 30, T: 4, seed: 21, scene: { irisGray: C.IRIS.brown }, render: f => {
    const d = C.detectPupil(f.img, 150, 150, { prior }); if (d.found) prior = { x: d.cx, y: d.cy }; fr.push(Object.assign({ t: f.t }, d)); } });
  const r = C.analyze(fr);
  assert.ok(r.valid); assert.ok(Math.abs(r.ampPct - sim.truth.ampPct) < 1, 'amp ' + r.ampPct);
  assert.ok(Math.abs(r.latency - sim.truth.latency) < 0.03, 'lat ' + r.latency);
  assert.ok(r.latencyCI[0] <= r.latency && r.latency <= r.latencyCI[1]);
});
test('non-reactive pupil: no latency is reported', () => {
  let prior = null; const fr = [];
  C.simulateClip({ profile: 'nonreactive', fps: 30, T: 4, seed: 22, render: f => { const d = C.detectPupil(f.img, 150, 150, { prior }); if (d.found) prior = { x: d.cx, y: d.cy }; fr.push(Object.assign({ t: f.t }, d)); } });
  const r = C.analyze(fr); assert.ok(r.ampPct < 5); assert.strictEqual(r.latency, null);
});

test('round 3: oval pupil from a side view is sized by area and the mm scale corrects the angle', () => {
  const sc = C.makeScene({ seed: 9, yawDeg: 40 }), dPx = 40;
  const img = C.renderEye(sc, { dPx }, C.mulberry32(9));
  const d = C.detectPupil(img, sc.S, sc.S);
  const eq = dPx * Math.sqrt(sc.squash);
  assert.ok(d.found, d.why);
  assert.ok(Math.abs(d.dPx - eq) / eq < 0.01, 'dEq ' + d.dPx + ' vs ' + eq);
  assert.ok(Math.abs(d.aspect - sc.squash) < 0.03, 'aspect ' + d.aspect);
  const mm = d.dPx * C.HVID_MM / (2 * d.irisR), mmTrue = dPx / sc.pxPerMm;
  assert.ok(Math.abs(mm - mmTrue) / mmTrue < 0.02, 'mm ' + mm + ' vs ' + mmTrue);
});

test('round 4: a flash train is split and averaged', () => {
  let prior = null; const fr = [];
  const sim = C.simulateClip({ profile: 'brisk', fps: 30, T: 18, flashes: [1.5, 9.5], lightOn: 2, seed: 8, scene: { irisGray: C.IRIS.brown }, render: f => {
    const d = C.detectPupil(f.img, 150, 150, { prior }); if (d.found) prior = { x: d.cx, y: d.cy }; fr.push(Object.assign({ t: f.t }, d)); } });
  const r = C.analyzeTrain(fr, {});
  assert.strictEqual(r.flashes.length, 2);
  assert.ok(Math.abs(r.latency - sim.truth.meanLatency) < 0.03, 'lat ' + r.latency);
});

test('round 5: a blink after a single flash is not counted as a second flash', () => {
  let prior = null; const fr = [];
  C.simulateClip({ profile: 'brisk', fps: 30, T: 6, blinkAt: 4.6, seed: 0x51 + 5 * 13 + 30, scene: { irisGray: C.IRIS.brown, noise: 6, blur: 1, jpegStep: 3 }, render: f => {
    const d = C.detectPupil(f.img, 150, 150, { prior }); if (d.found) prior = { x: d.cx, y: d.cy }; fr.push(Object.assign({ t: f.t }, d)); } });
  assert.strictEqual(C.analyzeTrain(fr, {}).flashes.length, 1);
});

test('round 6: compareMeasurements combines latency intervals and ignores sub-point constriction differences', () => {
  const A = { latency: 0.23, latencyCI: [0.22, 0.24], ampPct: 38.0, ampSE: 0.05 }, B = { latency: 0.27, latencyCI: [0.26, 0.28], ampPct: 38.3, ampSE: 0.05 };
  const c = C.compareMeasurements(A, B);
  assert.ok(c.latency.changed && Math.abs(c.latency.change - 0.04) < 1e-9);
  assert.ok(!c.amp.changed, 'a 0.3 point difference is not a change');
  assert.ok(C.compareMeasurements(A, Object.assign({}, B, { ampPct: 30 })).amp.changed);
});
