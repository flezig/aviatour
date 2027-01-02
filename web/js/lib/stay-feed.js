import { $, esc, icon } from './ui.js';
import { galleryCover, setupGallery } from './stay-gallery.js';
import { cityViews } from './portrait.js';
import { fmtDate, moneyHtml, fmtTime, localZone, nightsLabel, plural } from './format.js';
import { METRO_METERS, NEAR_METERS, hotelMapLink, nearestCity, nights, propertyLink, selectStays, stayOptions } from './stay-results.js';

const labels = {
  near: 'До 2 км от меня', rating: 'Оценка 4,5+', bathroom: 'Своя ванная', metro: 'Рядом с метро',
  breakfast: 'Завтрак включён', cancel: 'Бесплатная отмена', sauna: 'Сауна', jacuzzi: 'Джакузи', pool: 'Бассейн'
};
// Одна цифра на фото. При равном расстоянии 4,45 остаётся ниже порога фильтра 4,5+.
const badgeScore = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1, roundingMode: 'halfEven' });
const distance = m => m >= 1000 ? (m / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '\u00a0км' : m + '\u00a0м';
const hotelsLabel = n => n + ' ' + plural(n, 'отель', 'отеля', 'отелей');
const outside = 'target="_blank" rel="noopener noreferrer"';
let catalogRequest;

async function dataFile(name, options) {
  const response = await fetch('/data/stay-' + name + '.json', options);
  if (!response.ok) throw Error(name);
  return response.json();
}

function loadHotels() {
  if (!catalogRequest) catalogRequest = Promise.all([
    dataFile('catalog'), dataFile('metro').catch(() => null), dataFile('photos').catch(() => null)
  ]).then(([catalog, extra, photos]) => {
    if (!catalog.hotels?.length) throw Error('catalog');
    for (const hotel of catalog.hotels) {
      if (photos?.[hotel.id]) hotel.photo = photos[hotel.id];
      const station = extra?.stations?.[hotel.id];
      if (!hotel.station && station) Object.assign(hotel, { station: station.station, metroM: station.metroM, stationFromOsm: true });
    }
    return catalog;
  }).catch(error => { catalogRequest = null; throw error; });
  return catalogRequest;
}

export async function locateStayCity(point) {
  return nearestCity((await loadHotels()).hotels, point);
}

const amenities = {
  breakfast: '<path d="M4 9h12v4a6 6 0 0 1-12 0V9Zm12 0h2a3 3 0 0 1 0 6h-2M3 21h16M8 3v2m4-2v2"/>',
  bathroom: '<path d="M3 12h18m-17 0v2a5 5 0 0 0 5 5h6a5 5 0 0 0 5-5v-2M6 12V6a3 3 0 0 1 5-2l1 1m-2 2 4-4M7 19l-1 2m11-2 1 2"/>',
  sauna: '<path d="M7 3c-5 5 5 6 0 11M12 3c-5 5 5 6 0 11M17 3c-5 5 5 6 0 11M3 18h18M6 18v3m12-3v3"/>',
  jacuzzi: '<circle cx="7" cy="8" r="1"/><circle cx="13" cy="5" r="2"/><circle cx="18" cy="9" r="1"/><path d="M2 13h20m-19 0 1 4a4 4 0 0 0 4 3h8a4 4 0 0 0 4-3l1-4"/>',
  pool: '<path d="M3 15c3 0 3-2 6-2s3 2 6 2 3-2 6-2M3 20c3 0 3-2 6-2s3 2 6 2 3-2 6-2M6 13V5a2 2 0 0 1 4 0m4 9V5a2 2 0 0 1 4 0M6 8h8"/>'
};
function amenity(key, text) {
  const symbol = key === 'cancel' ? icon('calendar') :
    `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${amenities[key]}</svg>`;
  return `<span class="stay-feature" data-feature="${key}">${symbol}${esc(text)}</span>`;
}

function features({ flags, quote }) {
  const facts = [];
  if (flags.has('breakfast')) facts.push(amenity('breakfast', quote ? 'Завтрак включён' : 'Тариф с завтраком'));
  if (flags.has('cancel')) {
    if (quote) {
      const limit = new Date(quote.cancelUntil);
      facts.push(amenity('cancel', 'Бесплатная отмена до ' + fmtDate(limit, localZone) + ', ' + fmtTime(limit, localZone) + ' по вашему времени'));
    } else facts.push(amenity('cancel', 'Тариф с бесплатной отменой'));
  }
  if (flags.has('bathroom')) facts.push(amenity('bathroom', quote ? 'Своя ванная' : 'Номера со своей ванной'));
  for (const key of ['sauna', 'jacuzzi', 'pool']) {
    if (flags.has(key)) facts.push(amenity(key, labels[key]));
  }
  return facts.join('');
}

function amount({ price, quote }, count) {
  if (!price) return '<span class="caption">Цена по запросу</span>';
  const discount = quote?.previous ? Math.floor(100 * (quote.previous - price) / quote.previous) : 0;
  const old = quote?.previous ? `<span class="stay-before"><del>${moneyHtml(quote.previous)}</del>${discount ? ' −' + discount + '%' : ''}</span>` : '';
  const estimate = quote ? '' : ' title="Расчёт по средней цене за ночь"';
  const label = quote ? '' : '<span class="sr-only">Средняя стоимость </span>';
  const period = count ? nightsLabel(count) : 'ночь';
  return `${old}<span class="stay-amount"${estimate}>${label}<strong>${moneyHtml(price)}</strong> <span>за ${period}</span></span>`;
}

function guestRating({ hotel, flags }) {
  const score = hotel.score / 2;
  if (!(hotel.reviews > 0 && score > 0 && score <= 5)) return '<p class="caption">Пока нет оценок</p>';
  const level = flags.has('rating') ? 'excellent' : score >= 4 ? 'good' : score >= 3 ? 'fair' : 'low';
  const label = 'Оценка гостей ' + score.toLocaleString('ru-RU') + ' из 5';
  return `<p class="stay-score"><b data-level="${level}" title="${label}"><span class="sr-only">${label}. </span><span aria-hidden="true">${badgeScore.format(score)}/5</span></b>
    <span class="stay-reviews"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5c4.2 0 7.2 2.8 7.2 6.5s-3 6.5-7.2 6.5c-1.3 0-2.5-.3-3.6-.8l-2.9.7c-.5.1-.8-.3-.6-.8l.9-2.6A6.2 6.2 0 0 1 .8 8C.8 4.3 3.8 1.5 8 1.5Z"/></svg>${hotel.reviews.toLocaleString('ru-RU')} ${plural(hotel.reviews, 'отзыв', 'отзыва', 'отзывов')}</span></p>`;
}

function hotelCard(row, stay, nearby) {
  const { hotel, distance: meters, quote } = row;
  const rating = guestRating(row);
  const station = hotel.station ? `Метро «${esc(hotel.station)}», ${distance(hotel.metroM)}` : '';
  const position = nearby
    ? `${meters < 100 ? 'Менее 100 м' : distance(Math.round(meters / 100) * 100)} от вас`
    : `${distance(hotel.centerM)} до центра`;
  const besidePrice = nearby && !stay.checkout;
  const location = besidePrice ? station : nearby ? [position, station].filter(Boolean).join(', ') : station || position;
  const source = propertyLink(hotel, stay);
  const check = source ? `<a class="stay-check" href="${esc(source)}" ${outside}
    aria-label="К номерам на 101Hotels, ${esc(hotel.name)}">К номерам</a>` : '';
  const left = quote?.roomsLeft;
  const scarcity = left ? `<p class="stay-left">${left === 1 ? 'Остался 1 номер' : 'Осталось ' + left + ' номера'} по этому тарифу</p>` : '';
  const map = hotelMapLink(hotel);
  const mapIcon = '<img class="stay-map-icon" src="/maps/yandex.svg" width="16" height="16" alt="">';
  const address = map ? `<a class="stay-address" href="${esc(map)}" aria-label="${esc(hotel.address)}, открыть в Яндекс Картах" title="Открыть в Яндекс Картах" ${outside}>${mapIcon}${esc(hotel.address)}</a>`
    : `<p class="stay-address">${esc(hotel.address)}</p>`;
  const photo = hotel.photo ? galleryCover(hotel, rating) : '';
  return `<article class="stay-card" data-hotel="${esc(hotel.id)}">
    ${photo}
    ${map ? `<a class="stay-map" href="${esc(map)}" title="Открыть в Картах" aria-label="Открыть в Яндекс Картах, ${esc(hotel.name)}" ${outside}${photo ? ' hidden' : ''}>
      <span>${mapIcon}На карте</span>
    </a>` : ''}
    <div class="stay-description">
      <h3>${esc(hotel.name)}</h3>
      ${photo ? '' : rating}
      ${address}
      ${location ? `<p class="stay-distance">${location}</p>` : ''}
    </div>
    <div class="stay-features">${quote ? `<b>${esc(quote.room)}</b>` : ''}${features(row)}${scarcity}</div>
    <div class="stay-cost"><div>${amount(row, stay.checkout ? nights(stay) : 0)}</div>
      ${besidePrice ? `<span class="stay-proximity">${position}</span>` : check}</div>
  </article>`;
}

function information(observed, nearby) {
  const day = fmtDate(new Date(observed), 'UTC');
  return `<p>Подборка по данным <a href="https://101hotels.com/" ${outside}>101Hotels</a> за ${esc(day)}. Оценку гостей делим на два, чтобы перевести её из десятибалльной шкалы в пятибалльную.</p>
      <p>Если тарифа на ваши даты нет, умножаем среднюю цену за ночь на число ночей. Проверьте стоимость и наличие номеров на 101Hotels.</p>
      <p>В справочных карточках завтрак и бесплатная отмена могут относиться к разным тарифам. Ванная есть в отдельных категориях номеров. За сауну, джакузи или бассейн возможна доплата.</p>
      <p>Расстояния указаны по прямой. «Рядом с метро» означает до ${METRO_METERS} м от станции.${nearby ? ' Поиск рядом охватывает ' + NEAR_METERS / 1000 + ' км. Координаты остаются на устройстве.' : ''}</p>`;
}

const credits = `<p class="stay-credits"><a href="https://yandex.ru/maps/" ${outside}>© Яндекс Карты</a>,
  <a href="https://yandex.ru/legal/maps_termsofuse/" ${outside}>условия использования</a>.
  <span id="stayMetroCredit" hidden>Станции метро — <a href="https://www.openstreetmap.org/copyright" ${outside}>© OpenStreetMap</a>.</span></p>`;

// Миниатюра видимой карточки. На случай отказа Static API остаётся виджет той же точки.
function loadMap(link, views) {
  const id = link.closest('[data-hotel]').dataset.hotel;
  const image = new Image(368, 200);
  image.alt = '';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.onload = () => link.replaceChildren(image);
  image.onerror = () => {
    if (!link.isConnected || link.hidden || !navigator.onLine || navigator.connection?.saveData) return;
    // Сохраняем размер карточки, даже если отказ пришёл во время нажатия ниже по списку.
    link.setAttribute('aria-haspopup', 'dialog');
    link.setAttribute('aria-controls', 'stayMap');
    link.title = 'Показать на карте';
    // У панорамы всегда есть подпись. Один и тот же кадр не повторяем в выдаче.
    const src = views.shift();
    if (!src) return;
    const city = new Image();
    city.alt = '';
    city.className = 'stay-city-view';
    city.onload = () => {
      if (!link.isConnected || link.hidden) return;
      const label = document.createElement('small');
      label.textContent = 'Вид города';
      link.prepend(city, label);
    };
    city.src = src;
  };
  image.src = '/api/v1/stays/' + encodeURIComponent(id) + '/map.png';
}

function showWidget(link) {
  const point = new URL(link.href).searchParams.get('pt');
  const dialog = $('stayMap');
  const card = link.closest('article');
  const name = card.querySelector('h3').textContent;
  $('stayMapName').textContent = name;
  $('stayMapAddress').textContent = card.querySelector('.stay-address').textContent;
  $('stayMapOpen').href = link.href;
  const frame = document.createElement('iframe');
  frame.title = 'Яндекс Карты, ' + name;
  frame.referrerPolicy = 'no-referrer';
  if ('credentialless' in frame) frame.credentialless = true;
  frame.allow = "geolocation 'none'; camera 'none'; microphone 'none'";
  frame.src = 'https://yandex.ru/map-widget/v1/?' + new URLSearchParams({ ll: point, pt: point, z: '16', l: 'map', lang: 'ru_RU' });
  $('stayMapPanel').replaceChildren(frame);
  link.focus({ preventScroll: true });
  dialog.showModal();
}

export function createStayFeed() {
  const panel = $('stayResults');
  const root = $('stayFeed');
  const load = $('stayLoad');
  const filters = new Set();
  let views;
  const maps = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected || target.hidden) continue;
      maps.unobserve(target);
      loadMap(target, views);
    }
  }, { rootMargin: '60px 0px' });
  $('stayMap').addEventListener('close', () => {
    if (!$('stayMap').open) $('stayMapPanel').replaceChildren();
  });
  const explanation = $('stayExplanation');
  const info = $('stayInfo');
  info.addEventListener('click', () => {
    explanation.hidden = !explanation.hidden;
    info.setAttribute('aria-expanded', String(!explanation.hidden));
  });
  let current = '';
  let order = 'suggested';
  let variants = [];
  let generation = 0;
  let timer;
  let refreshAt = Infinity;
  let retry;

  function pointFilterArrow() {
    const arrow = $('stayNext');
    if (!arrow?.offsetWidth) return;
    const strip = $('stayQuickFilters');
    const back = strip.scrollLeft > 0 && strip.scrollWidth - strip.clientWidth - strip.scrollLeft < 2;
    if (arrow.hasAttribute('data-back') === back) return;
    arrow.toggleAttribute('data-back', back);
    arrow.setAttribute('aria-label', back ? 'К началу фильтров' : 'Следующие фильтры');
  }
  function fitFilterArrow() {
    const strip = $('stayQuickFilters');
    if (!strip?.clientWidth) return;
    // Считаем всю ширину до правого края, включая место самой кнопки.
    const width = $('stayToolbar').getBoundingClientRect().right - strip.getBoundingClientRect().left;
    $('stayNext').hidden = strip.scrollWidth <= Math.ceil(width);
    pointFilterArrow();
  }
  const sizes = new ResizeObserver(fitFilterArrow);

  function showRows(stay, nearby) {
    const rows = selectStays(variants, filters, order);
    const count = hotelsLabel(rows.length);
    $('stayCount').textContent = nearby ? count + ' рядом' : count;
    $('stayReset').hidden = !filters.size;
    $('stayReset').textContent = 'Сбросить (' + filters.size + ')';
    for (const button of root.querySelectorAll('[data-stay-filter]')) {
      button.setAttribute('aria-pressed', String(filters.has(button.dataset.stayFilter)));
    }
    maps.disconnect();
    views = cityViews(stay.city);
    $('stayMetroCredit').hidden = !rows.some(row => row.hotel.stationFromOsm);
    $('stayCards').innerHTML = rows.length ? rows.map(row => hotelCard(row, stay, nearby)).join('') :
      !stay.checkout && !filters.size ? '<div class="stay-empty"><h3>В этом городе пока нет подборки</h3><p>Выберите даты для поиска на Авиасейлс.</p></div>' :
      `<div class="stay-empty"><h3>${filters.size ? 'Нет совпадений' : 'На эти даты нет вариантов в подборке'}</h3>
        ${filters.size ? '<p>Попробуйте убрать одно из условий.</p><button type="button" class="btn-primary" data-reset-stays>Сбросить фильтры</button>' : '<p>Выберите другие даты или проверьте весь город на Авиасейлс.</p>'}</div>`;
    const cards = $('stayCards').children;
    rows.forEach(({ hotel }, index) => {
      if (hotel.photo) setupGallery(cards[index], hotel);
    });
    for (const link of root.querySelectorAll('.stay-map')) maps.observe(link);
  }

  function build(catalog, quotes, stay, point) {
    ({ variants, refreshAt } = stayOptions(catalog, quotes, stay, point));
    clearTimeout(timer);
    if (Number.isFinite(refreshAt)) {
      timer = setTimeout(() => build(catalog, quotes, stay, point), Math.min(2147483647, Math.max(50, refreshAt - Date.now() + 1)));
    }
    const nearby = Boolean(point);
    const available = key => variants.some(row => row.flags.has(key)) || filters.has(key);
    const toggle = key => `<button type="button" data-stay-filter="${key}" aria-pressed="false">${labels[key]}</button>`;
    const chips = Object.keys(labels).filter(available);
    const costs = variants.some(row => row.price);
    if (!costs && order === 'price') order = 'suggested';
    const estimates = variants.some(row => row.price && !row.quote);
    const note = stay.adults > 8 ? 'Для девяти взрослых проверьте наличие на Авиасейлс.' :
      stay.ages.length ? 'На 101Hotels добавьте детей и укажите их возраст.' : '';
    $('staySource').textContent = estimates ? 'Средние цены 101Hotels' : costs ? 'Тарифы 101Hotels' : 'Оценки 101Hotels';
    info.hidden = false;
    explanation.innerHTML = information(catalog.observed, nearby);
    const hadFocus = root.contains(document.activeElement);
    const scroll = $('stayQuickFilters')?.scrollLeft ?? 0;
    root.innerHTML = `${note ? `<p class="stay-notice">${note}</p>` : ''}
      <div id="stayToolbar" role="group" aria-label="Фильтры отелей">
        <button type="button" id="stayReset" data-reset-stays hidden></button>
        <div id="stayQuickFilters">
          ${chips.map(toggle).join('')}
          <span class="ai-hint">Умный фильтр с ИИ <small>Скоро</small></span>
        </div>
        <button type="button" id="stayNext" aria-controls="stayQuickFilters" aria-label="Следующие фильтры" hidden>${icon('arrow-right')}</button>
      </div>
      <div id="stayCards"></div>${credits}`;
    load.hidden = true;
    root.hidden = false;
    const strip = $('stayQuickFilters');
    strip.onscroll = pointFilterArrow;
    sizes.disconnect();
    sizes.observe($('stayToolbar'));
    sizes.observe($('stayReset'));
    document.fonts?.ready.then(fitFilterArrow);
    const orderSelect = $('stayOrder');
    const priceSort = orderSelect.querySelector('[value=price]');
    priceSort.hidden = priceSort.disabled = !costs;
    orderSelect.querySelector('[value=distance]').textContent = nearby ? 'Ближе ко мне' : 'Ближе к центру';
    orderSelect.value = order;
    function sortLabel() {
      $('staySortLabel').textContent = {
        suggested: 'Сортировка', price: 'По цене', rating: 'По оценке', distance: 'По близости'
      }[order];
    }
    sortLabel();
    function update() {
      showRows(stay, nearby);
      const top = $('stayToolbar').offsetHeight;
      if ($('stayCards').getBoundingClientRect().top < top - 4) $('stayCards').scrollIntoView({ block: 'start' });
    }
    orderSelect.onchange = () => { order = orderSelect.value; sortLabel(); update(); };
    root.onclick = event => {
      const map = event.target.closest('.stay-map[aria-controls="stayMap"]');
      if (map && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        showWidget(map);
        return;
      }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.id === 'stayNext') {
        const left = button.hasAttribute('data-back') ? 0 : strip.scrollLeft + strip.clientWidth * .78;
        strip.scrollTo({ left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        return;
      }
      if (button.hasAttribute('data-reset-stays')) {
        filters.clear();
        strip.scrollLeft = 0;
        strip.querySelector('button')?.focus({ preventScroll: true });
      } else if (button.dataset.stayFilter) {
        const key = button.dataset.stayFilter;
        if (filters.has(key)) filters.delete(key); else filters.add(key);
      } else return;
      update();
      if (button.dataset.stayFilter) {
        const edge = strip.getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        if (rect.left < edge.left) strip.scrollLeft += rect.left - edge.left;
        if (rect.right > edge.right) strip.scrollLeft += rect.right - edge.right + 8;
      }
    };
    showRows(stay, nearby);
    strip.scrollLeft = scroll;
    fitFilterArrow();
    if (hadFocus) strip.querySelector('button')?.focus({ preventScroll: true });
  }

  async function render(choice, point, force = false) {
    const stay = { ...choice, ages: [...choice.ages] };
    const key = JSON.stringify(stay);
    if (!force && current === key && point === lastPoint) return;
    if (point !== lastPoint || stay.city !== lastCity) {
      filters.clear();
      order = point ? 'distance' : 'suggested';
    }
    current = key;
    lastPoint = point;
    lastCity = stay.city;
    const id = ++generation;
    clearTimeout(timer);
    refreshAt = Infinity;
    panel.hidden = !stay.city;
    $('stayEditDates').hidden = !stay.checkout;
    $('stayAlso').hidden = !stay.checkout;
    root.hidden = true;
    info.hidden = true;
    info.setAttribute('aria-expanded', 'false');
    explanation.hidden = true;
    sizes.disconnect();
    maps.disconnect();
    root.replaceChildren();
    root.onclick = null;
    retry = null;
    if (panel.hidden) return;
    $('stayCount').textContent = 'Отели';
    load.hidden = false;
    load.textContent = 'Загружаем отели…';
    retry = () => render(stay, point, true);
    try {
      const [catalog, rates] = await Promise.all([
        loadHotels(), stay.checkout ? dataFile('rates', { cache: 'no-store', signal: AbortSignal.timeout?.(4000) }).catch(() => null) : null
      ]);
      if (id !== generation) return;
      build(catalog, Array.isArray(rates?.quotes) ? rates.quotes : [], stay, point);
    } catch {
      if (id !== generation) return;
      load.innerHTML = 'Не удалось загрузить отели. <button type="button">Попробовать ещё раз</button>';
      load.querySelector('button').onclick = retry;
    }
  }

  let lastPoint = null;
  let lastCity = '';
  function resume() {
    if (!document.hidden && Date.now() >= refreshAt) retry?.();
  }
  window.addEventListener('pageshow', resume);
  document.addEventListener('visibilitychange', resume);
  return render;
}

