# Reliable timer and honest watch evidence

Approved scope: implement the October 7 review on main, bump the release, validate on the Android emulator, and leave physical phone deployment to the user. User clarification: one through six strikes at 15-minute multiples up to 90 minutes. Retain the 15-second settling strike; do not build a watch companion app. Account for the user's manual Samsung exercise mode when advising on measurement density.

## Implementation and verification

- [x] Correct the measurement contract: distinguish provider RMSSD from raw RR intervals, reject unsupported breathing/quality interpretations, require contiguous HR evidence, and preserve provenance/window coverage. Add regression tests first.
- [x] Replace automatic synthetic fallback with saved/pending/unavailable/permission/error states. Save immediately; query once without blocking; retry pending sessions on foreground and manual refresh. Exclude paused intervals and simulated data from summaries/trends.
- [x] Persist running/paused timer state and active intervals; restore on boot; schedule from actual elapsed time after resume; cancel stale native alarms after restart. Test lifecycle and gong boundaries first.
- [x] Deliver 1–6 strikes at 15/30/45/60/75/90 minutes, then stop scheduling cues. Deliver each native cue as one notification with the corresponding bundled multi-strike sound, avoiding closely spaced alarm scheduling. Add accelerated diagnostics in a dedicated validation build.
- [x] Simplify controls, collapse the dashboard during a session, top-align consistent screen containers, collapse evidence charts, and add an optional reflection.
- [x] Add validated JSON export/import of metadata and telemetry; preserve existing history on updates and retain the newest 250 browser sessions.
- [x] Bump app/cache/package/Android versions, update docs and deployment scripts, and add repeatable browser/native validation.
- [x] Run the complete unit suite, production build, browser E2E, Android build/install, and accelerated emulator gongs at every 15-minute boundary through 90 minutes including native background delivery. Inspect screenshots/logs and request a code review. Do not deploy to a physical phone.

Success requires real running-environment evidence. Samsung watch measurements remain unavailable to emulator testing; verify acquisition contract/errors without claiming physical watch accuracy.

Evidence: [v10.0 validation report](../../validation/2026-10-07.md).
