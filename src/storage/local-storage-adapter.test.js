import { beforeEach, describe, expect, it } from 'vitest';
import { LocalStorageAdapter } from './local-storage-adapter.js';

const values = new Map();
global.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
};

function session(id, minutes) {
    return { id, startTimestamp: new Date(Date.UTC(2026, 9, 1, 0, minutes)).toISOString(), duration: 60 };
}

describe('LocalStorageAdapter retention', () => {
    beforeEach(() => values.clear());

    it('keeps the newest 250 sessions when an older session is imported', async () => {
        const storage = new LocalStorageAdapter();
        for (let i = 1; i <= 250; i++) await storage.saveSession(session(`ses_${i}`, i));
        await storage.saveTelemetry('ses_older', { hr: [{ value: 60 }] });
        await storage.saveSession(session('ses_older', 0));
        const records = await storage.getAllSessions();
        expect(records).toHaveLength(250);
        expect(records[0].id).toBe('ses_250');
        expect(records.at(-1).id).toBe('ses_1');
        expect(await storage.getSession('ses_older')).toBeNull();
        expect(values.has('meditation_telemetry_ses_older')).toBe(false);
    });

    it('removes only telemetry for sessions evicted by chronological retention', async () => {
        const storage = new LocalStorageAdapter();
        for (let i = 1; i <= 250; i++) await storage.saveSession(session(`ses_${i}`, i));
        await storage.saveTelemetry('ses_1', { hr: [{ value: 60 }] });
        await storage.saveTelemetry('ses_250', { hr: [{ value: 65 }] });
        await storage.saveSession(session('ses_251', 251));
        expect(values.has('meditation_telemetry_ses_1')).toBe(false);
        expect(values.has('meditation_telemetry_ses_250')).toBe(true);
    });

    it('sorts an updated session according to its timestamp', async () => {
        const storage = new LocalStorageAdapter();
        await storage.saveSession(session('ses_a', 1));
        await storage.saveSession(session('ses_b', 2));
        await storage.saveSession(session('ses_a', 3));
        expect((await storage.getAllSessions()).map((s) => s.id)).toEqual(['ses_a', 'ses_b']);
    });
});
