import { setupCityRail } from './lib/city-rail.js';
import { $, adMark, esc as escText, icon } from './lib/ui.js';
import { partnerLink } from './lib/links.js';
import { addDays as plusDays } from './lib/format.js';

const board = $('homeIdeas'),
  dialog = $('ideaPlan');
let day = 0,
  route = 0,
  weatherMode = 3,
  month,
  originCode = '';
const favourites = new Set();
let suggest, discover, origins, cities, observationDay, flightQuery;

export async function showIdeas(query, order) {
  suggest = order;
  const r = await fetch('/data/home-ideas.json');
  if (!r.ok) throw new Error('Не удалось получить подборки');
  discover = await r.json();
  origins = discover.origins;
  cities = discover.cities;
  observationDay = Date.parse(discover.observed);
  month = Number(query.month.slice(5, 7)) - 1;
  flightQuery = query;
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
  updateClimate();
  warmClimate.disconnect();
  if (!navigator.connection?.saveData) warmClimate.observe($('part-climate'));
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
const pictures = (c, src = cities[c].img) => '<img loading="lazy" src="' + src + '" alt="">',
  name = (c) => cities[c].name;
const links = (items, att, current) =>
  items
    .map((s, i) => '<button data-' + att + '="' + i + '" aria-pressed="' + (i === current) + '">' + s + '</button>')
    .join('');
const degrees = n => (n > 0 ? '+' : '') + String(n).replace('-', '−') + '°';
const temp = (code, m) => degrees(Math.round(discover.weather[code].t[m]));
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
const mapSearch = (id, q) => 'https://yandex.ru/maps/?text=' + encodeURIComponent(name(id) + ' ' + q);
const external = ' target="_blank" rel="noopener noreferrer"';
// Границы применяем к тому же округлённому максимуму, который виден на карточке.
const modesByHeat = [
  { label: 'Холодно', max: 6, target: -5 },
  { label: 'Прохладно', max: 19, target: 15 },
  { label: 'Тепло', max: 27, target: 24 },
  { label: 'Жарко', max: Infinity, target: 31 },
];
const monthlyGroups = new Map();
function climateGroups() {
  if (monthlyGroups.has(month)) return monthlyGroups.get(month);
  const groups = modesByHeat.map(() => []);
  for (const code of discover.seasonal) {
    const value = discover.weather[code]?.t[month];
    if (!Number.isFinite(value)) continue;
    const mode = modesByHeat.findIndex(group => Math.round(value) <= group.max);
    if (mode !== 0 && discover.winterPhotos.includes(code)) continue;
    groups[mode].push(code);
  }
  const ranked = groups.map((codes, i) => {
    const distance = code => Math.abs(discover.weather[code].t[month] - modesByHeat[i].target);
    const winter = code => i === 0 && discover.winterPhotos.includes(code);
    codes.sort((a, b) => Number(winter(b)) - Number(winter(a)) || distance(a) - distance(b));
    return suggest('weather.' + month + '.' + i, codes, code => code).slice(0, 4);
  });
  monthlyGroups.set(month, ranked);
  return ranked;
}
function weatherControl() {
  const groups = climateGroups();
  if (!groups[weatherMode].length) weatherMode = Math.max(0, groups.findIndex(group => group.length));
  return modesByHeat.map(({ label }, i) => groups[i].length ?
    `<label><input type="radio" name="climateMode" value="${i}"${weatherMode === i ? ' checked' : ''}><span>${label}</span></label>`
    : '').join('');
}
function climate() {
  const options = monthNames
    .map((name, i) => '<option value="' + i + '"' + (month === i ? ' selected' : '') + '>' + name + '</option>')
    .join('');
  const picker =
    '<label class="month-word">Куда поехать в <span aria-hidden="true">' +
    months[month] +
    '</span>' +
    '<select id="weatherMonth" aria-label="Месяц поездки">' +
    options +
    '</select></label>';
  const modes = '<div class="weather-modes" role="radiogroup" aria-label="Погода днём">' + weatherControl() + '</div>';
  return (
    head(picker, modes) +
    '<div class="seasons" aria-live="polite">' +
    '<div class="tiles"></div><p class="shortnote">На карточках — средняя температура в самое тёплое время дня. По данным WMO и Meteostat за 1991–2020 годы.</p></div>'
  );
}

// Миниатюры остаются в памяти, пока открыта страница. У полной фотографии есть отдельная ссылка в плане.
const climateCards = new Map();
// Для Еревана используем площадь без заснеженных вершин.
const climatePhoto = code => code === 'EVN' ? '/photos/views/EVN-square.webp' : cities[code].img;
function climateCard(code) {
  if (!climateCards.has(code)) {
    const button = document.createElement('button');
    button.dataset.seasonPlace = code;
    button.innerHTML = '<img alt=""><span><b></b><strong></strong></span>';
    button.querySelector('b').textContent = name(code);
    const img = button.querySelector('img');
    img.fetchPriority = 'low';
    img.src = code === 'EVN' ? climatePhoto(code) : '/photos/s/' + code + '.webp';
    const ready = img.decode().catch(() => {
      img.src = cities[code].img;
      return img.decode().catch(() => { img.style.visibility = 'hidden'; });
    });
    climateCards.set(code, { button, ready });
  }
  return climateCards.get(code);
}
const warmClimate = new IntersectionObserver(entries => {
  if (!entries.some(entry => entry.isIntersecting)) return;
  warmClimate.disconnect();
  climateGroups().flat().forEach(climateCard);
}, { rootMargin: '360px' });

let climateRevision = 0;
async function updateClimate() {
  const revision = ++climateRevision;
  const tiles = board.querySelector('.seasons .tiles');
  const codes = climateGroups()[weatherMode];
  const cards = codes.map(climateCard);
  // При быстрой смене погоды показываем только последний выбор и не убираем старые фото до загрузки новых.
  if (tiles.childElementCount) {
    await Promise.all(cards.map(card => card.ready));
    if (revision !== climateRevision) return;
  }
  if (!tiles.childElementCount) tiles.textContent = '';
  if (!codes.length) {
    tiles.textContent = 'За этот месяц нет данных.';
    return;
  }
  cards.forEach(({ button }, index) => {
    const value = button.querySelector('strong');
    const text = temp(codes[index], month);
    if (value.textContent !== text) value.textContent = text;
    if (tiles.children[index] !== button) tiles.insertBefore(button, tiles.children[index] || null);
  });
  while (tiles.childElementCount > cards.length) tiles.lastElementChild.remove();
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
function guidePhoto(id) {
  return pictures(id, id === 'IST' ? discover.img[id] : cities[id].img);
}
function guide() {
  const id = trips[route][0];
  const cards = trips.slice(1).map((_, offset) => {
    const index = (route + offset + 1) % trips.length;
    const code = trips[index][0];
    return `<button type="button" data-guide-city="${index}">${guidePhoto(code)}${name(code)}</button>`;
  }).join('');
  const days =
    '<div class="day-switch" role="group" aria-label="День маршрута">' +
    links(['Первый день', 'Второй день'], 'day', day) +
    '</div><ol class="stops" aria-live="polite">' +
    dayPlan() +
    '</ol>';
  return (
    head('Город за 48 часов', `<div class="postcards" role="group" aria-label="Маршруты в других городах">${cards}</div>`) +
    '<div class="tripbox"><button class="story" aria-haspopup="dialog" data-town="' +
    id +
    '">' +
    guidePhoto(id) +
    '<strong>' +
    name(id) +
    '</strong><span>' +
    icon('calendar') +
    'Выбрать даты</span></button>' +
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
  if (e.target.name === 'climateMode') {
    weatherMode = Number(e.target.value);
    return updateClimate();
  }
  if (e.target.id !== 'weatherMonth') return;
  month = Number(e.target.value);
  board.querySelector('.month-word span').textContent = months[month];
  board.querySelector('.weather-modes').innerHTML = weatherControl();
  updateClimate();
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
    suggest('popular', Object.entries(discover.names), entry => entry[0], true)
      .map(
        ([id, title]) =>
          '<button data-explore="' +
          id +
          '"><img loading="lazy" alt="" draggable="false" src="' +
          (id === 'IST' ? cities[id].img : discover.img[id]) +
          '"><span>' +
          title +
          '</span></button>'
      )
      .join('') +
    '</div></div></div>'
  );
}
function guestMark(h) {
  const v = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    roundingMode: 'halfEven',
  }).format(h.score / 2);
  return `<span class="guest-mark" data-score="${Math.floor(h.score * 2)}" aria-label="Оценка гостей ${v} из 5">${v}/5</span>`;
}
function guestReviews(n) {
  return n.toLocaleString('ru-RU') + ' ' + { one: 'отзыв', few: 'отзыва', many: 'отзывов' }[nightNames.select(n)];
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
          placeName(h.city) + ', ' + guestReviews(h.reviews) +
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
setupCityRail(board);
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
  const lead = hotel ? '<p>' + city + ', ' + escText(hotel.address) + '</p><p>' + guestReviews(hotel.reviews) + '</p>' : '<p class="intent-weather"></p>';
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
  const from = flightQuery.originCity || flightQuery.origin || originCode;
  const origin = from !== code ? from : '';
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
// При сравнении городов сохраняем выбранный день.
function switchGuide(index) {
  route = (index + trips.length) % trips.length;
  const section = $('part-guide');
  section.innerHTML = guide();
  section.querySelector('.story').focus({ preventScroll: true });
}

board.addEventListener('keydown', event => {
  if (!event.target.closest('.story, .postcards') || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  switchGuide(route + (event.key === 'ArrowRight' ? 1 : -1));
});

let swipe;
board.addEventListener('pointerdown', event => {
  const cover = event.target.closest('.story');
  if (!cover || !event.isPrimary || event.button !== 0) return;
  cover.setPointerCapture(event.pointerId);
  swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
board.addEventListener('pointercancel', event => {
  if (swipe?.id === event.pointerId) swipe = null;
});
board.addEventListener('pointerup', event => {
  if (swipe?.id !== event.pointerId) return;
  const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) switchGuide(route + (dx < 0 ? 1 : -1));
});

board.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.guideCity !== undefined) {
    switchGuide(Number(d.guideCity));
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
  if (!c) return;
  if (extraStays[c]) {
    window.open(extraStays[c], '_blank', 'noopener,noreferrer');
    return;
  }
  if (b.dataset.seasonPlace) return intent({ code: c, img: climatePhoto(c), source: 'climate' });
  intent({ code: c, img: discover.img[c] });
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted && discover) {
    dialog.close();
    render();
  }
});
