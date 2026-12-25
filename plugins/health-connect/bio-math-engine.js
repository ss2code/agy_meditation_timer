// bio-math-engine.js — Pure biofeedback analysis functions
// All functions are stateless and fully unit-testable.
// No DOM, no storage, no side effects.

// ─── Constants ────────────────────────────────────────────────────────────────

// Increment when the analysis contract changes so cached insights can be refreshed.
export const ANALYSIS_VERSION = 2;
const SERIES_KEYS = ['hr', 'hrv', 'rr', 'temp', 'spo2', 'resp'];
const MAX_OBSERVED_GAP_MS = 15_000;
// Legacy experimental thresholds below are not used by analyzeSession.
const TORPOR_BPM = 4;
const SPO2_ABS_THRESHOLD = 94;   // % hard floor for torpor
const SPO2_DROP_THRESHOLD = 3;   // % relative drop from baseline for torpor

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Calculate when HR settles within 5% of session minimum.
 * "Settled" = stays in the 5% band continuously for >= 60s.
 *
 * @param {Array<{timestamp: string, value: number}>} hrSeries
 * Requires a full observed 60-second run with no gap over 15 seconds.
 * This describes the recorded HR pattern, not a meditation or mental state.
 * @param {{startTimestamp?: string, endTimestamp?: string, activeIntervals?: Array}} [options]
 * @returns {{ seconds: number, timestamp: string } | null}
 */
export function calculateSettleTime(hrSeries, options = {}) {
    const hr = normalizeTelemetry({ hr: hrSeries }, options).hr;
    if (hr.length < 2) return null;
    const sessionStart = _timestampMs(options.startTimestamp) ?? Date.parse(hr[0].timestamp);
    const stable = hr.filter((p) => Date.parse(p.timestamp) - sessionStart >= 30_000);
    if (stable.length === 0) return null;
    const minHR = stable.reduce((min, p) => Math.min(min, p.value), Infinity);
    const upperBand = minHR * 1.05;
    let runStart = null;
    let previousMs = null;
    let previousPoint = null;
    for (const p of stable) {
        const ms = Date.parse(p.timestamp);
        if (p.value < minHR || p.value > upperBand) {
            runStart = null;
        } else {
            if (runStart === null || ms - previousMs > MAX_OBSERVED_GAP_MS
                || !_sameActiveInterval(previousMs, ms, options) || !_sameSource(previousPoint, p)) runStart = p;
            const runMs = Date.parse(runStart.timestamp);
            if (ms - runMs >= 60_000) return {
                seconds: Math.round((runMs - sessionStart) / 1000), timestamp: runStart.timestamp,
            };
        }
        previousMs = ms;
        previousPoint = p;
    }
    return null;
}

/**
 * Compute RMSSD from RR intervals (standard short-term HRV metric).
 *
 * @param {number[]} rrIntervals - milliseconds
 * @returns {number} RMSSD in ms, 0 if insufficient data
 */
export function computeRMSSD(rrIntervals) {
    if (!rrIntervals || rrIntervals.length < 2) return 0;
    let sumSq = 0;
    for (let i = 1; i < rrIntervals.length; i++) {
        const d = rrIntervals[i] - rrIntervals[i - 1];
        sumSq += d * d;
    }
    return Math.sqrt(sumSq / (rrIntervals.length - 1));
}

/**
 * Experimental spectral helper for synthetic/raw RR fixtures only.
 * Health Connect HRV readings are already RMSSD and cannot be used here.
 * This algorithm is not validated for physiological breathing measurements.
 *
 * @param {Array<{timestamp: string, value: number}>} rrIntervals - ms between beats
 * @param {number} [windowSeconds=60]
 * @returns {Array<{timestamp: string, breathsPerMinute: number}>}
 */
export function extractRespirationFromHRV(rrIntervals, windowSeconds = 60) {
    return _extractRespiration(rrIntervals, windowSeconds);
}

/**
 * Experimental spectral helper for synthetic HR fixtures only.
 * Not a measured respiratory rate and not used in session analysis.
 *
 * @param {Array<{timestamp: string, value: number}>} hrSeries - bpm values
 * @param {number} [windowSeconds=60]
 * @returns {Array<{timestamp: string, breathsPerMinute: number}>}
 */
