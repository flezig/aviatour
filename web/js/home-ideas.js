import { $, adMark, esc as escText } from './lib/ui.js';
import { partnerLink } from './lib/links.js';
import { addDays as plusDays } from './lib/format.js';

const board = $('homeIdeas'),
  dialog = $('ideaPlan');
let day = 0,
  route = 0,
  range = 0,
  month,
  originCode = '';
const favourites = new Set();
let discover, origins, cities, observationDay;

export async function showIdeas(query) {
  const r = await fetch('/data/home-ideas.json');
  if (!r.ok) throw new Error('Не удалось получить подборки');
  discover = await r.json();
  origins = discover.origins;
  cities = discover.cities;
  observationDay = Date.parse(discover.observed);
  month = Number(query.month.slice(5, 7)) - 1;
  originCode = query.originCity || query.origin;
  render();
}

function render() {
  const sections = { popular, climate, guide, weekends, hotelDeals, saved };
  board.innerHTML = Object.entries(sections)
    .map(([id, renderBlock]) => {
      const content = renderBlock();
      return content ? '<section id="part-' + id + '">' + content + '</section>' : '';
    })
    .join('');
}
function modal(content) {
  dialog.innerHTML =
    '<div class="dhead"><strong>Aviator</strong><button class="quiet" data-close>Закрыть</button></div>' + content;
  const title = dialog.querySelector('h2');
  title.id = 'ideaTitle';
  dialog.showModal();
  dialog.scrollTop = 0;
}
dialog.addEventListener('click', (event) => {
  const save = event.target.closest('[data-save]');
  if (!save) return;
  const code = save.dataset.save;
  if (favourites.has(code)) favourites.delete(code);
  else favourites.add(code);
  save.textContent = favourites.has(code) ? 'Убрать из списка' : 'Сохранить город';
  const list = $('part-saved');
  if (list) list.remove();
  if (favourites.size) board.insertAdjacentHTML('beforeend', '<section id="part-saved">' + saved() + '</section>');
});
const months = 'январе феврале марте апреле мае июне июле августе сентябре октябре ноябре декабре'.split(' ');
const monthNames = 'Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
const pictures = (c) => '<img loading="lazy" src="' + cities[c].img + '" alt="">',
  name = (c) => cities[c].name;
const links = (items, att, current) =>
  items
    .map((s, i) => '<button data-' + att + '="' + i + '" aria-pressed="' + (i === current) + '">' + s + '</button>')
    .join('');
