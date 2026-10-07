// dashboard-view.js — History list grouped by date

import { formatDuration, isSameDay, getSessionReferenceDate } from '../../utils/date-helpers.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { navigateTo } from '../router.js';
import { buildHistorySummary } from '../session-language.js';
import { exportSessionBackup, importSessionBackup, MAX_BACKUP_BYTES } from '../../storage/session-backup.js';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { upgradeSessionAnalysis } from '../../bio/telemetry-acquisition.js';

let _storage = null;
let _onDevPanelOpen = null;
let _backupBusy = false;

export function mountDashboardView(storage, onDevPanelOpen) {
    _storage = storage;
    _onDevPanelOpen = onDevPanelOpen;
}

export async function renderDashboardView(statusMessage = '') {
    const container = document.getElementById('view-history');
    if (!container || !_storage) return;

    const sessions = (await _storage.getAllSessions()).sort((a, b) => getSessionReferenceDate(b) - getSessionReferenceDate(a));

    const groups = _groupByDate(sessions);

    let html = `<div class="container container--full">
        <div class="view-header"><h2 class="view-title">History</h2></div>
        <div class="history-backup-controls" aria-label="Session backups">
            <button type="button" class="btn-text" id="export-backup-btn">Export backup</button>
            <button type="button" class="btn-text" id="import-backup-btn">Import backup</button>
            <input type="file" id="import-backup-input" accept=".json,application/json" aria-label="Choose a session backup" hidden>
        </div>
        <p class="backup-status" id="backup-status" role="status" aria-live="polite">${escapeHtml(statusMessage)}</p>`;
    if (!sessions.length) html += `<p class="empty-state">No sessions yet. Your first session will appear here.</p>`;

    for (const { label, sessions: group } of groups) {
        html += `<div class="history-group"><h3 class="history-group-label">${label}</h3><ul class="history-list">`;
        group.forEach((session) => {
            const date = getSessionReferenceDate(session);
            const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const summary = buildHistorySummary(session);
            html += `
                <li class="history-item">
                    <button class="history-item__button" type="button" data-id="${escapeHtml(session.id)}">
                    <div class="history-item__journal">
                        <div class="history-item__topline">
                            <span class="history-item__duration">${formatDuration(session.duration)}</span>
                            <span class="history-time">${timeStr}</span>
                        </div>
                        <p class="history-item__summary">${escapeHtml(summary)}</p>
                    </div>
                    </button>
                </li>
            `;
        });
        html += `</ul></div>`;
    }

    container.innerHTML = `${html}</div>`;

    container.querySelectorAll('.history-item__button').forEach((el) => {
        el.addEventListener('click', () => navigateTo('session', [el.dataset.id]));
    });

    _mountBackupControls(container);
    if (import.meta.env.DEV || import.meta.env.MODE === 'validation') _renderDevButton(container);
}

function _mountBackupControls(container) {
    const exportButton = container.querySelector('#export-backup-btn');
    const importButton = container.querySelector('#import-backup-btn');
    const input = container.querySelector('#import-backup-input');
    const setStatus = (message) => { container.querySelector('#backup-status').textContent = message; };
    const setBusy = (busy) => {
        _backupBusy = busy;
        container.querySelector('#export-backup-btn').disabled = busy;
        container.querySelector('#import-backup-btn').disabled = busy;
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
                await Filesystem.writeFile({ path: `MeditationBackups/${filename}`, data: json, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true });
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
        } catch (error) { setStatus(`Export failed: ${error.message || 'Please try again.'}`); }
        finally { setBusy(false); }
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
            await upgradeSessionAnalysis(_storage);
            const retention = result.notRetained ? ` ${result.notRetained} older sessions exceeded this device’s history limit.` : '';
            await renderDashboardView(`Imported ${result.imported} sessions. Skipped ${result.skipped} existing sessions.${retention}`);
        } catch (error) { setStatus(`Import failed: ${error.message || 'Please choose a valid backup.'}`); }
        finally { input.value = ''; setBusy(false); }
    });
}

function _renderDevButton(container) {
    const btn = document.createElement('button');
    btn.className = 'dev-panel-open-btn';
    btn.textContent = '⚙ Dev Debug';
    btn.addEventListener('click', () => _onDevPanelOpen?.());
    container.appendChild(btn);
}

function _groupByDate(sessions) {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    const map = new Map();
    sessions.forEach((s) => {
        const d = getSessionReferenceDate(s);
        const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        if (!map.has(dayKey)) {
            let label;
            if (isSameDay(d, now))       label = 'Today';
            else if (isSameDay(d, yesterday)) label = 'Yesterday';
            else label = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
            map.set(dayKey, { label, sessions: [] });
        }
        map.get(dayKey).sessions.push(s);
    });

    return Array.from(map.values());
}
