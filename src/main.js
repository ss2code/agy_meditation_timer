import './style.css';
import { LocalStorageAdapter } from './storage/local-storage-adapter.js';
import { FilesystemAdapter } from './storage/filesystem-adapter.js';
import { runMigrationIfNeeded } from './storage/migration.js';
import { initRouter, navigateTo } from './ui/router.js';
import { mountTabBar } from './ui/components/tab-bar.js';
import { mountTimerView, renderHistory, renderStats } from './ui/views/timer-view.js';
import { mountSessionView, renderSessionView } from './ui/views/session-view.js';
import { mountDashboardView, renderDashboardView } from './ui/views/dashboard-view.js';
import { mountInsightsView, renderInsightsView } from './ui/views/insights-view.js';
import { gong, setElapsedTime, elapsedTime, hasActiveSession, startTimer, discardTimer } from './timer/timer.js';
import { analyzeSession } from './bio/bio-math-engine.js';
import { PROFILE_RESTLESS, PROFILE_DEEP, PROFILE_SOMNOLENT } from './bio/mock-data.js';
import { upgradeSessionAnalysis, retryRecentSessions } from './bio/telemetry-acquisition.js';
import { initBackgroundGongs, getDiagnosticLogs, scheduleBackgroundGongs } from './timer/background-gong.js';
const APP_VERSION='v10.0';
const diagnosticsEnabled=import.meta.env.DEV || import.meta.env.MODE==='validation';
function openDiagnostics(storage) {
    if(!diagnosticsEnabled) return;
    document.getElementById('dev-panel')?.remove();
    const panel=document.createElement('div');panel.id='dev-panel';panel.className='dev-panel';
    panel.innerHTML='<div class="dev-panel-header"><span>Validation</span><button class="dev-close-btn" aria-label="Close validation">×</button></div><button id="acceleratedGongBtn" class="btn-text">Run accelerated gong check</button><p id="gongCheckStatus" role="status">Checks every 15-minute boundary through 90 minutes in about four minutes.</p><div class="dev-btn-row"><button id="jump15Btn">Jump to 14:55</button><button id="jump30Btn">Jump to 29:55</button><button id="jump45Btn">Jump to 44:55</button></div><button id="viewGongLogBtn" class="btn-text">View gong log</button><pre id="gongLog"></pre><details><summary>Explicit demo data</summary><button id="demoBtn" class="btn-text">Create demo session</button></details>';
    document.getElementById('app').appendChild(panel);
    panel.querySelector('.dev-close-btn').addEventListener('click',()=>panel.remove());
    panel.querySelector('#acceleratedGongBtn').addEventListener('click',async e=>{
        const btn=e.currentTarget;btn.disabled=true;const status=panel.querySelector('#gongCheckStatus');
        try {const {runAcceleratedGongCheck}=await import('./timer/gong-validation.js');await runAcceleratedGongCheck(message=>{status.textContent=message;});}
        catch(err){status.textContent='FAIL · '+err.message;}finally{btn.disabled=false;}
    });
    [[15,895],[30,1795],[45,2695]].forEach(([minutes,seconds])=>panel.querySelector(`#jump${minutes}Btn`).addEventListener('click',()=>{
        if(!hasActiveSession()){panel.querySelector('#gongCheckStatus').textContent='Start a timer first.';return;}setElapsedTime(seconds);
    }));
    panel.querySelector('#viewGongLogBtn').addEventListener('click',()=>{panel.querySelector('#gongLog').textContent=getDiagnosticLogs().join('\n');});
    panel.querySelector('#demoBtn').addEventListener('click',async()=>{
        const profile=PROFILE_DEEP,insights=analyzeSession(profile),session={id:`ses_demo_${Date.now()}`,startTimestamp:profile.hr[0].timestamp,endTimestamp:profile.hr.at(-1).timestamp,duration:2700,hasTelemetry:true,insights,type:'meditation',schemaVersion:2,telemetrySource:'demo',telemetryStatus:'unavailable',telemetryReason:'Explicit synthetic demo. Excluded from practice statistics.'};
        await storage.saveSession(session);await storage.saveTelemetry(session.id,profile);panel.remove();navigateTo('session',[session.id]);
    });
}
async function boot() {
    const native=window.Capacitor?.isNativePlatform?.();
    const storage=native ? new FilesystemAdapter() : new LocalStorageAdapter();
    await storage.initialize();await runMigrationIfNeeded(storage);await upgradeSessionAnalysis(storage);
    // Complete alarm cleanup before recovering the active timer's new schedule.
    await initBackgroundGongs();
    mountTabBar(document.getElementById('app'));
    mountTimerView(storage);mountSessionView(storage);mountDashboardView(storage,diagnosticsEnabled ? ()=>openDiagnostics(storage):null);mountInsightsView(storage);
    initRouter({timer:()=>{renderHistory();renderStats();},history:()=>renderDashboardView(),session:params=>renderSessionView(params),insights:()=>renderInsightsView()});
    const footer=document.getElementById('versionFooter');footer.textContent=APP_VERSION;
    if(diagnosticsEnabled) {
        let press;footer.addEventListener('pointerdown',()=>{press=setTimeout(()=>openDiagnostics(storage),1000);});
        footer.addEventListener('pointerup',()=>clearTimeout(press));footer.addEventListener('pointercancel',()=>clearTimeout(press));
        window.meditationDebug={setTime:setElapsedTime,testGong:(strikes=1)=>gong.play(strikes),jumpToNextGong:()=>setElapsedTime(elapsedTime<15?10:Math.ceil((elapsedTime+1)/900)*900-5),devPanel:()=>openDiagnostics(storage),storage,
            discardTimer,
            backgroundCueReady:false,
            async prepareBackgroundCue() {
                if(hasActiveSession()) throw new Error('Finish the current session first.');
                startTimer();setElapsedTime(1795);
                await scheduleBackgroundGongs(1795,'instrumented background cue');
                this.backgroundCueReady=true;
            },
            // Purpose-built emulator test API, removed from production builds.
            gongValidation:null,
            async startGongValidation() {
                this.gongValidation={status:'running',message:'Starting'};
                const count=(await storage.getAllSessions()).length;
                try {
                    const {runAcceleratedGongCheck}=await import('./timer/gong-validation.js');
                    await runAcceleratedGongCheck(message=>{this.gongValidation.message=message;console.log('[validation] '+message);});
                    if((await storage.getAllSessions()).length!==count) throw new Error('Diagnostic run changed history');
                    this.gongValidation.status='passed';
                }catch(err){this.gongValidation={status:'failed',message:err.message};}
            },
        };
    }
    window.addEventListener('telemetry-updated',e=>{if(location.hash===`#session/${e.detail}`)renderSessionView([e.detail]);});
    const retry=()=>{if(native)retryRecentSessions(storage).then(()=>{renderHistory();renderStats();}).catch(console.warn);};
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')retry();});retry();
    if('serviceWorker' in navigator && !diagnosticsEnabled) navigator.serviceWorker.register('/service-worker.js').catch(console.warn);
}
boot().catch(err=>{console.error('[boot]',err);document.getElementById('view-timer').innerHTML='<div class="container"><p>Could not open your saved data. Close and reopen the app.</p></div>';});
