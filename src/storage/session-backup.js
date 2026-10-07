// Portable JSON backups. Validate the complete document before changing storage.

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const FORMAT = 'meditation-timer-backup';
const VERSION = 1;
const SERIES = ['hr', 'hrv', 'rr', 'temp', 'spo2', 'resp'];
const PROVENANCE_FIELDS = ['sourceId', 'sourceName', 'unit', 'platformId'];
const MAX_SERIES_SAMPLES = 50000;
const MAX_TOTAL_SAMPLES = 100000;

export async function exportSessionBackup(storage) {
    const entries = await storage.getAllSessions();
    const sessions = [];
    for (const entry of entries) {
        const session = await storage.getSession(entry.id);
        if (!session) throw new Error('A session could not be read. Please try exporting again.');
        const telemetry = await storage.getTelemetry(entry.id);
        sessions.push({ session, telemetry: Array.isArray(telemetry) && telemetry.length === 0 ? null : telemetry });
    }
    // Export a detached snapshot, including full metadata rather than just the index.
    const snapshot = JSON.parse(JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), sessions }));
    snapshot.sessions = validateBackup(snapshot);
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot, null, 2)).length;
    if (bytes > MAX_BACKUP_BYTES) throw new Error(`Complete backup of ${sessions.length} sessions is ${(bytes / 1024 / 1024).toFixed(1)} MB. The import limit is 10 MB; no partial backup was created.`);
    return snapshot;
}

export async function importSessionBackup(storage, payload) {
    if (typeof payload === 'string') {
        if (new TextEncoder().encode(payload).length > MAX_BACKUP_BYTES) throw new Error('Backup must be 10 MB or smaller.');
        try { payload = JSON.parse(payload); }
        catch { throw new Error('This file is not valid JSON. Choose a meditation backup.'); }
    }
    const records = validateBackup(payload);
    const existing = new Set((await storage.getAllSessions()).map((session) => session.id));
    const additions = records.filter(({ session }) => !existing.has(session.id));
    // Oldest first gives adapters with chronological retention a stable result.
    additions.sort((a, b) => Date.parse(a.session.startTimestamp) - Date.parse(b.session.startTimestamp));
    for (const { session, telemetry } of additions) {
        // Retention may immediately evict an old import; saveSession cleans its telemetry.
        if (telemetry) await storage.saveTelemetry(session.id, telemetry);
        await storage.saveSession(session);
    }
    const retained = new Set((await storage.getAllSessions()).map((session) => session.id));
    const imported = additions.filter(({ session }) => retained.has(session.id)).length;
    return {
        imported,
        skipped: records.length - additions.length,
        notRetained: additions.length - imported,
        total: records.length,
    };
}

function validateBackup(payload) {
    objectKeys(payload, ['format', 'version', 'exportedAt', 'sessions'], 'Backup');
    if (payload.format !== FORMAT || payload.version !== VERSION) throw new Error('Unsupported meditation backup format or version.');
    timestamp(payload.exportedAt, 'Export date');
    if (!Array.isArray(payload.sessions) || payload.sessions.length > 10000) throw new Error('Backup sessions must be an array of at most 10,000 records.');
    const ids = new Set();
    const budget = { samples: 0 };
    const records = payload.sessions.map((record) => {
        objectKeys(record, ['session', 'telemetry'], 'Session record');
        const session = validateSession(record.session);
        if (ids.has(session.id)) throw new Error('Backup contains duplicate session IDs.');
        ids.add(session.id);
        const telemetry = validateTelemetry(record.telemetry, session, budget);
        return { session, telemetry };
    });
    if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_BACKUP_BYTES) throw new Error(`Backup of ${records.length} sessions exceeds the 10 MB import limit.`);
    return records;
}

