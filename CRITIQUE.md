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

## Round 3 critique (harsher)

1. **Every simulated pupil was a perfect circle seen straight on.** A phone held slightly to the side makes the pupil and iris look oval. The circle fit then throws away a large share of edge points, reports a wrong size and flickers between found and not found. Tested: 25° off-axis gave a latency bias of +153 ± 157 ms; 40° gave a 23% size error and a 38% mm error.
2. **The mm scale mixed directions.** The iris was measured along horizontal rays, but the pupil as a circle. With the camera to the side, the horizontal iris shrinks and the pupil does not shrink the same way.
3. **Irregular pupils** (after eye surgery, or iris tissue changes) were never tested: a circle fit misreads them by about 3.6%.
4. **Hippus was a token 0.04 mm.** Real spontaneous pupil oscillation can be several times larger. With ±0.15 mm, latency scattered by about ±60–75 ms and, in a first 8-clip check, the 95% interval covered the truth in only 6 of 8 clips (75%), because the likelihood interval treated slow wobble as independent noise.
5. **A flexible outline must not accept a closed eye.** (Found while fixing 1: the first version of the outline fit called a lash line a pupil.)

## Round 3 responses

| # | Change | Evidence (validation/round3.js, 40 clips per model) |
|---|---|---|
| 1 | The renderer can turn the camera to the side (`yawDeg`) and draw irregular outlines (`irreg`). The detector fits the pupil outline as radius vs angle: a circle plus an oval term, plus two more harmonics only when they clearly fit better (BIC). RANSAC still rejects lid, lash and glint points; the rays are cast again from the corrected centre. Diameter is area-equivalent. | 25°: size error 4.1% → 0.12%, latency bias +153 ± 157 → −10 ± 20 ms, CI coverage 75% → 100%. 40°: 22.9% → 0.21% size, 38% → −0.3% mm |
| 2 | mm scale now divides the iris radius by the pupil radius along the same rays, so the side view squashes both alike. | 40° mm error 38% → −0.3% |
| 3 | Covered by the outline fit. | Size error 3.6% → 0.14%; mm stays 3.5% off (the iris scale reads one direction), which is smaller than the ±4% person-to-person spread of iris size |
| 4 | The likelihood bound now uses an effective sample size from the residuals' lag-1 autocorrelation. A new check measures how much the pupil wandered before the flash; above 10% of the response the result gets a note. Hippus amplitude and two frequencies are simulator options. | Coverage 6/8 before → 16/16 after with ±0.15 mm hippus; latency spread stays about ±56 ms because hippus is physiology, so the README says to average several flashes |
| 5 | Outlines flatter than 0.6 or with more than 15% higher-harmonic raggedness are rejected. | Closed-eye unit test passes |

Full 132-clip validation re-run with the new fit: overall latency −3 ± 13 ms (was −2 ± 13), CI coverage 93% (was 94%), diameter error 0.14% (was 0.13%), lid clips latency +6 ± 14 → −1 ± 8 ms. `run.js --check` passes.

## Round 4 critique

1. **One flash is one noisy sample.** Round 3 showed hippus alone spreads a single latency by about ±56 ms, and the README's only answer was "average several flashes" while the app could analyse only one.
2. **A bias was hiding in the averages.** Split by profile, the 132-clip validation shows sluggish pupils read about 9 ms early (−8.9 ± 17.3 ms at 30 fps) while brisk ones are unbiased (+1.4 ± 8.0 ms). The cause: for a slow, small response the data can't tell the onset shapes apart, and when the steeper shape (k = 3) wins the Akaike weighting, the onset moves about 45 ms earlier.
3. **Turning the light off was never simulated.** A phone torch flashed for 1 s cuts a sluggish constriction short.

## Round 4 responses

