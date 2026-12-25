// practice-chart.js — Zero-dependency crisp SVG practice visualizations

import { formatDuration } from '../../utils/date-helpers.js';
import { escapeHtml } from '../../utils/escape-html.js';

/**
 * Render an interactive 30-day practice bar chart as pure SVG.
 * Accurate Y-axis scaling with zero library bloat and tap-to-inspect readout.
 *
 * @param {HTMLElement} container
 * @param {{ labels: string[], data: number[], counts: number[] }} details
 * @param {HTMLElement | null} readoutEl
 */
export function render30DayBarChart(container, { labels, data, counts }, readoutEl) {
    const width = 340;
    const height = 104;
    const padLeft = 32;
    const padRight = 8;
    const padTop = 8;
    const padBottom = 20;
    const chartW = width - padLeft - padRight;
    const chartH = height - padTop - padBottom;

    const rawMax = Math.max(...data, 0);
    const step = rawMax <= 45 ? 15 : 30;
    const yMax = Math.max(30, Math.ceil(rawMax / step) * step);
    const yTicks = [0, yMax / 2, yMax];

    const n = data.length || 30;
    const slotW = chartW / n;
    const barW = Math.max(4, Math.min(8, slotW * 0.62));

    const yFor = (val) => padTop + chartH - (Math.min(val, yMax) / yMax) * chartH;

    const gridLines = yTicks.map((tick) => {
        const y = yFor(tick);
        const label = tick === 0 ? '0' : `${Math.round(tick)}m`;
        return `
            <line class="practice-svg__grid" x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}"></line>
            <text class="practice-svg__axis" x="${padLeft - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${label}</text>
        `;
    }).join('');

    const bars = data.map((mins, i) => {
        const xCenter = padLeft + slotW * (i + 0.5);
        const xBar = xCenter - barW / 2;
        const hasVal = mins > 0;
        const barH = hasVal ? Math.max(4, (mins / yMax) * chartH) : 3;
        const yBar = padTop + chartH - barH;
        const cls = hasVal ? 'practice-svg__bar practice-svg__bar--active' : 'practice-svg__bar practice-svg__bar--empty';
        const rx = Math.min(3, barW / 2);
        return `
            <g class="practice-bar-hit" data-index="${i}" tabindex="0" role="button" aria-label="${escapeHtml(labels[i])}: ${Math.round(mins)} minutes">
                <rect x="${(padLeft + slotW * i).toFixed(1)}" y="${padTop}" width="${slotW.toFixed(1)}" height="${chartH}" fill="transparent"></rect>
                <rect class="${cls}" x="${xBar.toFixed(1)}" y="${yBar.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="${rx}" ry="${rx}"></rect>
            </g>
        `;
    }).join('');

    const midIdx = Math.floor((n - 1) / 2);
    const xTickIndices = [0, midIdx, n - 1];
    const xLabels = xTickIndices.map((idx, pos) => {
        const x = padLeft + slotW * (idx + 0.5);
        const anchor = pos === 0 ? 'start' : pos === 2 ? 'end' : 'middle';
        const text = idx === n - 1 ? 'Today' : labels[idx];
        return `<text class="practice-svg__axis" x="${x.toFixed(1)}" y="${height - 5}" text-anchor="${anchor}">${escapeHtml(text)}</text>`;
    }).join('');

    container.innerHTML = `
        <svg class="practice-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily meditation minutes over the last 30 days">
            ${gridLines}
            ${bars}
            ${xLabels}
        </svg>
    `;

    const selectBar = (index) => {
        const barNodes = container.querySelectorAll('.practice-svg__bar');
        barNodes.forEach((node, idx) => {
            node.classList.toggle('practice-svg__bar--selected', idx === index);
        });
        if (!readoutEl) return;
        const mins = Math.round(data[index] || 0);
        const sits = counts[index] || 0;
        const dayLabel = index === n - 1 ? 'Today' : labels[index];
        if (!sits) {
            readoutEl.textContent = `${dayLabel} · No sits`;
        } else {
            const sitWord = sits === 1 ? 'sit' : 'sits';
            readoutEl.textContent = `${dayLabel} · ${formatDuration(mins * 60)} · ${sits} ${sitWord}`;
        }
    };

    container.querySelectorAll('.practice-bar-hit').forEach((hit) => {
        const idx = Number(hit.dataset.index);
        hit.addEventListener('click', () => selectBar(idx));
        hit.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectBar(idx);
            }
        });
    });

    // Default readout to the most recent active day
    let latestActive = -1;
    for (let i = n - 1; i >= 0; i--) {
        if (data[i] > 0) { latestActive = i; break; }
    }
    if (latestActive >= 0) selectBar(latestActive);
}

/**
 * Render a 4-week (28-day) Sun–Sat consistency rhythm dot matrix.
 * @param {HTMLElement} container
 * @param {Array<{date: Date, count: number, totalSeconds: number, isToday: boolean, isFuture: boolean}>} grid
 */
export function render28DayRhythmGrid(container, grid) {
    const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    const header = `<div class="rhythm-matrix-head">${DAY_LABELS.map((d) => `<span>${d}</span>`).join('')}</div>`;
    const cells = grid.map(({ date, count, totalSeconds, isToday, isFuture }) => {
        let cls = 'rhythm-cell';
        if (isFuture) {
            cls += ' rhythm-cell--future';
        } else if (count >= 2 || totalSeconds >= 2700) {
            cls += ' rhythm-cell--deep';
        } else if (count === 1) {
            cls += ' rhythm-cell--light';
        }
        if (isToday) cls += ' rhythm-cell--today';
        const title = isFuture
            ? date.toLocaleDateString([], { month: 'short', day: 'numeric' })
            : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}: ${count ? formatDuration(totalSeconds) : 'Rest'}`;
        return `<span class="${cls}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"></span>`;
    }).join('');

    container.innerHTML = `
        ${header}
        <div class="rhythm-matrix">${cells}</div>
    `;
}
