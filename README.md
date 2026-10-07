# Meditation Timer

Version **10.0**. A simple Vite PWA with a Capacitor Android wrapper: timer, gong cues, local history, optional reflection, and measured watch evidence.

## Run and test

Web/emulator npm commands require Node.js and npm/npx on your shell's `PATH`. Phone deployment uses the existing project CLIs directly, so npm/npx are unnecessary when `node_modules` is already installed. It finds Node.js 22+ on PATH or uses the existing bundled Codex runtime; `MEDITATION_NODE` can specify another Node executable. Installing an already-built APK with `--skip-build` does not require Node.

```bash
npm run dev              # http://localhost:5173
npm test                 # Vitest regression suite
npm run build
npm run preview          # http://localhost:4173
./run.sh                 # Build, install and launch on Android emulator
./test-emulator.sh        # Accelerated timer + native notification integration tests
./run.sh --stop           # Stop emulator
```

`test-emulator.sh` explicitly targets an emulator. It builds a validation APK, grants that test app notification/exact-alarm access, verifies the actual APK's one-through-six strike sounds, checks every 15-minute alarm boundary through 90 minutes using accelerated elapsed time, and checks a two-strike cue while the app is backgrounded. It takes about four minutes to check all six boundaries while letting each sound finish. Test-only APIs are excluded from production builds. The native test result is written to `android/app/build/outputs/gong-validation-result.txt`.

## Update your Android phone

1. Connect the phone to the Mac with USB. Unlock it, enable USB debugging in Developer options, and accept the USB debugging prompt.
2. From this project directory, run:

```bash
./deploy-phone.sh
```

The script builds the production web bundle, syncs Capacitor, builds the APK, installs it with `adb install -r`, and opens the app. **It preserves history and the active timer.** It no longer clears app data. If several devices are connected, select the physical phone. If Samsung blocks USB installation, check its Auto Blocker setting.

`./deploy-phone.sh --skip-build` installs the existing APK; use it only when that APK is the desired production build. `./test-emulator.sh` leaves a validation APK, so run the regular deployment command after testing. Both scripts use the persistent `.gradle-home` cache and select a project JDK or Android Studio's bundled JDK. `ANDROID_HOME` and `JAVA_HOME` can override those defaults.

Deployment prints ADB output directly, including installation progress. Device commands time out after 20 seconds; APK installation times out after 120 seconds with the failing step identified. `ADB_TIMEOUT_SECONDS` and `ADB_INSTALL_TIMEOUT_SECONDS` override those limits. If installation times out, check the phone for a prompt and verify its app version before retrying, since installation may have progressed on the device. The script preserves input for its device-selection prompt.

After updating, check the footer says **v10.0**. Allow notifications and exact alarms for background gongs. Connect watch data from the Timer screen, open Samsung Health to sync, then use **Refresh watch data** in a saved session. Missing watch measurements do not prevent using the timer or history.

## Timer and gongs

The timer follows wall-clock elapsed time, persists running/paused state, and recovers after reopening. Pauses are excluded from duration and measurement windows. Finish saves the record immediately, keeping recovery state if storage fails.

There is one settling strike at 15 seconds. Then there are one, two, three, four, five and six strikes at 15, 30, 45, 60, 75 and 90 minutes. The timer may continue beyond 90 minutes; no further gongs are scheduled. Strikes are seven seconds apart.

Android uses one alarm per complete cue with a bundled sound. This avoids closely spaced individual alarms, which Android can throttle in Doze. Native alarms own foreground and background audio to avoid duplicate playback. If notifications are denied, foreground Web Audio remains available with a visible explanation. Actual phone battery settings and Doze behavior still require a physical-device check.

## Watch evidence

Normal sessions never receive synthetic fallback readings. They remain saved with pending, unavailable, permission-required or error status when data cannot be read. Native reads happen without a blocking sync overlay, retry on foreground for recent sessions, and can be refreshed manually.

Health Connect HRV readings are already **RMSSD in milliseconds**; the app reports their mean directly. It does not calculate RMSSD again from those summaries. Beat-level HRV cannot be recovered from ordinary heart-rate readings. HRV, breathing and SpO₂ appear only when the provider exports them. Samsung Health/Watch 7 export availability is not proven by emulator tests.

For your Galaxy Watch 7, **keep manually starting exercise mode during meditation for now if that has produced denser heart-rate readings**. This app reads the resulting heart-rate records by time; it does not require the Samsung workout to be labeled meditation, and it does not start or stop a watch workout for you. Stop the workout when you finish.

An alternative to test is watch **Samsung Health → Settings → Heart rate → Measure continuously**. Samsung documents continuous measurement outside a workout, but neither that setting nor exercise mode guarantees a particular Health Connect export cadence. Watch-to-phone synchronization follows Samsung's battery-saving policy. See [Samsung's heart-rate settings](https://www.samsung.com/us/support/answer/ANS10003311/) and [Health Connect synchronization FAQ](https://developer.samsung.com/health/health-connect-faq.html).

Compare two similar 10–15-minute sessions, one with exercise mode and one with continuous measurement alone. After each, stop the workout if used, open Samsung Health on the phone to sync, and refresh the saved session. Compare HR reading count, sampled coverage and largest gap under **Watch evidence → Measurement details**. Keep exercise mode if it consistently produces denser exported data. A gap of over 15 seconds prevents an HR stability window from spanning that gap; this is the app's evidence threshold, not a Samsung sampling promise. More frequent HR readings still cannot substitute for RMSSD or beat-to-beat intervals when HRV is absent.

The pipeline clips readings to the exact active windows, sorts/deduplicates them, preserves provider/unit metadata, reads all pages, and reports gaps/coverage and per-signal errors. Failed optional reads preserve previously imported readings with an explanation. Breathing is never inferred from sparse heart-rate/HRV summaries. Meditation-quality, torpor and breathless labels are not generated. HR stability is a descriptive 60-second observed window with at most 15-second gaps, not a quality score.

The Session screen shows basic measurements and an optional reflection; evidence charts and measurement details start collapsed. Historical derived summaries are recomputed for analysis version 2, and previous mock fallback summaries are hidden. Explicit developer demo sessions are labeled and excluded from practice totals.

## Backups

History has **Export backup** and **Import backup**. JSON contains metadata, reflection, active intervals and all stored telemetry. Existing IDs are skipped; validation completes before writes. Native exports go to `Documents/MeditationBackups`; browser exports download a file. Keep a copy outside the app before uninstalling it.

The browser keeps the newest 250 sessions and removes evicted telemetry. Imports retain that chronological limit. Portable backups are limited to 10 MB, 100,000 total samples and 50,000 samples per series. Export reports oversized backups instead of silently truncating them. Storage failures can interrupt import; existing IDs remain preserved and re-import skips completed records.

## Validation controls

```bash
./run.sh --validation
```

In this build, History → **Dev Debug** exposes an accelerated gong check and boundary jumps. Diagnostic runs do not create practice sessions. Development console tools include `meditationDebug.testGong(3)`, `setTime(895)`, `jumpToNextGong()` and `devPanel()`.

For browser smoke validation: start, reload while running, pause, reload while paused, resume/finish, save a reflection and reload, check History/Insights, export/import a backup, and inspect measured evidence with missing optional signals. Check phone-width layout for overflow and console errors.

Runtime source lives in `src/`; `www/` and Android's public assets are generated by build/sync. When changing runtime code, bump `APP_VERSION` in `src/main.js` and `CACHE_NAME` in `public/service-worker.js`. The build replaces the source cache name with a hash of the generated shell. Native builds include the pre-rendered gong resources generated by `npm run build`.
