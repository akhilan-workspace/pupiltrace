# PupilTrace — Quantitative Pupillary Light Reflex (PLR) Analyzer

> An educational / research prototype that turns the subjective bedside
> "shine-a-light-and-look" pupil exam into objective, confidence-gated metrics
> from ordinary video.
> **Not a medical device. Not for diagnosis or patient care.**

PupilTrace is the companion to **CapScope** (capillary refill time): same idea — track a
region property over time, detect a stimulus event, extract clinically meaningful
curve features with a confidence score — but a different domain: the **neurological
pupil exam** instead of skin perfusion.

---

## What's new in v2 (realism pass)

v1 detected the pupil as "the largest dark blob," which only survives a perfectly clean eye.
v2 makes the detector and the simulation behave like the real thing:

- **Robust pupil segmentation** that survives real-eye artifacts:
  - **Corneal-reflection (glint) removal** — the bright specular dot the light leaves on the
    cornea is erased by filling enclosed holes in the pupil mask, instead of splitting the pupil.
  - **Eyelash rejection** — a morphological *opening* severs the thin dark bridges that lashes
    form with the pupil before the largest component is taken.
  - **Ellipse fit via image moments** — tolerates the **upper eyelid occluding the top** of the
    pupil and off-axis gaze; reports axis ratio so heavy occlusion is flagged.
  - **Blink / occlusion rejection** — frames that fail validity (tiny, low-contrast, too
    elongated, or irregular) are excluded, interpolated, and **counted**.
- **A realistic eye simulation** that actually contains all of the above — corneal glint,
  eyelashes, partial lid occlusion, iris texture, gaze drift, an illumination gradient, sensor
  noise, and real **blinks** — so the detector is genuinely stress-tested (and you can watch the
  green ellipse track it).
- **Absolute pupil size in mm** via optional calibration to the ~11.7 mm horizontal iris
  diameter (so it reports e.g. *4.2 mm → 2.7 mm*, not just a percentage).
- **Anisocoria check** — tag measurements Left / Right; PupilTrace compares baseline size and
  constriction amplitude between the two eyes.
- **Sub-frame latency** (interpolated flash and onset crossings), **blink shading** on the chart,
  and a **live detection overlay** during analysis.

Verified: with all artifacts + blinks on, the detector still recovers the simulated amplitudes
(Brisk 35.7%, Sluggish 16.1%, Fixed 4.9%) and latency (~261 ms) at ~97% detection, while
correctly excluding the blink; a clip with no pupil is reported *invalid* (no fabricated number).

---

## 1. The problem (and why it's a good, under-explored project)

The **pupillary light reflex** — light in, pupil constricts — is on essentially every
neurological assessment: **traumatic brain injury, stroke, raised intracranial pressure,
brainstem herniation, drug effects (opioids), seizures, and ICU monitoring**. The reflex
arc is a classic teaching point (retina → optic nerve → pretectal nucleus → Edinger–Westphal
→ oculomotor nerve → sphincter pupillae).

Yet at the bedside it is graded **by eye with a penlight**: "PERRLA — pupils equal, round,
reactive to light." Studies show clinicians **systematically underestimate pupil size** and
**disagree** on whether a reaction is "brisk" or "sluggish," and they cannot see fast or
small changes at all. Dedicated **quantitative infrared pupillometers** (which compute the
proprietary *NPi*) solve this — but cost thousands and aren't everywhere.

That makes "objectively quantifying the PLR from a phone video" a genuinely **under-explored,
tractable** problem that lives at the intersection of **neurophysiology** and **computer
vision / signal processing** — and it pairs naturally with a perfusion analyzer to form a
small "quantify-the-subjective-bedside-test" toolkit.

---

## 2. The science behind it

A normal light-adapted PLR has a stereotyped shape over time:

```
diameter
  100% ─────────────●╮                    ← baseline (dark-adapted)
                     ╲                     ← rapid constriction
                      ╲___                 ← minimum (peak constriction)
                          ╲____            ← slow redilation back toward baseline
        flash↑  onset↑      ↑min
```

The features clinicians and pupillometers care about — all of which PupilTrace measures:

| Metric | Meaning | Typical normal |
|---|---|---|
| **Latency** | flash → start of constriction | ≈ 0.2–0.3 s |
| **Constriction amplitude** | `(baseline − minimum)/baseline` | ≈ 25–40% (relative) |
| **Max constriction velocity (MCV)** | steepest rate of constriction | high = brisk |
| **75% redilation time / τ** | how fast it recovers afterwards | — |

PupilTrace reports these **relative** (scale-free), so the dynamics need no physical
calibration. It *also* reports **absolute mm** when you enable calibration to the ~11.7 mm
horizontal iris diameter (with a slider for how much of your circle the iris fills).

