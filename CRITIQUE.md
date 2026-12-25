# PupilTrace — hard self-review

A reviewer-style critique of my own tool, written as harshly as I could, followed by what I changed
and the evidence. Every number here comes from `node validation/run.js` (see
`validation/RESULTS.md`), so it can be rerun.

## Round 1 critique of v2.0 (December 2026)

Severity: **[major]** would make a reviewer doubt the result; **[minor]** weakens it; **[code]** engineering.

1. **[major] The quoted latency is biased, and the README hides it.** README and CV say the detector
   "recovers … latency (~261 ms)". The simulated *true* latency is **230 ms**. The onset is defined as
   the crossing of baseline − 10% of the amplitude on a 100 ms moving average, which is always late:
   +31 ms for the brisk case and +58 ms for the sluggish case (true 400 ms, measured 458 ms).
   Latency is the most clinically used PLR timing feature; a 13–15% systematic error matters.
2. **[major] Maximum constriction velocity is badly under-estimated.** True MCV in the brisk case is
   ≈ 238 %/s; v1 reports 181 %/s (−24%) because it differentiates a smoothed, frame-rate series.
3. **[major] The simulation avoids the real problem.** README §6 says iris colour / low pupil–iris
   contrast is the *dominant* limitation, yet every simulated eye has the same high-contrast brown
   iris (grey 120 vs pupil 24). 97% detection on that eye says nothing about dark-brown irises,
   which are the majority in India. Contrast must be a swept variable.
4. **[major] Diameter from blob area is biased under eyelid occlusion.** With the upper lid covering
   the top of the pupil, area → diameter under-reads, and the occluded *fraction* changes as the pupil
   constricts, so the bias does not cancel in the percentage amplitude. The moment-based ellipse is
   biased in the same way.
5. **[major] Real cameras fight the flash.** Phone auto-exposure dims the image within a few hundred
   milliseconds of a light step, changing every grey level the threshold depends on. The simulator
   has no auto-exposure, no partial-exposure flash frame, and the flash always lands exactly on a frame
   boundary, so flash timing is never actually tested.
6. **[major] Frame timing from video seeking is unreliable.** `sampleVideo()` seeks to `i·dt`;
   browsers snap seeks to decodable frames, so the timestamps used for latency can be off by a frame.
7. **[minor] The constriction model is unphysiological.** Constriction starts with an instantaneous
   step in velocity (pure exponential). Real constriction starts smoothly (S-shaped), which makes
   threshold-based onset detection even later.
8. **[minor] Fragile threshold.** `gmin + frac·(median − gmin)` uses the single darkest pixel, which is
   one noise sample.
9. **[minor] mm calibration is manual and error-prone** ("how much of the ROI does the iris fill?"),
   when the iris edge is visible and can be measured.
10. **[minor] Blinks are modelled as instantaneous full closures** for exactly 0.22 s; real blinks and
    partial blinks sweep the lid down and up, producing half-occluded frames.
11. **[code] Single inline script, detector tied to `<canvas>`, no tests**, numbers in the README not
    reproducible by anyone else.
12. **[minor] README over-claims novelty.** Smartphone pupillometry is an active research area (for
    example PupilScreen, Mariakakis et al., 2017). The honest contribution is an open,
    browser-only pipeline with a published, adversarial validation.
13. **[major] Found during validation: blink rejection leaned on the simulator.** v2.0's simulation
    passed each frame's true blink state to the analysis (`blink: inBlink`), so blinks were always
    excluded in the demo. On real video, `blink` is only "pupil not found"; a half-closed lid often
    *is* found as a small dark blob, and the minimum of the curve then lands on the blink. On the new
    renderer this made v2.0 report 55–95% "constriction" for clips whose true value was 17–38%.

## Response to round 1 (v3.0)

Numbers are from `validation/RESULTS.md` (132 rendered eye videos) unless stated.

