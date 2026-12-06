# Vanish FX — QA Report (2026-12-06)

## 1. Executive summary
**Release assessment: PASS WITH LIMITATIONS.**
Core flows (join, camera lifecycle, vanish/return, pose state machine, attendance, live captions, Live AI error handling, HUD readability) work in a real Meet call and in automated tests. Several critical behaviours depend on real hardware or a second person and were **not** verified: real finger-snap/clap/wave detection, Bangla speech recognition, multi-participant attendance, network interruption, Studio FX visuals. Late in the session the machine's Chrome audio/video capture services hung (not caused by the extension), which blocked further live testing.

- Features inventoried: 26 matrix rows. Passed 13, partial 6, blocked 5, not tested 2.
- Bugs found this session: 7 (+1 environment blocker, +1 open/unverified). Fixed: 6 (3 confirmed live, 3 offline). Open: O1 (edge-of-frame person leak, unverified) and E1 (environment).

## 2. Environment
Chrome 158.0.8127.108 (macOS, MacBook Air), extension v1.1.1 (Manifest V3), Google Meet instant meeting (single participant), Chrome DevTools MCP attached to the running Chrome (healthy throughout), CDP used to reload the extension. Session ≈ 90 minutes of live work. No second participant available.

## 3–4. Feature matrix and bug tracker
See `VANISH_FX_FEATURE_TEST_MATRIX.md` and `VANISH_FX_BUG_TRACKER.md`.

## 5. Performance observations (single session, not a benchmark)
- Camera-on -> pipeline ready ≈ 1.2 s; segmenter ready ≈ 1.5 s (3 cycles).
- Timer workers: exactly one per camera-on; live count returns to 0 after leaving.
- JS heap in the call: ~120–215 MB, fluctuating with GC, no upward trend over ~15 min and 3 camera cycles. CPU not measured (no accessible counter via MCP).
- No uncaught exceptions or unhandled rejections from the extension in any live run.
- Detection accuracy (precision/recall/F1) was **not** measured: no labelled real-world samples were possible; offline tests are pass/fail scenarios on synthetic input, sample sizes are small and prove logic, not field accuracy.

## 6. Code changes
See `VANISH_FX_FIX_CHANGELOG.md`. Final checks: `node --check` on all sources OK, `manifest.json` valid, `test/ai-errors.test.js` all pass, snap-trigger / pose-loop / full-vanish / user-journeys pages all pass. No build/lint tooling exists in the repo.

## 7. Remaining risks / limitations
1. **E1 (blocker, environment):** Chrome audio and video-capture helper processes are stuck; `getUserMedia` hangs in every tab even with the extension's hook disabled. Needs Chrome to be restarted (or its Audio/VideoCapture utility processes), and possibly `coreaudiod` (sudo). An "iPhone Microphone" Continuity device is listed and is a common trigger. I was not permitted to restart those processes and did not work around that.
2. **Real triggers unverified:** finger snap, clap, hand wave on real hardware/room noise; thresholds were tuned against synthetic signals only.
3. **Bangla recognition** relies on the browser speech service; accuracy not measured. Saved listen language in this profile is English.
4. **O1:** a person at the frame edge / moving quickly can still show through while vanished (segmentation lag). Not reproduced under control.
5. **B4 (seam feathering)** is verified by tests but was not re-screenshotted live; **B5/B6** verified offline only.
6. **Fallback fill without a saved room photo** is synthesised (smooth fill + grain). For an invisible vanish the user must save an empty-room photo once (step out of view); this capture was not run live.
7. Multi-participant behaviour (attendance, remote audio), network instability and multi-hour soak were not tested.
8. Minor: state messages use `window.postMessage(..., '*')` between the page and content script; payload contains no secrets, left unchanged.
9. Gemini/OpenAI keys in this profile: OpenAI has no credit (account issue); Gemini newest model has no quota (now handled by fallback).

## 8. Final assessment
PASS WITH LIMITATIONS — not PASS, because critical real-hardware behaviour (item 2) and the open edge-leak (item 4) remain unverified.
