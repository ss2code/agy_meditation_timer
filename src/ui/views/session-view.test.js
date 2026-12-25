import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockAdapter } from '../../storage/mock-adapter.js';
import { mountSessionView, renderSessionView } from './session-view.js';
import { navigateTo } from '../router.js';

vi.mock('../router.js', () => ({ navigateTo: vi.fn() }));

class FakeEl {
    constructor() {
        this.innerHTML = '';
        this.textContent = '';
        this.value = '';
        this.hidden = false;
        this.dataset = {};
        this.style = {};
        this.listeners = {};
    }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    async trigger(name) { return this.listeners[name]?.(); }
    focus() { this.focused = true; }
}

let container;
let nodes;
let storage;

beforeEach(() => {
    vi.clearAllMocks();
    storage = new MockAdapter(false);
    container = new FakeEl();
    nodes = Object.fromEntries([
        '#sessionBackBtn', '#addNoteBtn', '#noteCard',
        '#sessionNote', '#noteStatus', '#deleteSessionBtn', '#deleteConfirm',
        '#deleteYesBtn', '#deleteNoBtn',
    ].map((key) => [key, new FakeEl()]));
    container.querySelector = (selector) => nodes[selector] || null;
    vi.stubGlobal('document', { getElementById: () => container });
    mountSessionView(storage);
});

describe('Session detail view', () => {
    it('renders a clean session summary with gong milestones, optional note, and no Done/feeling/watch UI', async () => {
        await storage.saveSession({
            id: 'ses_1',
            startTimestamp: '2026-12-25T07:00:00.000Z',
            endTimestamp: '2026-12-25T07:45:00.000Z',
            duration: 2700,
            hasTelemetry: false,
            insights: null,
            type: 'meditation',
            schemaVersion: 2,
        });

        await renderSessionView(['ses_1']);
        expect(container.innerHTML).toContain('45m');
        expect(container.innerHTML).toContain('3 gong cycles — 15m · 30m · 45m');
        expect(container.innerHTML).toContain('+ Add a note');
        expect(container.innerHTML).not.toContain('sessionDoneBtn');
        expect(container.innerHTML).not.toContain('Watch data');
        expect(container.innerHTML).not.toContain('How did it feel');
    });

    it('auto-saves an optional note on Back while preserving any legacy feeling field', async () => {
        await storage.saveSession({
            id: 'ses_legacy',
            startTimestamp: '2026-12-25T07:00:00.000Z',
            endTimestamp: '2026-12-25T07:30:00.000Z',
            duration: 1800,
            reflection: { feeling: 'calm', note: '' },
            hasTelemetry: false,
            insights: null,
            type: 'meditation',
            schemaVersion: 2,
        });

        await renderSessionView(['ses_legacy']);
        nodes['#sessionNote'].value = 'Quiet sunrise sit';
        await nodes['#sessionBackBtn'].trigger('click');

        const updated = await storage.getSession('ses_legacy');
        expect(updated.reflection).toEqual({ feeling: 'calm', note: 'Quiet sunrise sit' });
        expect(navigateTo).toHaveBeenCalledWith('history');
    });

    it('deletes a session cleanly after confirmation and navigates back to history', async () => {
        await storage.saveSession({
            id: 'ses_del',
            startTimestamp: '2026-12-25T08:00:00.000Z',
            endTimestamp: '2026-12-25T08:15:00.000Z',
            duration: 900,
            hasTelemetry: false,
            insights: null,
            type: 'meditation',
            schemaVersion: 2,
        });

        await renderSessionView(['ses_del']);
        await nodes['#deleteSessionBtn'].trigger('click');
        expect(nodes['#deleteConfirm'].hidden).toBe(false);

        await nodes['#deleteYesBtn'].trigger('click');
        expect(await storage.getSession('ses_del')).toBeNull();
        expect(navigateTo).toHaveBeenCalledWith('history');
    });
});
