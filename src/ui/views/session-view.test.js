import { describe, expect, it, vi } from 'vitest';
import { mountSessionView, renderSessionView, shouldShowWatchEvidenceCharts } from './session-view.js';
import { refreshSessionTelemetry } from '../../bio/telemetry-acquisition.js';

vi.mock('../../bio/telemetry-acquisition.js', () => ({ refreshSessionTelemetry: vi.fn() }));

describe('shouldShowWatchEvidenceCharts', () => {
    it('returns true only for health connect sessions with HR samples', () => {
        const session = { telemetrySource: 'health_connect' };
        const telemetry = { hr: [{ timestamp: '2026-04-09T00:00:00.000Z', value: 72 }] };
        expect(shouldShowWatchEvidenceCharts(session, telemetry)).toBe(true);
    });

    it('returns false for mock telemetry sessions', () => {
        const session = { telemetrySource: 'mock' };
        const telemetry = { hr: [{ timestamp: '2026-04-09T00:00:00.000Z', value: 72 }] };
        expect(shouldShowWatchEvidenceCharts(session, telemetry)).toBe(false);
    });

    it('returns false when HR samples are missing', () => {
        const session = { telemetrySource: 'health_connect' };
        expect(shouldShowWatchEvidenceCharts(session, { hr: [] })).toBe(false);
        expect(shouldShowWatchEvidenceCharts(session, {})).toBe(false);
    });
});

describe('navigation during a manual watch refresh', () => {
    async function setup() {
        const nodes = Object.fromEntries(['#sessionBackBtn', '#reflectionForm', '#refreshHealthBtn', '#sessionNote', '#sessionFeeling'].map(key => [key, {
            value: '', listeners: {}, addEventListener(name, handler) { this.listeners[name] = handler; },
        }]));
        const container = { dataset: {}, innerHTML: '', querySelector: selector => nodes[selector] || null };
        const storage = { getSession: vi.fn(async id => ({ id, startTimestamp: '2026-10-07T08:00:00.000Z', duration: 600 })) };
        vi.stubGlobal('document', { getElementById: () => container });
        vi.stubGlobal('window', { location: { hash: '#session/a' }, Capacitor: { isNativePlatform: () => true } });
        mountSessionView(storage);
        await renderSessionView(['a']);
        let complete;
        refreshSessionTelemetry.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
        const pending = nodes['#refreshHealthBtn'].listeners.click({ currentTarget: nodes['#refreshHealthBtn'] });
        return { container, storage, nodes, pending, complete };
    }

    it('keeps the newly opened session and its draft when an earlier refresh completes', async () => {
        try {
            const { container, storage, nodes, pending, complete } = await setup();
            window.location.hash = '#session/b';
            await renderSessionView(['b']);
            nodes['#sessionNote'].value = 'Unsaved reflection for B';
            complete(); await pending;
            expect(container.dataset.sessionId).toBe('b');
            expect(storage.getSession.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
            expect(nodes['#sessionNote'].value).toBe('Unsaved reflection for B');
        } finally { vi.unstubAllGlobals(); }
    });

    it('does not redraw a session after navigating back to history', async () => {
        try {
            const { storage, pending, complete } = await setup();
            window.location.hash = '#history';
            complete(); await pending;
            expect(storage.getSession).toHaveBeenCalledTimes(1);
        } finally { vi.unstubAllGlobals(); }
    });

    it('still redraws refreshed evidence when the session remains open', async () => {
        try {
            const { storage, pending, complete } = await setup();
            complete(); await pending;
            expect(storage.getSession).toHaveBeenCalledTimes(2);
        } finally { vi.unstubAllGlobals(); }
    });
});
