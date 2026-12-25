// dashboard-view.js — History journal timeline & Settings / Backup sheet

import { formatDuration, isSameDay, getSessionReferenceDate } from '../../utils/date-helpers.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { navigateTo } from '../router.js';
import { formatGongBadge, getSessionNotePreview } from '../session-language.js';
import { exportSessionBackup, importSessionBackup, MAX_BACKUP_BYTES } from '../../storage/session-backup.js';
import { getRunningTheme, setRunningTheme } from '../theme.js';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

let _storage = null;
let _onDevPanelOpen = null;
let _appVersion = 'v11.3';
let _backupBusy = false;
let _onlyWithNotes = false;

export function mountDashboardView(storage, onDevPanelOpen, appVersion = 'v11.3') {
    _storage = storage;
    _onDevPanelOpen = onDevPanelOpen;
    _appVersion = appVersion;
}

export async function renderDashboardView(statusMessage = '', { openSettings = false } = {}) {
    const container = document.getElementById('view-history');
    if (!container || !_storage) return;

    const allSessions = (await _storage.getAllSessions())
        .filter((s) => s.telemetrySource !== 'demo')
        .sort((a, b) => getSessionReferenceDate(b) - getSessionReferenceDate(a));

    const hasAnyNotes = allSessions.some((s) => getSessionNotePreview(s).length > 0);
    if (!hasAnyNotes) _onlyWithNotes = false;

    const visibleSessions = _onlyWithNotes
        ? allSessions.filter((s) => getSessionNotePreview(s).length > 0)
        : allSessions;

    const months = _groupByMonthAndDate(visibleSessions);
    const currentTheme = getRunningTheme();
    const showDevTools = Boolean(_onDevPanelOpen) && (import.meta.env.DEV || import.meta.env.MODE === 'validation');

    let bodyHtml = '';
    if (!allSessions.length) {
        bodyHtml = '<p class="empty-state">No sessions yet. Your completed sits will appear here.</p>';
    } else if (!visibleSessions.length) {
        bodyHtml = '<p class="empty-state">No sessions with notes yet.</p>';
    } else {
        for (const month of months) {
            bodyHtml += `
                <div class="history-month-header">
                    <span class="history-month-title">${escapeHtml(month.label)}</span>
                    <span class="history-month-total">${formatDuration(month.totalSeconds)} · ${month.count} ${month.count === 1 ? 'sit' : 'sits'}</span>
                </div>
            `;
            for (const { label, sessions: daySessions } of month.days) {
                bodyHtml += `<div class="history-group"><h3 class="history-group-label">${escapeHtml(label)}</h3><ul class="history-list">`;
                daySessions.forEach((session) => {
                    const date = getSessionReferenceDate(session);
                    const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                    const gongBadge = formatGongBadge(session.duration);
                    const notePreview = getSessionNotePreview(session);
                    bodyHtml += `
                        <li class="history-item">
                            <button class="history-item__button" type="button" data-id="${escapeHtml(session.id)}">
                                <div class="history-item__body">
                                    <div class="history-item__topline">
                                        <span class="history-item__duration">${formatDuration(session.duration)}</span>
                                        ${gongBadge ? `<span class="history-item__meta">${escapeHtml(gongBadge)}</span>` : ''}
                                    </div>
                                    ${notePreview ? `<p class="history-item__note">${escapeHtml(notePreview)}</p>` : ''}
                                </div>
                                <span class="history-item__right">
                                    <span class="history-time">${escapeHtml(timeStr)}</span>
                                    <span class="chevron" aria-hidden="true">›</span>
                                </span>
                            </button>
                        </li>
                    `;
                });
                bodyHtml += '</ul></div>';
            }
        }
    }

    container.innerHTML = `
        <div class="page-shell">
            <div class="view-header">
                <h2 class="view-title">History</h2>
                <button type="button" class="icon-btn" id="settings-open-btn" aria-label="Settings and backups">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="3"></circle>
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
                    </svg>
                </button>
            </div>

            ${hasAnyNotes ? `
                <div class="history-filter-bar" role="group" aria-label="Filter sessions">
                    <button type="button" class="filter-pill${!_onlyWithNotes ? ' filter-pill--active' : ''}" data-filter="all">All</button>
                    <button type="button" class="filter-pill${_onlyWithNotes ? ' filter-pill--active' : ''}" data-filter="notes">With notes</button>
                </div>
            ` : ''}

            ${bodyHtml}
        </div>

        <div class="sheet-backdrop" id="settings-sheet"${openSettings || statusMessage ? '' : ' hidden'}>
            <div class="sheet-panel" role="dialog" aria-modal="true" aria-labelledby="settingsSheetTitle">
                <div class="sheet-header">
                    <h3 class="sheet-title" id="settingsSheetTitle">Settings &amp; Backups</h3>
                    <button type="button" class="btn-link btn-link--muted" id="settings-close-btn" aria-label="Close settings">Done</button>
                </div>

                <div class="sheet-section">
                    <span class="sheet-label">During meditation</span>
                    <div class="segmented" role="group" aria-label="Meditation screen theme">
                        <button type="button" class="segmented__btn${currentTheme === 'dusk' ? ' segmented__btn--active' : ''}" data-theme="dusk">Dusk Sanctuary</button>
                        <button type="button" class="segmented__btn${currentTheme === 'light' ? ' segmented__btn--active' : ''}" data-theme="light">Warm Light</button>
                    </div>
                </div>

                <div class="sheet-section" aria-label="Session backups">
                    <span class="sheet-label">Portable backups</span>
                    <div class="sheet-actions">
                        <button type="button" class="btn btn--soft" id="export-backup-btn">Export backup</button>
                        <button type="button" class="btn btn--outline" id="import-backup-btn">Import backup</button>
                    </div>
                    <input type="file" id="import-backup-input" accept=".json,application/json" aria-label="Choose a session backup" hidden>
                    <p class="backup-status" id="backup-status" role="status" aria-live="polite">${escapeHtml(statusMessage)}</p>
                </div>

                <div class="sheet-footer">
                    <span>Meditation Timer · ${escapeHtml(_appVersion)}</span>
                    ${showDevTools ? '<button type="button" class="btn-link" id="open-dev-panel-btn">Validation tools</button>' : '<span>15m periodic gongs</span>'}
                </div>
            </div>
        </div>
    `;

    container.querySelectorAll('.history-item__button').forEach((el) => {
        el.addEventListener('click', () => navigateTo('session', [el.dataset.id]));
    });

    container.querySelectorAll('.filter-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
            _onlyWithNotes = btn.dataset.filter === 'notes';
            renderDashboardView();
        });
    });

    const sheet = container.querySelector('#settings-sheet');
    const openSheet = () => { if (sheet) sheet.hidden = false; };
    const closeSheet = () => { if (sheet) sheet.hidden = true; };

    container.querySelector('#settings-open-btn')?.addEventListener('click', openSheet);
    container.querySelector('#settings-close-btn')?.addEventListener('click', closeSheet);
    sheet?.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });

    container.querySelectorAll('.segmented__btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            setRunningTheme(btn.dataset.theme);
            container.querySelectorAll('.segmented__btn').forEach((b) => {
                b.classList.toggle('segmented__btn--active', b === btn);
            });
        });
    });

    container.querySelector('#open-dev-panel-btn')?.addEventListener('click', () => {
        closeSheet();
        _onDevPanelOpen?.();
    });

    _mountBackupControls(container);
}

