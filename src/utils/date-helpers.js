// date-helpers.js — Pure date/time utility functions

/**
 * Format seconds into a human-readable duration string.
 * @param {number} seconds
 * @returns {string} e.g. "45s", "12m", "1h 30m"
 */
export function formatDuration(seconds) {
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remainingMins = mins % 60;
    return remainingMins > 0 ? `${hours}h ${remainingMins}m` : `${hours}h`;
}

/**
 * Format seconds as MM:SS for the timer display.
 * @param {number} seconds
 * @returns {string} e.g. "05:30"
 */
export function formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Check if two Date objects represent the same calendar day.
 * @param {Date} d1
 * @param {Date} d2
 * @returns {boolean}
 */
export function isSameDay(d1, d2) {
    return (
        d1.getFullYear() === d2.getFullYear() &&
        d1.getMonth() === d2.getMonth() &&
        d1.getDate() === d2.getDate()
    );
}

/**
 * Get the start of the week (Sunday) for the given date.
 * @param {Date} d
 * @returns {Date}
 */
export function getWeekStart(d) {
    const date = new Date(d);
    const day = date.getDay();
    const diff = date.getDate() - day;
    const weekStart = new Date(date.setDate(diff));
    weekStart.setHours(0, 0, 0, 0);
    return weekStart;
}

/**
 * Format a Date for the header: full weekday, date, time.
 * @param {Date} d
 * @returns {string}
 */
export function formatHeaderDate(d) {
    const options = {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    };
    return d.toLocaleString([], options);
}

/**
 * Format a calm compact header date: e.g. "Friday, Dec 25".
 * @param {Date} d
 * @returns {string}
 */
export function formatCompactDate(d) {
    return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

/**
 * Resolve the canonical session timestamp for display/grouping.
 * Prefer startTimestamp; if absent, derive start from endTimestamp-duration.
 * @param {{startTimestamp?: string, endTimestamp?: string, duration?: number}} session
 * @returns {Date}
 */
export function getSessionReferenceDate(session) {
    if (session?.startTimestamp) return new Date(session.startTimestamp);
    if (session?.endTimestamp) {
        const endMs = new Date(session.endTimestamp).getTime();
        const durationMs = Math.max(0, (session.duration || 0) * 1000);
        return new Date(endMs - durationMs);
    }
    return new Date(0);
}

/**
 * Compute the current meditation streak in consecutive days.
 * A day counts if at least one session occurred on that day.
 * Counts backwards from today.
 * @param {Array<{endTimestamp: string, startTimestamp: string}>} sessions
 * @returns {number}
 */
export function computeStreak(sessions) {
    if (!sessions.length) return 0;

    const daySet = new Set(sessions.map((s) => {
        const d = getSessionReferenceDate(s);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }));

    let streak = 0;
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);

    while (daySet.has(cursor.getTime())) {
        streak++;
        cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
}

/**
 * Compute the longest consecutive-day meditation streak across all sessions.
 * @param {Array} sessions
 * @returns {number}
 */
export function computeLongestStreak(sessions) {
    if (!sessions.length) return 0;

    const uniqueDays = Array.from(new Set(sessions.map((s) => {
        const d = getSessionReferenceDate(s);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }))).sort((a, b) => a - b);

    let best = 1;
    let current = 1;
    for (let i = 1; i < uniqueDays.length; i++) {
        const prev = new Date(uniqueDays[i - 1]);
        prev.setDate(prev.getDate() + 1);
        if (prev.getTime() === uniqueDays[i]) {
            current++;
            if (current > best) best = current;
        } else {
            current = 1;
        }
    }
    return best;
}

/**
 * Compute session counts for each day of the current week (Sun=0 … Sat=6).
 * Index matches getDay() — Sunday is always first, Saturday last.
 * @param {Array<{endTimestamp: string, startTimestamp: string}>} sessions
 * @returns {Array<{count: number, isToday: boolean}>}
 */
export function getLast7DaysCounts(sessions) {
    const now = new Date();
    const todayDow = now.getDay(); // 0 = Sun, 6 = Sat
    const weekSunday = new Date(now);
    weekSunday.setDate(now.getDate() - todayDow);
    weekSunday.setHours(0, 0, 0, 0);

    return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekSunday);
        d.setDate(weekSunday.getDate() + i);
        const count = sessions.filter(s => {
            const sd = getSessionReferenceDate(s);
            return isSameDay(sd, d);
        }).length;
        return { count, isToday: i === todayDow };
    });
}

