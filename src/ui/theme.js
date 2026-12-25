// theme.js — Running sanctuary theme preference (Dusk Sanctuary vs Warm Light)

const THEME_KEY = 'meditation_running_theme_v1';
const THEME_COLOR_LIGHT = '#F5F3EE';
const THEME_COLOR_DUSK = '#141B18';

/**
 * Get the preferred theme during an active meditation sit.
 * Defaults to 'dusk' (Dusk Sanctuary).
 * @returns {'dusk'|'light'}
 */
export function getRunningTheme() {
    if (typeof localStorage === 'undefined') return 'dusk';
    try {
        return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dusk';
    } catch {
        return 'dusk';
    }
}

/**
 * Persist the preferred running theme.
 * @param {'dusk'|'light'} mode
 */
export function setRunningTheme(mode) {
    const normalized = mode === 'light' ? 'light' : 'dusk';
    if (typeof localStorage !== 'undefined') {
        try { localStorage.setItem(THEME_KEY, normalized); } catch (_) {}
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sanctuary-theme-changed', { detail: normalized }));
    }
}

/**
 * Apply or remove the Dusk Sanctuary surface and update browser/Android status bar color.
 * @param {boolean} isActiveSit - true while timer is running or paused on the timer view
 */
export function applySanctuaryTheme(isActiveSit) {
    if (typeof document === 'undefined') return;
    const useDusk = Boolean(isActiveSit) && getRunningTheme() === 'dusk';
    document.body?.classList?.toggle('sanctuary-dusk', useDusk);
    document.documentElement?.classList?.toggle('sanctuary-dusk', useDusk);
    const meta = document.querySelector?.('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', useDusk ? THEME_COLOR_DUSK : THEME_COLOR_LIGHT);
}