const temp = (code, m) => {
  const n = Math.round(discover.weather[code].t[m]);
  return (n > 0 ? '+' : '') + String(n).replace('-', '−') + '°';
};
const head = (title, side = '') => '<div class="ih"><h2>' + title + '</h2>' + side + '</div>';
const trips = [
  [
    'IST',
    [
      [
        ['mosque', 'Площадь Султанахмет', 'Sultanahmet Meydanı'],
        ['market', 'Специи на Египетском базаре', 'Mısır Çarşısı'],
        ['galata', 'Закат с Галатского моста', 'Galata Köprüsü'],
      ],
      [
        ['ferry', 'Паром в Кадыкёй', 'Eminönü Kadıköy İskelesi'],
        ['tea', 'Турецкий чай и симит', 'Moda Çay Bahçesi'],
        ['shore', 'Закат на набережной Мода', 'Moda Sahili'],
      ],
    ],
  ],
  [
    'TBS',
    [
      [
        ['baths', 'Серные бани Абанотубани', 'Орбелиановские бани'],
        ['house', 'Резные балконы Старого города', 'улица Бетлеми'],
        ['peace', 'По мосту Мира в парк Рике', 'Мост Мира'],
      ],
      [
        ['antiques', 'Барахолка у Сухого моста', 'Сухой мост'],
        ['rail', 'На фуникулёре на Мтацминду', 'Фуникулёр нижняя станция'],
        ['wheel', 'Огни города с колеса обозрения', 'Колесо обозрения Мтацминда'],
      ],
    ],
  ],
  [
    'BUD',
    [
      [
        ['bastion', 'Дунай с Рыбацкого бастиона', 'Halászbástya'],
        ['castle', 'Дворы Будайской крепости', 'Budavári Palota'],
        ['chain', 'Через Цепной мост в Пешт', 'Széchenyi lánchíd'],
      ],
      [
        ['parliament', 'Набережная у Парламента', 'Országház'],
        ['square', 'Площадь Героев', 'Hősök tere'],
        ['spa', 'Термальные купальни Сечени', 'Széchenyi Gyógyfürdő'],
      ],
    ],
  ],
];
const arrow =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h17M13 5l7 7-7 7"/></svg>';
const mapSearch = (id, q) => 'https://yandex.ru/maps/?text=' + encodeURIComponent(name(id) + ' ' + q);
const external = ' target="_blank" rel="noopener noreferrer"';
function climate() {
  const options = monthNames
    .map((name, i) => '<option value="' + i + '"' + (month === i ? ' selected' : '') + '>' + name + '</option>')
    .join('');
  const calendar =
    '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18m-13 5h2"/></svg>';
  const picker =
    '<label class="month-word"><span aria-hidden="true">' +
    months[month] +
    '</span>' +
    calendar +
    '<select id="weatherMonth" aria-label="Месяц поездки">' +
    options +
    '</select></label>';
  const modes =
    '<div class="weather-modes" role="group" aria-label="Погода">' +
    links(['В тепло', 'Для прогулок', 'За прохладой'], 'range', range) +
    '</div>';
  return (
    head('Куда поехать в ' + picker, modes) +
    '<div class="seasons" aria-live="polite">' +
    climateResults() +
    '</div>'
  );
}
function climateResults() {
  // Показываем четыре города с дневным максимумом ближе всего к выбранной температуре.
  const all = discover.seasonal.filter((code) => Number.isFinite(discover.weather[code].t[month]));
  const t = (c) => discover.weather[c].t[month],
    goal = [28, 19, 0][range],
    order = all.sort((a, b) => Math.abs(t(a) - goal) - Math.abs(t(b) - goal)).slice(0, 4);
  return (
    '<div class="tiles">' +
    order
      .map(
        (c) =>
          '<button data-season-place="' +
          c +
          '">' +
          pictures(c) +
          '<span><b>' +
          name(c) +
          '</b><strong>' +
          temp(c, month) +
          '</strong></span></button>'
      )
      .join('') +
    '</div><p class="shortnote">Средний дневной максимум за 1991–2020 годы по данным WMO и Meteostat. Ближе всего к ' +
    ['+28', '+19', '0'][range] +
    ' °C из городов в подборке.</p>'
  );
}
function dayPlan(d = day) {
  const [id, days] = trips[route];
  return days[d]
    .map(([key, title, query], i) => {
      const clock = ['Утро', 'День', 'Вечер'][i];
      const photo = '<img loading="lazy" src="/photos/ideas/stop-' + key + '.jpg" alt="">';
      return (
        '<li><a href="' +
        mapSearch(id, query) +
        '"' +
        external +
        ' aria-label="' +
        clock +
        ', ' +
        title +
        ' — Яндекс Карты">' +
        photo +
        '<span><small>' +
        clock +
        '</small><b>' +
        title +
        '</b></span></a></li>'
      );
    })
    .join('');
}
function guide() {
  const id = trips[route][0];
  const days =
    '<div class="day-switch" role="group" aria-label="День маршрута">' +
    links(['Первый день', 'Второй день'], 'day', day) +
    '</div><ol class="stops" aria-live="polite">' +
    dayPlan() +
    '</ol>';
  return (
    head('Город за 48 часов', '<button class="quiet" data-next>Другой город ' + arrow + '</button>') +
    '<div class="tripbox"><button class="story" data-town="' +
    id +
    '">' +
    pictures(id) +
    '<strong>' +
    name(id) +
    '</strong><span>Собрать поездку ' +
    arrow +
    '</span></button>' +
    '<div class="trip-plan">' +
    days +
    '</div></div>'
  );
}
function saved() {
  return favourites.size
    ? head('Мой список на выходные') +
        '<div class="savegrid">' +
        [...favourites]
          .map((i) => '<button data-town="' + i + '">' + pictures(i) + name(i) + '</button>')
          .join('') +
        '</div>'
    : '';
}