// По одному отелю на город. Используем те же оценки и ограничения цен, что в выдаче.
export async function stayPicks(cities, stay) {
  const catalog = await loadHotels();
  const domestic = [], abroad = [];
  for (const { code, name, country } of cities) {
    if (!country) continue;
    const { variants } = stayOptions(catalog, [], { ...stay, city: code });
    const row = selectStays(variants, new Set(['rating']), 'rating')
      .find(({ hotel }) => hotel.photo && hotel.reviews >= 100);
    if (row) (country === 'RU' ? domestic : abroad).push({ ...row, cityName: name });
  }
  const root = document.createDocumentFragment();
  for (const [title, rows] of [['Высокие оценки гостей', domestic], ['Отели за границей', abroad]]) {
    if (!rows.length) continue;
    const best = rows.sort((a, b) => b.hotel.score - a.hotel.score || b.hotel.reviews - a.hotel.reviews).slice(0, 3);
    const section = document.createElement('section');
    const prices = best.some(row => row.price);
    section.innerHTML = `<div class="stay-picks-head"><h2>${title}</h2>
      <span class="caption">${prices ? 'Средние цены' : 'Оценки'} 101Hotels</span></div>
      <div class="stay-shelf">${best.map(row => {
        const { hotel, cityName } = row;
        return `<article>
          ${galleryCover(hotel, guestRating(row))}
          <button type="button" class="stay-pick" data-pick-hotel="${esc(hotel.id)}" data-city="${esc(hotel.city)}">
            <span class="stay-cost">${amount(row, stay.checkout ? nights(stay) : 0)}</span>
            <span class="stay-pick-title">${esc(hotel.name)}</span>
            <span class="stay-pick-city">${esc(cityName)}</span>
          </button>
        </article>`;
      }).join('')}</div>`;
    root.append(section);
    section.querySelectorAll('article').forEach((card, i) => setupGallery(card, best[i].hotel));
  }
  return root;
}