export function extractRespirationFromHR(hrSeries, windowSeconds = 60) {
    return _extractRespiration(hrSeries, windowSeconds);
}

/**
 * Core RSA respiration extraction from any scalar time-series.
 *
 * Algorithm:
 * 1. Resample to uniform 4 Hz via linear interpolation
 * 2. Remove baseline drift (25 s centered moving average)
 * 3. Sliding 60 s window: find dominant frequency in respiratory band
 *    via DFT with Hanning window + parabolic interpolation
 * 4. Return a reading every 30 s
 *
 * Intended for mathematical fixtures; a spectral peak does not establish that
 * a signal comes from breathing. Session analysis uses measured respiration only.
 *
 * @param {Array<{timestamp: string, value: number}>} series
 * @param {number} windowSeconds
 * @returns {Array<{timestamp: string, breathsPerMinute: number}>}
 */
function _extractRespiration(series, windowSeconds) {
    if (!series || series.length < 10) return [];

    const RATE = 4; // Hz
    const DT_MS = 1000 / RATE;

    const startMs = new Date(series[0].timestamp).getTime();
    const endMs   = new Date(series[series.length - 1].timestamp).getTime();
    const totalMs = endMs - startMs;

    if (totalMs < windowSeconds * 1000) return [];

    // Nyquist guard: reject data too sparse for RSA extraction
    const effectiveRate = computeEffectiveSampleRate(series);
    if (effectiveRate < 0.66) return [];

    // Step 1: Resample to uniform 4 Hz
    const uniform = _resampleUniform(series, startMs, totalMs, DT_MS);
    if (uniform.length < windowSeconds * RATE) return [];

    // Step 2: Remove baseline drift (25 s centered moving average)
    const HP_WIN = Math.max(2, Math.round(25 * RATE));
    const baseline = _movingAvg(uniform, HP_WIN);
    const detrended = uniform.map((v, i) => v - baseline[i]);

    // Step 3: Sliding window — dominant frequency via DFT in respiratory band
    const winSamples  = windowSeconds * RATE;  // 240 at 4 Hz / 60 s
    const stepSamples = Math.round(RATE * 30); // step 30 s = 120 samples
    const result = [];

    for (let start = 0; start + winSamples <= detrended.length; start += stepSamples) {
        const freq = _dominantRespFrequency(detrended, start, start + winSamples, RATE);
        if (!freq) continue;
        const bpm = parseFloat((freq * 60).toFixed(1));
        result.push({
            timestamp: new Date(startMs + (start / RATE) * 1000).toISOString(),
            breathsPerMinute: bpm,
        });
    }
    return result;
}

/**
 * Summarize recorded temperature change. A trend alone cannot establish its cause.
 *
 * @param {Array<{timestamp: string, value: number}>} tempSeries - Celsius
 * @returns {{
 *   start: number|null, end: number|null, delta: number|null,
 *   trend: 'rising'|'falling'|'flat',
 *   frictionPeriods: Array<{start: string, end: string}>
 * }}
 */
export function analyzeSkinTemperature(tempSeries) {
    if (!tempSeries || tempSeries.length < 2) {
        return { start: null, end: null, delta: null, trend: 'flat', frictionPeriods: [] };
    }

    const startTemp = tempSeries[0].value;
    const endTemp   = tempSeries[tempSeries.length - 1].value;
    const delta     = parseFloat((endTemp - startTemp).toFixed(2));

    const trend = delta > 0.1 ? 'rising' : delta < -0.1 ? 'falling' : 'flat';
    const frictionPeriods = _detectFrictionPeriods(tempSeries);

    return { start: startTemp, end: endTemp, delta, trend, frictionPeriods };
}

/**
 * Legacy experimental threshold helper for fixtures; not a torpor diagnosis.
 * No validated relationship to meditation state. Not used by analyzeSession.
 *
 * @param {Array<{timestamp: string, breathsPerMinute: number}>} respiration
 * @param {Array<{timestamp: string, value: number}>} spo2Series
 * @returns {{ torpidFlag: boolean, periods: Array<{start: string, end: string}> }}
 */
