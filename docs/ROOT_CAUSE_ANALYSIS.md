# Vanish FX – Root cause analysis & progress log

Status legend: FIXED+VERIFIED (tested live or by automated test) / IMPLEMENTED, NOT YET VERIFIED LIVE (needs extension reload + Meet refresh) / NOT FIXED.

## #5 Person still visible after "Vanished"  — FIXED+VERIFIED (test + live, before latest edits)
Root causes (all in `src/engine/background-model.js`):
1. Clean-plate could be captured while the person was in frame (capture accepted frames with no fresh ML mask).
   Fix: `_captureCleanFrameFullRes` requires a fresh ML mask and rejects frames where >4.5% of pixels are person.
2. A contaminated plate was trusted forever. Fix: `_plateContainsPerson` discards a plate that matches the live person region.
3. `drawSmartEmptyRoom` blended live pixels. Fix: plate/inpaint only, neutral fill if neither exists.
4. Removal mask too tight (ghost halo). Fix: threshold 0.1, dilation radius 4/5.
5. Staircase silhouette at the live/fill seam (8px proc cells). Fix: mask smoothed with two 3x3 box blurs, cut at 0.3. *Test-verified; not yet seen live.*
Tests: `test/full-vanish.test.html` (7 checks, ALL PASS).
Limit: with no real empty-room plate the fill is a smooth inpaint. A crisp result needs the user to step out and press Re-Save Empty Room.

## #1 Vanish fires automatically / ignores trigger — FIXED+VERIFIED
Root cause: hand-tracker false positives (resting/curled hand reads as "pinched"; tracker jumps), plus audio-only branch firing.
Fix in `src/engine/snap-detector.js`: pinch must be armed by an open hand, quick release, palm drift limit; audio-only path removed.
Tests: `test/snap-trigger.test.html` (10 checks PASS; 4 fail on old code). Live 30 s: 0 false fires vs 7.

## #4 Settings not persisting (cleanRoomDuration, posePart) — IMPLEMENTED, NOT YET VERIFIED LIVE
Root cause: `chrome.storage.local.get(defaults)` only returns keys present in defaults. Added both keys to defaults in `background.js`, `content-bridge.js`, `injected-hook.js`.

## Console error: Trusted Types blocks timer Worker — IMPLEMENTED, NOT YET VERIFIED LIVE
`pipeline.js` now builds the blob URL through a `trustedTypes` policy; falls back to `setInterval` if refused.

## #2 API-key "Test" button — Gemini FIXED+VERIFIED live (HUD): returned "✓ Valid Gemini API key". OpenAI/Grok paths not exercised.