// Оставляем только предстоящие поездки, с датами конкретного выезда и возвращения.
const breaks = [
  ['2027-01-16', '2027-01-17', 'Сб – вс', '2 дня, без отпуска', 'PKV'],
  ['2027-01-22', '2027-01-24', 'Пт – вс', '3 дня, отгул в пятницу', 'MSQ'],
  ['2027-03-06', '2027-03-08', 'Сб – пн', '3 дня, без отпуска', 'AER'],
];
function weekends() {
  const today = isoDay(new Date());
  const months = new Map();
  breaks.forEach(([start, end, days, note, code], i) => {
    if (start <= today) return;
    const title = monthNames[Number(start.slice(5, 7)) - 1];
    const dates = Number(start.slice(-2)) + '–' + Number(end.slice(-2));
    const card =
      '<button class="plan-date" data-break="' +
      i +
      '"><span class="break-days"><b>' +
      dates +
      '</b><small>' +
      days +
      '</small></span>' +
      pictures(code) +
      '<span class="break-where"><b>' +
      name(code) +
      '</b><small>' +
      note +
      '</small></span></button>';
    months.set(title, (months.get(title) || '') + card);
  });
  if (!months.size) return '';
  return (
    head('Когда можно уехать?', '<span class="subt">2027 год</span>') +
    '<div class="breaks">' +
    Array.from(months, ([title, cards]) => '<div class="month-set"><h3>' + title + '</h3>' + cards + '</div>').join(
      ''
    ) +
    '</div>'
  );
}
board.addEventListener('change', (e) => {
  if (e.target.id !== 'weatherMonth') return;
  month = Number(e.target.value);
  board.querySelector('.month-word span').textContent = months[month];
  board.querySelector('.seasons').innerHTML = climateResults();
});
const fmtRub = (value) =>
  Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₽';
const extraStays = {
  AAQ: 'https://101hotels.com/main/cities/anapa',
  CRIMEA: 'https://101hotels.com/russia/region/krym',
};
const placeName = (c) => discover.names[c] || name(c);
const nightNames = new Intl.PluralRules('ru');
const nightText = (n) => n + ' ' + { one: 'ночь', few: 'ночи', many: 'ночей' }[nightNames.select(n)];

function popular() {
  return (
    '<div class="city-band"><h2 id="popular-label">Популярные направления</h2><div class="city-window"><div class="city-rail" role="group" aria-labelledby="popular-label">' +
    Object.entries(discover.names)
      .map(
        ([id, title]) =>
          '<button data-explore="' +
          id +
          '"><img loading="lazy" alt="" draggable="false" src="' +
          discover.img[id] +
          '"><span>' +
          title +
          '</span></button>'
      )
      .join('') +
    '</div></div></div>'
  );
}
const ratingShape =
  '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.4c-4.1 0-7.3 2.8-7.3 6.4 0 1.5.6 2.9 1.6 4L1.1 15l4-1.3c.9.4 1.9.5 2.9.5 4 0 7.3-2.8 7.3-6.4S12.1 1.4 8 1.4Z"/></svg>';
function guestMark(h) {
  const v = new Intl.NumberFormat('en', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      roundingMode: 'halfEven',
    }).format(h.score / 2),
    n = h.reviews;
  return (
    '<span class="guest-mark"><b aria-label="Оценка ' +
    v +
    ' из 5" class="' +
    (h.score >= 9 ? 'excellent' : '') +
    '">' +
    v +
    '</b><span>' +
    ratingShape +
    n.toLocaleString('ru-RU') +
    ' ' +
    { one: 'отзыв', few: 'отзыва', many: 'отзывов' }[nightNames.select(n)] +
    '</span></span>'
  );
}
const observationText = () =>
  new Date(observationDay)
    .toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
    .replace(' г.', '');
