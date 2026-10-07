# AGENTS.md
**Doc Status:** Current Reference


This file provides guidance to Codex when working in this repository.

## Running the App

### Web dev
```bash
npm run dev
```
Vite dev server at `http://localhost:5173`.

### Production preview
```bash
npm run build
npm run preview
```
Builds `www/` and previews at `http://localhost:4173`.

### Tests
```bash
npm test
```
Current: **252 tests** (Vitest), including deployment CLI regressions. Native integration: `./test-emulator.sh` (3 tests).

## Architecture

Vite PWA (ES modules) wrapped by Capacitor.

```
src/
  main.js                    ← boot, storage adapter selection, migration, router wiring, dev panel
  style.css
  timer/
    timer.js                 ← wall-clock elapsed time, recovery + active intervals
    gong.js                  ← Web Audio gong synthesis
    background-gong.js       ← local-notification scheduling, channels, exact-alarm helpers, foreground service
    gong-validation.js       ← accelerated checks (development/validation builds only)
  storage/
    storage-interface.js
    local-storage-adapter.js
    filesystem-adapter.js
    mock-adapter.js
    migration.js
    session-backup.js        ← validated portable JSON import/export
    session-updates.js       ← serialized session field updates
  bio/
    bio-math-engine.js       ← measured summaries, provider RMSSD, coverage + HR stability
    health-connect-service.js ← HC availability/permissions/paginated reads
    telemetry-acquisition.js ← asynchronous reads, statuses, retries + analysis upgrades
    mock-data.js
  ui/
    router.js
    session-language.js
    components/
      tab-bar.js
      chart-panel.js
    views/
      timer-view.js
      session-view.js
      dashboard-view.js
      insights-view.js
  utils/
    date-helpers.js
    csv.js
    escape-html.js
public/
  service-worker.js          ← offline cache (CACHE_NAME)
  manifest.json
www/                         ← Vite output (do not edit directly)
```

### Timer and gong flow

- Timer uses wall clock (`Date.now()`) to avoid drift under mobile background throttling.
- Gong rules:
  - `t = 15s` → 1 strike
  - `t % 900 === 0` through `t = 5400s` → `t / 900` strikes (1–6)
- No cues after 90 minutes; the timer can continue. Strikes are seven seconds apart.
- Android delivers each complete multi-strike sound with one alarm; native notifications own foreground and background audio when permitted.
- Gongs are scheduled from actual elapsed time at start/resume and foreground recovery. Pause/finish cancel pending and delivered cue notifications.
- Running/paused state persists under `meditation_active_session_v1`; paused intervals are excluded from measurements.
- Foreground service is started/stopped with timer start/pause/finish for reliability.

### Session data (v2)

```js
{ id, startTimestamp, endTimestamp, duration,
  hasTelemetry, insights, type: 'meditation', schemaVersion: 2,
  analysisVersion: 2, activeIntervals: [{startTimestamp, endTimestamp}],
  telemetrySource: 'health_connect'|'demo', telemetryReason: string,
  telemetryStatus: 'pending'|'unavailable'|'permission_required'|'error'|'ready'|'partial',
  reflection: {feeling, note} }
```

Real sessions never receive synthetic fallback. Missing optional signals remain missing. Health Connect HRV is already RMSSD in milliseconds, not raw RR intervals. Demo sessions are explicitly labeled and excluded from practice totals.

## Versioning Rule

When changing app runtime/UI files, bump both:

1. `APP_VERSION` in `src/main.js`
2. `CACHE_NAME` in `public/service-worker.js`

Current values:
- `APP_VERSION = 'v10.0'`
- `CACHE_NAME = 'meditation-timer-v48'` (build replaces it with a shell hash)

If `CACHE_NAME` is not bumped, old cached `index.html` can mask updates on device.

## Android

### Emulator
```bash
./run.sh
./run.sh --skip-build
./run.sh --validation
./test-emulator.sh
./run.sh --stop
```

### Physical phone
```bash
./deploy-phone.sh
./deploy-phone.sh --skip-build
```

Both scripts use persistent Gradle cache at `.gradle-home`. Do not switch to `/tmp` for Gradle home.
Updates preserve app data. Validation leaves a diagnostic APK; rebuild production before phone deployment. Emulator tests cannot prove Samsung Watch 7 exports or physical-phone Doze behavior.
Phone deployment invokes installed local build CLIs with Node.js 22+ (PATH or bundled Codex runtime), avoiding an npm/npx requirement for existing dependencies. ADB commands have bounded timeouts and live output; model queries use `shell -n` to preserve selection input.

## Debug Tools

Available in development/validation builds; absent from production. Start a timer before changing elapsed time:

```javascript
meditationDebug.testGong()
meditationDebug.testGong(3)
meditationDebug.setTime(10)
meditationDebug.setTime(895)
meditationDebug.jumpToNextGong()
meditationDebug.devPanel()
meditationDebug.storage
```
