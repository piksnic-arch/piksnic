// Frame shared by the inside pages (reference look): logo top left, small mono menu under it,
// live clock + date and colour toggle top right, a short line bottom left, studio + log out bottom right.
import { esc } from './ui.js';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const mark = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
  <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>`;

function clockText() {
  const d = new Date();
  const t = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  return [t, `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}, ${d.getFullYear()}`];
}

// items: [[href, label, key]]
export function frameHtml({ brand, home, items, active, left, right }) {
  const [t, dt] = clockText();
  return `
  <header class="fr-top">
    <a class="fr-brand" href="${home}" data-link><span class="fr-mark">${mark}</span>${esc(brand)}</a>
    <nav class="fr-nav" aria-label="Menu">${items.map(([href, label, key]) => `<a href="${href}" data-link data-k="${key}" class="${key === active ? 'on' : ''}">${esc(label)}</a>`).join('')}</nav>
  </header>
  <div class="fr-side">
    <p class="fr-clock"><span data-clock-t>${t}</span><span data-clock-d>${dt}</span></p>
    <div class="fr-theme" role="group" aria-label="Colour">
      <button data-theme="dusk" aria-label="Dark colours" title="Dark colours"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M8 1.8a6.2 6.2 0 0 1 0 12.4z" fill="currentColor"/></svg></button>
      <button data-theme="warm" aria-label="Warm colours" title="Warm colours"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/><path d="M8 3.3v1M8 11.7v1M3.3 8h1M11.7 8h1" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg></button>
    </div>
  </div>
  <footer class="fr-foot"><p class="fr-left">${left}</p><div class="fr-right">${right}</div></footer>`;
}

let ticking = 0;
export function wireFrame(root) {
  const apply = () => {
    const dusk = localStorage.getItem('theme') === 'dusk';
    document.body.classList.toggle('dusk', dusk);
    root.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('on', (b.dataset.theme === 'dusk') === dusk));
  };
  root.querySelectorAll('[data-theme]:not([data-bound])').forEach((b) => {
    b.dataset.bound = '1';
    b.addEventListener('click', () => { localStorage.setItem('theme', b.dataset.theme); apply(); });
  });
  apply();
  if (!ticking) {
    ticking = setInterval(() => {
      const els = document.querySelectorAll('[data-clock-t]');
      if (!els.length) { clearInterval(ticking); ticking = 0; return; }
      const [t, dt] = clockText();
      els.forEach((e) => (e.textContent = t));
      document.querySelectorAll('[data-clock-d]').forEach((e) => (e.textContent = dt));
    }, 1000);
  }
}

export const setActive = (root, key) => root.querySelectorAll('.fr-nav a').forEach((a) => a.classList.toggle('on', a.dataset.k === key));