### Getting pupil size out of pixels (the realistic v2 pipeline)
For each frame, inside the eye region you draw, PupilTrace:
1. Converts the region to grayscale and picks a threshold from the region's own statistics:
   `thr = min + frac·(median − min)`, where `frac` is the **pupil-contrast slider** (raise it
   for dark/brown irises). The threshold is *per-frame*, so the flash brightening the eye does
   **not** fake a size change — only real constriction moves the curve.
2. **Morphological opening** (erode→dilate) severs the thin dark bridges that **eyelashes**
   form, so they don't get merged into the pupil.
3. Takes the **largest connected component** (4-neighbour flood fill) = the pupil.
4. **Fills enclosed holes** in that component — this erases the **corneal light reflection**
   (the bright glint the penlight leaves on the cornea), which would otherwise punch a hole
   through the pupil and corrupt its area.
5. Fits an **ellipse from image moments** (centroid + second moments → semi-axes + orientation).
   The ellipse tolerates the **upper eyelid covering the top** of the pupil and off-axis gaze.
6. Pupil area → equivalent diameter `d = 2·√(area/π)`, stored as a fraction of the ROI width
   (so mm calibration is just `d_frac · iris_mm / iris_fill`).
7. **Validity gate** → a frame is rejected (blink / heavy occlusion) if the blob is tiny,
   low-contrast, too elongated (axis ratio < 0.48), or irregular (fill ratio < 0.55). Rejected
   frames are interpolated for the curve, **counted as blinks**, and shaded on the chart.

### Detecting the flash (so latency is automatic)
The mean brightness of the eye region jumps when the light hits it. PupilTrace finds that
brightness step and calls it the flash instant; latency = (constriction onset − flash). If no
clear flash is seen, latency is reported as unavailable (and you can set the flash time by
clicking the chart).

### Curve fitting
The **redilation** phase is fit with the same **separable nonlinear least-squares** exponential
as CapScope (`d(t) = C − A·e^−(t−t₀)/τ`, linear in `(C, A)` for each τ, 1-D search over τ),
giving a redilation time constant.

---

## 3. Running it

Pure client-side HTML/JS/Canvas — **no build, no server, no dependencies.**

- **Easiest:** double-click `index.html` (runs from `file://`).
- **Or serve it** (needed for webcam, which the browser blocks on `file://`):
  ```bash
  cd PupilTrace
  python3 -m http.server 4179
  # open http://localhost:4179
  ```

### Three ways to feed it data
1. **Simulate** — `Brisk / Sluggish / Non-reactive` buttons synthesize an eye whose pupil
   follows the PLR model (with a flash and noise) and run the *entire real detector* on the
   rendered frames. Best for understanding the curve.
2. **Upload** ≈5–8 s of one eye in dim light: hold steady, **flash a light across the eye
   once**, keep filming as it reacts.
3. **Webcam** — record a 7-second clip directly (needs `http(s)://`).

Drag a tight **circle around one eye**, set the **pupil-contrast** slider if the iris is dark,
and click **Analyze**. Export the **signal CSV**, **report JSON**, or **chart PNG**.

> **Honest caveat:** webcam pupillometry is *hard*. Real clinical devices use **infrared**
> light, in which even brown irises look bright and the pupil is a crisp black disc. In normal
> visible light, dark irises have low pupil/iris contrast — PupilTrace surfaces this via the
> **contrast** and **detection-rate** metrics and will report *Poor confidence* rather than a
> fake number.

---

## 4. Using it *as a student research project*

**Research question.** *Can a video-derived PLR detect reduced/asymmetric reactivity that the
naked-eye penlight exam misses, and how reproducible is it?*

**Hypotheses**
- H1: PupilTrace constriction amplitude tracks a known stimulus strength (brighter flash ⇒
  larger, faster constriction).
- H2: It distinguishes brisk vs. sluggish responses more reproducibly than observer grading.
- H3: It detects **anisocoria** (left/right asymmetry) by analyzing each eye and comparing.

**Ethical self-experiment protocol** (healthy volunteers; nothing unsafe)
- **Dark-adapt** ~30 s, then deliver a controlled flash (fixed phone torch at fixed distance).
  Record the eye. Vary flash **intensity** or **dark-adaptation time** to span a range of
  amplitudes.
- Compare **left vs right** eye, and **direct vs consensual** response (light one eye, film the
  other).
- Have observers also grade "brisk/sluggish" blindly for comparison.
- *Never* shine bright/sustained light into eyes; use brief, comfortable flashes only.

