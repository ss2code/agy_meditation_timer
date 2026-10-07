import * as healthConnect from './health-connect-service.js';
import { analyzeSession, normalizeTelemetry, ANALYSIS_VERSION } from './bio-math-engine.js';
import { updateStoredSession } from '../storage/session-updates.js';
const inFlight = new WeakMap();
function withTimeout(operation, ms=20_000) {
    let id;
    return Promise.race([operation,new Promise((_,reject) => { id=setTimeout(() => reject(new Error('Health Connect timed out. Try Refresh later.')),ms); })]).finally(() => clearTimeout(id));
}
export function refreshSessionTelemetry(storage, sessionId, { requestPermissions=false }={}) {
    let tasks = inFlight.get(storage); if (!tasks) { tasks=new Map();inFlight.set(storage,tasks); }
    if (tasks.has(sessionId)) return tasks.get(sessionId);
    const task=acquire(storage,sessionId,requestPermissions).finally(() => tasks.delete(sessionId));
    tasks.set(sessionId,task);return task;
}
async function acquire(storage,id,prompt) {
    const session=await storage.getSession(id);
    if (!session || session.telemetrySource === 'demo') return session;
    async function update(fields) {
        return updateStoredSession(storage,id,{...fields,telemetryUpdatedAt:new Date().toISOString()});
    }
    try {
        const availability=await withTimeout(healthConnect.checkAvailability());
        if (availability !== 'available') return update({telemetryStatus:'unavailable',telemetryReason:availability === 'notInstalled' ? 'Install or update Health Connect, then Refresh.' : 'Health Connect is not supported on this device.'});
        let permissions=await withTimeout(healthConnect.checkPermissions());
        if (!permissions.granted && prompt) permissions=await withTimeout(healthConnect.requestPermissions());
        if (!permissions.granted) return update({telemetryStatus:'permission_required',telemetryReason:'Allow heart-rate access to connect watch measurements.'});
        const start=session.startTimestamp || new Date(Date.parse(session.endTimestamp)-session.duration*1000).toISOString();
        const incoming=await withTimeout(healthConnect.querySession(start,session.endTimestamp));
        const telemetry=normalizeTelemetry({...incoming,source:'health_connect',hrvMetric:'rmssd'},{...session,startTimestamp:start});
        // A denied/failed optional read must not destroy previously imported
        // real measurements. Retain that series and report its failed refresh.
        if(session.telemetrySource==='health_connect' && session.hasTelemetry && Object.keys(incoming.errors || {}).length) {
            const previous=normalizeTelemetry(await storage.getTelemetry(id),{...session,startTimestamp:start});
            for(const key of ['hr','hrv','spo2','resp']) if(incoming.readStatus?.[key]==='error') telemetry[key]=previous[key];
        }
        const count=['hr','hrv','spo2','resp'].reduce((n,k) => n+telemetry[k].length,0);
        if (!count) return update({telemetryStatus:Object.keys(incoming.errors || {}).length || incoming.readStatus?.hr==='error' ? 'error':'pending',telemetryReason:Object.keys(incoming.errors || {}).length || incoming.readStatus?.hr==='error' ? 'Could not read measurements. Check access and Refresh.':'Waiting for Samsung Health to sync. Open Samsung Health, then Refresh here.'});
        const insights=analyzeSession(telemetry,{...session,startTimestamp:start});
        const exists=await storage.getSession(id); if (!exists) return null;
        await storage.saveTelemetry(id,telemetry);
        return update({hasTelemetry:true,telemetrySource:'health_connect',telemetryStatus:insights.telemetryDiagnostics.coverage.hr.coveragePercent >= 80 && !Object.keys(incoming.errors || {}).length ? 'ready':'partial',
            telemetryReason:Object.keys(incoming.errors || {}).length ? 'Some measurements could not refresh. Earlier readings were retained; see measurement details.' : 'Imported measurements; coverage and available signals are shown below.',insights,analysisVersion:ANALYSIS_VERSION,queriedRange:{start,end:session.endTimestamp}});
    } catch (err) { return update({telemetryStatus:'error',telemetryReason:err.message || 'Health Connect read failed. Try Refresh.'}); }
}
// Recompute cached derived values on upgrade and stop treating old mock fallback
// as measured evidence. Keep raw stored data available in backups.
export async function upgradeSessionAnalysis(storage) {
    for (const session of await storage.getAllSessions()) {
        if (session.telemetrySource === 'mock') {
            await updateStoredSession(storage,session.id,{hasTelemetry:false,insights:null,analysisVersion:ANALYSIS_VERSION,telemetryStatus:'pending',telemetryReason:'Previous simulated fallback hidden. Refresh to import real measurements.'});
        } else if (session.telemetrySource === 'health_connect' && (session.analysisVersion !== ANALYSIS_VERSION || session.insights?.analysisVersion !== ANALYSIS_VERSION)) {
            const telemetry=await storage.getTelemetry(session.id);
            if (!telemetry || Array.isArray(telemetry) || !['hr','hrv','resp','spo2'].some(k => telemetry[k]?.length)) {
                await updateStoredSession(storage,session.id,{hasTelemetry:false,insights:null,analysisVersion:ANALYSIS_VERSION,telemetryStatus:'pending',telemetryReason:'Stored measurements are missing. Refresh to import them again.'});
                continue;
            }
            const insights=analyzeSession({...telemetry,source:'health_connect',hrvMetric:'rmssd'},session);
            await updateStoredSession(storage,session.id,{insights,analysisVersion:ANALYSIS_VERSION});
        } else if (session.telemetrySource !== 'health_connect' && session.telemetrySource !== 'demo' && session.insights) {
            await updateStoredSession(storage,session.id,{insights:null,hasTelemetry:false,analysisVersion:ANALYSIS_VERSION});
        }
    }
}
let retryInFlight=null;
export function retryRecentSessions(storage) {
    if (retryInFlight) return retryInFlight;
    retryInFlight=(async () => {
        const sessions=(await storage.getAllSessions()).filter(s => s.telemetrySource!=='demo' && Date.parse(s.endTimestamp)>Date.now()-7*86400_000
            && (!s.telemetryUpdatedAt || Date.parse(s.telemetryUpdatedAt)<Date.now()-60_000)).slice(0,10);
        for (const s of sessions) await refreshSessionTelemetry(storage,s.id);
    })().finally(() => {retryInFlight=null;});
    return retryInFlight;
}