function _mountBackupControls(container) {
    const exportButton = container.querySelector('#export-backup-btn');
    const importButton = container.querySelector('#import-backup-btn');
    const input = container.querySelector('#import-backup-input');
    const statusEl = container.querySelector('#backup-status');
    if (!exportButton || !importButton || !input) return;

    const setStatus = (message) => { if (statusEl) statusEl.textContent = message; };
    const setBusy = (busy) => {
        _backupBusy = busy;
        exportButton.disabled = busy;
        importButton.disabled = busy;
    };
    setBusy(_backupBusy);

    exportButton.addEventListener('click', async () => {
        if (_backupBusy) return;
        setBusy(true);
        setStatus('Preparing backup…');
        try {
            const backup = await exportSessionBackup(_storage);
            const json = JSON.stringify(backup, null, 2);
            const filename = `meditation-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
            if (Capacitor.isNativePlatform()) {
                await Filesystem.writeFile({
                    path: `MeditationBackups/${filename}`,
                    data: json,
                    directory: Directory.Documents,
                    encoding: Encoding.UTF8,
                    recursive: true,
                });
                setStatus(`Saved ${backup.sessions.length} sessions to Documents/MeditationBackups/${filename}.`);
            } else {
                const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                setStatus(`Exported ${backup.sessions.length} sessions. Keep the backup file somewhere safe.`);
            }
        } catch (error) {
            setStatus(`Export failed: ${error.message || 'Please try again.'}`);
        } finally {
            setBusy(false);
        }
    });

    importButton.addEventListener('click', () => { if (!_backupBusy) input.click(); });

    input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file || _backupBusy) { input.value = ''; return; }
        setBusy(true);
        setStatus('Checking backup…');
        try {
            if (file.size > MAX_BACKUP_BYTES) throw new Error('Backup must be 10 MB or smaller.');
            const result = await importSessionBackup(_storage, await file.text());
            const retention = result.notRetained ? ` ${result.notRetained} older sessions exceeded this device’s history limit.` : '';
            _backupBusy = false;
            await renderDashboardView(
                `Imported ${result.imported} sessions. Skipped ${result.skipped} existing sessions.${retention}`,
                { openSettings: true }
            );
        } catch (error) {
            setStatus(`Import failed: ${error.message || 'Please choose a valid backup.'}`);
        } finally {
            input.value = '';
            setBusy(false);
        }
    });
}

function _groupByMonthAndDate(sessions) {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    const monthMap = new Map();
    sessions.forEach((s) => {
        const d = getSessionReferenceDate(s);
        const monthKey = `${d.getFullYear()}-${d.getMonth()}`;
        if (!monthMap.has(monthKey)) {
            const monthLabel = d.toLocaleDateString([], { month: 'long', year: 'numeric' });
            monthMap.set(monthKey, { label: monthLabel, totalSeconds: 0, count: 0, dayMap: new Map() });
        }
        const month = monthMap.get(monthKey);
        month.totalSeconds += s.duration || 0;
        month.count += 1;

        const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        if (!month.dayMap.has(dayKey)) {
            let label;
            if (isSameDay(d, now)) label = 'Today';
            else if (isSameDay(d, yesterday)) label = 'Yesterday';
            else label = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
            month.dayMap.set(dayKey, { label, sessions: [] });
        }
        month.dayMap.get(dayKey).sessions.push(s);
    });

    return Array.from(monthMap.values()).map(({ label, totalSeconds, count, dayMap }) => ({
        label,
        totalSeconds,
        count,
        days: Array.from(dayMap.values()),
    }));
}
