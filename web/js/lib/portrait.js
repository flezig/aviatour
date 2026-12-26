import { esc } from './ui.js';
import { fmtTime, formatter } from './format.js';

let photos;

const views = new Map([
  ['SKX', ['square', 'winter', 'theatre']],
  ['KZN', ['palace', 'tower', 'center']],
  ['PKV', ['river', 'hill']],
]);

// Состояние принадлежит конкретной подборке. При переключении выходных
// резервируем фотографии тех рядов, которые остаются на экране.
export function portraitGroup(existing = []) {
  const taken = new Set(existing);
  return (code, name, options = {}) => {
    let view;
    if (taken.has(code)) {
      const suffix = views.get(code)?.find(key => !taken.has(code + '-' + key));
      if (suffix) view = code + '-' + suffix;
      else if (options.repeat) return options.repeat();
    }
    taken.add(view ?? code);
    return portrait(code, name, { ...options, view });
  };
}

// Два сохранённых билета в один город различаются датой и временем. Если
// ракурсы кончились, показываем вылет и оставляем доступ ко всем вариантам.
export function departureMark(offer, showName = false) {
  const date = new Date(offer.departure_at), zone = offer.origin_timezone;
  const day = formatter(zone, { day: 'numeric', month: 'short' }).format(date).replace(/\.$/, '');
  return `<span class="portrait departure-mark" aria-hidden="true">
    ${showName ? `<b>${esc(offer.city)}</b>` : ''}<span>${esc(day)}</span><strong>${esc(fmtTime(date, zone))}</strong>
  </span>`;
}

function countryBadge(code) {
  const country = photos?.get(code);
  if (!country) return '';
  const [cc, label] = country;
  return `<span class="portrait-country"><img src="/flags/${esc(cc.toLowerCase())}.svg" alt="" loading="lazy"><span>${esc(label)}</span></span>`;
}

function image(code, eager, view) {
  if (view) return `<img src="/photos/views/${encodeURIComponent(view)}.webp" alt="" loading="${eager ? 'eager' : 'lazy'}" decoding="async">`;
  const base = '/photos/' + encodeURIComponent(code);
  const thumb = '/photos/s/' + encodeURIComponent(code) + '.webp';
  return `<img src="${thumb}" srcset="${thumb} 1x, ${base}.jpg 2x" alt="" loading="${eager ? 'eager' : 'lazy'}" decoding="async">`;
}

// The photo index and the offers load independently. Keep the label and any focused
// favorite button in place when an image becomes available.
export async function loadPortraits() {
  try {
    const response = await fetch('/data/portrait-index.json', { cache: 'no-cache' });
    photos = new Map(Object.entries(response.ok ? await response.json() : {}));
    for (const slot of document.querySelectorAll('.portrait[data-pending]')) {
      if (photos.has(slot.dataset.cityCode)) {
        slot.insertAdjacentHTML('beforeend', countryBadge(slot.dataset.cityCode));
        slot.insertAdjacentHTML('afterbegin', image(slot.dataset.cityCode, slot.dataset.pending === 'eager', slot.dataset.view));
      }
      delete slot.dataset.pending;
    }
  } catch { /* City names remain readable offline. */ }
}

export const longPortraitName = name => name.length > 14 || name.includes("(");

export function portrait(code, name, { action = '', eager = false, named = false, view } = {}) {
  const pending = photos ? '' : ` data-pending="${eager ? 'eager' : 'lazy'}"`;
  const variant = view ? ` data-view="${esc(view)}"` : '';
  const long = longPortraitName(name);
  const [, main, qualifier] = /^(.*?)(?: (\([^()]+\)))?$/u.exec(name);
  const label = esc(main) + (qualifier ? ' <span class="city-qualifier">' + esc(qualifier) + '</span>' : '');
  return `<span class="portrait${long ? ' portrait--long' : ''}" data-city-code="${esc(code)}"${variant}${pending}>${photos?.has(code) ? image(code, eager, view) : ''}<span class="portrait-name"${named ? '' : ' aria-hidden="true"'}>${label}</span>${countryBadge(code)}${action}</span>`;
}