| # | What changed | Evidence |
|---|---|---|
| 1 | Latency comes from a constriction model fitted to the raw diameters (onset model-averaged over three onset shapes), timed against a sub-frame flash estimate. | Mean latency error −2 ± 13 ms over all clips; on v2.0's best case (no blink, light or brown iris) v2.0 was +92 ± 32 ms and v3 −1 ± 12 ms. |
| 2 | Peak constriction velocity is taken from the fitted model, not from differentiating a smoothed series. | Median error 1% (v2.0: 7% on its best case, far worse with blinks). |
| 3 | The renderer sweeps iris shade from light (grey 150) to very dark (45); the detector classifies grey levels into pupil, iris, skin and sclera before thresholding. | Diameter error per frame 0.07–0.26% from light to very dark; v2.0 locked onto the iris on dark irises (152% error). |
| 4 | Diameter comes from a RANSAC circle through sub-pixel edge points, so points on the eyelid, lashes or glint are discarded instead of shrinking the area. | Drooping lid: constriction error 46.1 → 0.4 points. |
| 5 | The renderer adds camera auto-exposure after the flash and a partial-exposure frame with the flash landing at a random time between frames; the flash time is the half-way point of the brightness step, and the model allows a small edge shift at the flash. | Flash timing error median 2.8 ms. |
| 6 | Uploaded and recorded videos are sampled with `requestVideoFrameCallback`, which gives each decoded frame's own media time (seeking is only a fallback). | End to end through a real VP8 WebM in headless Chrome: latency 229–233 ms in 4 of 5 runs, 214 ms in one (true 230 ms). |
| 7 | The reflex model has an S-shaped onset ((1 − e^{−t/τ})^k with k = 2) and partial redilation under continued light; an exponential-onset variant tests robustness. | See the onset-shape row in RESULTS.md. |
| 8 | Threshold from k-means class centres, not the single darkest pixel. | — |
| 9 | Millimetres from the measured iris edge (near-horizontal rays, avoiding the lids). | Baseline pupil median error 0.01 mm in simulation. |
| 10 | Blinks sweep the lid down and up over 230 ms, producing half-occluded frames. | — |
| 11 | Detector and analysis moved into `core.js`, working on grey buffers (no canvas), shared by the app, the unit tests and the validation. | — |
| 12 | README describes prior work and the actual contribution. | — |
| 13 | Blink rejection now uses only the data: runs of missing frames (± 2 frames), a Hampel filter, and a robust local line that removes runs of false detections. | Constriction error 21.4 → 0.1 points across all clips; the two 60 fps clips where blinks first slipped through (found by the validation) are now correct. |

**Also found and fixed while validating v3 itself:** a residual-bootstrap latency interval covered the
truth in only 46% of clips; it was replaced by a profile-likelihood interval over onset time, onset
shape and time constant, now 94% (median width 22 ms). Slow (sluggish) responses were sometimes 60 ms
early because two onset shapes fitted almost equally well; model averaging fixed that.

## Round 2 critique of v3.0

1. **[major] Still no real eyes.** The renderer draws a perfectly circular pupil and a regular iris with
   no corneal refraction or specular clutter; per-frame errors of 0.1–0.3% are a best case. The test that
   matters is a Bland–Altman comparison with an infrared pupillometer.
2. **[minor] Abrupt onsets.** If the true onset is exponential (abrupt), 30 fps can't resolve its
   instantaneous peak: velocity is under-estimated by ~30% and latency is ~13 ms early.
3. **[minor] Very dark irises** keep a small early latency bias (−15 ± 19 ms) from the lower contrast.
4. **[minor] Speed.** Uploaded videos are sampled at half playback speed for reliable frame callbacks,
   so a 6 s clip takes about 12 s to process.
5. **[code] No automated tests** ran on each change.

## Response to round 2

- (5) Added `test/core.test.js` (sub-pixel diameter and iris size on a rendered dark-brown eye, a closed
  eye is not a pupil, an end-to-end brisk response, no latency for a non-reactive pupil) and a GitHub
  Actions workflow that runs the tests and a reduced validation on every push.
- (2) Velocity is now the Akaike-weighted average over onset shapes rather than the single best shape;
  it did not remove the bias on abrupt onsets (still ~30%), so the limitation is stated in the README
  rather than hidden.
- (1), (3), (4) are documented as limitations; (1) needs a lab with an infrared pupillometer.