| # | Change | Evidence (validation/round4.js, 20 clips of 30 s, 4 flashes 8 s apart, light on 2 s) |
|---|---|---|
| 1 | `analyzeTrain` finds every flash (and ignores the camera re-brightening after the light goes off), analyses each on its own window, leaves out flashes where the pupil was still settling, and averages. The UI shows the average and each flash. The simulator gained flash trains (`flashes`, `lightOn`, `latJitter`) with redilation in the dark. | Latency scatter with strong hippus: brisk ±17 → ±5 ms, sluggish ±192 → ±25 ms; all 4 flashes found in every clip; UI test on a 3-flash clip: 231 ms (true 230) |
| 2 | Not removed: averaging cannot cancel a bias every flash shares (sluggish: −13 ± 16 one flash → −20 ± 7 averaged). Instead the averaged 95% interval is never narrower than a typical single-flash interval, because the onset-shape doubt is shared by all flashes. For sluggish pupils, coverage of the averaged interval went from 40–60% (before this change) to 100%, at the cost of a wider interval. | Same table |
| 3 | Tested: with the light on only 1 s, sluggish constriction drops from about 17% to 14%. README now says to keep the light on at least 2 s and wait at least 8 s between flashes. | Debug runs in this round |

Still open: the sluggish-pupil early bias. Two attempts were rejected: removing a pre-flash trend made it worse (−49 ms), and a threshold-based onset changes what "latency" means. Real recordings are needed to know which onset shape real pupils follow.

## Round 5 critique

1. **Is the sluggish-pupil early bias a tuning problem or a limit of the data?** Round 4 left it open.

## Round 5 response

Tested on 48 rendered clips (brisk and sluggish pupils whose true onset shape is k = 1, 2 or 3; 8 clips each), with the fit window ending at 85%, 95% or 100% of the drop:

| Fit window | Brisk k=2 | Sluggish k=2 | Brisk k=1 | Sluggish k=1 | Brisk k=3 | Sluggish k=3 |
|---|---|---|---|---|---|---|
| to 85% of drop (current) | +3 ± 2 ms | −13 ± 14 | −10 ± 13 | +2 ± 3 | +4 ± 2 | −1 ± 2 |
| to 95% | +4 ± 2 | −20 ± 22 | −4 ± 11 | +2 ± 2 | +6 ± 2 | +7 ± 3 |
| to 100% | −15 ± 3 | −41 ± 7 | −15 ± 16 | +4 ± 2 | +12 ± 2 | +23 ± 8 |

The current window is the best of the three. The early reading appears only when the true shape is k = 2 and the response is slow: then the data fit k = 3 almost as well, and in some clips k = 3 wins, which moves the onset earlier. Picking a favourite shape would remove the bias in this simulator but would only be tuning to it, since the onset shape of real pupils is not known. So this is left as a documented limit; the 95% interval contained the true latency in all 48 clips at the current setting, and the multi-flash average from round 4 keeps that interval honest.

## Round 5 critique, continued (found by looking at the app, not the numbers)

2. **A blink was counted as a second flash.** In the brisk demo (one flash, one blink), the new multi-flash summary said "2 flashes found … flash 2: not usable". A blink brightens the eye box for a moment because skin covers the dark iris, which looks like a light step.
3. **Two trimmed frames were counted as a blink.** The same demo reported 2 blinks for 1 real blink: two ordinary frames, removed as mild outliers before the flash, were counted as a blink.
4. **Validation tables printed "−0".**

## Round 5 responses, continued

- (2) A flash now has to stay lit: brightness must hold at least 30% of the step for 0.05–0.45 s afterwards (camera auto-exposure pulls it down, so not 50%). A blink falls back within that window. New unit test on the demo clip; the 4-flash validation still finds 4 of 4 flashes in every clip.
- (3) A run of rejected frames counts as a blink only if the pupil was lost or read more than 15% off its local median in it. The demo now reports 1 blink.
- (4) Formatters print 0, not −0. `run.js` now keeps the round 3 and round 4 sections when it rewrites RESULTS.md (it had dropped them).
- The full 132-clip validation was re-run. The simulator has drawn one extra random number per clip since round 4, so every clip's noise changed: overall latency is now −2 ± 14 ms (was −3 ± 13), interval coverage still 93%, and `run.js --check` passes. README tables use the new run.

## Round 6 critique

1. **Left-versus-right only compared baseline size.** Latency and constriction differences between eyes (or before and after) had no interval, so a reader couldn't tell a real difference from noise.
2. **Charts, the eye video and the flash-time slider had no text alternative or label** for screen readers.