/**
 * Compute a 4-week (28-day) Sun–Sat rhythm grid ending with the current week.
 * @param {Array} sessions
 * @returns {Array<{date: Date, count: number, totalSeconds: number, isToday: boolean, isFuture: boolean}>}
 */
export function getLast28DaysGrid(sessions) {
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    const weekSunday = getWeekStart(now);
    const gridStart = new Date(weekSunday);
    gridStart.setDate(weekSunday.getDate() - 21);

    return Array.from({ length: 28 }, (_, i) => {
        const day = new Date(gridStart);
        day.setDate(gridStart.getDate() + i);
        const matching = sessions.filter((s) => isSameDay(getSessionReferenceDate(s), day));
        const totalSeconds = matching.reduce((sum, s) => sum + (s.duration || 0), 0);
        return {
            date: day,
            count: matching.length,
            totalSeconds,
            isToday: day.getTime() === todayStart.getTime(),
            isFuture: day.getTime() > todayStart.getTime(),
        };
    });
}

/**
 * Compute daily meditation minutes for the last N days (oldest first).
 * @param {Array} sessions
 * @param {number} [days=30]
 * @returns {{ labels: string[], data: number[] }}
 */
export function getLast30DaysData(sessions, days = 30) {
    const { labels, data } = getLast30DaysDetails(sessions, days);
    return { labels, data };
}

/**
 * Compute daily meditation minutes and sit counts for the last N days (oldest first).
 * @param {Array} sessions
 * @param {number} [days=30]
 * @returns {{ labels: string[], data: number[], counts: number[] }}
 */
export function getLast30DaysDetails(sessions, days = 30) {
    const labels = [];
    const data = [];
    const counts = [];

    const today = new Date();
    today.setHours(23, 59, 59, 999);

    for (let i = days - 1; i >= 0; i--) {
        const dayStart = new Date(today);
        dayStart.setDate(dayStart.getDate() - i);
        dayStart.setHours(0, 0, 0, 0);

        const dayEnd = new Date(dayStart);
        dayEnd.setHours(23, 59, 59, 999);

        const label = dayStart.toLocaleDateString([], { month: 'short', day: 'numeric' });
        const matching = sessions.filter((s) => {
            const d = getSessionReferenceDate(s);
            return d >= dayStart && d <= dayEnd;
        });
        const mins = matching.reduce((sum, s) => sum + s.duration / 60, 0);

        labels.push(label);
        data.push(mins);
        counts.push(matching.length);
    }

    return { labels, data, counts };
}

/**
 * Derive quiet sitting habits purely from session timestamps and durations.
 * @param {Array} sessions
 * @returns {{ windowLabel: string, typicalDuration: number, longestDuration: number } | null}
 */
export function computeSittingHabits(sessions) {
    if (!sessions.length) return null;

    const buckets = [
        { label: 'Early morning', range: '4–7 AM', match: (h) => h >= 4 && h < 7, count: 0 },
        { label: 'Morning',       range: '7–11 AM', match: (h) => h >= 7 && h < 11, count: 0 },
        { label: 'Midday',        range: '11 AM–4 PM', match: (h) => h >= 11 && h < 16, count: 0 },
        { label: 'Evening',       range: '4–9 PM', match: (h) => h >= 16 && h < 21, count: 0 },
        { label: 'Night',         range: '9 PM–4 AM', match: (h) => h >= 21 || h < 4, count: 0 },
    ];

    const durations = [];
    for (const s of sessions) {
        const hour = getSessionReferenceDate(s).getHours();
        const bucket = buckets.find((b) => b.match(hour));
        if (bucket) bucket.count++;
        if (Number.isFinite(s.duration)) durations.push(s.duration);
    }

    const topBucket = buckets.reduce((best, b) => (b.count > best.count ? b : best), buckets[0]);
    durations.sort((a, b) => a - b);
    const mid = Math.floor(durations.length / 2);
    const typicalDuration = durations.length
        ? (durations.length % 2 ? durations[mid] : Math.round((durations[mid - 1] + durations[mid]) / 2))
        : 0;
    const longestDuration = durations.length ? durations[durations.length - 1] : 0;

    return {
        windowLabel: `${topBucket.label} · ${topBucket.range}`,
        typicalDuration,
        longestDuration,
    };
}
