# Vanish FX — Fix Changelog (this QA session)

## Files changed in the final rounds
- `src/background.js` — Gemini model ranking/fallback (`getGeminiModels`, `rememberGeminiWorking`), per-provider fall-through, friendly errors.
- `src/engine/background-model.js` — `_harvestFullResAtlas` erodes the "clear" map (5x5 cells); atlas trust ramps with bilinear confidence (feathered seam).
- `src/engine/pipeline.js` — `destroy()` runs once; `ended` listener on the camera track; state now carries `plateStale`, `mlReady`, `segFailed`; refuses vanish when detector not ready / nobody visible.
- `src/floating-hud.js` — opaque glass panel + readable badges; stale-photo message; clearer labels ("Snap / hotkey does", "Start / stop Pose (AFK)").
- `src/injected-hook.js` — ignores key auto-repeat for hotkeys.
- `src/copilot-listener.js`, `src/attendance-tracker.js`, `src/popup/*` — earlier rounds (see ROOT_CAUSE_ANALYSIS.md).

## Tests added/updated
- `test/ai-errors.test.js` (13 checks), `test/snap-trigger.test.html`, `test/pose-loop.test.html`, `test/full-vanish.test.html` (now includes atlas-spill check), `test/user-journeys.test.html` (now U1–U9).

## Config change outside the project
- `~/.claude.json`: removed the failing `omniroute` MCP server entry (backup: `~/.claude.json.bak-omniroute-<timestamp>`). Other MCP servers untouched.

## Build
- There is no `package.json`/lint/build; `scripts/protect-build.mjs` only produces an obfuscated copy and was not run. Verification used `node --check` on every source file, JSON validation of `manifest.json`, and the test pages above — all passing at the end of the session.
