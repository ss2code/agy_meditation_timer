# Health Connect Biofeedback Plugin (Dormant)

This directory preserves the v10.0 Samsung Watch / Android Health Connect biometric analysis pipeline in a dormant, unbundled state.

- **Status:** Dormant (excluded from Vite builds, Vitest default runs, `package.json`, and Android APK/Manifest).
- **Pre-extraction snapshot:** Git tag `v10.0-with-biofeedback`.

## Contents

- `health-connect-service.js` — `@capgo/capacitor-health` adapter for HR, HRV (RMSSD), SpO₂, and respiratory rate reads.
- `bio-math-engine.js` — Pure biometric normalization, active-window clipping, coverage diagnostics, and HR stability calculation.
- `telemetry-acquisition.js` — Non-blocking post-session acquisition, foreground retries, and analysis version upgrades.
- `mock-data.js` — Synthetic meditation profiles (`PROFILE_RESTLESS`, `PROFILE_DEEP`, `PROFILE_SOMNOLENT`).
- `csv.js` — CSV telemetry serializer/parser.
- `*.test.js` — Unit tests for the above modules.

## Re-enabling in the Future

1. Re-install `@capgo/capacitor-health` in `package.json`.
2. Restore the `android.permission.health.READ_*` permissions and Health Connect `<queries>` block in `android/app/src/main/AndroidManifest.xml` (see git tag `v10.0-with-biofeedback`).
3. Import `telemetry-acquisition.js` / `health-connect-service.js` from the app layer and run `npx cap sync android`.

Existing session storage and portable JSON backups remain backward-compatible with v2 telemetry records.