**Analysis from the exported CSV/JSON**
- **Bland–Altman** vs. a second method or a second observer's grading.
- **Test–retest** reproducibility (repeat measures → mean ± SD, built in).
- **Stimulus–response** curve: amplitude/MCV vs. flash intensity.
- **Anisocoria** index: |amp_L − amp_R|.
- Sensitivity to the **contrast threshold**, ROI placement, frame rate, and iris colour.

**What to write up**: the reflex-arc neurophysiology, the CV pipeline, your reproducibility
results, and — honestly — the failure modes (§6). The infrared-vs-visible-light limitation is
itself a great discussion point.

---

## 5. Engineering notes (the non-obvious bits)

- **Relative threshold beats global threshold.** A per-frame threshold derived from that
  frame's own min/median makes the measurement robust to the brightness jump at the flash and
  to slow lighting drift — only genuine constriction changes the detected area.
- **Largest connected component, not raw dark-pixel count.** Flood-filling the biggest dark
  blob rejects eyelashes/shadows that a simple pixel count would wrongly include.
- **Onset detection mirrors CapScope's release detection.** The pupil sits near baseline, then
  drops; onset = the last sample still near baseline before the descent, so latency isn't
  polluted by the flat pre-flash segment.
- **Confidence, not just a number.** Detection rate, pupil/iris contrast, signal-to-noise,
  motion (centroid jitter), and whether a flash was found combine into **Good / Fair / Poor**.
  A non-reactive pupil reads *"Good confidence + non-reactive"* — confidence measures **signal
  quality, not clinical normalcy**, so the alarming case is flagged, not hidden.
- **Scale-free by design.** Reporting % of baseline and per-second velocities means no
  pixels-to-mm calibration is required for the clinically relevant quantities.

---

## 6. Limitations (be upfront about these)

- **Iris colour / visible light** is the dominant limitation: dark-brown irises have low
  pupil-iris contrast, so the threshold can leak onto the iris. The **contrast** metric and
  **pupil-contrast slider** address it, and infrared is what real devices use — but visible-light
  measurement of very dark eyes will still be Fair/Poor confidence.
- **Gaze & large motion.** v2 tolerates gentle gaze drift (the blob is found wherever it sits in
  the ROI, and the ellipse tracks it), but the pupil leaving the ROI, or rotation, still defeats
  it; the **motion** metric downgrades confidence.
- **Corneal reflection** is removed by hole-filling, but a *huge* glint touching the pupil edge
  (e.g. a ring light) can still bite into the boundary.
- **mm calibration is approximate** — it assumes the iris ≈ 11.7 mm and that you set the
  "fills %" correctly; it is not a substitute for a calibrated device.
- **Not validated** against a reference pupillometer. The "reactivity index" is an illustrative
  heuristic and is explicitly **not** the proprietary clinical NPi.

## 7. Possible extensions

- **Infrared capture** (a cheap IR webcam + IR LED) — the single biggest accuracy upgrade.
- **Both eyes in one frame simultaneously** (v2 already compares L/R across saved measurements;
  doing both ROIs in one pass would enable true **consensual**-vs-**direct** testing).
- **RAPD / swinging-flashlight test** and **hippus** (spontaneous oscillation) analysis.
- **RANSAC ellipse fit on the boundary** (vs. moment-based) for heavy partial occlusion.
- Combine with **CapScope** into one "objective bedside-signs" toolkit.

> Already added in v2: glint removal, eyelash rejection, ellipse fit for occlusion, blink
> rejection, mm calibration, and the L/R anisocoria comparison.

---

## 8. Selected reading (verify before citing)

- Larson MD, Behrends M. *Portable infrared pupillometry: a review.* Anesth Analg, 2015.
- Kerr RG et al. *Underestimation of pupil size by critical-care and neurosurgical nurses.*
- NPi / neurological pupil index literature on pupillometry in raised intracranial pressure.
- Reflex-arc neuroanatomy: retina → pretectum → Edinger–Westphal → CN III → sphincter pupillae.

---

### Files
- `index.html` — the entire app (UI + pupil detector + analysis + chart + export).

**Disclaimer:** PupilTrace is for education and methods research only. It is not a medical
device, has not been clinically validated, does not compute any proprietary clinical index,
and must never be used to make decisions about a real person's health or eyes.

---

Built by Akhilan S K (B.S. Medical Sciences and Engineering, IIT Madras). Part of a small set of tools that turn subjective bedside tests into measured numbers, alongside [PupilTrace](https://github.com/akhilan-workspace/pupiltrace), [DDKScope](https://github.com/akhilan-workspace/ddkscope) and [NerveSpeed](https://github.com/akhilan-workspace/nervespeed).