export function detectTorpor(respiration, spo2Series) {
    if (!respiration?.length || !spo2Series?.length) return { torpidFlag: false, periods: [] };

    // Baseline SpO2: average of first third of readings
    const baseN = Math.max(1, Math.floor(spo2Series.length / 3));
    const spo2Baseline = spo2Series.slice(0, baseN).reduce((s, p) => s + p.value, 0) / baseN;

    const periods = [];
    for (const r of respiration) {
        if (r.breathsPerMinute >= TORPOR_BPM) continue;

        // Find concurrent SpO2 readings (within ±60 s)
        const rTs = new Date(r.timestamp).getTime();
        const concurrent = spo2Series.filter(
            (p) => Math.abs(new Date(p.timestamp).getTime() - rTs) <= 60_000
        );
        if (!concurrent.length) continue;

        const avgSpo2 = concurrent.reduce((s, p) => s + p.value, 0) / concurrent.length;
        if (avgSpo2 < SPO2_ABS_THRESHOLD || spo2Baseline - avgSpo2 >= SPO2_DROP_THRESHOLD) {
            periods.push({ start: r.timestamp, end: r.timestamp });
        }
    }
    return { torpidFlag: periods.length > 0, periods };
}

/**
 * Legacy experimental fixture labels, without validated meditation-state meaning.
 * Not used by analyzeSession or trustworthy for recorded sessions.
 *
 * Priority order: somnolent > deep_absorption > absorbed > settling > restless
 *
 * @param {Object} insights - result of analyzeSession()
 * @returns {'restless'|'settling'|'absorbed'|'deep_absorption'|'somnolent'}
 */
export function classifySession(insights) {
    if (!insights) return 'restless';

    if (insights.spo2?.torpidFlag) return 'somnolent';

    const settleSeconds = insights.settleTime?.seconds ?? null;
    const breathlessCount = insights.respirationRate?.breathlessPeriodsCount ?? 0;
    const tempTrend = insights.skinTemp?.trend;

    if (breathlessCount > 0 && tempTrend === 'rising') return 'deep_absorption';
    if (settleSeconds !== null && settleSeconds < 300)   return 'absorbed';
    if (settleSeconds !== null)                          return 'settling';
    return 'restless';
}

/**
 * Orchestrate all analyses on a session's telemetry.
 *
 * @param {{
 *   hr:   Array<{timestamp: string, value: number}>,
 *   hrv:  Array<{timestamp: string, value: number}>, // precomputed RMSSD in ms
 *   rr?:  Array<{timestamp: string, value: number}>, // explicitly raw synthetic RR in ms
 *   temp: Array<{timestamp: string, value: number}>,
 *   spo2: Array<{timestamp: string, value: number}>,
 *   resp?: Array<{timestamp: string, value: number}>  // optional: direct respiratory rate (br/min) from Health Connect
 * }} telemetry
 * @param {{startTimestamp?: string, endTimestamp?: string, activeIntervals?: Array}} [options]
 * @returns {Object} descriptive summaries, without meditation-state interpretation
 */
export function analyzeSession(telemetry = {}, options = {}) {
    const normalized = normalizeTelemetry(telemetry, options);
    const { hr, hrv, rr, temp, spo2, resp } = normalized;
    const source = normalized.source ?? 'unknown';
    const syntheticRR = source === 'mock' && !hrv.length && rr.length >= 2;
    const ambiguousMockHRV = source === 'mock' && hrv.length && normalized.hrvMetric !== 'rmssd';
    const avgHRV = ambiguousMockHRV ? null : syntheticRR ? Number(computeRMSSD(rr.map((p) => p.value)).toFixed(1)) : _average(hrv);
    const { frictionPeriods: declinePeriods, ...temperatureSummary } = analyzeSkinTemperature(temp);
    const bounds = _analysisBounds(normalized, options);
    return {
        analysisVersion: ANALYSIS_VERSION,
        telemetrySource: source,
        settleTime: calculateSettleTime(hr, options),
        avgHR: _average(hr, 0),
        minHR: _minimum(hr),
        maxHR: hr.length ? hr.reduce((max, p) => Math.max(max, p.value), -Infinity) : null,
        avgHRV,
        hrvMetric: ambiguousMockHRV ? 'unknown' : syntheticRR ? 'synthetic_rr_rmssd' : 'rmssd',
        respirationRate: {
            average: _average(resp),
            minimum: _minimum(resp),
            source: !resp.length ? 'insufficient_data' : source === 'health_connect' ? 'health_connect_direct' : source === 'mock' ? 'mock_direct' : 'measured_direct',
            // "measured" identifies provenance, not validated sensor accuracy.
            confidence: !resp.length ? 'none' : source === 'mock' ? 'synthetic' : 'measured',
            ...(!resp.length && { warning: 'No respiratory-rate measurements available' }),
        },
        skinTemp: { ...temperatureSummary, declinePeriods },
        spo2: { average: _average(spo2), minimum: _minimum(spo2) },
        telemetryDiagnostics: {
            sampleCounts: Object.fromEntries(SERIES_KEYS.map((key) => [key, normalized[key].length])),
            effectiveRates: { hr: computeEffectiveSampleRate(hr), hrv: computeEffectiveSampleRate(hrv) },
            coverage: Object.fromEntries(SERIES_KEYS.map((key) => [key, _coverage(normalized[key], bounds, options)])),
            sources: Object.fromEntries(SERIES_KEYS.map((key) => [key, _sources(normalized[key])])),
            readStatus: { ...normalized.readStatus },
            errors: { ...normalized.errors },
        },
        sessionQuality: null,
    };
}

