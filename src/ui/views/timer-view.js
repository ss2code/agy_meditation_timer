// Timer controls save the basic record first. Health reads never block Finish.
import { formatTime, formatDuration, formatHeaderDate, isSameDay, getWeekStart, getLast7DaysCounts, getSessionReferenceDate } from '../../utils/date-helpers.js';
import { startTimer, pauseTimer, finishTimer, isRunning, hasActiveSession, onTick, onSessionSave, sessionStartTimestamp, elapsedTime, restoreTimer } from '../../timer/timer.js';
import { navigateTo } from '../router.js';
import * as healthConnect from '../../bio/health-connect-service.js';
import { refreshSessionTelemetry } from '../../bio/telemetry-acquisition.js';
import { checkExactAlarmPermission, requestExactAlarmSetting, checkGongNotificationPermission } from '../../timer/background-gong.js';
let _storage, _timerDisplay, _startBtn, _pauseBtn, _finishBtn, _historyList, _statToday, _statWeek, _statMonth, _headerDate;
let _saving=false;
const native=()=>window.Capacitor?.isNativePlatform?.();
export function mountTimerView(storage) {
    _storage=storage;
    [_timerDisplay,_startBtn,_pauseBtn,_finishBtn,_historyList,_statToday,_statWeek,_statMonth,_headerDate]=['timer','startBtn','pauseBtn','resetBtn','historyList','statToday','statWeek','statMonth','headerDate'].map(id=>document.getElementById(id));
    onTick(_handleTick);onSessionSave(_handleSessionSave);
    _startBtn.addEventListener('click',_onStart);_pauseBtn.addEventListener('click',()=>pauseTimer());_finishBtn.addEventListener('click',_onFinish);
    _handleTick(0);restoreTimer(); renderHistory();renderStats();
    const status=document.getElementById('healthStatus');
    if (native()) {
        status.innerHTML='<button id="connectHealthBtn" class="btn-text">Connect watch data</button><span id="healthConnectionStatus"></span>';
        document.getElementById('connectHealthBtn').addEventListener('click',async e=>{
            const btn=e.currentTarget;btn.disabled=true;
            try {
                const available=await healthConnect.checkAvailability();
                const granted=available==='available' && (await healthConnect.requestPermissions()).granted;
                document.getElementById('healthConnectionStatus').textContent=granted ? 'Heart-rate access enabled. Other measurements depend on Samsung Health.' : 'Watch data unavailable. Your timer and history still work.';
            } catch (_) { document.getElementById('healthConnectionStatus').textContent='Could not connect. Try again later.'; }
            finally {btn.disabled=false;}
        });
    } else status.textContent='Timer and history work here. Watch data connects in the Android app.';
}
function _handleTick(elapsed) {
    _timerDisplay.textContent=formatTime(elapsed);document.title=formatTime(elapsed)+' — Meditation';
    _startBtn.disabled=isRunning() || _saving;_startBtn.textContent=isRunning()?'Running':hasActiveSession()?'Resume':'Start';
    _pauseBtn.disabled=!isRunning() || _saving;_finishBtn.disabled=!hasActiveSession() || _saving;
    document.getElementById('view-timer').classList.toggle('timer-running',isRunning());
    _headerDate.textContent=hasActiveSession() ? 'Started at '+new Date(sessionStartTimestamp).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}) : formatHeaderDate(new Date());
}
function _onStart() {
    startTimer();
    if(native()) checkGongNotificationPermission().then(granted=>{
        if(!granted) document.getElementById('timerStatus').textContent='Allow notifications in Android app settings for background gongs. Foreground gongs remain available.';
    });
    if (native()) checkExactAlarmPermission().then(granted=>{
        if (granted || document.getElementById('alarmBanner')) return;
        const banner=document.createElement('div');banner.id='alarmBanner';banner.className='hc-banner';
        banner.innerHTML='<span>Allow exact alarms for timely background gongs.</span><button class="btn-text">Open settings</button>';
        banner.querySelector('button').addEventListener('click',()=>requestExactAlarmSetting());
        document.querySelector('#view-timer .container').appendChild(banner);
    }).catch(console.warn);
}
async function _onFinish() {
    _saving=true;_handleTick(elapsedTime);
    const status=document.getElementById('timerStatus');status.textContent='Saving…';
    try {await finishTimer();status.textContent='';}
    catch (_) {status.textContent='Could not save. Your paused session is kept; try Finish again.';}
    finally {_saving=false;_handleTick(elapsedTime);}
}
async function _handleSessionSave(record) {
    const session={...record,hasTelemetry:false,insights:null,type:'meditation',schemaVersion:2,
        telemetryStatus:native()?'pending':'unavailable',telemetryReason:native()?'Waiting for watch sync.':'Watch data connects in the Android app.'};
    await _storage.saveSession(session);
    renderHistory();renderStats();navigateTo('session',[session.id]);
    if (native()) refreshSessionTelemetry(_storage,session.id).then(()=>window.dispatchEvent(new CustomEvent('telemetry-updated',{detail:session.id}))).catch(console.warn);
}
export async function renderHistory() {
    if (!_historyList || !_storage) return;

    const sessions = (await _storage.getAllSessions()).filter(s=>s.telemetrySource!=='demo');
    const recent = sessions.filter(s=>s.telemetrySource!=='demo').slice(0, 3);

    _historyList.innerHTML = '';
    if (recent.length === 0) {
        _historyList.innerHTML = '<li class="empty-state">No sessions yet</li>';
        return;
    }

    recent.forEach((session) => {
        const date = getSessionReferenceDate(session);
        const timeString = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const dateString = date.toLocaleDateString([], { month: 'short', day: 'numeric' });

        const li = document.createElement('li');
        li.className = 'history-item';
        li.innerHTML = `
            <span>Meditation (${formatDuration(session.duration)})</span>
            <span class="history-time">${dateString}, ${timeString}</span>
        `;
        li.tabIndex = 0; li.setAttribute('role', 'button');
        li.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigateTo('session', [session.id]); } });
        li.addEventListener('click', () => navigateTo('session', [session.id]));
        _historyList.appendChild(li);
    });
}

export async function renderStats() {
    if (!_storage) return;

    const sessions = (await _storage.getAllSessions()).filter(s=>s.telemetrySource!=='demo');
    const now = new Date();
    const weekStart = getWeekStart(now);

    let todaySecs = 0, weekSecs = 0, monthSecs = 0;
    sessions.forEach((s) => {
        const d = getSessionReferenceDate(s);
        if (isSameDay(d, now)) todaySecs += s.duration;
        if (d >= weekStart) weekSecs += s.duration;
        if (d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()) {
            monthSecs += s.duration;
        }
    });

    if (_statToday) _statToday.textContent = formatDuration(todaySecs);
    if (_statWeek)  _statWeek.textContent  = formatDuration(weekSecs);
    if (_statMonth) _statMonth.textContent = formatDuration(monthSecs);

    const weekDotsEl = document.getElementById('weekDots');
    if (weekDotsEl) {
        const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
        const dots = getLast7DaysCounts(sessions);
        weekDotsEl.innerHTML = `<div class="week-dots">${
            dots.map(({ count, isToday }, i) => {
                const state = count === 0 ? '' : count === 1 ? ' week-dot--half' : ' week-dot--full';
                const today = isToday ? ' week-dot--today' : '';
                return `<div class="week-dot-col">
                    <span class="week-dot${state}${today}"></span>
                    <span class="week-dot-label${isToday ? ' week-dot-label--today' : ''}">${DAY_LABELS[i]}</span>
                </div>`;
            }).join('')
        }</div>`;
    }
}
