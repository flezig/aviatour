// Общие элементы интерфейса: экранирование, значки, пометка «Реклама».
import { watchSavedTrips } from './trip.js';

const tripsLink = document.querySelector('.site-header .nav a[href="/trip.html"]');
if (tripsLink) watchSavedTrips(hasTrips => tripsLink.toggleAttribute('data-has-trips', hasTrips));

export const $ = (id) => document.getElementById(id);
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icons = document.getElementById('home-icons') ? '#ui-' : '/icons.svg#';
export const icon = (name, cls = 'icon') => `<svg class="${cls}" aria-hidden="true"><use href="${icons}${name}"></use></svg>`;

// У нативного select и поля ввода :focus-visible может остаться после касания.
// При навигации с клавиатуры возвращаем индикатор до перемещения фокуса.
document.addEventListener('pointerdown', () => document.documentElement.setAttribute('data-pointer', ''), true);
document.addEventListener('keydown', event => {
  if (event.isComposing) return;
  const editing = event.target.matches?.('textarea, input:not([type="checkbox"], [type="radio"]), [contenteditable]');
  if (editing && !['Tab', 'Enter', 'Escape', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
  if (event.key.startsWith('Arrow') || ['Tab', 'Enter', 'Escape', ' ', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
    document.documentElement.removeAttribute('data-pointer');
  }
}, true);

// Партнёрская ссылка в России — реклама. Пометка стоит у каждого партнёрского блока.
// Сведения о рекламодателе берутся из настроек (config.js → ads), а не из вёрстки; пустые поля не показываются.
const BRANDS = { aviasales: 'Aviasales', ostrovok: 'Островок', tripster: 'Трипстер' };
export function adMark(partner) {
  const info = window.AVIATOR?.ads?.[partner] ?? {};
  const details = [info.advertiser, info.inn ? `ИНН ${info.inn}` : '', info.erid ? `erid ${info.erid}` : ''].filter(Boolean).join(', ');
  return `<p class="ad-mark">Реклама: ${esc(BRANDS[partner] ?? partner)}${details ? `, ${esc(details)}` : ''}</p>`;
}
