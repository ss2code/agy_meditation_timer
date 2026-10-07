// A basic record and optional reflection, with measured evidence behind a disclosure.
import { formatDuration, getSessionReferenceDate } from '../../utils/date-helpers.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { navigateTo } from '../router.js';
import { createChart, annotatedLineChartConfig } from '../components/chart-panel.js';
import { analyzeSession, normalizeTelemetry } from '../../bio/bio-math-engine.js';
import { refreshSessionTelemetry } from '../../bio/telemetry-acquisition.js';
import { updateStoredSession } from '../../storage/session-updates.js';
import { computeHeartRateDelta, formatHeartRateDelta } from '../session-language.js';
let _storage=null, renderGeneration=0;
const _activeCharts=[];
export function shouldShowWatchEvidenceCharts(session,telemetry) {
    return session?.telemetrySource==='health_connect' && Array.isArray(telemetry?.hr) && telemetry.hr.length>0;
}
export function mountSessionView(storage) { _storage=storage; }
export async function renderSessionView(params) {
    const generation=++renderGeneration;
    const id=params[0],container=document.getElementById('view-session');
    if (!container || !_storage) return;
    _activeCharts.splice(0).forEach(c=>c.destroy());
    const session=await _storage.getSession(id);
    if (generation!==renderGeneration) return;
    if (!session) {container.innerHTML='<div class="container container--full"><p class="empty-state">Session not found.</p></div>';return;}
    let telemetry=null,insights=null;
    if (session.telemetrySource==='health_connect' && session.hasTelemetry) {
        const raw=await _storage.getTelemetry(id);
        if (raw && !Array.isArray(raw)) {
            telemetry=normalizeTelemetry({...raw,source:'health_connect',hrvMetric:'rmssd'},session);
            insights=analyzeSession(telemetry,session);
        }
    }
    if (generation!==renderGeneration) return;
    const date=getSessionReferenceDate(session);
    const native=window.Capacitor?.isNativePlatform?.();
    const coverage=insights?.telemetryDiagnostics.coverage.hr;
    const metric=(label,value)=>`<div class="insight-item"><span class="insight-label">${label}</span><span class="insight-value">${value}</span></div>`;
    // A health refresh must not erase a reflection being typed in this session.
    const draft=container.dataset.sessionId===id && container.querySelector('#sessionNote') ? {
        feeling:container.querySelector('#sessionFeeling').value,note:container.querySelector('#sessionNote').value,
    } : null;
    const reflection=draft || session.reflection;
    const validFeeling=['neutral','calm','distracted','sleepy'].includes(reflection?.feeling) ? reflection.feeling : 'neutral';
    container.dataset.sessionId=id;
    container.innerHTML=`<div class="container container--full">
        <div class="view-header"><button class="back-btn" id="sessionBackBtn">← Back</button><h2 class="view-title">Session</h2></div>
        <div class="session-meta"><div class="session-date">${date.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'})} · ${date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</div><div class="session-duration">${formatDuration(session.duration)}</div></div>
        <div class="summary-card session-summary-card">
            <h3 class="card-heading">${insights ? 'Watch measurements':'Session saved'}</h3>
            ${insights ? `<div class="insight-grid insight-grid--summary">${metric('Average HR',insights.avgHR!=null ? insights.avgHR+' bpm':'—')}${metric('HRV · RMSSD',insights.avgHRV!=null ? insights.avgHRV+' ms':'—')}</div>` : ''}
            <p class="session-summary-copy" id="watchStatus">${escapeHtml(session.telemetryReason || (native?'Refresh after Samsung Health syncs to look for measurements.':'Watch data connects in the Android app.'))}</p>
            ${coverage && telemetry?.hr.length ? `<p class="measurement-coverage">${telemetry.hr.length} HR readings · about ${Math.round(coverage.coveragePercent)}% sampled coverage. Gaps may limit summaries.</p>` : ''}
            ${native ? '<button class="btn-text" id="refreshHealthBtn">Refresh watch data</button><p class="measurement-help">Open Samsung Health to sync first. HRV and breathing appear only when the provider supplies them.</p>':''}
        </div>
        <form class="summary-card reflection-form" id="reflectionForm">
            <h3 class="card-heading">Your reflection <span class="optional-label">optional</span></h3>
            <label for="sessionFeeling">How did it feel?</label>
            <select id="sessionFeeling" name="feeling">${[['neutral','Choose a feeling'],['calm','Calm'],['distracted','Distracted'],['sleepy','Sleepy']].map(([value,label])=>`<option value="${value}" ${value===validFeeling?'selected':''}>${label}</option>`).join('')}</select>
            <label for="sessionNote">A short note</label><textarea id="sessionNote" name="note" rows="2" maxlength="2000">${escapeHtml(reflection?.note || '')}</textarea>
            <button type="submit" class="btn-text">Save reflection</button><span id="reflectionStatus" role="status"></span>
        </form>
        ${insights ? `<details class="evidence-panel"><summary class="card-heading">Watch evidence</summary>
            <div class="evidence-summary-grid">${metric('HR change',formatHeartRateDelta(computeHeartRateDelta(telemetry.hr)))}${metric('Measured breathing',insights.respirationRate.average!=null ? insights.respirationRate.average+' br/min':'—')}${metric('Average SpO₂',insights.spo2.average!=null ? insights.spo2.average+'%':'—')}${metric('HR stability',insights.settleTime ? formatDuration(insights.settleTime.seconds):'Insufficient evidence')}</div>
            <p class="measurement-help">HR stability is a descriptive 60-second window, not a measure of meditation quality. No breathing rate is estimated from heart rate.</p>
            ${shouldShowWatchEvidenceCharts(session,telemetry)?'<div class="chart-canvas-wrap"><canvas id="chart-hr"></canvas></div>':''}
            <details class="diagnostics-panel"><summary>Measurement details</summary><div class="diag-content">${diagnostics(telemetry,insights)}</div></details>
        </details>`:''}
    </div>`;
    container.querySelector('#sessionBackBtn').addEventListener('click',()=>navigateTo('history'));
    container.querySelector('#reflectionForm').addEventListener('submit',async e=>{
        e.preventDefault();const btn=e.currentTarget.querySelector('button');btn.disabled=true;
        const feedback=container.querySelector('#reflectionStatus');
        try {const saved=await updateStoredSession(_storage,id,{reflection:{feeling:container.querySelector('#sessionFeeling').value,note:container.querySelector('#sessionNote').value.trim()}});
            if(!saved) throw new Error('Session deleted');feedback.textContent='Saved';}
        catch (_) {feedback.textContent='Could not save. Try again.';}finally{btn.disabled=false;}
    });
    container.querySelector('#refreshHealthBtn')?.addEventListener('click',async e=>{
        const btn=e.currentTarget;btn.disabled=true;btn.textContent='Refreshing…';
        try {await refreshSessionTelemetry(_storage,id,{requestPermissions:true});
            if(window.location.hash===`#session/${id}`) await renderSessionView([id]);}
        catch (_){btn.disabled=false;btn.textContent='Try Refresh again';}
    });
    const panel=container.querySelector('.evidence-panel');
    panel?.addEventListener('toggle',async()=>{
        if(!panel.open || panel.dataset.mounted) return;panel.dataset.mounted='1';
        const canvas=container.querySelector('#chart-hr');if(!canvas) return;
        try {
            const start=Date.parse(session.startTimestamp),points=[];
            for (let i=0;i<telemetry.hr.length;i++) {
                const p=telemetry.hr[i],elapsed=(Date.parse(p.timestamp)-start)/1000;
                if(i && Date.parse(p.timestamp)-Date.parse(telemetry.hr[i-1].timestamp)>15_000) points.push({x:elapsed-.001,y:null});
                points.push({x:elapsed,y:p.value});
            }
            const chart=await createChart(canvas,annotatedLineChartConfig('HR',points,[],{color:'#EF5350',yLabel:'bpm',xElapsed:true,xMax:(Date.parse(session.endTimestamp)-start)/1000}));
            if(generation!==renderGeneration)chart.destroy();else _activeCharts.push(chart);
        }catch(err){console.warn('[chart]',err);}
    });
}
function diagnostics(telemetry,insights) {
    const d=insights.telemetryDiagnostics;
    return `<table class="diag-table"><thead><tr><th>Signal</th><th>Readings</th><th>Status</th></tr></thead><tbody>${[['hr','HR'],['hrv','HRV · RMSSD'],['resp','Breathing'],['spo2','SpO₂']].map(([key,label])=>`<tr><td>${label}</td><td>${telemetry[key].length}</td><td>${escapeHtml(d.readStatus?.[key] || 'stored')}</td></tr>`).join('')}</tbody></table>
    <p>Largest HR gap: ${d.coverage.hr.maxGapSeconds!=null?Math.round(d.coverage.hr.maxGapSeconds)+' seconds':'—'}</p>
    ${Object.entries(d.sources).filter(([,sources])=>sources.length).map(([key,sources])=>`<p>${escapeHtml(key)} source: ${sources.map(s=>escapeHtml(s.sourceName || s.sourceId || 'Health Connect')).join(', ')}</p>`).join('')}
    ${Object.entries(d.errors || {}).map(([key,error])=>`<p>${escapeHtml(key)}: ${escapeHtml(error)}</p>`).join('')}`;
}
