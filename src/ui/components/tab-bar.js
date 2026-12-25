// tab-bar.js — Minimalist SVG bottom navigation tab bar

import { navigateTo } from '../router.js';

const TABS = [
    {
        view: 'timer',
        label: 'Meditate',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5"></circle>
            <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"></circle>
        </svg>`,
    },
    {
        view: 'history',
        label: 'History',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="5" y1="7" x2="19" y2="7"></line>
            <line x1="5" y1="12" x2="15" y2="12"></line>
            <line x1="5" y1="17" x2="17" y2="17"></line>
        </svg>`,
    },
    {
        view: 'insights',
        label: 'Insights',
        icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="7" y1="18" x2="7" y2="13"></line>
            <line x1="12" y1="18" x2="12" y2="7"></line>
            <line x1="17" y1="18" x2="17" y2="11"></line>
        </svg>`,
    },
];

/**
 * Render and mount the bottom tab bar into the given container element.
 * @param {HTMLElement} container
 */
export function mountTabBar(container) {
    const nav = document.createElement('nav');
    nav.className = 'tab-bar';
    nav.setAttribute('aria-label', 'Primary navigation');

    TABS.forEach(({ view, label, icon }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tab-bar__item';
        btn.dataset.view = view;
        btn.innerHTML = `<span class="tab-bar__icon">${icon}</span><span class="tab-bar__label">${label}</span>`;
        btn.addEventListener('click', () => navigateTo(view));
        nav.appendChild(btn);
    });

    container.appendChild(nav);
}
