// session-view.js — Clean session detail view with whisper-quiet optional note

import { formatDuration, getSessionReferenceDate } from '../../utils/date-helpers.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { navigateTo } from '../router.js';
import { updateStoredSession } from '../../storage/session-updates.js';
import { formatGongMilestoneDetail, formatTimeRange } from '../session-language.js';

let _storage = null;
let renderGeneration = 0;

export function mountSessionView(storage) {
    _storage = storage;
}

export async function renderSessionView(params = []) {
    const generation = ++renderGeneration;
    const id = params[0];
    const container = document.getElementById('view-session');
    if (!container || !_storage) return;

    const session = await _storage.getSession(id);
    if (generation !== renderGeneration) return;

    if (!session) {
        container.innerHTML = `
            <div class="page-shell">
                <div class="view-header view-header--start">
                    <button class="back-btn" id="sessionBackBtn" type="button">← History</button>
                </div>
                <p class="empty-state">Session not found.</p>
            </div>
        `;
        container.querySelector('#sessionBackBtn')?.addEventListener('click', () => navigateTo('history'));
        return;
    }

    const date = getSessionReferenceDate(session);
    const dateStr = date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const rangeStr = formatTimeRange(session);
    const gongSummary = formatGongMilestoneDetail(session.duration);
    const existingNote = typeof session.reflection?.note === 'string' ? session.reflection.note : '';
    const hasNote = existingNote.trim().length > 0;

    container.dataset.sessionId = id;
    container.innerHTML = `
        <div class="page-shell">
            <div class="view-header view-header--start">
                <button class="back-btn" id="sessionBackBtn" type="button">← History</button>
            </div>

            <div class="session-hero-card">
                <span class="session-complete-kicker">Meditation</span>
                <div class="session-duration">${formatDuration(session.duration)}</div>
                <div class="session-date">${escapeHtml(dateStr)} · ${escapeHtml(rangeStr)}</div>
                ${gongSummary ? `<div class="session-gongs">${escapeHtml(gongSummary)}</div>` : ''}
            </div>

            <div class="session-note-section">
                <button type="button" class="btn-link btn-link--muted" id="addNoteBtn"${hasNote ? ' hidden' : ''}>+ Add a note</button>
                <div class="session-note-card" id="noteCard"${hasNote ? '' : ' hidden'}>
                    <textarea id="sessionNote" class="session-note-input" rows="2" maxlength="2000" placeholder="A brief note from your sit…" aria-label="Session note">${escapeHtml(existingNote)}</textarea>
                    <div class="session-note-footer">
                        <span id="noteStatus" class="note-status" role="status" aria-live="polite"></span>
                    </div>
                </div>
            </div>

            <div class="session-danger-zone">
                <button type="button" class="btn-link btn-link--muted" id="deleteSessionBtn">Delete session</button>
                <span id="deleteConfirm" class="discard-confirm" hidden>
                    <span>Delete this session?</span>
                    <button type="button" class="btn-link btn-link--danger" id="deleteYesBtn">Delete</button>
                    <button type="button" class="btn-link" id="deleteNoBtn">Cancel</button>
                </span>
            </div>
        </div>
    `;

    const backBtn = container.querySelector('#sessionBackBtn');
    const addNoteBtn = container.querySelector('#addNoteBtn');
    const noteCard = container.querySelector('#noteCard');
    const noteInput = container.querySelector('#sessionNote');
    const noteStatus = container.querySelector('#noteStatus');
    const deleteBtn = container.querySelector('#deleteSessionBtn');
    const deleteConfirm = container.querySelector('#deleteConfirm');
    const deleteYesBtn = container.querySelector('#deleteYesBtn');
    const deleteNoBtn = container.querySelector('#deleteNoBtn');

    let saveTimer = null;
    let lastSavedNote = existingNote.trim();

    const persistNote = async () => {
        if (!noteInput) return;
        const nextNote = noteInput.value.trim();
        if (nextNote === lastSavedNote) return;
        if (noteStatus) noteStatus.textContent = 'Saving…';
        try {
            const preservedFeeling = ['calm', 'distracted', 'sleepy', 'neutral'].includes(session.reflection?.feeling)
                ? session.reflection.feeling
                : 'neutral';
            const reflection = nextNote || preservedFeeling !== 'neutral'
                ? { feeling: preservedFeeling, note: nextNote }
                : null;
            const saved = await updateStoredSession(_storage, id, { reflection });
            if (!saved) throw new Error('Session deleted');
            lastSavedNote = nextNote;
            if (noteStatus) noteStatus.textContent = 'Saved';
        } catch (_) {
            if (noteStatus) noteStatus.textContent = 'Could not save';
        }
    };

    const autoGrow = () => {
        if (!noteInput || !noteInput.style) return;
        noteInput.style.height = 'auto';
        noteInput.style.height = `${Math.max(54, noteInput.scrollHeight || 54)}px`;
    };

    addNoteBtn?.addEventListener('click', () => {
        addNoteBtn.hidden = true;
        if (noteCard) noteCard.hidden = false;
        noteInput?.focus?.();
    });

    noteInput?.addEventListener('input', () => {
        autoGrow();
        if (noteStatus) noteStatus.textContent = '';
        clearTimeout(saveTimer);
        saveTimer = setTimeout(persistNote, 500);
    });

    noteInput?.addEventListener('blur', () => {
        clearTimeout(saveTimer);
        persistNote();
    });

    backBtn?.addEventListener('click', async () => {
        clearTimeout(saveTimer);
        await persistNote();
        navigateTo('history');
    });

    deleteBtn?.addEventListener('click', () => {
        deleteBtn.hidden = true;
        if (deleteConfirm) deleteConfirm.hidden = false;
    });

    deleteNoBtn?.addEventListener('click', () => {
        if (deleteConfirm) deleteConfirm.hidden = true;
        if (deleteBtn) deleteBtn.hidden = false;
    });

    deleteYesBtn?.addEventListener('click', async () => {
        clearTimeout(saveTimer);
        await _storage.deleteSession(id);
        navigateTo('history');
    });
}
