// A single Android alarm plays the entire cue. Separate strike alarms are
// throttled by Android Doze and cannot reliably produce multiple strikes.
import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor } from '@capacitor/core';
import { ForegroundService } from '@capawesome-team/capacitor-android-foreground-service';
const isNative = Capacitor.isNativePlatform();
let nativeAudioEnabled=false;
export function shouldUseNativeGongs() { return isNative && nativeAudioEnabled; }
export async function checkGongNotificationPermission() {
    if (!isNative) return true;
    try { nativeAudioEnabled=(await LocalNotifications.checkPermissions()).display==='granted'; }
    catch (_) { nativeAudioEnabled=false; }
    return nativeAudioEnabled;
}
const LOG_KEY = 'gong_debug_log';
export const GONG_LIMIT_SEC = 5400;
export function getGongIntervalSec() { return 900; }
// Legacy debug preferences no longer alter production timing or sounds.
export function getUseDefaultSound() { return false; }
export function getDiagnosticLogs() { try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) { return []; } }
export function clearDiagnosticLogs() { localStorage.removeItem(LOG_KEY); }
export function logGongDiagnostic(msg) {
    const entry = `[${new Date().toISOString()}] ${msg}`;
    console.log(`[gong] ${entry}`);
    try { localStorage.setItem(LOG_KEY, JSON.stringify([...getDiagnosticLogs(), entry].slice(-200))); } catch (_) {}
}
const soundFor = strikes => strikes === 1 ? 'gong' : `gong_${strikes}`;
const channelFor = strikes => `gong_v10_${strikes}`;
let channelsPromise;
async function ensureChannels() {
    if (!channelsPromise) channelsPromise = Promise.all(Array.from({ length: 6 }, (_, i) => LocalNotifications.createChannel({
        id: channelFor(i+1), name: `Meditation Gong · ${i+1} ${i ? 'strikes' : 'strike'}`,
        description: 'Complete meditation interval cue', importance: 4, sound: soundFor(i+1), vibration: false,
    }))).catch(err => { channelsPromise = null; throw err; });
    await channelsPromise;
}
function isGongId(id) { return (id >= 710000 && id <= 720000) || (id >= 1 && id <= 99); }
async function cancelOwned(stopDelivered=false) {
    const { notifications } = await LocalNotifications.getPending();
    // Include known cue IDs so cancel also stops a delivered cue's notification
    // sound when the user pauses midway through a multiple-strike sequence.
    const ids=new Set([...(stopDelivered ? [15,900,1800,2700,3600,4500,5400].map(t=>710000+t):[]),...notifications.filter(n=>isGongId(n.id)).map(n=>n.id)]);
    const owned = [...ids].map(id=>({id}));
    if (owned.length) await LocalNotifications.cancel({ notifications: owned });
}
// Serialize schedule/cancel operations: a quick Pause cannot be overtaken by an
// unfinished Start schedule. Reading OS pending alarms also handles app restarts.
let operationQueue = Promise.resolve();
const nativeCueObservers = new Set();
export function observeNativeCues(callback) { nativeCueObservers.add(callback);return () => nativeCueObservers.delete(callback); }
function enqueue(operation) {
    operationQueue = operationQueue.catch(() => {}).then(operation).catch(err => { nativeAudioEnabled=false;logGongDiagnostic(`Native gong error: ${err.message || err}`); });
    return operationQueue;
}
export async function initBackgroundGongs() {
    if (!isNative) return;
    await enqueue(async () => {
        await ensureChannels(); await cancelOwned(true);
        const { display } = await LocalNotifications.checkPermissions();
        const result=display==='granted' ? {display} : await LocalNotifications.requestPermissions();
        nativeAudioEnabled=result.display==='granted';
    });
    LocalNotifications.addListener('localNotificationReceived', n => {
        const elapsedSec=Number(n.extra?.elapsedSec ?? (n.id-710000));
        const strikes=Number(n.extra?.strikes ?? (elapsedSec===15?1:elapsedSec/900));
        logGongDiagnostic(`DELIVERED id=${n.id} cue=${elapsedSec} strikes=${strikes}`);
        nativeCueObservers.forEach(callback => callback({elapsedSec,strikes}));
    });
}
export function computeGongSchedule(elapsedSec, nowMs) {
    const cues = [15,900,1800,2700,3600,4500,5400];
    return cues.filter(t => t > elapsedSec).map(t => {
        const strikes = t === 15 ? 1 : t/900;
        return { id: 710000+t, elapsedSec:t, strikes, sound:soundFor(strikes), fireAt: new Date(nowMs + (t-elapsedSec)*1000) };
    });
}
export function scheduleBackgroundGongs(elapsedSec, caller = '') {
    if (!isNative) return Promise.resolve();
    // Anchor to the call time, not time spent waiting for the native queue.
    const now = Date.now();
    return enqueue(async () => {
        if (!await checkGongNotificationPermission()) { await cancelOwned();logGongDiagnostic('Notifications denied: foreground Web Audio only');return; }
        await ensureChannels(); await cancelOwned();
        const schedule = computeGongSchedule(elapsedSec, now).filter(e => e.fireAt.getTime() > Date.now());
        if (!schedule.length) return;
        await LocalNotifications.schedule({ notifications: schedule.map(e => ({
            id:e.id, title:'Meditation', body:`${Math.round(e.elapsedSec/60)} min · ${e.strikes} ${e.strikes === 1 ? 'strike' : 'strikes'}`,
            schedule:{ at:e.fireAt, allowWhileIdle:true }, sound:e.sound, channelId:channelFor(e.strikes),
            smallIcon:'ic_launcher_foreground', autoCancel:true, extra:{elapsedSec:e.elapsedSec,strikes:e.strikes},
        })) });
        logGongDiagnostic(`SCHEDULE ${caller} elapsed=${elapsedSec}: ${schedule.map(e => `${e.elapsedSec}s/${e.strikes}/${e.sound}`).join(', ')}`);
    });
}
export function cancelBackgroundGongs(caller = '') {
    if (!isNative) return Promise.resolve();
    return enqueue(async () => { await cancelOwned(true); logGongDiagnostic(`CANCEL ${caller}`); });
}
// Foreground start/stop are serialized too, avoiding an orphan service after a quick pause.
let serviceQueue = Promise.resolve();
export function startMeditationForegroundService() {
    if (!isNative) return Promise.resolve();
    serviceQueue = serviceQueue.catch(() => {}).then(() => ForegroundService.startForegroundService({ id:100, title:'Meditation in progress', body:'Timer running · gongs every 15 minutes through 90 minutes', smallIcon:'ic_launcher_foreground' })).catch(err => logGongDiagnostic(`Service: ${err.message}`));
    return serviceQueue;
}
export function stopMeditationForegroundService() {
    if (!isNative) return Promise.resolve();
    serviceQueue = serviceQueue.catch(() => {}).then(() => ForegroundService.stopForegroundService()).catch(err => logGongDiagnostic(`Service: ${err.message}`));
    return serviceQueue;
}
export async function checkExactAlarmPermission() {
    if (!isNative) return true;
    try { return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted'; }
    catch (_) { return false; }
}
export async function requestExactAlarmSetting() { if (isNative) await LocalNotifications.changeExactNotificationSetting(); }
