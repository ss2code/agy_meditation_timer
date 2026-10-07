import { beforeEach, describe, expect, it, vi } from 'vitest';

const health = vi.hoisted(() => ({
    isAvailable: vi.fn(), requestAuthorization: vi.fn(), checkAuthorization: vi.fn(), readSamples: vi.fn(),
}));
vi.mock('@capgo/capacitor-health', () => ({ Health: health }));
import { checkAvailability, requestPermissions, checkPermissions, querySession } from './health-connect-service.js';

const BASE = Date.parse('2026-03-06T08:00:00Z');
const timestamp = (sec) => new Date(BASE + sec * 1000).toISOString();
const sample = (sec, value, metadata = {}) => ({ startDate: timestamp(sec), value, ...metadata });

beforeEach(() => {
    vi.resetAllMocks();
    health.readSamples.mockResolvedValue({ samples: [] });
});

describe('Health Connect availability', () => {
    it.each([
        [{ available: true }, 'available'],
        [{ available: false, reason: 'Health Connect is unavailable on this device.' }, 'notSupported'],
        [{ available: false, reason: 'Health Connect needs an update.' }, 'notInstalled'],
        [{ available: false, platform: 'web' }, 'notSupported'],
        [{ available: false, reason: 'notSupported' }, 'notSupported'],
        [{ available: false, reason: 'notInstalled' }, 'notInstalled'],
    ])('preserves the plugin availability reason %j', async (response, expected) => {
        health.isAvailable.mockResolvedValue(response);
        expect(await checkAvailability()).toBe(expected);
    });
});

describe('read permissions', () => {
    it.each([['requestPermissions', requestPermissions, 'requestAuthorization'], ['checkPermissions', checkPermissions, 'checkAuthorization']])(
        '%s accepts required HR while reporting optional missing signals', async (_name, fn, method) => {
            health[method].mockResolvedValue({ readAuthorized: ['heartRate'] });
            expect(await fn()).toEqual({ granted: true, missing: ['heartRateVariability', 'oxygenSaturation', 'respiratoryRate'] });
            expect(health[method].mock.calls[0][0]).not.toHaveProperty('write');
        },
    );
});

describe('querySession', () => {
    it('queries all internally paginated records and preserves the last of more than 2000 HR samples', async () => {
        health.readSamples.mockImplementation(async ({ dataType, limit }) => ({
            samples: dataType === 'heartRate' ? Array.from({ length: limit || 2701 }, (_, sec) => sample(sec, 60)) : [],
        }));
        const telemetry = await querySession(timestamp(0), timestamp(2701));
        expect(telemetry.hr).toHaveLength(2701);
        expect(telemetry.hr.at(-1).timestamp).toBe(timestamp(2700));
        expect(health.readSamples.mock.calls.every(([opts]) => opts.limit === 0)).toBe(true);
    });

    it('clips raw samples to exact session boundaries, normalizes and preserves provenance and units', async () => {
        const metadata = { sourceId: 'watch.package', sourceName: 'Watch', unit: 'bpm', platformId: 'record-1' };
        health.readSamples.mockImplementation(async ({ dataType }) => ({
            samples: dataType === 'heartRate' ? [sample(100, 100), sample(20, 60, metadata), sample(0, 80), sample(20, 60, metadata), sample(10, 70), sample(30, NaN)] : [],
        }));
        const telemetry = await querySession(timestamp(10), timestamp(100));
        expect(telemetry.hr).toEqual([{ timestamp: timestamp(10), value: 70 }, { timestamp: timestamp(20), value: 60, ...metadata }]);
        expect(telemetry.source).toBe('health_connect');
        expect(telemetry.hrvMetric).toBe('rmssd');
        expect(telemetry.readStatus.hr).toBe('available');
    });

    it('distinguishes a failed type read from an empty successful read', async () => {
        health.readSamples.mockImplementation(async ({ dataType }) => {
            if (dataType === 'heartRateVariability') throw new Error('Permission denied for HRV');
            if (dataType === 'heartRate') return { samples: [sample(15, 65)] };
            return { samples: [] };
        });
        const telemetry = await querySession(timestamp(0), timestamp(100));
        expect(telemetry.hr).toHaveLength(1);
        expect(telemetry.readStatus).toEqual({ hr: 'available', hrv: 'error', spo2: 'empty', resp: 'empty', temp: 'unsupported' });
        expect(telemetry.errors.hrv).toBe('Permission denied for HRV');
        expect(telemetry.errors).not.toHaveProperty('resp');
    });

    it('rejects an invalid or reversed session window before reading', async () => {
        await expect(querySession('invalid', timestamp(100))).rejects.toThrow('Invalid session window');
        await expect(querySession(timestamp(100), timestamp(0))).rejects.toThrow('Invalid session window');
        expect(health.readSamples).not.toHaveBeenCalled();
    });

    it('reports a malformed native response as a failed read rather than an empty signal', async () => {
        health.readSamples.mockImplementation(async ({ dataType }) => dataType === 'heartRate' ? {} : { samples: [] });
        const telemetry = await querySession(timestamp(0), timestamp(100));
        expect(telemetry.readStatus.hr).toBe('error');
        expect(telemetry.errors.hr).toBe('Invalid samples response');
    });

    it('ignores malformed native sample entries while retaining valid readings', async () => {
        health.readSamples.mockImplementation(async ({ dataType }) => ({ samples: dataType === 'heartRate' ? [null, sample(30, 65)] : [] }));
        const telemetry = await querySession(timestamp(0), timestamp(100));
        expect(telemetry.hr).toEqual([{ timestamp: timestamp(30), value: 65 }]);
    });
});