function validateSession(value) {
    objectKeys(value, [
        'id', 'startTimestamp', 'endTimestamp', 'duration', 'hasTelemetry', 'insights',
        'type', 'schemaVersion', 'telemetrySource', 'telemetryReason', 'migratedFromV1', 'reflection',
        'activeIntervals', 'analysisVersion', 'telemetryStatus', 'telemetryUpdatedAt',
        'queriedRange',
    ], 'Session');
    if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id)) throw new Error('Session ID must contain only letters, numbers, underscores, or hyphens.');
    const end = timestamp(value.endTimestamp, 'Session end');
    number(value.duration, 'Session duration', true);
    let startTimestamp = value.startTimestamp;
    // The v1 migration did not know the original start. Normalize its best
    // approximation in the portable copy, keeping migratedFromV1 provenance.
    if (startTimestamp === null && value.migratedFromV1 === true) {
        const inferred = new Date(end - value.duration * 1000);
        if (!Number.isFinite(inferred.getTime())) throw new Error('Inferred session start is outside the supported date range.');
        startTimestamp = inferred.toISOString();
    }
    const start = timestamp(startTimestamp, 'Session start');
    if (end < start) throw new Error('Session end must follow its start.');
    boolean(value.hasTelemetry, 'Telemetry flag');
    if (value.type !== 'meditation' || value.schemaVersion !== 2) throw new Error('Unsupported session type or schema version.');
    const result = {
        id: value.id, startTimestamp, endTimestamp: value.endTimestamp,
        duration: value.duration, hasTelemetry: value.hasTelemetry,
        insights: value.insights == null ? null : validateInsights(value.insights),
        type: 'meditation', schemaVersion: 2,
    };
    if ('telemetrySource' in value) result.telemetrySource = choice(value.telemetrySource, ['health_connect', 'mock', 'demo'], 'Telemetry source');
    if ('telemetryReason' in value) result.telemetryReason = text(value.telemetryReason, 'Telemetry reason', 1000);
    if ('migratedFromV1' in value) result.migratedFromV1 = boolean(value.migratedFromV1, 'Migration flag');
    if ('reflection' in value) result.reflection = validateReflection(value.reflection);
    if ('analysisVersion' in value) result.analysisVersion = analysisVersion(value.analysisVersion);
    if ('telemetryStatus' in value) result.telemetryStatus = choice(value.telemetryStatus, ['pending', 'ready', 'partial', 'permission_required', 'unavailable', 'error'], 'Telemetry status');
    if ('telemetryUpdatedAt' in value) { timestamp(value.telemetryUpdatedAt, 'Telemetry update'); result.telemetryUpdatedAt = value.telemetryUpdatedAt; }
    if ('queriedRange' in value) {
        objectKeys(value.queriedRange, ['start', 'end'], 'Queried range');
        if (timestamp(value.queriedRange.end, 'Query end') < timestamp(value.queriedRange.start, 'Query start')) throw new Error('Query end precedes its start.');
        result.queriedRange = { start: value.queriedRange.start, end: value.queriedRange.end };
    }
    if ('activeIntervals' in value) {
        if (!Array.isArray(value.activeIntervals) || value.activeIntervals.length > 10000) throw new Error('Invalid active intervals.');
        let previous = start;
        result.activeIntervals = value.activeIntervals.map((interval) => {
            objectKeys(interval, ['startTimestamp', 'endTimestamp'], 'Active interval');
            const from = timestamp(interval.startTimestamp, 'Active interval start');
            const to = timestamp(interval.endTimestamp, 'Active interval end');
            if (from < previous || to < from || to > end) throw new Error('Active intervals must be ordered within the session.');
            previous = to;
            return { startTimestamp: interval.startTimestamp, endTimestamp: interval.endTimestamp };
        });
    }
    return result;
}

function validateReflection(value) {
    if (value == null) return null;
    objectKeys(value, ['feeling', 'note'], 'Reflection');
    // Notes are user text, including literal markup characters; the UI escapes them.
    return { feeling: choice(value.feeling, ['calm', 'distracted', 'sleepy', 'neutral'], 'Reflection feeling'), note: text(value.note, 'Reflection note', 2000, true) };
}

function validateTelemetry(value, session, budget) {
    if (value == null || (Array.isArray(value) && value.length === 0)) return null;
    objectKeys(value, [...SERIES, 'source', 'hrvMetric', 'readStatus', 'errors'], 'Telemetry');
    const result = {};
    for (const key of SERIES) {
        if (!(key in value)) continue;
        if (!Array.isArray(value[key])) throw new Error('Telemetry series must be arrays.');
        if (value[key].length > MAX_SERIES_SAMPLES) throw new Error(`${key} has ${value[key].length.toLocaleString()} samples. The limit is 50,000 per series; no partial backup was created.`);
        budget.samples += value[key].length;
        if (budget.samples > MAX_TOTAL_SAMPLES) throw new Error(`Backup contains over ${budget.samples.toLocaleString()} telemetry samples. The total limit is 100,000; no partial backup was created.`);
        let previous = -Infinity;
        result[key] = value[key].map((point) => {
            objectKeys(point, ['timestamp', 'value', ...PROVENANCE_FIELDS], 'Telemetry sample');
            const time = timestamp(point.timestamp, 'Sample timestamp');
            if (time < Date.parse(session.startTimestamp) || time > Date.parse(session.endTimestamp)) throw new Error('Telemetry timestamp falls outside its session.');
            if (time < previous) throw new Error('Telemetry samples must be in chronological order.');
            previous = time;
            return { timestamp: point.timestamp, value: number(point.value, 'Sample value'), ...provenance(point) };
        });
    }
    if ('source' in value) result.source = choice(value.source, ['health_connect', 'mock', 'demo'], 'Telemetry source');
    if ('hrvMetric' in value) result.hrvMetric = choice(value.hrvMetric, ['rmssd', 'synthetic_rr_rmssd', 'unknown'], 'HRV metric');
    if ('readStatus' in value) result.readStatus = readStatus(value.readStatus);
    if ('errors' in value) result.errors = seriesMap(value.errors, (error) => text(error, 'Telemetry error', 1000));
    return result;
}

