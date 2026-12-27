// Страница города: цены из города посетителя, выбор города вылета,
// время цен по часам посетителя, пометки «Реклама» со сведениями из config.js, цели Метрики.
import './lib/city-rating.js';
import { $, adMark } from './lib/ui.js';
import { goal } from './lib/measure.js';
import { fmtDay, fmtTime, localZone } from './lib/format.js';
import { storedOrigin } from './lib/origin.js';
import { initOriginSheet } from './lib/origin-sheet.js';

const main = document.querySelector('[data-city]');
const city = main.dataset.city, fixed = main.dataset.fixed === '1';
let shown = main.dataset.origin, loading = null;

function polish(root) {
  for (const time of root.querySelectorAll('time[data-local]')) {
    const moment = new Date(time.dateTime);
    if (!Number.isNaN(moment.getTime())) time.textContent = `${fmtDay(moment, localZone)}, ${fmtTime(moment, localZone)}`;
  }
  for (const mark of root.querySelectorAll('[data-ad]')) mark.outerHTML = adMark(mark.dataset.ad);
}

// Цены, месяцы и жильё только после выбора города вылета.
async function show(origin, refocus = false) {
  if (!origin || origin.code === city || origin.code === shown) return;
  loading?.abort();
  loading = new AbortController();
  const params = new URLSearchParams({ from: origin.iata });
  if (origin.all) params.set('fc', origin.code);
  main.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch(`/api/v1/city/${encodeURIComponent(city)}?${params}`, { signal: loading.signal });
    const data = response.ok ? await response.json() : null;
    if (typeof data?.price !== 'string') return;
    $('fares').innerHTML = data.price;
    for (const id of ['months', 'stay']) { $(id).innerHTML = data[id] ?? ''; $(id).hidden = !data[id]; }
    shown = origin.code;
    for (const link of main.querySelectorAll('a[href^="/season/"]')) {
      const url = new URL(link.href);
      url.searchParams.set('from', origin.iata);
      if (origin.all) url.searchParams.set('fc', origin.code); else url.searchParams.delete('fc');
      link.href = url.href;
    }
    polish(main);
    // Кнопку выбора города заменили новой — фокус возвращается на неё, а не в начало страницы.
    if (refocus) $('fares').querySelector('[data-origin-pick]')?.focus();
  } catch { /* нет связи — остаются цены, с которыми пришла страница */ }
  finally { main.removeAttribute('aria-busy'); }
}

polish(document);
goal('view_city', { city, from: shown, page: fixed ? 'route' : 'city' });
document.addEventListener('click', (event) => {
  const partner = event.target.closest('a[data-partner]');
  if (partner) goal('affiliate_click', { partner: partner.dataset.partner, block: partner.dataset.block, city });
});

if (!fixed) {
  initOriginSheet(main, () => shown, origin => show(origin, true));
  if (!shown) show(storedOrigin());
}
