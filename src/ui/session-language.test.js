import { describe, expect, it } from 'vitest';
import {
    getGongCyclesReached,
    formatGongBadge,
    formatGongMilestoneDetail,
    getNextGongHint,
    formatTimeRange,
    getSessionNotePreview,
} from './session-language.js';

describe('gong milestone helpers', () => {
    it('counts completed 15-minute cycles up to 90 minutes (6 strikes)', () => {
        expect(getGongCyclesReached(0)).toBe(0);
        expect(getGongCyclesReached(899)).toBe(0);
        expect(getGongCyclesReached(900)).toBe(1);
        expect(getGongCyclesReached(1800)).toBe(2);
        expect(getGongCyclesReached(2700)).toBe(3);
        expect(getGongCyclesReached(5400)).toBe(6);
        expect(getGongCyclesReached(7200)).toBe(6);
    });

    it('formats concise History badges and detailed Session milestones', () => {
        expect(formatGongBadge(600)).toBe('');
        expect(formatGongBadge(900)).toBe('1 gong');
        expect(formatGongBadge(2700)).toBe('3 gongs');

        expect(formatGongMilestoneDetail(600)).toBe('');
        expect(formatGongMilestoneDetail(900)).toBe('1 gong cycle — 15m');
        expect(formatGongMilestoneDetail(2700)).toBe('3 gong cycles — 15m · 30m · 45m');
    });

    it('describes the next gong cue accurately across the full 90-minute arc', () => {
        expect(getNextGongHint(0, false)).toBe('15m gongs · 1–6 strikes');
        expect(getNextGongHint(5, true)).toBe('Settling gong at 0:15');
        expect(getNextGongHint(15, true)).toBe('Next · 1 strike at 15m');
        expect(getNextGongHint(900, true)).toBe('Next · 2 strikes at 30m');
        expect(getNextGongHint(1800, true)).toBe('Next · 3 strikes at 45m');
        expect(getNextGongHint(4500, true)).toBe('Next · 6 strikes at 90m');
        expect(getNextGongHint(5400, true)).toBe('90m gongs complete');
    });
});

describe('session formatting helpers', () => {
    it('extracts trimmed single-line note previews and returns empty string when absent', () => {
        expect(getSessionNotePreview({ reflection: { note: '  Quiet   morning sit \n deep breath ' } }))
            .toBe('Quiet morning sit deep breath');
        expect(getSessionNotePreview({ reflection: { feeling: 'calm', note: '' } })).toBe('');
        expect(getSessionNotePreview({})).toBe('');
    });

    it('formats a session time range when duration spans at least a minute', () => {
        const range = formatTimeRange({
            startTimestamp: '2026-10-07T08:00:00.000Z',
            endTimestamp: '2026-10-07T08:30:00.000Z',
            duration: 1800,
        });
        expect(range).toContain('–');
    });
});