## Round 6 responses

| # | Change | Evidence (`validation/compare.js`, 96 pairs of rendered clips) |
|---|---|---|
| 1 | `compareMeasurements`: change in latency (each interval turned into a standard error and combined) and in constriction (standard error from pre-flash scatter, shrunk for slow wobble). In the app: save two measurements, pick first and second. | Latency: 0–4% false alarms, a 40 ms difference found in every pair, interval coverage 96–100%. Constriction: the noise-based interval is slightly too narrow (83–96% coverage), so a difference under 1 point is never called a difference; with that rule, 0 false alarms and a drop from 38% to 30% found in every pair |
| 2 | `role="img"` descriptions on the canvases and a label on the slider. | Scorecard accessibility check passes |

## Round 7 critique

1. **Flickering room light was never tested.** In India most indoor lights run on 50 Hz mains and pulse 100 times a second. A phone camera in a bright room uses a short exposure, and its rolling shutter reads each row slightly later, so the frame shows dark and bright horizontal stripes that drift from frame to frame. Stripes across the eye change which pixels look like pupil, and the frame-to-frame brightness wobble hides the flash.
2. **The flash detector judged noise from frame-to-frame differences.** A brightness wobble that repeats every few frames inflates those differences far more than plain noise, so the detector became too cautious and missed a clear flash.

## Round 7 responses

| # | Change | Evidence (`validation/round7.js`, 12 rendered clips per row, each measured without → with the fix) |
|---|---|---|
| 1 | Renderer gained `flicker` (depth, frequency, exposure, rolling-shutter readout). `makeDeflicker` divides each row by its brightness relative to the median of the last 15 frames, where the drifting stripes average out; it acts only while the typical stripe depth stays above 4%, so clean video is untouched. The app runs it on every frame, reports the stripe depth, and the simulator has a "flickering tube light" option. | 30% flicker, short exposure: fake blinks 3.9 → 0 per clip, constriction error 5.0 → 0.2 points, latency coverage 58% → 92%. 60% flicker: flash found 1/12 → 12/12, fake blinks 8.9 → 0.2, coverage 8% → 92%. No flicker, or flicker with a normal exposure: identical results. |
| 2 | The flash detector now also measures noise as each frame's distance from the running median of the frames before it, takes the smaller of the two estimates, and skips the first 3 frames of a long clip (camera settling). | Main validation (132 videos), round 3, round 4 and the comparison check give the same results as before. |

Still open: very strong flicker (60%) leaves a −13 ms latency bias and wider intervals.

## Round 8 critique

1. **Only perfectly regular video was tested.** Phones drop frames when busy, record at a variable frame rate in dim light, and some players report frame times a few milliseconds off. Any step that assumed evenly spaced frames would bias latency.
2. **A gap right after the flash went unmentioned.** The onset is read in the half second after the flash; frames missing there make the latency far less certain, and the person was not told why.
3. **Timing errors were not in the interval.** If frame times are off by a few milliseconds, the latency is off too, but the interval assumed exact times.

## Round 8 responses

| # | Change | Evidence (`validation/round8.js`, 12 rendered clips per row) |
|---|---|---|
| 1 | Checked; no change needed, because every step uses each frame's own time. | 10% dropped frames: coverage 92%; variable 33/50 ms spacing: 92%; constriction error stays 0.2 points |
| 2 | Gaps in the video are counted; more than 60 ms missing in the 0.5 s after the flash lowers the rating to Fair with a note that says how much was missing. | 5 frames lost after the flash: warned in 12/12 clips, interval widens to about 110 ms and covers the truth in 100%; never warned on complete video |
| 3 | The latency interval widens by 2.5 times the timing wobble estimated from the spread of the intervals between frames. Complete, evenly timed video has no wobble, so its results are unchanged. | Frame times off by up to ±8 ms: coverage 83% → 92% |

Still open: with 10% of frames dropped at random the interval covers the truth in about 90% of clips (92% of 12 here, 90% of 20 in a larger run), a little below the 95% aimed for. Widening the interval by the missing time near the onset tripled its typical width for no real gain, so it was not kept.
