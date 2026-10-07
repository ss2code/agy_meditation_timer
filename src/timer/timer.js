// Wall-clock timer with durable recovery and explicit active measurement windows.
import { Gong } from './gong.js';
import { formatTime } from '../utils/date-helpers.js';
import { scheduleBackgroundGongs, cancelBackgroundGongs, getGongIntervalSec, GONG_LIMIT_SEC, shouldUseNativeGongs, startMeditationForegroundService, stopMeditationForegroundService } from './background-gong.js';
export const gong = new Gong();
export let elapsedTime = 0;
export let sessionStartTimestamp = null;
let timerId = null, resumeWallTime = null, accumulated = 0, lastGongCheck = 0;
let activeIntervals = [], segmentStart = null, saveInFlight = null;
let tickCallback = null, saveCallback = null;
const RECOVERY_KEY = 'meditation_active_session_v1';
export function onTick(fn) { tickCallback = fn; }
export function onSessionSave(fn) { saveCallback = fn; }
export function isRunning() { return timerId !== null; }
export function hasActiveSession() { return sessionStartTimestamp !== null; }
function syncElapsed() {
    if (resumeWallTime !== null) elapsedTime = accumulated + Math.max(0, Math.floor((Date.now() - resumeWallTime) / 1000));
}
function persist() {
    if (typeof localStorage === 'undefined') return;
    try {
        if (!hasActiveSession()) { localStorage.removeItem(RECOVERY_KEY); return; }
        localStorage.setItem(RECOVERY_KEY, JSON.stringify({ version: 1, sessionStartTimestamp, accumulated, resumeWallTime, activeIntervals, segmentStart }));
    } catch (err) { console.warn('[timer] Recovery storage unavailable', err); }
}
function emitTick() { tickCallback?.(elapsedTime); }
function checkGongs(previous, current) {
    for (let t = previous + 1; t <= Math.min(current, GONG_LIMIT_SEC); t++) {
        if (t === 15 || (t > 0 && t % getGongIntervalSec() === 0)) {
            const count = t === 15 ? 1 : t / getGongIntervalSec();
            console.log(`[timer] cue elapsed=${t} strikes=${count}`);
            gong.play(count);
        }
    }
}
function beginTicks() {
    timerId = setInterval(() => {
        syncElapsed(); emitTick();
        // Native alarms own audio in foreground and background, preventing a
        // notification cue and Web Audio cue from playing together.
        if (!shouldUseNativeGongs()) checkGongs(lastGongCheck, elapsedTime);
        lastGongCheck = elapsedTime;
    }, 1000);
}
export function startTimer() {
    if (isRunning() || saveInFlight) return;
    gong.init(); // Must stay within the Start / Resume user gesture.
    sessionStartTimestamp ||= new Date().toISOString();
    resumeWallTime = Date.now(); segmentStart = new Date(resumeWallTime).toISOString();
    beginTicks(); persist(); emitTick();
    startMeditationForegroundService();
    scheduleBackgroundGongs(elapsedTime, 'start/resume');
}
export function pauseTimer() {
    if (!isRunning()) return;
    syncElapsed(); clearInterval(timerId); timerId = null;
    accumulated = elapsedTime; resumeWallTime = null;
    if (segmentStart) activeIntervals.push({ startTimestamp: segmentStart, endTimestamp: new Date().toISOString() });
    segmentStart = null; persist(); emitTick();
    gong.stop();
    cancelBackgroundGongs('pause'); stopMeditationForegroundService();
}
function reset() {
    elapsedTime = 0; sessionStartTimestamp = null; resumeWallTime = null;
    accumulated = 0; lastGongCheck = 0; activeIntervals = []; segmentStart = null;
    persist(); emitTick();
}
export function finishTimer() {
    if (saveInFlight) return saveInFlight;
    syncElapsed(); pauseTimer(); cancelBackgroundGongs('finish');
    if (elapsedTime < 10 || !saveCallback) { reset(); return Promise.resolve(); }
    const record = { id: `ses_${new Date(sessionStartTimestamp).getTime()}`, duration: elapsedTime, startTimestamp: sessionStartTimestamp,
        endTimestamp: activeIntervals.at(-1)?.endTimestamp || new Date().toISOString(), activeIntervals: activeIntervals.map(p => ({ ...p })) };
    // Keep the paused recovery state until storage confirms the save.
    saveInFlight = (async () => { await saveCallback(record); reset(); })().finally(() => { saveInFlight = null; });
    return saveInFlight;
}
// Used exclusively by validation to avoid putting accelerated diagnostic runs in history.
export function discardTimer() { pauseTimer(); reset();return Promise.all([cancelBackgroundGongs('diagnostic discard'),stopMeditationForegroundService()]); }
export function restoreTimer() {
    if (hasActiveSession()) return false;
    try {
        const s = JSON.parse(localStorage.getItem(RECOVERY_KEY) || 'null');
        if (!s) return false;
        const start = Date.parse(s.sessionStartTimestamp);
        if (s.version !== 1 || !Number.isFinite(start) || start > Date.now() || !Number.isFinite(s.accumulated) || s.accumulated < 0 || !Array.isArray(s.activeIntervals)
            || !(s.resumeWallTime === null || (Number.isFinite(s.resumeWallTime) && s.resumeWallTime >= start && s.resumeWallTime <= Date.now()))
            || !s.activeIntervals.every(p => Number.isFinite(Date.parse(p.startTimestamp)) && Date.parse(p.endTimestamp) >= Date.parse(p.startTimestamp))
            || (s.resumeWallTime !== null && Date.parse(s.segmentStart) !== s.resumeWallTime)) throw new Error('Invalid recovery record');
        sessionStartTimestamp = s.sessionStartTimestamp; accumulated = s.accumulated; resumeWallTime = s.resumeWallTime;
        activeIntervals = s.activeIntervals; segmentStart = s.segmentStart;
        elapsedTime = accumulated; syncElapsed(); lastGongCheck = elapsedTime;
        if (resumeWallTime !== null) { beginTicks(); startMeditationForegroundService(); scheduleBackgroundGongs(elapsedTime, 'restore'); }
        else cancelBackgroundGongs('restore paused');
        emitTick(); return true;
    } catch (err) { try { localStorage.removeItem(RECOVERY_KEY); } catch (_) {} return false; }
}
export function handleVisibilityResume() {
    if (!isRunning()) return;
    syncElapsed();
    if (!shouldUseNativeGongs()) checkGongs(lastGongCheck, elapsedTime);
    lastGongCheck = elapsedTime; emitTick();
    scheduleBackgroundGongs(elapsedTime, 'visibility resume');
}
export function handleVisibilityHidden() { if (isRunning()) { syncElapsed(); persist(); } }
export function setElapsedTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    elapsedTime = Math.floor(seconds); accumulated = elapsedTime; lastGongCheck = elapsedTime;
    if (resumeWallTime !== null) resumeWallTime = Date.now();
    persist(); emitTick();
    if (isRunning()) scheduleBackgroundGongs(elapsedTime, 'diagnostic jump');
}
export function getFormattedTime() { return formatTime(elapsedTime); }
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') handleVisibilityResume(); else handleVisibilityHidden();
});
