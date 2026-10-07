import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockAdapter } from '../../storage/mock-adapter.js';
import { mountDashboardView, renderDashboardView } from './dashboard-view.js';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

vi.mock('../router.js', () => ({ navigateTo: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: vi.fn(() => false) } }));
vi.mock('@capacitor/filesystem', () => ({ Filesystem: { writeFile: vi.fn(async () => ({ uri: 'file:///Documents/backup.json' })) }, Directory: { Documents: 'DOCUMENTS' }, Encoding: { UTF8: 'utf8' } }));

class Element {
    constructor() { this.innerHTML = ''; this.textContent = ''; this.listeners = {}; this.dataset = {}; this.files = []; this.value = ''; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    async trigger(name) { return this.listeners[name]?.(); }
    appendChild() {}
    click() { this.clicked = true; }
    remove() {}
}

let container;
let nodes;
let storage;
beforeEach(() => {
    vi.clearAllMocks();
    Capacitor.isNativePlatform.mockReturnValue(false);
    storage = new MockAdapter(false);
    container = new Element();
    nodes = Object.fromEntries(['#export-backup-btn', '#import-backup-btn', '#import-backup-input', '#backup-status'].map((key) => [key, new Element()]));
    container.querySelector = (selector) => nodes[selector];
    container.querySelectorAll = () => [];
    global.document = { getElementById: () => container, createElement: () => new Element(), body: new Element() };
    mountDashboardView(storage, vi.fn());
});

describe('History backup controls', () => {
    it('renders both controls and a uniform wrapper in empty history', async () => {
        await renderDashboardView();
        expect(container.innerHTML).toContain('container--full');
        expect(container.innerHTML).toContain('Export backup');
        expect(container.innerHTML).toContain('Import backup');
        expect(container.innerHTML).toContain('type="file"');
        expect(container.innerHTML).toContain('aria-live="polite"');
    });

    it('renders session navigation as a keyboard-accessible button inside a list item', async () => {
        await storage.saveSession({ id: 'ses_1', startTimestamp: '2026-10-01T08:00:00.000Z', duration: 600 });
        await renderDashboardView();
        expect(container.innerHTML).toMatch(/<li[^>]*>\s*<button[^>]*type="button"/);
        expect(container.innerHTML).toContain('data-id="ses_1"');
    });

    it('rejects an oversized file before reading it and resets the chooser', async () => {
        await renderDashboardView();
        const read = vi.fn(async () => '{}');
        nodes['#import-backup-input'].files = [{ size: 10 * 1024 * 1024 + 1, text: read }];
        nodes['#import-backup-input'].value = 'oversized.json';
        await nodes['#import-backup-input'].trigger('change');
        expect(read).not.toHaveBeenCalled();
        expect(nodes['#backup-status'].textContent).toMatch(/10 MB/);
        expect(nodes['#import-backup-input'].value).toBe('');
        expect(await storage.getAllSessions()).toEqual([]);
    });

    it('shows a readable import error and restores controls', async () => {
        await renderDashboardView();
        nodes['#import-backup-input'].files = [{ size: 7, text: async () => '{broken' }];
        await nodes['#import-backup-input'].trigger('change');
        expect(nodes['#backup-status'].textContent).toMatch(/JSON/);
        expect(nodes['#export-backup-btn'].disabled).toBe(false);
        expect(nodes['#import-backup-btn'].disabled).toBe(false);
    });

    it('writes native exports to an accessible Documents path and reports it', async () => {
        Capacitor.isNativePlatform.mockReturnValue(true);
        await renderDashboardView();
        await nodes['#export-backup-btn'].trigger('click');
        expect(Filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({
            directory: Directory.Documents, path: expect.stringMatching(/^MeditationBackups\/meditation-backup-.*\.json$/), recursive: true,
        }));
        expect(nodes['#backup-status'].textContent).toMatch(/Documents\/MeditationBackups/);
        expect(JSON.parse(Filesystem.writeFile.mock.calls[0][0].data).format).toBe('meditation-timer-backup');
    });

    it('upgrades imported cached analysis before displaying the updated history', async () => {
        await renderDashboardView();
        const json = JSON.stringify({ format: 'meditation-timer-backup', version: 1, exportedAt: '2026-10-01T08:00:00.000Z', sessions: [{
            session: { id: 'ses_mock', startTimestamp: '2026-10-01T08:00:00.000Z', endTimestamp: '2026-10-01T08:10:00.000Z', duration: 600, type: 'meditation', schemaVersion: 2, hasTelemetry: true, telemetrySource: 'mock', insights: { avgHR: 64 } },
            telemetry: { source: 'mock', hr: [{ timestamp: '2026-10-01T08:00:00.000Z', value: 64 }] },
        }] });
        nodes['#import-backup-input'].files = [{ size: json.length, text: async () => json }];
        await nodes['#import-backup-input'].trigger('change');
        expect(await storage.getSession('ses_mock')).toMatchObject({ insights: null, hasTelemetry: false, telemetryStatus: 'pending' });
        expect(container.innerHTML).toMatch(/Imported 1/);
        expect((await storage.getTelemetry('ses_mock')).hr).toHaveLength(1);
    });
});