## Live AI "Ask" — PARTIALLY FIXED
Findings: (a) typing "c" in the HUD ask box toggled Meet captions (Meet's global shortcut) and dropped the letter ("sentene"). Fix: key guard in `floating-hud.js` (`guardHudKeys`). Not yet verified live.
(b) The error shown named only the *last* fallback provider (OpenAI rate limit) even though Gemini was primary, hiding why Gemini failed. Fix: `background.js` now lists every provider's failure. The underlying Gemini failure is still UNKNOWN until the new error text is seen; the model id used is `gemini-3.8-flash` and I could not confirm it against the live API.

## UI parity HUD vs popup — IMPLEMENTED, NOT YET VERIFIED LIVE
Labels unified; popup gained "UI appearance" (glass/solid) driving `hudTheme`. Popup verified in a harness (40 controls saved correct keys). HUD side needs reload to confirm.

## Not done
Attendance/Settings tabs rendered correctly but only inspected, not stress-tested; pose loop, dust direction, wave/clap triggers, camera switching not re-tested this round; Phase 5 (OmniRoute cleanup in Claude Code config) not started.


## Live meeting walkthrough (16:03-16:10) — findings
1. **Contaminated auto plate (root cause of a head visible after Vanish).** The auto clean-plate had been captured while the user's head/shoulder was at the frame edge (segmentation scores there are low), so every Vanish showed that head. Fix: a capture frame is rejected if >0.3% of pixels have *any* person score (>0.05); auto-capture needs ~1.5 s (45 frames) of a person-free frame. Verified live: with the user in frame, 0 frames accepted in 12 s. Tests: `full-vanish.test.html` (9 checks pass).
2. **No-plate fill quality.** Atlas pixels (remembered background) were copied into the hole even when low-confidence, carrying hair/shadow specks. Fix: only trusted when `bgConfidence > 0.6`. Wider removal margin (8 proc cells) and lower ML threshold (0.04) when no plate; seam feathered (5 blur passes, alpha 0.05-0.55); 150 solver passes so the fill converges to the wall colour; grain matched. Verified live by hot-patching: person fully removed, smooth wall-coloured patch. Remaining: patch is soft/blurry and its right edge is slightly jagged; a real plate (Save Empty Room while out of frame) is the only way to get a crisp result.
3. **Snap trigger on movement.** Pinch-release now needs a steady open hand (350 ms), >=2 pinch frames, fast release, small palm drift. 13 tests pass. Not yet tried with a real hand on camera.
4. State machine check live: one toggle -> vanishing (2.2 s) -> vanished, stays vanished 12 s, no detector fires, return works (returning -> normal).
Note: the extension loaded in Chrome was older than the source (missing the atlas/dilation edits), so reload is required for any of the above.

## Round 3 — invisible vanish, pose, triggers (16:19–)
**Vanish (goal: nobody can tell something was removed)**
- Root cause of the visible "erased patch": without a real empty-room photo the extension can only *guess* what was behind the person (smooth wall colour), and the photo was never saved, so every page refresh/new meeting lost it. Fix: the photo is now saved in IndexedDB (`vanish-fx`/`plate`) after *Save Empty Room* and reloaded automatically (verified by a simulated refresh).
- A saved photo is only used if it still matches the room: live pixels away from the person are compared with it. Brightness drift is corrected per channel; a moved camera / different room (residual > 22 or offset > 70) rejects the photo and falls back to the rebuilt room. Tests: darker plate corrected to 120, different room rejected.
- While vanished the output was one frozen still image (no sensor noise, no flicker). `drawEmptyRoom` now overlays per-frame grain (random tile offset, `overlay` @0.28). Test: frames differ by grain, mean brightness unchanged.
- Rolled back an experiment that copied "texture" from nearby pixels (it pasted curtain/window tiles into the wall); the fill is per-pixel grain on a smooth field again.
- Still true: with NO photo the hole is an estimate; structure behind the person (ceiling beam, window frame) cannot be reconstructed. HUD now says so ("No room photo — save once, remembered next time").

**Pose loop (all verified end-to-end against the real pipeline: `test/pose-loop.test.html`, 27 checks)**
- `Face & Upper Body` zoomed the whole picture to 147% (crop 68% → full canvas). Now never scaled: the top 72% loops, the lower part stays live with a feathered seam.
- `Person Only` secretly applied Privacy Blur to the recorded loop (room visibly blurrier than live). Removed.
- Loop start jumped from live to ~seconds-old footage: now a 700 ms ease-in from live. Loop restart popped for single-segment loops (crossfade needed ≥2 segments): fixed.
- A pose trigger while vanished started recording the vanished feed: it now returns instead.

**Triggers**
- *Hand Wave* fired on any whole-frame motion (walking, shifting in the chair, even with no hand in view). Now requires an open palm travelling side-to-side (≥3 direction reversals, ≥~7% swings, within 1.4 s); the old motion test is only a fallback when hand tracking is unavailable.
- *Clap / Sound* fired on any single sound spike (cough, desk tap, keyboard, plosives). Now requires a double clap/snap 110–900 ms apart.
- *Manual / Hotkey*: holding the key auto-repeated the toggle many times/second; `e.repeat` is ignored.
- Snap: unchanged (13 earlier checks still pass). Total `test/snap-trigger.test.html`: 24 checks.

## Round 4 — Live AI, friendly errors, fixed popup header, pose UX, Bangla (16:30–)

- **Raw AI errors (429 etc.)**: `background.js` `friendlyAiError()` maps every provider failure to a plain sentence; no status codes reach the HUD/popup. Provider fallback no longer aborts on a network exception. Verified by `test/ai-errors.test.js` (12 checks, real background.js, fake network).
- **Unverified Gemini model id** (`gemini-3.8-flash`) replaced by a ListModels lookup (cached 6 h), re-resolved once on 404.
- **HUD "Thinking…" forever**: `askCopilot()` now handles port disconnect, 40 s watchdog, empty answers, invalidated extension context; partial answers are kept.
- **Popup header scrolls away**: body is a fixed-height flex column; only the active tab panel scrolls (verified in the harness: header y stays 37.5 after scrolling the panel).
- **Pose usability**: button "Record Pose" / "Recording Ns" / "Stop Pose"; 4-step how-to card plus a live hint line in popup and HUD; "Person Only" option removed (it behaved like Full Camera); labels clarified ("Recording length", "What to loop"). pose-loop test 28/28 (fixed one flaky assertion where the moving square covered the sampled pixel).
- **Bangla heard as English**: in Auto mode the browser recogniser was fixed to the browser language (en-US), so Bangla came out as wrong English. Auto now tries English, Bangla, Hindi and keeps the language with the best recogniser confidence; more Banglish words detected. NOT verified with a real microphone.

## Round 5 — "10 end users" audit (16:44–)

Found and fixed:
1. **Pose how-to text unreadable in the in-call HUD** (inherited colours / lime on a light theme): the card now has its own dark background with forced light text.
2. **Vanish silently did nothing / wrong area when the AI person detector was not running**: without it the "person" is a guessed centre blob. Now vanish refuses with a visible note ("detector still loading / could not start"); pressing again within 8 s vanishes anyway. Model-load errors (`SEG_ERROR`) were swallowed; now tracked (`segFailed`). Also refuses when nobody is detected (<1 % person pixels) instead of claiming success.
3. **Attendance**: names in non-Latin scripts (Chinese, Korean, Cyrillic…) produced an empty key and were dropped; a new call in the same tab inherited the previous call's records; CSV export allowed spreadsheet formula injection (`=HYPERLINK(...)`).
4. **Settings validation**: API keys are cleaned (quotes, spaces, "Bearer ") and checked against the provider's format with a warning when a key for the wrong provider is pasted; Test Key with an empty key explains instead of calling the API; numeric settings clamped on load; name/role length limited; popup buttons now explain when no call tab is available instead of doing nothing.
Tests: `test/user-journeys.test.html` (16 checks: mashing buttons, pose during vanish, snap during recording, no detector, empty picture, disabled, junk settings, destroy then press).
Known limits (not fixable here): attendance relies on Meet DOM class names that Google can change; participants hidden by Meet's tile pagination can be shown as "left"; two people with the same display name merge.

## Round 6 — live browser audit (Meet, real camera/mic)
- **Live AI "limit reached" with a working key**: `gemini-3.8-flash` (newest model for the key) returned 429 (no free quota) while `gemini-2.5-flash` returned 200. Fix: background.js ranks the key's Flash models, remembers the one that answered, and moves to the next model on 429/404 before falling back to OpenAI. Test added in `test/ai-errors.test.js`. (OpenAI key in this profile has no credit: `credit_balance_exhausted` — account issue, not a bug.)
- **Saved room photo silently dropped at vanish** (camera/room moved): HUD now says why and asks to re-save (`plateStale` in state).
- HUD wording: "When triggered" → "Snap / hotkey does", "Pose Loop (AFK)" → "Start / stop Pose (AFK)". Glass panel verified readable live on a bright wall.
- Not an extension bug: a Meet tab whose `getUserMedia` hung (even the native prototype call) — a fresh tab got the camera in ~1.3 s.
- Unverified: real snap/clap/wave detection, Bangla mic recognition, and the "step out of view" Save Empty Room capture (needs a person leaving the frame).
