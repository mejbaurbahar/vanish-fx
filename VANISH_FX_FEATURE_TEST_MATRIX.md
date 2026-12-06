# Vanish FX — Feature Test Matrix

Legend: **LIVE** = exercised in a real Google Meet call in Chrome; **OFFLINE** = automated test with a synthetic camera/audio; **BLOCKED** = could not be run (reason given); **NOT TESTED**.

| # | Feature | Test | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|---|
| 1 | Meeting/camera detection, hook install | Join Meet, read page state | Pipeline created, `inCall` true | `inCall:true`, `mlReady:true`, saved plate loaded | LIVE pass | state dump |
| 2 | Camera off/on lifecycle | 3 cycles | One pipeline per camera-on, loops stop on off | 1 timer worker created per on, no JS errors/rejections; recovery ≈1.2 s pipeline, ≈1.5 s segmenter | LIVE pass (double-terminate found -> B5) | counters |
| 3 | Leave call cleanup | Leave, read state | `idle`, `inCall:false` | idle/false | LIVE pass (earlier run) | state |
| 4 | Vanish / return (manual/HUD) | Press SNAP | vanishing->vanished->returning->normal | sequence observed, repeated 3x with no stuck state | LIVE pass | state sequence |
| 5 | Vanish fill quality | SNAP, screenshot | no visible person/patch | wall/curtain/ceiling restored; skin-blocks gone after B3; stair-steps fixed offline (B4); person at frame edge still partly visible once (O1) | LIVE partial | screenshots |
| 6 | Vanish refuses with nobody / no detector | user-journeys U4/U4b | warning, no vanish | pass | OFFLINE pass | test |
| 7 | Pose loop (record->loop->stop, pose while vanished) | pose-loop test; live toggle | loop plays, smooth exit, no zoom artefact | 28/28; live sequence recording_loop->looping | OFFLINE pass, LIVE partial | test/state |
| 8 | Clean-room save / persist / stale check | Load saved plate; camera moved | Used if room matches else message | plate loaded; stale message shown live | LIVE pass (save capture itself BLOCKED: needs person out of frame) | screenshot |
| 9 | Trigger: finger snap | synthetic audio | detect snap, reject speech/keys | 24/24 | OFFLINE pass; real snap BLOCKED (no hardware/user) | test |
| 10 | Trigger: clap / sound | synthetic | double clap triggers | pass | OFFLINE pass; real clap BLOCKED | test |
| 11 | Trigger: hand wave | synthetic landmarks | wave triggers, static palm no | pass | OFFLINE pass; real wave BLOCKED | test |
| 12 | Trigger: manual hotkey | key events, held key | one toggle per press | pass (auto-repeat ignored) | OFFLINE pass | test |
| 13 | Dust direction / speed / sensitivity | UI present | settings stored | UI rendered & readable; effect values not measured | LIVE partial | screenshot |
| 14 | Studio FX modes (blur, dark, cinema, hologram, cyberpunk, echo), badge, auto-frame, laser, orb, aura | — | visual change | UI controls rendered; **output not verified** | NOT TESTED | — |
| 15 | Live captions -> transcript | speak in call | lines appear with speaker/time | lines appeared | LIVE pass | HUD |
| 16 | Live AI ask | Ask a question | answer or friendly error | friendly message shown (Gemini out of quota + OpenAI no credit); after B1 the Gemini fallback path is covered offline | LIVE pass (error path); answer path OFFLINE | screenshot/tests |
| 17 | Spoken-language selection / Bangla recognition | choose languages | transcript in that language | selector works; real Bangla recognition **not verified** | BLOCKED | — |
| 18 | Attendance table, copy, CSV export | open tab | participants with status/times | correct for single participant; multi-participant BLOCKED (no 2nd account); CSV injection hardening covered by code review/test | LIVE partial | screenshot |
| 19 | Settings keys + validation, Test Key | popup harness | cleaned keys, empty-key guard | pass in harness | OFFLINE pass | harness |
| 20 | Popup sticky header, pose help, status | popup harness | header fixed | pass | OFFLINE pass | harness |
| 21 | Storage persistence / settings sync to engine | change setting | engine updated | settings propagate via bridge (observed through behaviour) | LIVE partial | — |
| 22 | Extension reload recovery | reload extension, rejoin | works again | works | LIVE pass | — |
| 23 | Remote participant audio / multiple speakers | — | — | needs 2nd participant | BLOCKED | — |
| 24 | Network interruption | — | reconnect | not attempted (not safe without controlled network) | BLOCKED | — |
| 25 | Long-running soak | ~15 min total with repeated cycles; heap 120–215 MB, no upward trend | no leak | no leak observed; **not** a multi-hour soak | LIVE partial | samples |
| 26 | Screen-share state, auto-mute, Alt+Shift+C Screen AI | — | — | not exercised | NOT TESTED | — |

Totals (26 rows): pass 13 (live or offline), partial 6, blocked 5, not tested 2.