function validateInsights(value) {
    objectKeys(value, ['settleTime', 'avgHR', 'minHR', 'maxHR', 'avgHRV', 'respirationRate', 'skinTemp', 'spo2', 'telemetryDiagnostics', 'sessionQuality', 'analysisVersion', 'telemetrySource', 'hrvMetric'], 'Insights');
    const result = {};
    if ('analysisVersion' in value) result.analysisVersion = analysisVersion(value.analysisVersion);
    if ('telemetrySource' in value) result.telemetrySource = choice(value.telemetrySource, ['health_connect', 'mock', 'demo', 'unknown'], 'Insight telemetry source');
    if ('hrvMetric' in value) result.hrvMetric = choice(value.hrvMetric, ['rmssd', 'synthetic_rr_rmssd', 'unknown'], 'HRV metric');
    for (const key of ['avgHR', 'minHR', 'maxHR', 'avgHRV']) {
        if (key in value) result[key] = nullableNumber(value[key], key);
    }
    if ('settleTime' in value) {
        const settle = value.settleTime;
        if (settle == null) result.settleTime = null;
        else {
            objectKeys(settle, ['seconds', 'timestamp'], 'Settle time');
            result.settleTime = { seconds: number(settle.seconds, 'Settle seconds', true) };
            if ('timestamp' in settle) { timestamp(settle.timestamp, 'Settle timestamp'); result.settleTime.timestamp = settle.timestamp; }
        }
    }
    if ('respirationRate' in value) {
        const resp = value.respirationRate;
        objectKeys(resp, ['average', 'minimum', 'breathlessPeriodsCount', 'breathlessTotalSeconds', 'source', 'confidence', 'warning'], 'Respiration insights');
        const copy = {};
        for (const key of ['average', 'minimum', 'breathlessPeriodsCount', 'breathlessTotalSeconds']) if (key in resp) copy[key] = nullableNumber(resp[key], key, true);
        if ('source' in resp) copy.source = choice(resp.source, ['health_connect_direct', 'rsa_hrv', 'rsa_hr', 'insufficient_data', 'mock_direct', 'measured_direct'], 'Respiration source');
        if ('confidence' in resp) copy.confidence = choice(resp.confidence, ['none', 'low', 'medium', 'high', 'synthetic', 'measured'], 'Respiration confidence');
        if ('warning' in resp) copy.warning = text(resp.warning, 'Respiration warning', 1000);
        result.respirationRate = copy;
    }
    if ('skinTemp' in value) {
        const temp = value.skinTemp;
        objectKeys(temp, ['start', 'end', 'delta', 'trend', 'frictionPeriods', 'declinePeriods'], 'Temperature insights');
        const copy = {};
        for (const key of ['start', 'end', 'delta']) if (key in temp) copy[key] = nullableNumber(temp[key], key);
        if ('trend' in temp) copy.trend = choice(temp.trend, ['rising', 'falling', 'flat'], 'Temperature trend');
        if ('frictionPeriods' in temp) copy.frictionPeriods = periods(temp.frictionPeriods);
        if ('declinePeriods' in temp) copy.declinePeriods = periods(temp.declinePeriods);
        result.skinTemp = copy;
    }
    if ('spo2' in value) {
        const spo2 = value.spo2;
        objectKeys(spo2, ['average', 'minimum', 'torpidFlag', 'torpidPeriods'], 'Oxygen insights');
        const copy = {};
        for (const key of ['average', 'minimum']) if (key in spo2) copy[key] = nullableNumber(spo2[key], key, true);
        if ('torpidFlag' in spo2) copy.torpidFlag = boolean(spo2.torpidFlag, 'Oxygen flag');
        if ('torpidPeriods' in spo2) copy.torpidPeriods = periods(spo2.torpidPeriods);
        result.spo2 = copy;
    }
    if ('telemetryDiagnostics' in value) {
        const diagnostics = value.telemetryDiagnostics;
        objectKeys(diagnostics, ['sampleCounts', 'effectiveRates', 'coverage', 'sources', 'readStatus', 'errors'], 'Telemetry diagnostics');
        const copy = {};
        for (const field of ['sampleCounts', 'effectiveRates']) {
            if (!(field in diagnostics)) continue;
            objectKeys(diagnostics[field], SERIES, 'Telemetry diagnostics series');
            copy[field] = {};
            for (const key of Object.keys(diagnostics[field])) copy[field][key] = number(diagnostics[field][key], 'Telemetry diagnostic', true);
        }
        if ('coverage' in diagnostics) copy.coverage = seriesMap(diagnostics.coverage, coverage);
        if ('sources' in diagnostics) copy.sources = seriesMap(diagnostics.sources, (sources) => {
            if (!Array.isArray(sources) || sources.length > 10000) throw new Error('Invalid diagnostic sources.');
            return sources.map((source) => {
                objectKeys(source, [...PROVENANCE_FIELDS, 'sampleCount'], 'Diagnostic source');
                return { ...provenance(source), sampleCount: number(source.sampleCount, 'Source sample count', true) };
            });
        });
        if ('readStatus' in diagnostics) copy.readStatus = readStatus(diagnostics.readStatus);
        if ('errors' in diagnostics) copy.errors = seriesMap(diagnostics.errors, (error) => text(error, 'Telemetry error', 1000));
        result.telemetryDiagnostics = copy;
    }
    if ('sessionQuality' in value) result.sessionQuality = value.sessionQuality == null ? null : choice(value.sessionQuality, ['deep_absorption', 'absorbed', 'settling', 'restless', 'somnolent'], 'Session quality');
    return result;
}