/**
 * Copy finite readings, normalize timestamps, sort/deduplicate by timestamp and
 * retain provenance. Bounds and active intervals are inclusive-start/exclusive-end.
 * Missing bounds leave that side unbounded; an explicit empty interval list
 * means no active recording time. Input telemetry and arrays are never mutated.
 */
export function normalizeTelemetry(telemetry = {}, options = {}) {
    const start = _timestampMs(options.startTimestamp);
    const end = _timestampMs(options.endTimestamp);
    const intervals = _activeIntervals(options);
    const normalized = { ...telemetry };
    for (const key of SERIES_KEYS) {
        const points = (Array.isArray(telemetry?.[key]) ? telemetry[key] : [])
            .filter((p) => p && Number.isFinite(p.value) && _timestampMs(p.timestamp) !== null)
            .map((p) => ({ ...p, timestamp: new Date(_timestampMs(p.timestamp)).toISOString() }))
            .filter((p) => {
                const ms = Date.parse(p.timestamp);
                return (start === null || ms >= start) && (end === null || ms < end)
                    && (intervals === null || intervals.some((r) => ms >= r.start && ms < r.end));
            })
            .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        normalized[key] = points.filter((p, i) => i === 0 || p.timestamp !== points[i - 1].timestamp);
    }
    return normalized;
}

/**
 * Compute effective sample rate in Hz from a time-series.
 * @param {Array<{timestamp: string}>} series
 * @returns {number} Hz (0 if fewer than 2 samples)
 */
export function computeEffectiveSampleRate(series) {
    if (!series || series.length < 2) return 0;
    const startMs = new Date(series[0].timestamp).getTime();
    const endMs   = new Date(series[series.length - 1].timestamp).getTime();
    const durationSecs = (endMs - startMs) / 1000;
    if (durationSecs <= 0) return 0;
    return (series.length - 1) / durationSecs;
}

// ─── Private helpers ──────────────────────────────────────────────────────────

function _timestampMs(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const ms = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime()) ? ms : null;
}

function _activeIntervals(options) {
    if (!Array.isArray(options.activeIntervals)) return null;
    const ranges = options.activeIntervals.filter((r) => r && typeof r === 'object').map((r) => ({
        start: _timestampMs(r.startTimestamp ?? r.start),
        end: _timestampMs(r.endTimestamp ?? r.end),
    })).filter((r) => r.start !== null && r.end !== null && r.end > r.start)
        .sort((a, b) => a.start - b.start);
    const merged = [];
    for (const r of ranges) {
        const previous = merged.at(-1);
        if (previous && r.start <= previous.end) previous.end = Math.max(previous.end, r.end);
        else merged.push({ ...r });
    }
    return merged;
}

function _sameActiveInterval(start, end, options) {
    const intervals = _activeIntervals(options);
    return intervals === null || intervals.some((r) => start >= r.start && end < r.end);
}

function _sameSource(a, b) {
    return a && (a.sourceId ?? a.sourceName) === (b.sourceId ?? b.sourceName) && a.unit === b.unit;
}

function _average(series, decimals = 1) {
    return series.length ? Number((series.reduce((sum, p) => sum + p.value, 0) / series.length).toFixed(decimals)) : null;
}

