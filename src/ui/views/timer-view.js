// timer-view.js — Quiet Sanctuary timer screen with 15-minute gong progress ring

import {
    formatTime,
    formatDuration,
    formatCompactDate,
    isSameDay,
    getWeekStart,
    getLast7DaysCounts,
    computeStreak,
    getSessionReferenceDate,
} from '../../utils/date-helpers.js';
import {
    startTimer,
    pauseTimer,
    finishTimer,
    discardTimer,
    isRunning,
    hasActiveSession,
    onTick,
    onSessionSave,
    sessionStartTimestamp,
    elapsedTime,
    restoreTimer,
} from '../../timer/timer.js';
import {
    checkExactAlarmPermission,
    requestExactAlarmSetting,
    checkGongNotificationPermission,
} from '../../timer/background-gong.js';
import { navigateTo } from '../router.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { getGongCyclesReached, getNextGongHint } from '../session-language.js';
import { applySanctuaryTheme } from '../theme.js';

const RING_CIRCUMFERENCE = 2 * Math.PI * 114; // matches r="114" in index.html
const GONG_INTERVAL_SEC = 900;
const GONG_LIMIT_SEC = 5400;

let _storage;
let _viewEl, _timerDisplay, _timerSubstatus, _startBtn, _pauseBtn, _finishBtn;
let _headerDate, _pausedBadge, _progressArc, _pips, _dial;
let _discardWrap, _discardBtn, _discardConfirm, _discardYesBtn, _discardNoBtn;
let _statToday, _statWeek, _statStreak, _lastSitSlot;
let _saving = false;

const native = () => window.Capacitor?.isNativePlatform?.();

export function mountTimerView(storage) {
    _storage = storage;
    _viewEl = document.getElementById('view-timer');
    _timerDisplay = document.getElementById('timer');
    _timerSubstatus = document.getElementById('timerSubstatus');
    _startBtn = document.getElementById('startBtn');
    _pauseBtn = document.getElementById('pauseBtn');
    _finishBtn = document.getElementById('resetBtn');
    _headerDate = document.getElementById('headerDate');
    _pausedBadge = document.getElementById('pausedBadge');
    _progressArc = document.getElementById('gongProgressArc');
    _pips = Array.from(document.querySelectorAll('#gongMilestonePips .milestone-pip'));
    _dial = document.getElementById('sanctuaryDial');
    _discardWrap = document.getElementById('discardWrap');
    _discardBtn = document.getElementById('discardBtn');
    _discardConfirm = document.getElementById('discardConfirm');
    _discardYesBtn = document.getElementById('discardYesBtn');
    _discardNoBtn = document.getElementById('discardNoBtn');
    _statToday = document.getElementById('statToday');
    _statWeek = document.getElementById('statWeek');
    _statStreak = document.getElementById('statStreak');
    _lastSitSlot = document.getElementById('lastSitSlot');

    onTick(_handleTick);
    onSessionSave(_handleSessionSave);

    _startBtn.addEventListener('click', _onStart);
    _pauseBtn.addEventListener('click', () => pauseTimer());
    _finishBtn.addEventListener('click', _onFinish);

    _dial?.addEventListener('click', () => {
        if (isRunning()) _viewEl?.classList.toggle('stillness-dim');
    });

    _discardBtn?.addEventListener('click', () => {
        if (elapsedTime < 60) {
            _performDiscard();
        } else {
            _discardBtn.hidden = true;
            _discardConfirm.hidden = false;
        }
    });
    _discardNoBtn?.addEventListener('click', _resetDiscardUI);
    _discardYesBtn?.addEventListener('click', _performDiscard);

    window.addEventListener('sanctuary-theme-changed', () => syncTimerTheme());

    _handleTick(0);
    restoreTimer();
    renderHistory();
    renderStats();
}

export function syncTimerTheme(onTimerTab = true) {
    const active = Boolean(onTimerTab) && hasActiveSession();
    applySanctuaryTheme(active);
    document.body?.classList?.toggle('sit-active', active);
}

function _resetDiscardUI() {
    if (_discardBtn) _discardBtn.hidden = false;
    if (_discardConfirm) _discardConfirm.hidden = true;
}

async function _performDiscard() {
    _resetDiscardUI();
    await discardTimer();
    const status = document.getElementById('timerStatus');
    if (status) status.textContent = '';
    renderHistory();
    renderStats();
}

function _updateDial(elapsed, active) {
    if (_progressArc) {
        let progress = 0;
        if (active && elapsed > 0) {
            if (elapsed >= GONG_LIMIT_SEC) {
                progress = 1;
            } else {
                const mod = elapsed % GONG_INTERVAL_SEC;
                progress = mod === 0 ? 1 : mod / GONG_INTERVAL_SEC;
            }
        }
        const offset = RING_CIRCUMFERENCE * (1 - progress);
        _progressArc.style.strokeDashoffset = offset.toFixed(2);
    }

    const reached = active ? getGongCyclesReached(elapsed) : 0;
    _pips.forEach((pip) => {
        const cycle = Number(pip.dataset.cycle);
        pip.classList.toggle('milestone-pip--reached', cycle <= reached);
    });

    if (_timerSubstatus) {
        _timerSubstatus.textContent = getNextGongHint(elapsed, active);
    }
}