const currentRates = () => Date.now() >= observationDay && Date.now() < observationDay + 30 * 86400000;
function hotelDeals() {
  const timely = currentRates();
  const title = timely ? 'Выгодные отели за границей' : 'Отели за границей';
  return (
    head(title, '<button class="quiet method-link" data-method>Как выбираем</button>') +
    '<div class="hotel-shelf">' +
    discover.hotels
      .map((h, i) => {
        const display = escText(h.name.replace(/^Отель /, '').replace(/^Гостиница (.+)$/, '«$1»'));
        return (
          '<button class="foreign-stay" data-deal="' +
          i +
          '"><span class="foreign-cover"><img loading="lazy" alt="" draggable="false" src="' +
          discover.img[h.id] +
          '">' +
          guestMark(h) +
          '</span>' +
          '<span class="foreign-price">' +
          (timely ? '<b>' + fmtRub(h.nightRub) + '</b><span>за ночь</span>' : '<b>Посмотреть отель</b>') +
          '</span>' +
          '<span class="foreign-name">' +
          display +
          '</span><span class="foreign-city">' +
          placeName(h.city) +
          '</span></button>'
        );
      })
      .join('') +
    '</div>' +
    (timely ? '<p class="shortnote">Средние цены за ночь на 101Hotels, ' + observationText() + '.</p>' : '')
  );
}
function explainDeals() {
  const intro = currentRates()
    ? 'Средняя цена за ночь как минимум на 10% ниже медианы по отелям города в нашей выборке. Сравнение по данным 101Hotels за ' +
      observationText() +
      '.'
    : 'Пока обновляем данные, цены и сравнение скрыты.';
  modal(
    '<div class="din explain-deals"><h2>Как выбираем отели</h2><p>' +
      intro +
      '</p><p>Берём отели с фотографиями, оценкой от 8,5 из 10 и хотя бы 100 отзывами. Показываем по одному отелю в городе.</p><p>Цены ниже 40% медианы исключаем до проверки. Сравнение не учитывает категорию номера и питание. Наличие и итоговую стоимость на ваши даты уточняйте на 101Hotels.</p></div>'
  );
}
// Для мыши добавляем перетаскивание. Касания и трекпад прокручивают ленту нативно.
let railDrag = null,
  ignoreRailClick = false;
