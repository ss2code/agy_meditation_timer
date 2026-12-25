import { describe, expect, it } from 'vitest';
import { MockAdapter } from './mock-adapter.js';
import * as backup from './session-backup.js';

const stamp = '2026-10-01T08:00:00.000Z';

function session(id = 'ses_backup') {
    return {
        id, startTimestamp: stamp, endTimestamp: '2026-10-01T08:10:00.000Z',
        duration: 600, hasTelemetry: true, type: 'meditation', schemaVersion: 2,
        insights: { settleTime: { seconds: 90, timestamp: '2026-10-01T08:01:30.000Z' }, avgHR: 64 },
        telemetrySource: 'health_connect', telemetryReason: 'HR: 2',
    };
}

function payload(records = [{ session: session(), telemetry: { hr: [{ timestamp: stamp, value: 64 }], hrv: [], temp: [], spo2: [], resp: [] } }]) {
    return { format: 'meditation-timer-backup', version: 1, exportedAt: stamp, sessions: records };
}

function api(name) {
    expect(backup[name], `${name} is available`).toBeTypeOf('function');
    return backup[name];
}

describe('session backup', () => {
    it('exports full metadata and telemetry through the storage API', async () => {
        const storage = new MockAdapter(false);
        const metadata = { ...session(), migratedFromV1: true };
        await storage.saveSession(metadata);
        await storage.saveTelemetry(metadata.id, payload().sessions[0].telemetry);
        const result = await api('exportSessionBackup')(storage);
        expect(result).toMatchObject({ format: 'meditation-timer-backup', version: 1 });
        expect(result.sessions).toEqual([{ session: metadata, telemetry: payload().sessions[0].telemetry }]);
        expect(Number.isFinite(Date.parse(result.exportedAt))).toBe(true);
    });

    it('merges new records and skips existing ids without overwriting their metadata or telemetry', async () => {
        const storage = new MockAdapter(false);
        const original = { ...session(), duration: 300, hasTelemetry: false, insights: null };
        await storage.saveSession(original);
        const incoming = payload([
            payload().sessions[0],
            { session: { ...session('ses_new'), hasTelemetry: false }, telemetry: null },
        ]);
        const result = await api('importSessionBackup')(storage, JSON.stringify(incoming));
        expect(result).toMatchObject({ imported: 1, skipped: 1, total: 2 });
        expect(await storage.getSession(original.id)).toEqual(original);
        expect(await storage.getTelemetry(original.id)).toEqual([]);
        expect(await storage.getSession('ses_new')).toMatchObject({ hasTelemetry: false });
    });

    it('validates every record before writing any record', async () => {
        const storage = new MockAdapter(false);
        const incoming = payload([
            { session: { ...session('ses_valid'), hasTelemetry: false }, telemetry: null },
            { session: { ...session('../unsafe'), hasTelemetry: false }, telemetry: null },
        ]);
        await expect(api('importSessionBackup')(storage, incoming)).rejects.toThrow(/id/i);
        expect(await storage.getAllSessions()).toEqual([]);
    });

    it.each([
        ['unknown format', (p) => { p.format = 'another-app'; }],
        ['future version', (p) => { p.version = 2; }],
        ['negative duration', (p) => { p.sessions[0].session.duration = -1; }],
        ['nonfinite duration', (p) => { p.sessions[0].session.duration = Infinity; }],
        ['invalid date', (p) => { p.sessions[0].session.startTimestamp = '2026-02-30T08:00:00.000Z'; }],
        ['reversed dates', (p) => { p.sessions[0].session.endTimestamp = '2026-09-30T08:00:00.000Z'; }],
        ['unsafe metadata field', (p) => { p.sessions[0].session.html = '<img src=x onerror=alert(1)>'; }],
        ['unsafe insight field', (p) => { p.sessions[0].session.insights.avgHR = '<img src=x onerror=alert(1)>'; }],
        ['unknown telemetry series', (p) => { p.sessions[0].telemetry.script = []; }],
        ['nonfinite sample', (p) => { p.sessions[0].telemetry.hr[0].value = NaN; }],
        ['invalid sample timestamp', (p) => { p.sessions[0].telemetry.hr[0].timestamp = 'tomorrow'; }],
        ['sample outside session', (p) => { p.sessions[0].telemetry.hr[0].timestamp = '2027-01-01T00:00:00.000Z'; }],
        ['duplicate backup ids', (p) => { p.sessions.push(p.sessions[0]); }],
        ['excessive telemetry', (p) => { p.sessions[0].telemetry.hr = Array.from({ length: 50001 }, () => ({ timestamp: stamp, value: 64 })); }],
    ])('rejects %s without changing history', async (_label, change) => {
        const storage = new MockAdapter(false);
        await storage.saveSession({ ...session('ses_existing'), hasTelemetry: false });
        const incoming = payload();
        change(incoming);
        await expect(api('importSessionBackup')(storage, incoming)).rejects.toThrow();
        expect((await storage.getAllSessions()).map((s) => s.id)).toEqual(['ses_existing']);
    });

    it('rejects corrupt JSON with an actionable error', async () => {
        await expect(api('importSessionBackup')(new MockAdapter(false), '{broken')).rejects.toThrow(/JSON/i);
    });

    it('preserves reflection, pause intervals, analysis provenance, and telemetry read diagnostics', async () => {
        const incoming = payload();
        Object.assign(incoming.sessions[0].session, {
            reflection: { feeling: 'calm', note: 'A quiet morning.' },
            activeIntervals: [{ startTimestamp: stamp, endTimestamp: '2026-10-01T08:10:00.000Z' }],
            analysisVersion: 2, telemetryStatus: 'partial', telemetryUpdatedAt: stamp,
        });
        Object.assign(incoming.sessions[0].session.insights, {
            analysisVersion: 2, hrvMetric: 'rmssd',
            telemetryDiagnostics: { coverage: { hr: {
                firstTimestamp: stamp, lastTimestamp: stamp, maxGapSeconds: 0,
                sampledMinutes: 1, observedSeconds: 0, coveragePercent: 0, activeSeconds: 600,
            } } },
        });
        Object.assign(incoming.sessions[0].telemetry, {
            rr: [], hrvMetric: 'rmssd', readStatus: { hr: 'available', hrv: 'error' }, errors: { hrv: 'Permission denied for HRV' },
        });
        const storage = new MockAdapter(false);
        expect(await api('importSessionBackup')(storage, incoming)).toMatchObject({ imported: 1 });
        expect(await storage.getSession('ses_backup')).toEqual(incoming.sessions[0].session);
        expect(await storage.getTelemetry('ses_backup')).toEqual(incoming.sessions[0].telemetry);
    });

    it('rejects unknown reflection fields', async () => {
        const incoming = payload();
        incoming.sessions[0].session.reflection = { feeling: 'calm', note: 'A quiet session.', html: '<img src=x onerror=alert(1)>' };
        await expect(api('importSessionBackup')(new MockAdapter(false), incoming)).rejects.toThrow();
    });

    it('preserves note text containing markup characters as data for escaped rendering', async () => {
        const incoming = payload();
        incoming.sessions[0].session.reflection = { feeling: 'neutral', note: 'Less thinking (< 5 minutes). <img src=x onerror=alert(1)>' };
        const storage = new MockAdapter(false);
        await api('importSessionBackup')(storage, incoming);
        const exported = await api('exportSessionBackup')(storage);
        expect(exported.sessions[0].session.reflection).toEqual(incoming.sessions[0].session.reflection);
    });

    it('round-trips legacy analysis schema and sample provenance', async () => {
        const incoming = payload();
        Object.assign(incoming.sessions[0].telemetry, { source: 'health_connect', hrvMetric: 'rmssd', rr: [], readStatus: { hr: 'available' }, errors: {} });
        Object.assign(incoming.sessions[0].telemetry.hr[0], { sourceId: 'watch.vendor', sourceName: 'Watch', unit: 'bpm', platformId: 'record-1' });
        incoming.sessions[0].session.insights = {
            analysisVersion: 2,
            telemetrySource: 'health_connect',
            hrvMetric: 'rmssd',
            avgHR: 64,
            minHR: 64,
            maxHR: 64,
            avgHRV: null,
            settleTime: null,
            respirationRate: { average: null, minimum: null, source: 'insufficient_data', confidence: 'none' },
            spo2: { average: null, minimum: null, torpidFlag: false, torpidPeriods: [] },
            telemetryDiagnostics: {
                sampleCounts: { hr: 1, hrv: 0, rr: 0, temp: 0, spo2: 0, resp: 0 },
                readStatus: { hr: 'available' },
                errors: {},
            },
        };
        const storage = new MockAdapter(false);
        await api('importSessionBackup')(storage, incoming);
        expect(await storage.getSession('ses_backup')).toEqual(incoming.sessions[0].session);
        expect(await storage.getTelemetry('ses_backup')).toEqual(incoming.sessions[0].telemetry);
    });

    it('preserves historical insights when their telemetry is no longer available', async () => {
        const incoming = payload([{ session: session(), telemetry: null }]);
        const storage = new MockAdapter(false);
        await api('importSessionBackup')(storage, incoming);
        expect(await storage.getSession('ses_backup')).toEqual(incoming.sessions[0].session);
    });

    it('preserves an explicit demo source and the queried session range', async () => {
        const incoming = payload();
        incoming.sessions[0].session.telemetrySource = 'demo';
        incoming.sessions[0].session.queriedRange = { start: stamp, end: incoming.sessions[0].session.endTimestamp };
        const storage = new MockAdapter(false);
        await api('importSessionBackup')(storage, incoming);
        expect(await storage.getSession('ses_backup')).toEqual(incoming.sessions[0].session);
    });

    it('rejects exports that exceed the shared telemetry sample bounds', async () => {
        const storage = new MockAdapter(false);
        await storage.saveSession(session());
        await storage.saveTelemetry('ses_backup', { hr: Array.from({ length: 50001 }, () => ({ timestamp: stamp, value: 64 })) });
        const error = await api('exportSessionBackup')(storage).then(() => null, (err) => err.message);
        expect(error).toMatch(/50,?000/);
    });

    it('reports oversized complete exports instead of creating an unusable backup', async () => {
        const storage = new MockAdapter(false);
        for (let i = 0; i < 5000; i++) await storage.saveSession({ ...session(`ses_${i}`), hasTelemetry: false, reflection: { feeling: 'neutral', note: 'x'.repeat(2000) } });
        const error = await api('exportSessionBackup')(storage).then(() => null, (err) => err.message);
        expect(error).toMatch(/10 MB/);
        expect(await storage.getAllSessions()).toHaveLength(5000);
    });

    it('exports and restores migrated v1 records with an inferred start without altering stored history', async () => {
        // This is the schema produced by migration.js for old history records.
        const migrated = {
            id: 'ses_42', startTimestamp: null, endTimestamp: '2026-10-01T08:10:00.000Z',
            duration: 600, hasTelemetry: false, insights: null, type: 'meditation',
            schemaVersion: 2, migratedFromV1: true,
        };
        const storage = new MockAdapter(false);
        await storage.saveSession(migrated);
        const exported = await api('exportSessionBackup')(storage);
        expect(exported.sessions[0].session).toEqual({ ...migrated, startTimestamp: stamp });
        expect(await storage.getSession('ses_42')).toEqual(migrated);
        const restored = new MockAdapter(false);
        await api('importSessionBackup')(restored, exported);
        expect(await restored.getSession('ses_42')).toEqual({ ...migrated, startTimestamp: stamp });
    });

    it('imports a migrated null start from an older backup using end minus duration', async () => {
        const metadata = { ...session(), startTimestamp: null, migratedFromV1: true, hasTelemetry: false, insights: null };
        const storage = new MockAdapter(false);
        await api('importSessionBackup')(storage, payload([{ session: metadata, telemetry: null }]));
        expect(await storage.getSession(metadata.id)).toEqual({ ...metadata, startTimestamp: stamp });
    });

    it('rejects a missing start on a current record and unsafe inferred legacy dates before writing', async () => {
        const storage = new MockAdapter(false);
        const missingStart = { ...session(), startTimestamp: null, hasTelemetry: false };
        await expect(api('importSessionBackup')(storage, payload([{ session: missingStart, telemetry: null }]))).rejects.toThrow(/start/i);
        const overflow = { ...missingStart, migratedFromV1: true, duration: 1e308 };
        await expect(api('importSessionBackup')(storage, payload([{ session: overflow, telemetry: null }]))).rejects.toThrow(/start/i);
        expect(await storage.getAllSessions()).toEqual([]);
    });
});