function _handleTick(elapsed) {
    const running = isRunning();
    const active = hasActiveSession();
    const paused = active && !running;

    _timerDisplay.textContent = formatTime(elapsed);
    document.title = active ? `${formatTime(elapsed)} — Meditation` : 'Meditation Timer';

    _startBtn.disabled = running || _saving;
    _startBtn.textContent = paused ? 'Resume' : 'Begin';
    _pauseBtn.disabled = !running || _saving;
    _finishBtn.disabled = !active || _saving;

    if (_viewEl) {
        _viewEl.classList.toggle('timer-idle', !active);
        _viewEl.classList.toggle('timer-running', running);
        _viewEl.classList.toggle('timer-paused', paused);
        _viewEl.classList.toggle('timer-active', active);
        if (!running) _viewEl.classList.remove('stillness-dim');
    }

    if (_pausedBadge) {
        _pausedBadge.classList.toggle('paused-badge--invisible', !paused);
        _pausedBadge.setAttribute('aria-hidden', String(!paused));
    }
    if (_discardWrap) {
        _discardWrap.setAttribute('aria-hidden', String(!paused));
        if (!paused) _resetDiscardUI();
    }

    if (_headerDate) {
        _headerDate.textContent = active
            ? `Started at ${new Date(sessionStartTimestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
            : formatCompactDate(new Date());
    }

    _updateDial(elapsed, active);

    const onTimerView = _viewEl?.classList.contains('view--active') ?? true;
    syncTimerTheme(onTimerView);
}

function _onStart() {
    startTimer();
    const status = document.getElementById('timerStatus');
    if (status) status.textContent = '';

    if (native()) {
        checkGongNotificationPermission().then((granted) => {
            if (!granted && status) {
                status.textContent = 'Allow notifications in Android app settings for background gongs. Foreground gongs remain available.';
            }
        });

        checkExactAlarmPermission().then((granted) => {
            const slot = document.getElementById('alarmBannerSlot');
            if (granted || !slot || document.getElementById('alarmBanner')) return;
            const banner = document.createElement('div');
            banner.id = 'alarmBanner';
            banner.className = 'alarm-banner';
            banner.innerHTML = '<span>Allow exact alarms for timely background gongs.</span><button type="button" class="btn-link">Settings</button>';
            banner.querySelector('button').addEventListener('click', () => requestExactAlarmSetting());
            slot.appendChild(banner);
        }).catch(console.warn);
    }
}

async function _onFinish() {
    _saving = true;
    _handleTick(elapsedTime);
    const status = document.getElementById('timerStatus');
    if (status) status.textContent = 'Saving…';
    try {
        await finishTimer();
        if (status) status.textContent = '';
    } catch (_) {
        if (status) status.textContent = 'Could not save. Your paused session is kept; try Finish again.';
    } finally {
        _saving = false;
        _handleTick(elapsedTime);
    }
}

async function _handleSessionSave(record) {
    const session = {
        ...record,
        hasTelemetry: false,
        insights: null,
        type: 'meditation',
        schemaVersion: 2,
    };
    await _storage.saveSession(session);
    await renderHistory();
    await renderStats();
    navigateTo('insights');
}

export async function renderHistory() {
    if (!_lastSitSlot || !_storage) return;

    const sessions = (await _storage.getAllSessions())
        .filter((s) => s.telemetrySource !== 'demo')
        .sort((a, b) => getSessionReferenceDate(b) - getSessionReferenceDate(a));

    const latest = sessions[0];
    if (!latest) {
        _lastSitSlot.innerHTML = '';
        return;
    }

    const date = getSessionReferenceDate(latest);
    const now = new Date();
    const dayLabel = isSameDay(date, now)
        ? 'Today'
        : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    _lastSitSlot.innerHTML = `
        <button type="button" class="last-sit-pill" data-id="${escapeHtml(latest.id)}">
            <span class="last-sit-pill__left">
                <span class="last-sit-pill__tag">Last sit</span>
                <span class="last-sit-pill__duration">${formatDuration(latest.duration)}</span>
            </span>
            <span class="last-sit-pill__right">
                <span>${escapeHtml(dayLabel)}, ${escapeHtml(timeStr)}</span>
                <span class="chevron" aria-hidden="true">›</span>
            </span>
        </button>
    `;

    const btn = _lastSitSlot.querySelector('.last-sit-pill');
    btn?.addEventListener('click', () => navigateTo('session', [latest.id]));
}

export async function renderStats() {
    if (!_storage) return;

    const sessions = (await _storage.getAllSessions()).filter((s) => s.telemetrySource !== 'demo');
    const now = new Date();
    const weekStart = getWeekStart(now);

    let todaySecs = 0;
    let weekSecs = 0;
    sessions.forEach((s) => {
        const d = getSessionReferenceDate(s);
        if (isSameDay(d, now)) todaySecs += s.duration;
        if (d >= weekStart) weekSecs += s.duration;
    });

    const streak = computeStreak(sessions);

    if (_statToday) _statToday.textContent = formatDuration(todaySecs);
    if (_statWeek) _statWeek.textContent = formatDuration(weekSecs);
    if (_statStreak) _statStreak.textContent = streak > 0 ? `${streak}d` : '—';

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
