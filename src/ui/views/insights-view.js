// insights-view.js — Single-screen practice rhythm, 30-day SVG chart, 28-day dot matrix, and sitting habits

import {
    formatDuration,
    getWeekStart,
    computeStreak,
    computeLongestStreak,
    getLast30DaysDetails,
    getLast28DaysGrid,
    computeSittingHabits,
    getSessionReferenceDate,
} from '../../utils/date-helpers.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { render30DayBarChart, render28DayRhythmGrid } from '../components/practice-chart.js';

let _storage = null;

export function mountInsightsView(storage) {
    _storage = storage;
}

export async function renderInsightsView() {
    const container = document.getElementById('view-insights');
    if (!container || !_storage) return;

    const sessions = (await _storage.getAllSessions()).filter((s) => s.telemetrySource !== 'demo');
    const now = new Date();
    const weekStart = getWeekStart(now);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const weekSessions = sessions.filter((s) => getSessionReferenceDate(s) >= weekStart);
    const weekTotal = weekSessions.reduce((sum, s) => sum + (s.duration || 0), 0);

    const monthSessions = sessions.filter((s) => {
        const d = getSessionReferenceDate(s);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    const monthTotal = monthSessions.reduce((sum, s) => sum + (s.duration || 0), 0);

    const recent30 = sessions.filter((s) => getSessionReferenceDate(s) >= thirtyDaysAgo);
    const avgSitSeconds = recent30.length
        ? Math.round(recent30.reduce((sum, s) => sum + (s.duration || 0), 0) / recent30.length)
        : 0;

    const streak = computeStreak(sessions);
    const bestStreak = computeLongestStreak(sessions);
    const details30 = getLast30DaysDetails(sessions, 30);
    const has30DayData = details30.data.some((d) => d > 0);
    const rhythmGrid = getLast28DaysGrid(sessions);
    const habits = sessions.length >= 3 ? computeSittingHabits(sessions) : null;

    container.innerHTML = `
        <div class="page-shell page-shell--fit">
            <div class="view-header view-header--compact">
                <h2 class="view-title">Insights</h2>
                ${sessions.length ? `<span class="header-meta">${sessions.length} ${sessions.length === 1 ? 'sit' : 'sits'} total</span>` : ''}
            </div>

            <div class="insights-stack">
                <div class="surface-card surface-card--compact">
                    <div class="stats-grid stats-grid--2">
                        <div class="stat-item stat-item--compact">
                            <span class="stat-value stat-value--accent">${streak > 0 ? `${streak} ${streak === 1 ? 'day' : 'days'}` : '—'}</span>
                            <span class="stat-meta">Streak${bestStreak > 0 ? ` · Best ${bestStreak}d` : ''}</span>
                        </div>
                        <div class="stat-item stat-item--compact">
                            <span class="stat-value">${formatDuration(weekTotal)}</span>
                            <span class="stat-meta">This week · ${weekSessions.length} ${weekSessions.length === 1 ? 'sit' : 'sits'}</span>
                        </div>
                        <div class="stat-item stat-item--compact">
                            <span class="stat-value">${avgSitSeconds > 0 ? formatDuration(avgSitSeconds) : '—'}</span>
                            <span class="stat-meta">Avg sit · 30d</span>
                        </div>
                        <div class="stat-item stat-item--compact">
                            <span class="stat-value">${formatDuration(monthTotal)}</span>
                            <span class="stat-meta">This month · ${monthSessions.length} ${monthSessions.length === 1 ? 'sit' : 'sits'}</span>
                        </div>
                    </div>
                </div>

                <div class="surface-card surface-card--compact">
                    <div class="chart-header">
                        <h3 class="card-heading">Last 30 Days</h3>
                        <span class="chart-readout" id="chart-readout"></span>
                    </div>
                    ${has30DayData
                        ? '<div class="svg-chart-wrap" id="daily-chart-svg"></div>'
                        : '<p class="empty-state empty-state--compact">Complete a sit to see your 30-day practice rhythm.</p>'}
                </div>

                <div class="surface-card surface-card--compact">
                    <div class="chart-header">
                        <h3 class="card-heading">4-Week Rhythm</h3>
                        <div class="rhythm-legend rhythm-legend--inline" aria-hidden="true">
                            <span class="rhythm-legend__item"><span class="rhythm-legend__dot rhythm-legend__dot--light"></span>1</span>
                            <span class="rhythm-legend__item"><span class="rhythm-legend__dot rhythm-legend__dot--deep"></span>45m+ / 2+</span>
                        </div>
                    </div>
                    <div id="rhythm-grid-wrap"></div>
                </div>

                ${habits ? `
                    <div class="surface-card surface-card--compact">
                        <div class="habits-strip">
                            <div class="habits-strip__item">
                                <span class="habits-strip__label">Usual time</span>
                                <span class="habits-strip__val">${escapeHtml(habits.windowLabel)}</span>
                            </div>
                            <div class="habits-strip__divider" aria-hidden="true"></div>
                            <div class="habits-strip__item habits-strip__item--end">
                                <span class="habits-strip__label">Typical · Best</span>
                                <span class="habits-strip__val">${formatDuration(habits.typicalDuration)} · ${formatDuration(habits.longestDuration)}</span>
                            </div>
                        </div>
                    </div>
                ` : ''}
            </div>
        </div>
    `;

    if (has30DayData) {
        const chartWrap = container.querySelector('#daily-chart-svg');
        const readoutEl = container.querySelector('#chart-readout');
        if (chartWrap) render30DayBarChart(chartWrap, details30, readoutEl);
    }

    const rhythmWrap = container.querySelector('#rhythm-grid-wrap');
    if (rhythmWrap) render28DayRhythmGrid(rhythmWrap, rhythmGrid);
}