function _minimum(series) {
    return series.length ? Number(series.reduce((min, p) => Math.min(min, p.value), Infinity).toFixed(1)) : null;
}

function _analysisBounds(telemetry, options) {
    const starts = SERIES_KEYS.flatMap((key) => telemetry[key].length ? [Date.parse(telemetry[key][0].timestamp)] : []);
    const ends = SERIES_KEYS.flatMap((key) => telemetry[key].length ? [Date.parse(telemetry[key].at(-1).timestamp)] : []);
    return {
        start: _timestampMs(options.startTimestamp) ?? (starts.length ? Math.min(...starts) : null),
        end: _timestampMs(options.endTimestamp) ?? (ends.length ? Math.max(...ends) : null),
    };
}

function _coverage(series, bounds, options) {
    const times = series.map((p) => Date.parse(p.timestamp));
    const intervals = _activeIntervals(options);
    const activeMs = bounds.start === null || bounds.end === null ? 0 : intervals === null
        ? Math.max(0, bounds.end - bounds.start)
        : intervals.reduce((sum, r) => sum + Math.max(0, Math.min(r.end, bounds.end) - Math.max(r.start, bounds.start)), 0);
    let observedMs = 0, maxGapMs = 0;
    for (let i = 1; i < times.length; i++) {
        const gap = times[i] - times[i - 1];
        maxGapMs = Math.max(maxGapMs, gap);
        if (gap <= MAX_OBSERVED_GAP_MS && _sameActiveInterval(times[i - 1], times[i], options)
            && _sameSource(series[i - 1], series[i])) observedMs += gap;
    }
    return {
        firstTimestamp: series[0]?.timestamp ?? null,
        lastTimestamp: series.at(-1)?.timestamp ?? null,
        maxGapSeconds: times.length > 1 ? maxGapMs / 1000 : null,
        // Count of session-relative minute buckets containing readings, not duration.
        sampledMinutes: new Set(times.map((t) => Math.floor((t - (bounds.start ?? t)) / 60_000))).size,
        observedSeconds: observedMs / 1000,
        activeSeconds: activeMs / 1000,
        coveragePercent: activeMs ? Number((100 * observedMs / activeMs).toFixed(1)) : null,
    };
}

function _sources(series) {
    const sources = new Map();
    for (const p of series) {
        const metadata = Object.fromEntries(['sourceId', 'sourceName', 'unit'].filter((key) => p[key] !== undefined).map((key) => [key, p[key]]));
        const key = JSON.stringify(metadata);
        if (!sources.has(key)) sources.set(key, { ...metadata, sampleCount: 0 });
        sources.get(key).sampleCount++;
    }
    return [...sources.values()];
}

/**
 * Linearly interpolate a sparse time-series to a uniform sample grid.
 * O(n + m) — single forward pass with two-pointer advance.
 */
function _resampleUniform(series, startMs, totalMs, dtMs) {
    // Pre-parse timestamps once
    const times = series.map((p) => new Date(p.timestamp).getTime());
    const result = [];
    let j = 0;

    for (let t = 0; t <= totalMs; t += dtMs) {
        const absT = startMs + t;
        // Advance pointer while next sample is still before absT
        while (j < series.length - 2 && times[j + 1] <= absT) j++;
        const t0 = times[j];
        const t1 = j + 1 < series.length ? times[j + 1] : t0 + dtMs;
        const v0 = series[j].value;
        const v1 = j + 1 < series.length ? series[j + 1].value : v0;
        const frac = t1 > t0 ? Math.min(1, (absT - t0) / (t1 - t0)) : 0;
        result.push(v0 + frac * (v1 - v0));
    }
    return result;
}

/**
 * Centered symmetric moving average. O(n) via sliding sum.
 */
function _movingAvg(arr, win) {
    const result = new Array(arr.length);
    const half   = Math.floor(win / 2);
    let sum = 0, lo = 0, hi = 0;

    for (let i = 0; i < arr.length; i++) {
        // Expand right edge
        const newHi = Math.min(arr.length, i + half + 1);
        while (hi < newHi) sum += arr[hi++];
        // Shrink left edge
        const newLo = Math.max(0, i - half);
        while (lo < newLo) sum -= arr[lo++];
        result[i] = sum / (hi - lo);
    }
    return result;
}