board.addEventListener('pointerdown', (e) => {
  ignoreRailClick = false;
  const rail = e.target.closest('.city-rail');
  if (rail && e.pointerType === 'mouse' && e.button === 0)
    railDrag = { rail, x: e.clientX, offset: rail.scrollLeft, id: e.pointerId };
});
board.addEventListener('pointermove', (e) => {
  const d = railDrag;
  if (!d || e.pointerId !== d.id) return;
  const delta = d.x - e.clientX;
  if (!ignoreRailClick && Math.abs(delta) < 5) return;
  if (!ignoreRailClick) {
    d.rail.setPointerCapture(e.pointerId);
    d.rail.classList.add('scrubbing');
    ignoreRailClick = true;
  }
  d.rail.scrollLeft = d.offset + delta;
});
function releaseRail() {
  if (railDrag) railDrag.rail.classList.remove('scrubbing');
  railDrag = null;
}
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, releaseRail);
board.addEventListener('keydown', (e) => {
  const b = e.target.closest('[data-explore]');
  if (!b) return;
  const to = {
    ArrowRight: b.nextElementSibling,
    ArrowLeft: b.previousElementSibling,
    Home: b.parentNode.firstElementChild,
    End: b.parentNode.lastElementChild,
  }[e.key];
  if (to) {
    e.preventDefault();
    to.focus({ preventScroll: true });
    to.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
});
const pad2 = (v) => String(v).padStart(2, '0');
const isoDay = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

let rememberedDates = null,
  party = 1;
function proposeDays(m) {
  const now = new Date(),
    earliest = plusDays(isoDay(now), 1);
  if (rememberedDates && rememberedDates.in >= earliest && rememberedDates.month === m) return rememberedDates;
  const year =
    now.getFullYear() +
    (m < now.getMonth() || (Number(earliest.slice(5, 7)) !== now.getMonth() + 1 && m === now.getMonth()) ? 1 : 0);
  const start = Math.max(m === now.getMonth() && year === now.getFullYear() ? now.getDate() + 1 : 1, 15);
  const checkin = isoDay(new Date(year, m, start));
  return { in: checkin, out: plusDays(checkin, 7), month: m };
}
function dateFields(days, hotel) {
  const earliest = plusDays(isoDay(new Date()), 1);
  return (
    '<div class="intent-dates"><label>' +
    (hotel ? 'Заезд' : 'Туда') +
    '<span class="local-date"><span aria-hidden="true"></span><input type="date" name="start" min="' +
    earliest +
    '" value="' +
    days.in +
    '" required></span></label>' +
    '<label>' +
    (hotel ? 'Выезд' : 'Обратно') +
    '<span class="local-date"><span aria-hidden="true"></span><input type="date" name="end" min="' +
    plusDays(days.in, 1) +
    '" value="' +
    days.out +
    '" required></span></label></div>' +
    '<label class="intent-count">' +
    (hotel ? 'Гости' : 'Пассажиры') +
    '<select name="guests">' +
    [1, 2, 3, 4]
      .map(
        (n) =>
          '<option value="' +
          n +
          '"' +
          (party === n ? ' selected' : '') +
          '>' +
          n +
          (n === 1 ? ' взрослый' : ' взрослых') +
          '</option>'
      )
      .join('') +
    '</select></label>'
  );
}
function intent({ code, img, hotel = null, source = 'popular', dates = null }) {
  const d = dates || proposeDays(month),
    city = placeName(code);
  const title = hotel ? hotel.name : city;
  const lead = hotel ? '<p>' + city + ', ' + escText(hotel.address) + '</p>' : '<p class="intent-weather"></p>';
  const comparison =
    hotel && currentRates()
      ? '<p class="rate-basis"><b>' +
        fmtRub(hotel.nightRub) +
        '</b> за ночь в среднем. Медиана по ' +
        hotel.count +
        ' отелям в городе — ' +
        fmtRub(hotel.median) +
        '.</p>'
      : '';
  const origin = originCode !== code ? originCode : '';
  const departure = hotel
    ? ''
    : '<label class="intent-origin">Откуда летим<select required name="departure"><option value="">Выберите город</option>' +
      Object.entries(origins)
        .filter(([id]) => id !== code)
        .map(
          ([id, label]) =>
            '<option value="' + id + '"' + (id === origin ? ' selected' : '') + '>' + label + '</option>'
        )
        .join('') +
      '</select></label>';
  const save =
    hotel || !cities[code]
      ? ''
      : '<button type="button" class="quiet save-dest" data-save="' +
        code +
        '">' +
        (favourites.has(code) ? 'Убрать из списка' : 'Сохранить город') +
        '</button>';
  modal(
    '<form class="intent" data-focus-city="' +
      code +
      '" data-source-block="' +
      source +
      '"><div class="intent-picture"><img alt="" src="' +
      img +
      '">' +
      (hotel ? guestMark(hotel) : '') +
      '</div>' +
      '<h2>' +
      escText(title) +
      '</h2>' +
      lead +
      comparison +
      departure +
      dateFields(d, hotel) +
      '<p class="intent-state" role="status"></p><button class="go-price" type="submit">' +
      (hotel ? 'Номера на 101Hotels' : 'Найти билеты на Aviasales') +
      '</button>' +
      '<div class="more-plans">' +
      save +
      '<a class="find-room"' +
      external +
      ' hidden>Найти жильё</a></div>' +
      (hotel
        ? ''
        : adMark('aviasales') + (!discover.locations[code] && discover.ostrovok[code] ? adMark('ostrovok') : '')) +
      '</form>'
  );
  const form = dialog.querySelector('.intent'),
    inputs = form.elements,
    weather = discover.weather[code];
  const checkin = inputs.start,
    checkout = inputs.end,
    travelers = inputs.guests;
  const link = form.querySelector('.find-room'),
    message = form.querySelector('.intent-state');
  function update() {
    const today = isoDay(new Date());
    const a = checkin.value,
      b = checkout.value;
    for (const field of [checkin, checkout]) {
      field.previousElementSibling.textContent = field.value
        ? new Date(field.value)
            .toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
            .replace(' г.', '')
        : 'Выберите дату';
    }
    link.hidden = true;
    link.removeAttribute('href');
    checkout.min = a ? plusDays(a, 1) : plusDays(today, 2);
    form.querySelector('[type=submit]').disabled = false;
    const nights = (Date.parse(b) - Date.parse(a)) / 86400000;
    party = Number(travelers.value);
    const m = a ? Number(a.slice(5, 7)) - 1 : month;
    if (!hotel && weather) {
      const t = Math.round(weather.t[m]),
        rain = Math.round(weather.rain[m]);
      form.querySelector('.intent-weather').textContent =
        'В ' +
        months[m] +
        ' днём ' +
        (t > 0 ? '+' : '') +
        String(t).replace('-', '−') +
        ' °C, осадки ' +
        rain +
        ' мм за месяц в среднем.';
    }
    if (!a || !b || a <= today || !(nights > 0)) {
      form.querySelector('[type=submit]').disabled = true;
      message.textContent = 'Выберите будущие даты по порядку.';
      return;
    }
    rememberedDates = { in: a, out: b, month: m };
    message.textContent = nightText(nights);
    if (hotel) {
      message.textContent += '. Стоимость на эти даты покажет 101Hotels.';
      return;
    }
    if (inputs.departure.value) originCode = inputs.departure.value;
    const loc = discover.locations[code],
      stay = discover.ostrovok[code];
    if (loc || stay) {
      const dotted = (x) => x.split('-').reverse().join('.');
      const path = loc
        ? 'https://www.aviasales.ru/hotels/search?' +
          new URLSearchParams({ location_id: loc, location_type: 'city', checkin: a, checkout: b, adults: party })
        : stay + '?' + new URLSearchParams({ dates: dotted(a) + '-' + dotted(b), guests: party });
      const href = partnerLink(path, {
        kind: loc ? 'hotels' : 'ostrovok',
        city: code,
        page: source,
        block: 'hotel',
      });
      if (href) {
        link.href = href;
        link.hidden = false;
      }
    }
    if (b > plusDays(today, 364)) {
      form.querySelector('[type=submit]').disabled = true;
      message.textContent = 'Для поиска билетов выберите даты в ближайшие 12 месяцев.';
    }
  }
  form.addEventListener('click', (e) => {
    if (e.target.type === 'date' && e.target.showPicker) {
      try {
        e.target.showPicker();
      } catch {}
    }
  });
  form.addEventListener('change', (e) => {
    if (e.target === checkin && checkin.value && (!checkout.value || checkout.value <= checkin.value))
      checkout.value = plusDays(checkin.value, 7);
    update();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    update();
    if (!form.reportValidity() || form.querySelector('[type=submit]').disabled) return;
    const a = checkin.value,
      b = checkout.value;
    const stamp = (t) => t.slice(8, 10) + t.slice(5, 7);
    const destination = hotel
      ? hotel.href + '?' + new URLSearchParams({ in: a, out: b, adults: party })
      : partnerLink(
          'https://www.aviasales.ru/search/' + inputs.departure.value + stamp(a) + code + stamp(b) + party,
          { kind: 'tickets', city: code, page: source, block: 'tickets' }
        );
    if (destination) window.open(destination, '_blank', 'noopener,noreferrer');
  });
  update();
}
board.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.range !== undefined) {
    range = Number(d.range);
    for (const option of board.querySelectorAll('[data-range]'))
      option.setAttribute('aria-pressed', String(option === b));
    board.querySelector('.seasons').innerHTML = climateResults();
    return;
  }
  if (d.next !== undefined) {
    route = (route + 1) % trips.length;
    day = 0;
    $('part-guide').innerHTML = guide();
    $('part-guide').querySelector('[data-next]').focus({ preventScroll: true });
    return;
  }
  if (d.day !== undefined) {
    day = Number(d.day);
    for (const option of board.querySelectorAll('[data-day]'))
      option.setAttribute('aria-pressed', String(option === b));
    board.querySelector('.stops').innerHTML = dayPlan();
    return;
  }
  if (d.break !== undefined) {
    const [start, end, , , code] = breaks[Number(d.break)];
    return intent({ code, img: cities[code].img, source: 'weekends', dates: { in: start, out: end } });
  }
  if (d.town) return intent({ code: d.town, img: cities[d.town].img, source: 'guide' });
  if (b.hasAttribute('data-method')) return explainDeals();
  if (b.hasAttribute('data-deal')) {
    const h = discover.hotels[Number(b.dataset.deal)];
    return intent({ code: h.city, img: discover.img[h.id], hotel: h, source: 'deals' });
  }
  const c = b.dataset.explore || b.dataset.seasonPlace;
  if (!c || (e.detail && ignoreRailClick && b.dataset.explore)) return;
  if (extraStays[c]) {
    window.open(extraStays[c], '_blank', 'noopener,noreferrer');
    return;
  }
  if (b.dataset.seasonPlace) return intent({ code: c, img: cities[c].img, source: 'climate' });
  intent({ code: c, img: discover.img[c] });
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted && discover) {
    dialog.close();
    render();
  }
});
