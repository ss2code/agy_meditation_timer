import './style.css';
import { LocalStorageAdapter } from './storage/local-storage-adapter.js';
import { FilesystemAdapter } from './storage/filesystem-adapter.js';
import { runMigrationIfNeeded } from './storage/migration.js';
import { initRouter } from './ui/router.js';
import { mountTabBar } from './ui/components/tab-bar.js';
import { mountTimerView, renderHistory, renderStats, syncTimerTheme } from './ui/views/timer-view.js';
import { mountSessionView, renderSessionView } from './ui/views/session-view.js';
import { mountDashboardView, renderDashboardView } from './ui/views/dashboard-view.js';
import { mountInsightsView, renderInsightsView } from './ui/views/insights-view.js';
import { gong, setElapsedTime, elapsedTime, hasActiveSession, startTimer, discardTimer } from './timer/timer.js';
import { initBackgroundGongs, getDiagnosticLogs, scheduleBackgroundGongs } from './timer/background-gong.js';

export const APP_VERSION = 'v11.3';
const diagnosticsEnabled = import.meta.env.DEV || import.meta.env.MODE === 'validation';

function openDiagnostics() {
    if (!diagnosticsEnabled) return;
    document.getElementById('dev-panel')?.remove();
    const panel = document.createElement('div');
    panel.id = 'dev-panel';
    panel.className = 'dev-panel';
    panel.innerHTML = `
        <div class="dev-panel-header">
            <span>Gong Validation</span>
            <button type="button" class="dev-close-btn" aria-label="Close validation">×</button>
        </div>
        <button type="button" id="acceleratedGongBtn" class="dev-btn">Run accelerated gong check</button>
        <p id="gongCheckStatus" role="status">Checks every 15-minute boundary through 90 minutes in about four minutes.</p>
        <div class="dev-btn-row">
            <button type="button" class="dev-btn" id="jump15Btn">14:55</button>
            <button type="button" class="dev-btn" id="jump30Btn">29:55</button>
            <button type="button" class="dev-btn" id="jump45Btn">44:55</button>
        </div>
        <button type="button" id="viewGongLogBtn" class="dev-btn">View gong log</button>
        <pre id="gongLog"></pre>
    `;
    document.getElementById('app').appendChild(panel);
    panel.querySelector('.dev-close-btn').addEventListener('click', () => panel.remove());
    panel.querySelector('#acceleratedGongBtn').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const status = panel.querySelector('#gongCheckStatus');
        try {
            const { runAcceleratedGongCheck } = await import('./timer/gong-validation.js');
            await runAcceleratedGongCheck((message) => { status.textContent = message; });
        } catch (err) {
            status.textContent = `FAIL · ${err.message}`;
        } finally {
            btn.disabled = false;
        }
    });
    [[15, 895], [30, 1795], [45, 2695]].forEach(([minutes, seconds]) => {
        panel.querySelector(`#jump${minutes}Btn`).addEventListener('click', () => {
            if (!hasActiveSession()) {
                panel.querySelector('#gongCheckStatus').textContent = 'Start a timer first.';
                return;
            }
            setElapsedTime(seconds);
        });
    });
    panel.querySelector('#viewGongLogBtn').addEventListener('click', () => {
        panel.querySelector('#gongLog').textContent = getDiagnosticLogs().join('\n') || 'No gong events logged yet.';
    });
}

async function boot() {
    const native = window.Capacitor?.isNativePlatform?.();
    const storage = native ? new FilesystemAdapter() : new LocalStorageAdapter();
    await storage.initialize();
    await runMigrationIfNeeded(storage);
    // Complete alarm cleanup before recovering the active timer's new schedule.
    await initBackgroundGongs();

    mountTabBar(document.getElementById('app'));
    mountTimerView(storage);
    mountSessionView(storage);
    mountDashboardView(storage, diagnosticsEnabled ? () => openDiagnostics() : null, APP_VERSION);
    mountInsightsView(storage);

    initRouter({
        timer: () => { syncTimerTheme(true); renderHistory(); renderStats(); },
        history: () => { syncTimerTheme(false); renderDashboardView(); },
        session: (params) => { syncTimerTheme(false); renderSessionView(params); },
        insights: () => { syncTimerTheme(false); renderInsightsView(); },
    });

    if (diagnosticsEnabled) {
        window.meditationDebug = {
            setTime: setElapsedTime,
            testGong: (strikes = 1) => gong.play(strikes),
            jumpToNextGong: () => setElapsedTime(elapsedTime < 15 ? 10 : Math.ceil((elapsedTime + 1) / 900) * 900 - 5),
            devPanel: () => openDiagnostics(),
            storage,
            discardTimer,
            backgroundCueReady: false,
            async prepareBackgroundCue() {
                if (hasActiveSession()) throw new Error('Finish the current session first.');
                startTimer();
                setElapsedTime(1795);
                await scheduleBackgroundGongs(1795, 'instrumented background cue');
                this.backgroundCueReady = true;
            },
            // Purpose-built emulator test API, removed from production builds.
            gongValidation: null,
            async startGongValidation() {
                this.gongValidation = { status: 'running', message: 'Starting' };
                const count = (await storage.getAllSessions()).length;
                try {
                    const { runAcceleratedGongCheck } = await import('./timer/gong-validation.js');
                    await runAcceleratedGongCheck((message) => {
                        this.gongValidation.message = message;
                        console.log(`[validation] ${message}`);
                    });
                    if ((await storage.getAllSessions()).length !== count) throw new Error('Diagnostic run changed history');
                    this.gongValidation.status = 'passed';
                } catch (err) {
                    this.gongValidation = { status: 'failed', message: err.message };
                }
            },
        };
    }

    if ('serviceWorker' in navigator && !diagnosticsEnabled) {
        navigator.serviceWorker.register('/service-worker.js').catch(console.warn);
    }
}

boot().catch((err) => {
    console.error('[boot]', err);
    document.getElementById('view-timer').innerHTML = '<div class="page-shell"><p class="empty-state">Could not open your saved data. Close and reopen the app.</p></div>';
});