function coverage(value) {
    objectKeys(value, ['firstTimestamp', 'lastTimestamp', 'maxGapSeconds', 'sampledMinutes', 'observedSeconds', 'coveragePercent', 'activeSeconds'], 'Coverage');
    const result = {};
    for (const key of ['firstTimestamp', 'lastTimestamp']) {
        if (!(key in value)) continue;
        if (value[key] != null) timestamp(value[key], 'Coverage timestamp');
        result[key] = value[key];
    }
    for (const key of ['maxGapSeconds', 'sampledMinutes', 'observedSeconds', 'coveragePercent', 'activeSeconds']) if (key in value) result[key] = nullableNumber(value[key], 'Coverage value', true);
    if (result.coveragePercent > 100) throw new Error('Coverage percentage exceeds 100.');
    return result;
}

function seriesMap(value, validate) {
    objectKeys(value, SERIES, 'Series metadata');
    return Object.fromEntries(Object.keys(value).map((key) => [key, validate(value[key])]));
}
function readStatus(value) { return seriesMap(value, (status) => choice(status, ['available', 'empty', 'error', 'unsupported', 'permission_required', 'unavailable'], 'Read status')); }
function provenance(value) { return Object.fromEntries(PROVENANCE_FIELDS.filter((key) => key in value).map((key) => [key, text(value[key], 'Sample provenance', 500)])); }
function analysisVersion(value) {
    number(value, 'Analysis version', true);
    if (!Number.isInteger(value) || value > 1000) throw new Error('Invalid analysis version.');
    return value;
}

function periods(value) {
    if (!Array.isArray(value) || value.length > 10000) throw new Error('Invalid insight periods.');
    return value.map((period) => {
        objectKeys(period, ['start', 'end'], 'Insight period');
        if (timestamp(period.end, 'Period end') < timestamp(period.start, 'Period start')) throw new Error('Insight period end precedes its start.');
        return { start: period.start, end: period.end };
    });
}

function objectKeys(value, keys, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(`${label} must be an object.`);
    if (Object.keys(value).some((key) => !keys.includes(key))) throw new Error(`${label} contains an unsupported field.`);
}

function timestamp(value, label) {
    const match = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))$/);
    if (!match) throw new Error(`${label} must be an ISO date and time.`);
    const [, year, month, day, hour, minute, second, , zoneHour = 0, zoneMinute = 0] = match;
    const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    const parsed = Date.parse(value);
    if (month < 1 || month > 12 || day < 1 || day > days || hour > 23 || minute > 59 || second > 59 || zoneHour > 23 || zoneMinute > 59 || !Number.isFinite(parsed)) throw new Error(`${label} is invalid.`);
    return parsed;
}

function number(value, label, nonnegative = false) {
    if (typeof value !== 'number' || !Number.isFinite(value) || (nonnegative && value < 0)) throw new Error(`${label} must be a finite${nonnegative ? ' nonnegative' : ''} number.`);
    return value;
}

function nullableNumber(value, label, nonnegative = false) { return value == null ? null : number(value, label, nonnegative); }
function boolean(value, label) {
    if (typeof value !== 'boolean') throw new Error(`${label} must be true or false.`);
    return value;
}
function choice(value, choices, label) {
    if (!choices.includes(value)) throw new Error(`${label} is unsupported.`);
    return value;
}
function text(value, label, limit, allowMarkupCharacters = false) {
    if (typeof value !== 'string' || value.length > limit || (allowMarkupCharacters ? /\u0000/ : /[<>\u0000]/).test(value)) throw new Error(`${label} must be plain text of at most ${limit} characters.`);
    return value;
}