/**
 * Find the dominant frequency in the respiratory band (0.05–0.6 Hz) via DFT.
 * Uses Hanning window to reduce spectral leakage and parabolic interpolation
 * for sub-bin frequency accuracy.
 *
 * Only computes DFT at ~30 bins in the respiratory range — O(N × bins) per window.
 *
 * @param {number[]} arr - detrended signal
 * @param {number} start - window start index
 * @param {number} end - window end index (exclusive)
 * @param {number} sampleRate - Hz
 * @returns {number} dominant frequency in Hz (0 if none found)
 */
function _dominantRespFrequency(arr, start, end, sampleRate) {
    const N = end - start;
    const freqRes = sampleRate / N;

    // Respiratory band: 0.15–0.4 Hz → 9–24 breaths/min
    // Include low-frequency synthetic fixtures down to 0.05 Hz.
    const RESP_LO = 0.05;
    const RESP_HI = 0.4;
    const kMin = Math.max(1, Math.ceil(RESP_LO / freqRes));
    const kMax = Math.min(Math.floor(N / 2) - 1, Math.floor(RESP_HI / freqRes));
    if (kMin > kMax) return 0;

    // Precompute mean-removed, Hanning-windowed segment
    let mean = 0;
    for (let i = start; i < end; i++) mean += arr[i];
    mean /= N;

    const w = new Array(N);
    for (let n = 0; n < N; n++) {
        const hann = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
        w[n] = (arr[start + n] - mean) * hann;
    }

    // DFT at bins kMin-1 .. kMax+1 (extra margin for parabolic interpolation)
    const lo = Math.max(0, kMin - 1);
    const hi = Math.min(Math.floor(N / 2), kMax + 1);
    const power = new Array(hi - lo + 1);

    for (let k = lo; k <= hi; k++) {
        let re = 0, im = 0;
        const omega = (2 * Math.PI * k) / N;
        for (let n = 0; n < N; n++) {
            re += w[n] * Math.cos(omega * n);
            im -= w[n] * Math.sin(omega * n);
        }
        power[k - lo] = re * re + im * im;
    }

    // Find peak bin in respiratory band
    let maxP = 0, peakK = kMin;
    for (let k = kMin; k <= kMax; k++) {
        if (power[k - lo] > maxP) {
            maxP = power[k - lo];
            peakK = k;
        }
    }
    if (maxP <= 1e-12) return 0;

    // Parabolic interpolation for sub-bin accuracy
    if (peakK > lo && peakK < hi && maxP > 0) {
        const pL = power[peakK - 1 - lo];
        const pC = power[peakK - lo];
        const pR = power[peakK + 1 - lo];
        const denom = 2 * pC - pL - pR;
        if (denom > 0) {
            const delta = 0.5 * (pR - pL) / denom;
            return (peakK + delta) * freqRes;
        }
    }

    return peakK * freqRes;
}

/**
 * Detect recorded sustained temperature declines, without inferring their cause.
 * A period requires each step to drop by ≥ DECLINE_THRESHOLD for ≥ minDurationMs total.
 */
function _detectFrictionPeriods(tempSeries, minDurationMs = 120_000) {
    const DECLINE_PER_STEP = -0.02; // °C — must drop this much per sample interval
    const periods = [];
    let declineStart = null;

    for (let i = 1; i < tempSeries.length; i++) {
        const slope = tempSeries[i].value - tempSeries[i - 1].value;
        if (slope < DECLINE_PER_STEP) {
            if (declineStart === null) declineStart = i - 1;
        } else {
            if (declineStart !== null) {
                const dMs = new Date(tempSeries[i - 1].timestamp).getTime()
                          - new Date(tempSeries[declineStart].timestamp).getTime();
                if (dMs >= minDurationMs) {
                    periods.push({
                        start: tempSeries[declineStart].timestamp,
                        end:   tempSeries[i - 1].timestamp,
                    });
                }
                declineStart = null;
            }
        }
    }
    // Check if decline extends to end of series
    if (declineStart !== null) {
        const last = tempSeries.length - 1;
        const dMs  = new Date(tempSeries[last].timestamp).getTime()
                   - new Date(tempSeries[declineStart].timestamp).getTime();
        if (dMs >= minDurationMs) {
            periods.push({
                start: tempSeries[declineStart].timestamp,
                end:   tempSeries[last].timestamp,
            });
        }
    }
    return periods;
}
