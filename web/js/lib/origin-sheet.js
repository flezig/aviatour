import { $ } from './ui.js';
import { saveOrigin } from './origin.js';

export function initOriginSheet(main, current, onChoose) {
  const sheet = $('originSheet');
  if (!sheet) return;
  const filter = $('originFilter'), options = [...sheet.querySelectorAll('[data-origin]')];
  const filterOrigins = () => {
    const term = filter.value.toLocaleLowerCase('ru').trim();
    for (const row of options) {
      row.hidden = ![row.dataset.name, row.dataset.iata, row.dataset.origin].some(s => s.toLocaleLowerCase('ru').includes(term));
      if (row.dataset.origin === current()) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
    }
    $('noOrigins').hidden = options.some(row => !row.hidden);
  };
  filter.addEventListener('input', filterOrigins);
  main.addEventListener('click', event => {
    if (!event.target.closest('[data-origin-pick]')) return;
    filter.value = '';
    filterOrigins();
    sheet.showModal();
    filter.focus();
  });
  sheet.addEventListener('click', (event) => {
    const row = event.target.closest('[data-origin]');
    if (row) {
      const origin = { code: row.dataset.origin, iata: row.dataset.iata, all: row.dataset.all === '1', name: row.dataset.name, from: row.dataset.from };
      saveOrigin(origin, true);
      sheet.close();
      onChoose(origin);
    } else if (event.target === sheet || event.target.closest('[data-close]')) sheet.close();
  });
}
