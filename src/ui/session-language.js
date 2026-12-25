// session-language.js — Calm practice copy & gong milestone formatting

import { getSessionReferenceDate } from '../utils/date-helpers.js';

const GONG_INTERVAL_SEC = 900;
const MAX_GONG_CYCLES = 6;

/**
 * Count how many 15-minute gong milestones were reached (0 through 6).
 * @param {number} durationSeconds
 * @returns {number}
 */
export function getGongCyclesReached(durationSeconds) {
    if (!Number.isFinite(durationSeconds) || durationSeconds < GONG_INTERVAL_SEC) return 0;
    return Math.min(MAX_GONG_CYCLES, Math.floor(durationSeconds / GONG_INTERVAL_SEC));
}

/**
 * Compact badge text for History rows (e.g. "2 gongs", or "" under 15m).
 * @param {number} durationSeconds
 * @returns {string}
 */
export function formatGongBadge(durationSeconds) {
    const cycles = getGongCyclesReached(durationSeconds);
    if (!cycles) return '';
    return cycles === 1 ? '1 gong' : `${cycles} gongs`;
}

/**
 * Detailed milestone summary for Session Complete / Detail view.
 * @param {number} durationSeconds
 * @returns {string}
 */
export function formatGongMilestoneDetail(durationSeconds) {
    const cycles = getGongCyclesReached(durationSeconds);
    if (!cycles) return '';
    const marks = Array.from({ length: cycles }, (_, i) => `${(i + 1) * 15}m`).join(' · ');
    return `${cycles === 1 ? '1 gong cycle' : `${cycles} gong cycles`} — ${marks}`;
}

/**
 * Quiet substatus shown inside the sanctuary dial while sitting.
 * @param {number} elapsedSeconds
 * @param {boolean} isActive
 * @returns {string}
 */
export function getNextGongHint(elapsedSeconds, isActive) {
    if (!isActive) return '15m gongs · 1–6 strikes';
    if (elapsedSeconds < 15) return 'Settling gong at 0:15';
    const completed = getGongCyclesReached(elapsedSeconds);
    if (completed >= MAX_GONG_CYCLES) return '90m gongs complete';
    const nextStrikes = completed + 1;
    const nextMinutes = nextStrikes * 15;
    return `Next · ${nextStrikes} ${nextStrikes === 1 ? 'strike' : 'strikes'} at ${nextMinutes}m`;
}

/**
 * Format a session's time range (e.g. "7:00 – 7:45 AM") or single time if short/migrated.
 * @param {Object} session
 * @returns {string}
 */
export function formatTimeRange(session) {
    const start = getSessionReferenceDate(session);
    const startStr = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (!session?.endTimestamp) return startStr;
    const end = new Date(session.endTimestamp);
    if (!Number.isFinite(end.getTime()) || end.getTime() - start.getTime() < 60_000) return startStr;
    const endStr = end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `${startStr} – ${endStr}`;
}

/**
 * Return a clean single-line note preview if a note was written, otherwise "".
 * @param {Object} session
 * @returns {string}
 */
export function getSessionNotePreview(session) {
    const note = session?.reflection?.note;
    if (typeof note !== 'string') return '';
    return note.replace(/\s+/g, ' ').trim();
}
