# PupilTrace — quantitative pupillary light reflex from ordinary video

> An educational / research prototype that turns the bedside "shine a light and look" pupil check into
> measured constriction, latency, constriction velocity and pupil size in millimetres, each with a
> confidence and a latency interval.
> **Not a medical device. Not for diagnosis or patient care.**

[![validation](https://github.com/akhilan-workspace/pupiltrace/actions/workflows/validate.yml/badge.svg)](https://github.com/akhilan-workspace/pupiltrace/actions/workflows/validate.yml)

<img src="docs/screenshot.png" width="360" alt="PupilTrace result on a simulated eye video">

*PupilTrace's result panel on a simulated eye video, with the simulation truth shown underneath.*

Part of a small set of tools that turn subjective bedside tests into measured numbers, with
[DDKScope](https://github.com/akhilan-workspace/ddkscope) and
[NerveSpeed](https://github.com/akhilan-workspace/nervespeed).

**v3 (December 2026)** is a rewrite after a hard self-review: see [CRITIQUE.md](CRITIQUE.md) for every
weakness found in v2.0 and how it was answered, and [validation/RESULTS.md](validation/RESULTS.md) for
the evidence. Headline changes:

- **Latency without the smoothing delay.** v2.0 read latency off a smoothed curve and was late by
  +31 ms on its own simulator and by about +90 ms on S-shaped (physiological) onsets. v3 fits a
  constriction model to the raw diameters: mean error **−2 ± 13 ms** across 132 test videos.
- **Works on dark irises.** v2.0's threshold locked onto a dark-brown iris instead of the pupil. v3
  separates grey levels into pupil, iris, skin and sclera classes and finds the pupil edge with
  sub-pixel rays and a RANSAC outline fit (circle plus oval) that ignores the glint, lashes and a
  drooping lid, and still works when the camera is off to one side.
- **Blinks are rejected, not measured.** v2.0's simulator told its analysis where the blinks were;
  on real video a half-closed lid was read as a tiny pupil, i.e. a huge "constriction". v3 rejects
  blinks from the data alone.
- **Millimetres automatically** from the iris edge (11.7 mm mean iris diameter), instead of a manual
  "how much of the box does the iris fill" slider.
- **Real frame timestamps** from `requestVideoFrameCallback` instead of approximate seeking.
- A **95% interval for latency**, a realistic **eye renderer** (dark irises, auto-exposure, partial
  blinks, blur, compression), and a validation script that compares old and new pipelines.

---

## 1. The problem

The pupillary light reflex is part of almost every neurological examination (head injury, stroke,
raised intracranial pressure, drug effects, ICU monitoring), yet it is usually graded by eye with a
penlight: subjective, poor at sizes, and blind to small or slow changes. Infrared pupillometers measure
it properly but are expensive. Smartphone pupillometry is an active research area (for example
PupilScreen, Mariakakis et al., 2017); this project is an open, browser-only pipeline with a published,
adversarial validation, built for learning and methods research.

## 2. Method

```
video frame → grey eye box (≤150 px)
  │ 4-class k-means on grey levels (pupil, iris, skin, sclera) → threshold between the two darkest
  │ morphological opening → dark component nearest the previous pupil centre
  │ 72 rays from its centre → sub-pixel pupil-edge crossings ("starburst")
  │ outline r(angle) = circle + oval (+ 2 more harmonics if they clearly fit better), by RANSAC
  │   (rejects points from the glint, lashes or eyelid) → re-centre, cast rays again, refit
  │ diameter = area-equivalent; flat (< 0.6) or ragged outlines are rejected as lids
  │ iris edge on near-horizontal rays, divided by the pupil radius on the same rays → mm scale (iris = 11.7 mm)
  ▼
per-frame diameter → blink rejection (missing runs ± 2 frames, Hampel filter, local robust line)
  ▼
flash time = half-way point of the brightness step (sub-frame)
constriction model: D0 → D0 + δ at the flash → D0 + δ − A·(1 − e^{−(t−t0)/τ})^k
  k ∈ {1,2,3} fitted separately, onset model-averaged with Akaike weights
latency = t0 − flash ; 95% CI = union of profile-likelihood intervals for plausible k, ± ¼ frame
  (n shrunk to an effective n when the residuals are correlated, e.g. by hippus)
max constriction velocity from the fitted model ; redilation: exponential fit, 75% recovery time
```

Why a model fit? A real constriction starts smoothly (S-shaped), so any threshold on a smoothed curve
fires late. Fitting the onset directly removes that delay. The small step δ at the flash absorbs the
apparent shift of the pupil edge when the lighting and the camera's exposure change.

## 3. Validation (summary)

`node validation/run.js` renders 132 eye videos (6 s each) from a physiological reflex model with a
corneal glint, eyelashes, gaze drift, an illumination gradient, optical blur, sensor noise, compression
banding, camera auto-exposure, a flash landing between frames, and a blink, across four iris shades,
30 and 60 fps, half resolution, a drooping lid and two onset shapes. The v2.0 pipeline
(`validation/legacy_v2.js`, copied from the `v2.0` branch) and v3 analyse identical frames.

| Condition | Latency error (mean ± SD), v2.0 → v3 | Constriction error (median), v2.0 → v3 |
|---|---|---|
| Light iris | +202 ± 119 ms → +4 ± 4 ms | 56.2 → 0.0 points |
| Brown iris | +142 ± 92 ms → −1 ± 11 ms | 25.5 → 0.2 |
| Dark-brown iris | +2,733 ms (iris detected as pupil) → −5 ± 11 ms | 23.7 → 0.1 |
| Very dark iris | +2,743 ms → −8 ± 24 ms | 12.5 → 0.1 |
| 60 fps | +1,492 ms → −5 ± 14 ms | 40.3 → 0.1 |
| Upper lid over the top of the pupil | +90 ± 17 ms → +1 ± 7 ms | 37.0 → 0.4 |
| **No blink, light/brown iris (v2.0's best case)** | **+93 ± 32 ms → −4 ± 13 ms** | 0.5 → 0.1 |
| All 132 clips | — → −2 ± 14 ms | 23.5 → 0.1 |

v3 also: latency 95% interval contains the truth in 93% of reactive clips (median width 24 ms); flash timed to a median
2.7 ms; baseline pupil in mm within a median 0.01 mm; no latency reported for non-reactive pupils.

**End to end through a real video file.** In headless Chrome, rendered frames were recorded with
`MediaRecorder` into a VP8 WebM, loaded back as a video and analysed through `requestVideoFrameCallback`:
latency 229–233 ms in four runs and 214 ms in one (true 230 ms), constriction 38.0% (true 38.3%),
baseline 5.19 mm (true 5.20 mm).

**Round 3 (`node validation/round3.js`)** adds a camera off to one side, an irregular pupil outline and
strong hippus. With the camera 40° to the side the old circle fit was 23% off on size and 38% off in mm;
the outline fit is 0.2% and 0.3% off. At 25° the old fit's latency bias was +153 ± 157 ms; now −10 ± 20 ms.
An irregular outline (±6%) drops from 3.6% to 0.1% size error, though the mm value stays 3.5% off
because the iris scale reads the pupil along one direction. Strong hippus (±0.15 mm) spreads latency by
±56 ms; the interval now widens to cover it (100% coverage) and the app warns.

**Round 4 (`node validation/round4.js`)**: a recording can now hold several flashes, which the app analyses
one by one and averages. With strong hippus, latency scatter falls from ±17 to ±5 ms (brisk) and from ±192 to
±25 ms (sluggish). Averaging cannot remove an early bias in sluggish pupils (about −10 to −20 ms, from the
onset shape being hard to pin down), so the averaged interval keeps the single-flash width for that doubt.

**Round 6 (`node validation/compare.js`)**: two saved measurements (left and right eye, or before and after)
can be compared. A 40 ms latency difference was found in every one of 24 rendered pairs, with 0–4% false
alarms when nothing differed; constriction differences under 1 point are not called a difference.

**Round 7 (`node validation/round7.js`)**: room lights on mains power pulse 100 times a second. With a short
exposure (a bright room) a phone's rolling shutter shows drifting dark and bright stripes. Before the fix,
strong flicker found the flash in only 1/12 clips, invented about 9 blinks per clip and put the constriction
7 points off. The app now removes the stripes row by row before finding the pupil: the flash is found in
12/12, fake blinks almost vanish and constriction is within 0.3 points. Clean video is left untouched and
gives identical results, and the app says when it saw flicker.

**Round 8 (`node validation/round8.js`)**: phone video is often uneven. Dropped frames, a variable frame
rate and frames lost just after the flash all keep the true latency inside the interval in 92–100% of clips,
because the analysis uses each frame's own time and the interval widens where frames are missing. Frame times
that are off by a few milliseconds used to cut coverage to 83%; the interval now widens by the measured timing
wobble (92%). Frames lost just after the flash are named in the quality notes (12/12).

The renderer still draws a regular iris and simple lighting, so these errors are a best case.
The decisive test is against an infrared pupillometer on real eyes.

## 4. Running it

Pure client-side HTML/JS, no build. Open `index.html` (upload and simulation work from `file://`); the
webcam needs `https://` or localhost: `python3 -m http.server 4180`.

1. **Upload** or **record** 5–8 s of one eye in dim light: hold steady, flash a light once, keep filming.
   Or **simulate** an eye (choose the iris shade, frame rate, blink and lid).
2. Drag a box around one eye with some white of the eye on both sides (for the mm scale).
3. **Analyze.** Read constriction, latency with its interval, velocity, redilation and pupil size; the
   chart shows the measured diameters, the fitted model, the flash and onset, and blink shading.
   Save left and right measurements for a size comparison. Export CSV, JSON or the chart.

Tests: `npm test` (unit tests) and `npm run validate` (the full validation, about 6 minutes on 4 cores).

## 5. Using it as a student research project

- Test–retest on volunteers (repeat clips, compare latency and constriction intervals).
- Stimulus–response: constriction and latency versus flash brightness or distance.
- Phone versus webcam, 30 versus 60 fps, room lighting, iris colour: where does confidence drop?
- If an infrared pupillometer is available in a lab, a Bland–Altman comparison is the real validation.

## 6. Limitations

- **Visible light and dark irises:** v3 works in the simulation down to very dark irises, but real
  dark-brown irises under visible light can have far less contrast than the renderer; infrared imaging
  is what clinical devices use.
- **Onset shape:** very abrupt (exponential) onsets at 30 fps give a latency bias of about −3 ms and a
  peak-velocity error of about 3% in 6 test clips; the instantaneous peak can't be resolved from 30 frames a second.
- **Very dark irises** give a small early latency bias (about −8 ± 24 ms) in the simulation.
- **Hippus** (spontaneous pupil oscillation) is real physiology, not detector error; it limits latency
  precision to tens of ms per trial. Record several flashes in one video (light on ≥ 2 s, ≥ 8 s apart);
  the app averages them.
- **Sluggish pupils read early** by about 10–20 ms in the simulation, because a slow, small onset fits
  several curve shapes almost equally well.
- **The mm scale assumes an 11.7 mm iris.** Real irises vary by about ±0.5 mm between adults (±4%),
  which is larger than any detector error here.
- **Phone cameras** adjust exposure and focus automatically; lock them if your camera app allows.
- **Not validated** against a reference pupillometer, and does not compute the proprietary NPi.

## 7. Files

- `index.html` — the app. `core.js` — renderer, detector and analysis (browser and Node).
- `validation/run.js`, `validation/legacy_v2.js`, `validation/RESULTS.md`, `validation/results.json`.
- `test/core.test.js` — unit tests. `CRITIQUE.md` — the self-review and responses.

**About the v2.0 numbers.** Earlier descriptions quoted v2.0's simulator results: 97% detection,
constriction amplitudes 35.7%, 16.1% and 4.9%, and a 261 ms latency. They are reproducible from tag
`v2.0`. The amplitudes matched that simulator's truth; the 261 ms latency was 31 ms later than its true
230 ms (CRITIQUE.md, point 1).

## 8. Reading (verify before citing)

- Larson MD, Behrends M (2015). Portable infrared pupillometry: a review. Anesth Analg 120:1242–1253.
- Li D, Winfield D, Parkhurst DJ (2005). Starburst: a hybrid algorithm for video-based eye tracking. CVPR Workshops.
- Fischler MA, Bolles RC (1981). Random sample consensus. Commun ACM 24:381–395.
- Mariakakis A et al. (2017). PupilScreen: using smartphones to assess traumatic brain injury. Proc ACM IMWUT 1(3).
- Mean horizontal visible iris diameter ≈ 11.7 mm.

**Disclaimer:** PupilTrace is for education and methods research only. It is not a medical device, has
not been clinically validated, does not compute any proprietary clinical index, and must never be used
to make decisions about a real person's health or eyes.

---

Built by Akhilan S K (B.S. Medical Sciences and Engineering, IIT Madras).
