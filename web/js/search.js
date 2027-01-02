import { listed, listedOffer, recommendable, cityOnly } from './lib/catalog.js';
import { discovery, travelAffinity } from './lib/discovery.js';
import { showTripRating, addCollections } from './lib/rated-offers.js';
import { openCalendar, shortDay } from './lib/flight-calendar.js';
import { arrivalLabel, facts, fitsWeekend, PREVIEW_SIZE, previewOffers, shortRange, stayTime, visibleOffers, weekendDates } from './lib/flight-results.js';
import { carrierChoices, DEPARTURES, STAYS, fitsFlightOptions, readFlightOptions, setFlightOptions } from './lib/flight-filters.js';
// Поиск поездок (главная). Правила повторяют приложение iOS (Aviator/Utilities/SearchRules.swift); источник истины — сервер.
import { $, esc, icon, adMark } from './lib/ui.js';
import { DEFAULT_ZONE, localZone, zoned, formatter, fmtDate, fmtDay, fmtTime, fmtMoney, moneyHtml, fmtRange, monthLabel, months, defaultMonth, addDays, duration, daysLabel, nightsLabel, countLabel, plural } from './lib/format.js';
import { snapshot, tripPath, savedTrips, firstPrompt, saveTrip, tripDates } from './lib/trip.js';
import { cityRating } from './lib/city-rating.js';
import { oneAdult, groupSize, passengerLabel, ticketAction, setPassengerParams, passengersFromParams } from './lib/passengers.js';
import { passengerPicker } from './lib/passenger-picker.js';
import { partnerLink, ticketLink } from './lib/links.js';
import { portrait, portraitGroup, loadPortraits, longPortraitName } from './lib/portrait.js';
import { goal } from './lib/measure.js';
import { saveOrigin, storedOrigin } from './lib/origin.js';
import { leaveLine, priceChange } from './lib/levels.js';
import { sticker, rowSticker } from './lib/stickers.js';
import { renderFavoriteList, favoriteOptions, hoursMinutes } from './lib/favorites.js';
import { DESTINATION_SCOPES } from './lib/destination-scopes.js';

const SCOPE_TERMS = {
  russia: 'Россию России Россией',
  turkey: 'Турцию Турции Турцией',
  egypt: 'Египта Египте Египтом Египту',
  tunisia: 'Туниса Тунисе Тунисом Тунису',
  europe: 'Европу Европе Европой Европы',
  asia: 'Азию Азии Азией',
};
// Эти страны появляются только при вводе названия в поле «Куда».
const COUNTRIES_ON_INPUT = {
  thailand: ['таиланд', 'таиланда', 'таиланде', 'таиланду', 'таиландом', 'thailand'],
  uae: ['оаэ', 'эмираты', 'эмиратов', 'эмиратах', 'эмиратам', 'эмиратами',
    'объединенные арабские эмираты', 'объединенных арабских эмиратах', 'арабские эмираты',
    'uae', 'united arab emirates', 'emirates'],
};
// По умолчанию — поездки на 1–14 ночей: «туда и обратно в один день» и поездки на месяц в выдаче мешали. Предел 7 ночей — только в подборках:
// в поиске он срезал половину городов (из Москвы на декабрь — 11 вместо 25).
const LENGTHS = { any: '1–14 ночей', short: '1–2 ночи', mid: '3–4 ночи', week: '5–7 ночей', long: '8–14 ночей', more: 'Больше 14 ночей', day: 'В тот же день', all: 'Любая длина' };
const FITS = { any: (d) => d >= 1 && d <= 14, short: (d) => d >= 1 && d <= 2, mid: (d) => d >= 3 && d <= 4, week: (d) => d >= 5 && d <= 7, long: (d) => d >= 8 && d <= 14, more: (d) => d > 14, day: (d) => d === 0, all: () => true };
const SORTS = { price: 'Сначала дешевле', stay: 'Дольше на месте', home: 'Раньше дома', departure: 'Ближайший вылет', priceDescending: 'Сначала дороже', duration: 'Меньше времени в пути', value: 'Выгоднее час поездки', flightRating: 'По оценке перелёта' };
const QUICK_FILTERS = ['direct', 'noLeave', 'near', 'russia'];
const CHIPS = { direct: 'Без пересадок', noLeave: 'На выходные', near: 'В пути до 3 ч', russia: 'По России', cheap: 'До 20 000 ₽' };
const TAGS = { sea: 'Море', culture: 'Музеи и культура', food: 'Гастрономия', architecture: 'Архитектура', nature: 'Природа', nightlife: 'Вечерняя жизнь' };
const POPULAR = ['MOW', 'LED', 'SVX', 'OVB', 'KZN', 'GOJ', 'KUF', 'UFA', 'AER', 'KGD'];
// «Куда улететь из …»: родительный падеж для частых городов вылета; для остальных — «Вылет: город».
// Подписи «из Москвы» — из web/data/origins.json; для остальных городов «из города …».
const PAGE = 24; // карточек на странице выдачи
const config = window.AVIATOR ?? {};
// A/B: вариант выбирается один раз на браузер и хранится. #ab=A или #ab=B показывает вариант без записи.
function variant(name) {
  const key = name === 'home' ? 'ab' : 'tripab';
  const preview = new URLSearchParams(location.hash.slice(1)).get(key);
  if (preview === 'A' || preview === 'B') return preview;
  if (!config.experiments?.[name]) return 'B';
  try {
    let value = localStorage.getItem('aviator.ab.' + name);
    if (value !== 'A' && value !== 'B') { value = Math.random() < 0.5 ? 'A' : 'B'; localStorage.setItem('aviator.ab.' + name, value); }
    return value;
  } catch { return 'B'; }
}
const homeVariant = variant('home');
// Пока идёт эксперимент, вариант попадает в метку перехода: led-trip-tickets-b.
const afterTicket = variant('afterTicket');
const testVariant = (config.experiments?.home ? homeVariant.toLowerCase() : '')
  + (config.experiments?.afterTicket ? 'p' + afterTicket.toLowerCase() : '');
if (config.experiments?.afterTicket) goal('trip_variant', { variant: afterTicket });

// --- состояние ---
let savedTickets = readFavs();
const state = {
  query: { passengers: oneAdult(), origin: null, originCity: null, destination: null, destinationCity: null, region: 'any', exact: false, month: defaultMonth(DEFAULT_ZONE), departure: null, returning: null, friday: null, budget: null, direct: false },
  labels: { origin: '', destination: null },
  performed: null, performedLabels: null, status: 'idle', error: '', result: null,
  filters: { cheap: false, direct: false, noLeave: false, near: false, russia: false }, flightOptions: readFlightOptions(),
  length: null, sort: 'price', holidaySort: 'leave', page: 1, allRows: false, weekendKey: null,
  home: null, homeStatus: 'idle', weekendReservedCities: new Set(),
  recent: readRecent(), recentPrices: {}, recentOffers: new Map(), collection: null,
  airports: null, cities: null, byIata: new Map(), fromNames: new Map([['MOW', 'Москвы']]), guides: {}, hotels: {}, view: 'results', favs: visibleFavs(), pickerTarget: 'origin', shown: new Map(), detail: null, backFrom: null, nudged: new Set(),
};
const suggest = discovery([...state.favs.values()].map(o => o.city_code),
  state.recent.map(item => item.offer.city_code), () => sessionStorage,
  travelAffinity([...state.favs.values()], state.recent));
const searchShortcuts = $('searchShortcuts') ?? document.createElement('div');
searchShortcuts.id = 'searchShortcuts';
searchShortcuts.className = 'search-shortcuts';
searchShortcuts.setAttribute('role', 'group');
searchShortcuts.setAttribute('aria-label', 'Быстрый поиск по условию');
searchShortcuts.hidden = true;
searchShortcuts.innerHTML = QUICK_FILTERS.map(name =>
  `<button type="button" class="chip" data-quick="${name}"><span>${CHIPS[name]}</span></button>`).join('');
const flightTools = document.createElement('div');
flightTools.className = 'flight-tools';
const periods = document.createElement('div');
periods.className = 'flight-periods';
periods.setAttribute('role', 'group');
periods.setAttribute('aria-label', 'Даты поездки');
periods.hidden = true;
$('search').after(flightTools);
const flightBudget = document.querySelector('.flight-budget');
const budgetForm = $('budgetForm');
const budgetInput = $('budget');
const resultMenus = document.createElement('div');
resultMenus.className = 'result-menus';
resultMenus.hidden = true;
const mobileResults = matchMedia('(max-width: 899px)');
mobileResults.addEventListener('change', () => {
  if ((state.view === 'results' && state.status === 'done') || state.view === 'collection') {
    const focus = document.activeElement?.id;
    renderResults();
    if (focus === 'sort' || focus === 'length' || Object.hasOwn(state.flightOptions, focus)) $(focus)?.focus({ preventScroll: true });
  }
});
flightTools.append(flightBudget, resultMenus, searchShortcuts, periods);
let request = null;
let budgetPool = null;
// «Недавно смотрели»: последние открытые поездки — только в этом браузере, до восьми.
function readRecent() {
  try {
    const list = JSON.parse(localStorage.getItem('aviator.recent') ?? '[]');
    return (Array.isArray(list) ? list : []).filter((item) => item?.offer?.id && listedOffer(item.offer) && Number.isFinite(Date.parse(item.offer.departure_at))
      && Number.isFinite(Date.parse(item.offer.return_at)) && item.offer.origin_timezone
      && item.offer.destination_timezone && Number.isFinite(item.offer.price_minor) && Number.isFinite(item.price)).slice(0, 8);
  } catch { return []; }
}
// Избранное прежних версий читается как есть; битая запись не ломает страницу.
// Фильтр каталога влияет только на отображение, порядок хранения общий.
function visibleFavs() {
  return new Map([...savedTickets].filter(([, offer]) => listedOffer(offer)));
}
function readFavs() {
  try {
    const list = JSON.parse(localStorage.getItem('aviator.favorites') ?? '[]');
    return new Map((Array.isArray(list) ? list : []).filter((offer) => offer?.id && Number.isFinite(Date.parse(offer.departure_at)) && Number.isFinite(Date.parse(offer.return_at)) && Number.isFinite(offer.price_minor)).map((offer) => [offer.id, offer]));
  } catch { return new Map(); }
}
const choiceKey = 'aviator.favoriteComparison';
function readChoice() {
  try {
    const ids = JSON.parse(localStorage.getItem(choiceKey));
    return Array.isArray(ids) ? [...new Set(ids)].filter(id => state.favs.has(id)).slice(0, 4) : [];
  } catch { return []; }
}
let favoriteChoice = readChoice(), removedFavorite = null;
function saveChoice(ids) {
  favoriteChoice = ids;
  try { localStorage.setItem(choiceKey, JSON.stringify(ids)); } catch { /* до конца визита */ }
}
function selectedFavorites(offers) {
  const selection = favoriteChoice.map(id => state.favs.get(id)).filter(Boolean);
  return selection.length >= 2 ? selection : offers.slice(0, 2);
}
const favoritesHash = () => location.hash === '#fav' || location.hash === '#fav/compare';
const originZone = () => state.byIata.get(state.query.origin)?.timezone || DEFAULT_ZONE;
// Два последних новых сердечка каждой ленты живут до смены города вылета или перезагрузки.
const rowPicks = new Map();
function pairOffers(key) {
  return (rowPicks.get(key) ?? []).map(id => state.favs.get(id)).filter(Boolean);
}
function pairLabel(key) {
  const [first, second] = pairOffers(key);
  if (!second) return '';
  return first.city === second.city ? `Сравнить два рейса в один город: ${first.city}` : `Сравнить ${first.city} и ${second.city}`;
}

// --- варианты ---
function effectiveLength() {
  const specific = state.view === 'results' && (state.performed?.exact || state.performed?.destination);
  return state.length ?? (specific ? 'all' : 'any');
}
function accepts(offer) {
  const f = state.filters, x = facts(offer);
  const originCity = offer.origin_city_code ?? state.byIata.get(offer.origin_airport)?.city_code;
  if (offer.city_code === originCity || x.dep <= Date.now()) return false;
  if (state.view === 'collection' && f.direct && !x.direct) return false;
  if (f.cheap && offer.price_minor > 2000000) return false;
  if (f.russia && (state.view === 'collection' || state.performed?.region === 'any') && offer.country_code !== 'RU') return false;
  if (!fitsFlightOptions(offer, x, state.flightOptions)) return false;
  if (f.near && !(offer.duration_to > 0 && offer.duration_to <= 180 && offer.duration_back > 0 && offer.duration_back <= 180)) return false;
  if (!FITS[effectiveLength()](x.days)) return false;
  const friday = state.view === 'results' ? state.performed?.friday : null;
  if ((friday || f.noLeave) && !fitsWeekend(x, friday)) return false;
  return true;
}
function holidayLeave(offer) {
  const days = state.home?.notes?.[offer.id]?.leave;
  return Number.isInteger(days) && days >= 0 ? days : Infinity;
}
function holidayLabel(offer) {
  const days = holidayLeave(offer);
  if (days === Infinity) return 'Дни отпуска неизвестны';
  return days ? `${daysLabel(days)} отпуска` : '';
}
function sortKey(offer, sort) {
  const x = facts(offer);
  switch (sort) {
    case 'leave': return holidayLeave(offer);
    case 'priceDescending': return -offer.price_minor;
    case 'departure': return x.dep.getTime();
    case 'home': return x.home?.getTime() ?? Infinity;
    case 'duration': return x.flight;
    case 'stay': return x.stay == null ? Infinity : -x.stay;
    case 'value': return x.stay == null ? Infinity : offer.price_minor / x.stay;
    case 'flightRating': return offer.trip_rating?.preliminary_score == null ? Infinity : -offer.trip_rating.preliminary_score;
    default: return offer.price_minor;
  }
}
// Предложения вокруг открытой поездки: выдача поиска или подборки главной.
function contextOffers(rowKey) {
  if (state.view === 'results') return state.result?.offers ?? [];
  const row = homeRow(rowKey ?? (state.view === 'collection' ? state.collection : null));
  if (row?.key.startsWith('weekend')) return rowOffers(row);
  return [...(state.home?.offers.values() ?? [])];
}
function resetResultFilters() {
  for (const name of Object.keys(state.filters)) state.filters[name] = false;
  state.flightOptions = readFlightOptions();
  state.length = null;
}
function compareOffers(a, b, sort) {
  const av = sortKey(a, sort), bv = sortKey(b, sort);
  if (av !== bv) return av < bv ? -1 : 1;
  if (a.price_minor !== b.price_minor) return a.price_minor - b.price_minor;
  if (state.view === 'results' && sort === 'price' && facts(a).stay !== facts(b).stay) {
    return (facts(b).stay ?? 0) - (facts(a).stay ?? 0);
  }
  if (a.city_code !== b.city_code) return a.city_code < b.city_code ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
const airlineLabel = (offer) => offer.airline === 'DP' ? 'Победа' : offer.airline_name || offer.airline || 'Авиакомпания не указана';

function transferLabel(offer) {
  const out = offer.transfers, back = offer.return_transfers;
  if (facts(offer).direct) return 'Без пересадок';
  const stops = n => n == null ? 'нет данных' : n === 0 ? 'без пересадок' : n + ' ' + plural(n, 'пересадка', 'пересадки', 'пересадок');
  if (out == null && back == null) return 'Пересадки неизвестны';
  if (out === 0 && back > 0) return 'На обратном пути — ' + stops(back);
  if (back === 0 && out > 0) return 'На пути туда — ' + stops(out);
  return `Туда — ${stops(out)}, обратно — ${stops(back)}`;
}

function flightMeta(offer) {
  const directClass = facts(offer).direct ? ' flight-meta--direct' : '';
  return `<p class="flight-meta${directClass}">${carrier(offer)} <span class="flight-transfers">${esc(transferLabel(offer))}</span></p>`;
}
// Locally bundled Aviasales marks. Keep the carrier name for all other airlines.
const carrierLogos = new Set('3F 4G 5N 6R A4 AA AF AY B2 BA D2 DL DP EK EO EW EY F7 FR FV FZ G9 H9 HY I8 IO IZ J2 J9 KC KL KV LH LO LX N4 OS PC QR R3 RT S7 SK SU SZ TK U2 U6 U9 UA UT VF WZ Y7 YC'.split(' '));
function carrier(offer) {
  const logo = carrierLogos.has(offer.airline) ? `<img width="20" height="20" loading="lazy" decoding="async" src="/airlines/${offer.airline}.png" alt="">` : '';
  return `<span class="carrier">${logo}<span class="carrier-name">${esc(airlineLabel(offer))}</span></span>`;
}

const stayLabel = (offer) => { const days = facts(offer).days; return days > 0 ? nightsLabel(days) : 'в тот же день'; };
// «Дольше — дешевле»: сервер нашёл поездку в тот же день с возвращением на 1–4 дня позже и дешевле.
// Подаётся как факт с оговоркой: жильё на лишние ночи в цену не входит.
function longer(offer) {
  const trip = state.result?.longer?.[offer.id];
  if (!trip || state.view !== 'results' || state.performed?.friday || state.filters.noLeave) return null;
  const x = facts(offer), y = facts(trip), zone = offer.destination_timezone;
  const days = Math.round((Date.parse(zoned(y.ret, zone).key) - Date.parse(zoned(x.ret, zone).key)) / 86400000);
  return { trip, days, saving: offer.price_minor - trip.price_minor, sameFlight: y.dep.getTime() === x.dep.getTime() };
}
// Жильё: поиск отелей Aviasales по городу, заезд в день прилёта, выезд в день обратного вылета.
// Только для городов с известным номером отелей Aviasales (data/hotel-locations.json).
function lodging(offer, block) {
  const location = state.hotels[offer.city_code], x = facts(offer), zone = offer.destination_timezone;
  if (!location || x.dep <= Date.now()) return null;
  const checkin = zoned(x.arr ?? x.dep, zone).key, checkout = zoned(x.ret, zone).key;
  const nights = Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86400000);
  if (nights < 1) return null;
  const url = `https://www.aviasales.ru/hotels/search?location_id=${location}&location_type=city&checkin=${checkin}&checkout=${checkout}&adults=${currentPassengers().adults}`;
  const link = partnerLink(url, { kind: 'hotels', city: offer.city_code, page: 'trip', block, variant: testVariant });
  const day = (key) => new Date(key + 'T00:00:00Z');
  return link && { link, block, checkin, checkout, nights, dates: fmtRange(day(checkin), day(checkout), 'UTC', 'UTC') };
}
// «Дешевле в соседние дни»: тот же город и длина поездки, вылет на 1–3 дня раньше или позже,
// дешевле минимум на 5 % и 300 ₽, пересадок не больше. Из уже найденных вариантов.
function shifted(offer, rowKey) {
  const x = facts(offer), fewer = (a, b) => b == null || (a != null && a <= b);
  let best = null;
  for (const other of contextOffers(rowKey)) {
    if (!accepts(other)) continue;
    const y = facts(other), shift = Math.round((Date.parse(y.out.key) - Date.parse(x.out.key)) / 86400000);
    if (other.city_code !== offer.city_code || y.days !== x.days || !shift || Math.abs(shift) > 3 || y.dep <= Date.now()) continue;
    if (offer.price_minor - other.price_minor < Math.max(30000, offer.price_minor * 0.05)) continue;
    if (!fewer(other.transfers, offer.transfers) || !fewer(other.return_transfers, offer.return_transfers)) continue;
    if (!best || other.price_minor < best.trip.price_minor) best = { trip: other, shift, saving: offer.price_minor - other.price_minor };
  }
  return best;
}
// «За эти же деньги»: до трёх других городов, чей лучший видимый вариант в пределах 15 % от этой цены.
function similar(offer, rowKey) {
  const seen = new Set([offer.city_code]);
  return contextOffers(rowKey).filter(o => recommendable(o.city_code) && accepts(o))
    .filter((other) => Math.abs(other.price_minor - offer.price_minor) <= offer.price_minor * 0.15)
    .sort((a, b) => a.price_minor - b.price_minor)
    .filter((other) => !seen.has(other.city_code) && seen.add(other.city_code)).slice(0, 3);
}
// Билеты: только HTTPS-поиск Aviasales и только через /go (links.js).
const currentPassengers = () => (state.view === 'results' && state.performed ? state.performed : state.query).passengers;
const handoff = (offer) => ticketLink(offer, currentPassengers(), { city: offer.city_code, page: 'trip', block: 'tickets', variant: testVariant });
// Цена часа — до рубля: копейки здесь только шумят.
const hourCost = (x) => fmtMoney(Math.round(x.cost / 100) * 100);

const favButton = (offer) => `<button type="button" class="fav" data-fav="${esc(offer.id)}" aria-pressed="${state.favs.has(offer.id)}" aria-label="В избранное: ${esc(offer.city)}">${icon('heart')}</button>`;
// Фотография с рейтингом и билет используют одну разметку в подборках и поиске.
function offerRating(offer, onPhoto = false) {
  const x = facts(offer), date = zoned(x.arr ?? x.dep, offer.destination_timezone);
  const query = state.view === 'results' && state.performed ? state.performed : state.query;
  const all = query.originCity === offer.origin_city_code ? query.originCity : null;
  return cityRating(offer.city_code, date, offer.origin_airport, offer.city, all, { onPhoto });
}
const arrivals = { MOW: 'в Москву', LED: 'в Петербург', KZN: 'в Казань', UFA: 'в Уфу', AER: 'в Сочи' };
function tripTiming(offer, compact = false) {
  const x = facts(offer);
  const where = arrivals[offer.origin_city_code] ?? 'домой';
  return `<div class="trip-timing" title="Время прилёта рассчитано по длительности перелёта">
    <span>На месте <strong>${esc(stayTime(x))}</strong></span>
    <span>${compact ? 'Дома' : 'Прилёт ' + where} <strong>${esc(arrivalLabel(offer))}</strong></span>
  </div>`;
}

function otherDates(offer) {
  if (state.view !== 'results') return '';
  const q = state.performed;
  if (q.destination && !q.friday && !q.exact && !state.filters.noLeave) return '';
  const month = facts(offer).out.key.slice(0, 7);
  const name = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'][Number(month.slice(5)) - 1];
  const params = new URLSearchParams(searchAddress({
    ...q, destination: offer.destination_airport, destinationCity: offer.city_code,
    exact: false, friday: null, month,
  }));
  params.delete('filter', 'noLeave');
  return `<a class="btn-inline other-dates" href="/?${esc(params.toString())}">Другие даты в ${name}</a>`;
}

function offerCard(offer, holiday, photos) {
  const x = facts(offer), leave = holiday ? holidayLabel(offer) : '';
  const searchResult = state.view === 'results';
  const timing = searchResult || state.view === 'collection' && state.collection?.startsWith('weekend');
  const departure = fmtTime(x.dep, offer.origin_timezone);
  const dates = shortRange(x.out.key, x.back.key);
  const route = state.view === 'collection' && !state.home?.origin ? `${offer.origin_city} → ${offer.city}` : offer.city;
  const label = `${route}, ${dates}, вылет в ${departure}, ${fmtMoney(offer.price_minor)}. Открыть билет`;
  const price = `<span class="offer-price">от ${moneyHtml(offer.price_minor)}${groupSize(currentPassengers()) > 1 ? '<small>за 1 взрослого</small>' : ''}</span>`;
  if (searchResult && state.performed.destination) {
    // У одного направления различаются даты и рейсы. Используем талон из карточки поездки.
    return `<article class="offer pass">
      <div class="pass-main">
        <h3>${esc(dates)}, ${esc(stayLabel(offer))}</h3>
        <p class="offer-meta flight-route">Туда ${departure}, ${esc(offer.origin_airport)} → ${esc(offer.destination_airport)}</p>
        <p class="offer-meta">Обратно ${esc(fmtTime(x.ret, offer.destination_timezone))}, ${esc(offer.destination_airport)} → ${esc(offer.origin_airport)}</p>
        ${tripTiming(offer)}
      </div>
      <div class="pass-stub">${price}${flightMeta(offer)}</div>
      <button type="button" class="tile-open offer-open" data-offer="${esc(offer.id)}" aria-label="${esc(label)}"></button>
    </article>`;
  }
  return `<article class="offer">
    ${photos(offer, { action: offerRating(offer, true) })}
    <div class="offer-body">
      <div class="offer-head">
        <h3 class="offer-city"><button type="button" class="offer-open" data-offer="${esc(offer.id)}" aria-label="${esc(label)}">${esc(route)}</button></h3>
        ${price}
      </div>
      <div>
        <p class="offer-dates">${esc(fmtRange(x.dep, x.ret, offer.origin_timezone, offer.destination_timezone))}, ${esc(stayLabel(offer))}</p>
        ${leave ? `<p class="offer-meta">${esc(leave)}</p>` : ''}
      </div>
      ${timing ? `<div>${flightMeta(offer)}${tripTiming(offer, true)}</div>` : flightMeta(offer)}
    </div>
  </article>`;
}

// Избранное хранится только в этом браузере: целые варианты, новые в конце, не больше 30.
function saveFavs() {
  while (savedTickets.size > 30) savedTickets.delete(savedTickets.keys().next().value);
  state.favs = visibleFavs();
  try {
    localStorage.setItem('aviator.favorites', JSON.stringify([...savedTickets.values()]));
  } catch { /* частный режим: до конца визита */ }
}
function toggleFav(id, rowKey) {
  const visibleOffer = rowKey ? feedOffer(rowKey, id) : state.shown.get(id);
  const offer = state.favs.get(id) ?? visibleOffer ?? (state.detail?.id === id ? state.detail : null) ?? homeOffer(id) ?? state.recentOffers.get(id);
  if (!offer) return;
  if (state.favs.has(id)) {
    if (state.view === 'fav') {
      removedFavorite = { offer, index: [...savedTickets.keys()].indexOf(id), choice: favoriteChoice };
    }
    savedTickets.delete(id);
  } else {
    removedFavorite = null;
    savedTickets.set(id, offer);
    if (rowKey) rowPicks.set(rowKey, [...(rowPicks.get(rowKey) ?? []), id].slice(-2));
    goal('save_trip', { city: offer.city_code, nights: facts(offer).days, people: 1 });
  }
  saveFavs();
  if (favoriteChoice.some(key => !state.favs.has(key))) saveChoice(favoriteChoice.filter(key => state.favs.has(key)));
  refreshFavorites(id);
  if (!$('detail').open && removedFavorite?.offer.id === id) $('undoFavorite')?.focus({ preventScroll: true });
}
function undoFavorite() {
  if (!removedFavorite) return;
  const { offer, index, choice } = removedFavorite;
  const entries = [...savedTickets.entries()];
  entries.splice(index, 0, [offer.id, offer]);
  savedTickets = new Map(entries);
  removedFavorite = null;
  saveFavs();
  saveChoice(choice.filter(id => state.favs.has(id)));
  refreshFavorites(offer.id);
  $('results').querySelector(`[data-fav="${CSS.escape(offer.id)}"]`)?.focus({ preventScroll: true });
  $('resultsStatus').textContent = 'Билет вернули на прежнее место.';
}
function refreshFavorites(changedId) {
  for (const [key, ids] of rowPicks) {
    const remaining = ids.filter(id => state.favs.has(id));
    if (remaining.length) rowPicks.set(key, remaining);
    else rowPicks.delete(key);
  }
  for (const button of document.querySelectorAll('[data-fav]')) {
    const id = button.dataset.fav, pressed = state.favs.has(id);
    button.setAttribute('aria-pressed', String(pressed));
    if (id !== changedId) continue;
    // Сердечко «подпрыгивает» и разлетается искрами, только когда поездку добавили.
    button.classList.remove('pop');
    if (pressed) { void button.offsetWidth; button.classList.add('pop'); setTimeout(() => button.classList.remove('pop'), 600); }
  }
  for (const button of $('showcase').querySelectorAll('[data-compare-row]')) {
    const label = pairLabel(button.dataset.compareRow);
    button.querySelector('span').textContent = label;
    button.closest('.compare-prompt').hidden = !label;
  }
  if ($('pairComparison').open) syncComparison();
  if (state.view === 'fav') renderResults();
  else if ($('favCount')) $('favCount').textContent = state.favs.size;
}
function compareTable(offers, distinguishFlights = false) {
  const photos = portraitGroup();
  const prices = offers.map(offer => offer.price_minor);
  const lowest = Math.min(...prices), highest = Math.max(...prices);
  const priceCell = offer => {
    const price = `<b>${moneyHtml(offer.price_minor)}</b>`;
    if (offer.price_minor !== lowest || lowest === highest) return price;
    const note = offers.length === 2 ? `На ${fmtMoney(highest - lowest)} дешевле` : 'Минимальная цена';
    return `${price}<small class="compare-price-note">${esc(note)}</small>`;
  };
  const heading = (offer) => {
    const long = longPortraitName(offer.city);
    const name = '<span class="compare-city-name">' + esc(offer.city) + '</span>';
    const picture = offers.every(o => o.city_code === offer.city_code) ? '' :
      photos(offer, { named: !long, hideRepeat: true });
    const city = picture + (long || !picture ? name : '');
    if (!distinguishFlights) return city;
    const dep = facts(offer).dep, zone = offer.origin_timezone;
    const flight = [`${fmtDay(dep, zone)}, ${fmtTime(dep, zone)}`, `${offer.origin_airport} → ${offer.destination_airport}`, offer.flight_number].filter(Boolean);
    return `${city}<small>${esc(flight.join(', '))}</small>`;
  };
  const row = (title, cell) => `<tr><th scope="row">${title}</th>${offers.map((offer) => `<td>${cell(offer, facts(offer))}</td>`).join('')}</tr>`;
  return `<div class="compare"${offers.length > 2 ? ' tabindex="0" role="region" aria-label="Сравнение выбранных билетов"' : ''}><table data-count="${offers.length}">
    <thead><tr><td></td>${offers.map(offer => `<th scope="col">${heading(offer)}</th>`).join('')}</tr></thead>
    <tbody>
      ${row('Цена', priceCell)}
      ${row('Даты', (offer, x) => esc(fmtRange(x.dep, x.ret, offer.origin_timezone, offer.destination_timezone)))}
      ${row('На месте', (offer, x) => hoursMinutes(x.stay == null ? null : Math.round(x.stay * 60)))}
      ${row('Час поездки', (offer, x) => x.stay ? esc(hourCost(x)) : 'Нет данных')}
      ${row('В пути', (offer, x) => hoursMinutes(Number.isFinite(x.flight) ? x.flight : null))}
      ${row('Пересадки', offer => esc(transferLabel(offer)))}
      ${row('Авиакомпания', (offer) => esc(airlineLabel(offer)))}
    </tbody></table></div>`;
}
function syncComparison() {
  const dialog = $('pairComparison'), key = history.state?.compareRow;
  const offers = pairOffers(key);
  if (offers.length === 2 && state.view === 'showcase') {
    $('pairBody').innerHTML = compareTable(offers, offers[0].city === offers[1].city);
    if (!dialog.open) dialog.showModal();
  } else if (dialog.open) dialog.close();
  else if (key) history.replaceState(null, '');
}
function renderFavorites() {
  const section = $('results'), offers = [...state.favs.values()].reverse(), chosen = selectedFavorites(offers);
  // Only actual recent views can be offered alongside the first saved ticket.
  const recent = offers.length < 2 ? state.recent.map(item => item.offer).filter(offer =>
    recommendable(offer.city_code) && !state.favs.has(offer.id) && removedFavorite?.offer.id !== offer.id && facts(offer).dep > Date.now()
  ).slice(0, 2 - offers.length) : [];
  state.shown = new Map(state.favs);
  for (const offer of recent) state.shown.set(offer.id, offer);
  if (chosen.length < 2 && state.favoriteDetails) {
    state.favoriteDetails = false;
    if (location.hash === '#fav/compare') history.replaceState(null, '', '#fav');
  }
  section.hidden = false;
  renderFavoriteList(section, offers, chosen, removedFavorite?.offer, recent, {
    detailed: state.favoriteDetails, airlineLabel, transferLabel, hourCost,
  });
  document.title = $('favoriteTitle').textContent + ' — Aviator';
  if ($('favoritePicker').open && offers.length < 3) $('favoritePicker').close();
}

function updateFavoriteOptions() {
  const inputs = [...$('favoriteOptions').querySelectorAll('input')];
  const count = inputs.filter(input => input.checked).length;
  for (const input of inputs) input.disabled = count >= 4 && !input.checked;
  $('favoriteChoiceCount').textContent = `Выбрано ${count} из 4`;
  $('applyFavoriteChoice').disabled = count < 2 || count > 4;
}
function openFavoritePicker() {
  const offers = [...state.favs.values()].reverse();
  $('favoriteOptions').innerHTML = favoriteOptions(offers, selectedFavorites(offers).map(offer => offer.id));
  updateFavoriteOptions();
  $('favoritePicker').showModal();
}

// Номера страниц: первая, соседние с текущей, последняя; между ними — «…».
function pager(pages) {
  if (pages <= 1) return '';
  const shown = [...new Set([1, state.page - 1, state.page, state.page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const button = (n, label = n, extra = '') => `<button type="button" data-page="${n}" ${n === state.page && label === n ? 'aria-current="page"' : ''} ${extra}>${label}</button>`;
  return `<nav class="pager" aria-label="Страницы выдачи">${button(state.page - 1, icon('chevron-down'), `aria-label="Предыдущая страница" ${state.page === 1 ? 'disabled' : ''}`)}${shown.map((n, i) => (i && n - shown[i - 1] > 1 ? '<span class="gap">…</span>' : '') + button(n)).join('')}${button(state.page + 1, icon('chevron-down'), `aria-label="Следующая страница" ${state.page === pages ? 'disabled' : ''}`)}</nav>`;
}
function statusPanel(symbol, title, message, extra = '') {
  return `<div class="status">${icon(symbol)}<h3>${esc(title)}</h3><p>${esc(message)}</p>${extra}</div>`;
}
const action = (name, title, primary = true) => `<button type="button" class="${primary ? 'btn-primary' : 'btn-inline'}" data-action="${name}">${esc(title)}</button>`;

function closestOverBudget() {
  const limit = state.performed.budget * 100;
  const now = Date.now();
  let best = null;
  for (const offer of budgetPool?.offers ?? []) {
    if (offer.availability === 'unavailable' || (offer.expires_at && Date.parse(offer.expires_at) <= now) || !accepts(offer)) continue;
    // A newer price within the limit makes an over-budget suggestion misleading.
    if (offer.price_minor <= limit) return null;
    if (!best || offer.price_minor < best.price_minor || (offer.price_minor === best.price_minor && offer.id < best.id)) best = offer;
  }
  return best;
}

async function updateBudgetHint() {
  if (!$('budgetHint') || state.view !== 'results' || !request) return;
  const q = state.performed;
  if (!budgetPool) {
    budgetPool = { offers: [] };
    const signal = request.signal;
    try {
      const params = toParams({ ...q, budget: null });
      const response = await fetch('/api/v1/search/web?' + params, { signal });
      if (!response.ok) return;
      const data = await response.json();
      if (signal.aborted || !Array.isArray(data?.offers)) return;
      budgetPool = { offers: data.offers.filter(o => listedOffer(o) && (q.destination || recommendable(o.city_code))), incomplete: data.incomplete };
    } catch { return; }
  }
  // Render against the current filters even if they changed during the fetch.
  const slot = $('budgetHint');
  if (!slot || state.view !== 'results') return;
  const offer = closestOverBudget();
  if (!offer) { slot.replaceChildren(); return; }
  const x = facts(offer);
  const dates = fmtRange(x.dep, x.ret, offer.origin_timezone, offer.destination_timezone);
  const note = budgetPool.incomplete && !state.result.incomplete ? 'Проверена часть предложений.' : '';
  const priceBasis = groupSize(q.passengers) > 1 ? 'туда и обратно за одного взрослого' : 'туда и обратно';
  slot.innerHTML = `<h3>В пределах бюджета билетов нет</h3>
    <p><strong>${esc(offer.origin_city)} → ${esc(offer.city)}</strong><br>${esc(dates)}, ${esc(stayLabel(offer))}</p>
    <p><b class="offer-price">${moneyHtml(offer.price_minor)}</b> ${priceBasis}<br>На ${moneyHtml(offer.price_minor - q.budget * 100)} выше бюджета</p>
    ${note ? `<span class="caption">${esc(note)}</span>` : ''}
    <button type="button" class="btn-inline" data-action="budgetTicket" data-ticket="${esc(offer.id)}">Открыть билет</button>`;
}

function flightOptionFields(list) {
  const { outboundTime, minStay, airline } = state.flightOptions;
  const option = (value, label, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`;
  const airlines = carrierChoices(list, airline, airlineLabel);
  const timed = Object.entries(DEPARTURES).map(([id, label]) => option(id, label, outboundTime)).join('');
  const field = (id, label, choices) => `<label class="filter-field"><span>${label}</span>
    <select id="${id}" class="menu">${choices}</select></label>`;
  const hours = STAYS.map(n => option(n, 'От ' + n + ' ч', minStay)).join('');
  const timeLabel = !outboundTime ? 'Время вылета' : outboundTime === 'comfy' ? 'Оба вылета' : 'Вылет туда';
  return field('minStay', 'На месте', '<option value="0">Без лимита</option>' + hours)
    + field('outboundTime', timeLabel, `<option value="">Любое</option>
      <optgroup label="Вылет туда">${timed}</optgroup>
      <optgroup label="Туда и обратно">${option('comfy', 'С 06 до 23', outboundTime)}</optgroup>`)
    + (airlines.length > 1 || airline ? field('airline', 'Авиакомпания',
      '<option value="">Любая</option>' + airlines.map(([code, label]) => option(code, label, airline)).join('')) : '');
}

function renderResults() {
  if (state.view === 'fav') { renderFavorites(); return; }
  if (state.view === 'showcase') { $('results').hidden = true; return; }
  renderQuickFilters();
  // «Все» в подборке — та же выдача с фильтрами и сортировками, но из поездок подборки.
  const collection = state.view === 'collection' ? homeRow(state.collection) : null;
  const section = $('results'), q = collection ? { region: 'any' } : state.performed, status = collection ? 'done' : state.status;
  resultMenus.replaceChildren();
  resultMenus.hidden = Boolean(collection) || !mobileResults.matches || status !== 'done';
  section.hidden = status === 'idle';
  $('searchButton').disabled = state.status === 'loading';
  // Первый экран не загрузился сам — выдачи нет, остаётся форма.
  if (!q || status === 'idle') return;
  let body = '', title = 'Варианты', tools = '', mobileLength = '';
  const announce = (text) => { $('resultsStatus').textContent = text; };
  if (status === 'loading') {
    // Заготовки карточек: страница держит форму, пока грузятся цены.
    body = '<p class="caption" role="status">Ищем варианты поездки…</p>';
    announce('Ищем варианты поездки');
  } else if (status === 'error') {
    body = statusPanel('alert', 'Поиск не завершён', state.error) + `<div class="status-actions">${action('retry', 'Попробовать ещё раз')}</div>`;
    announce('Поиск не завершён. ' + state.error);
  } else if (status === 'offline') {
    body = statusPanel('offline', 'Нет связи', 'Не удалось связаться с сервером. Проверьте подключение.') + `<div class="status-actions">${action('retry', 'Повторить поиск')}</div>`;
    announce('Нет связи с сервером');
  } else {
    const holiday = collection?.key === 'holidays';
    const sort = holiday ? state.holidaySort : state.sort;
    const sorts = { ...(holiday ? { leave: 'Меньше дней отпуска' } : {}), ...SORTS };
    if (q.originCity === 'MOW' || state.byIata.get(q.origin)?.city_code === 'MOW') sorts.home = 'Раньше в Москве';
    const list = collection ? rowOffers(collection) : state.result.offers;
    const offers = list.filter(accepts).sort((a, b) => compareOffers(a, b, sort));
    const specific = Boolean(q.destination);
    const rows = visibleOffers(offers, specific || Boolean(collection));
    const filters = Object.entries(CHIPS).filter(([name]) =>
      (name !== 'russia' || q.region === 'any' && !specific) && (name !== 'cheap' || collection));
    const selected = name => name === 'direct' && !collection ? q.direct : state.filters[name];
    const extra = Object.values(state.flightOptions).filter(Boolean).length + Number(state.length !== null);
    const applied = filters.filter(([name]) => selected(name)).length + extra;
    const hiding = filters.some(([name]) => state.filters[name]) || extra > 0;
    state.shown = new Map(rows.map(offer => [offer.id, offer]));
    const count = specific || !rows.length || (collection && new Set(rows.map(o => o.city_code)).size < rows.length) ? countLabel(rows.length)
      : `${rows.length} ${plural(rows.length, 'город', 'города', 'городов')}`;
    title = collection ? `${collection.title} (${count})` : count;
    announce(offers.length ? `Найдено: ${count}` : 'Подходящих вариантов нет');
    const chips = filters.filter(([name]) => collection || (!mobileResults.matches && name === 'russia'))
      .map(([name, title]) => `<button type="button" class="chip" data-chip="${name}" aria-pressed="${Boolean(selected(name))}"><span>${title}</span></button>`).join('');
    const menu = (id, label, options, value) => `<select class="menu menu--plain" id="${id}" aria-label="${label}">${Object.entries(options).map(([name, title]) => `<option value="${name}" ${value === name ? 'selected' : ''}>${title}</option>`).join('')}</select>`;
    const sortMenu = menu('sort', 'Сортировка', sorts, sort);
    const lengthMenu = menu('length', 'Длительность поездки', LENGTHS, effectiveLength());
    tools = `<div class="sort-menus">${sortMenu}${lengthMenu}</div>`;
    if (mobileResults.matches) {
      if (!collection) resultMenus.innerHTML = sortMenu;
      mobileLength = `<label class="filter-field"><span>Длительность</span>${lengthMenu}</label>`;
      tools = collection ? `<div class="sort-menus">${sortMenu}</div>` : '';
    }
    tools += `<button type="button" class="chip more-filters" data-action="filters" aria-expanded="${document.body.classList.contains('filters-open')}" aria-controls="resultFilters">${icon('sliders')}Фильтры${applied ? '<span class="filter-count">' + applied + '</span>' : ''}</button>`;
    body = `
      <div class="result-filters" id="resultFilters" role="group" aria-label="Фильтры билетов">
        ${chips ? `<div class="filter-switches">${chips}</div>` : ''}
        <div class="filter-fields">${mobileLength}${flightOptionFields(list)}</div>
        ${q.friday || state.filters.noLeave ? '<p class="caption weekend-rule">Вылет в пятницу с 18:00 или в субботу. Дома в воскресенье или в понедельник до 09:00.</p>' : ''}
        <p class="ai-hint">Умный фильтр с ИИ <small>Скоро</small></p>
        <div class="filter-actions">
          <button type="button" data-chip="all" aria-label="Сбросить фильтры">Сбросить</button>
          <button type="button" class="filter-done" data-action="showMatches">${rows.length ? 'Показать ' + esc(count) : 'Закрыть фильтры'}</button>
        </div>
      </div>
      ${sort === 'flightRating' ? '<p class="caption">Оценка перелёта — цена и дорога, 0–100. Варианты без оценки идут в конце.</p>' : ''}
      ${sort === 'stay' || sort === 'value' ? '<p class="caption">Время на месте — от расчётного прилёта до обратного вылета, включая ночи.</p>' : ''}
      ${!collection && state.result.incomplete ? (state.result.warnings?.length ? state.result.warnings : ['Удалось проверить только часть вариантов.']).map(text => `<p class="caption">${esc(text)}</p>`).join('') : ''}`;
    if (!offers.length) {
      const hint = !collection && q.budget !== null
        ? '<div id="budgetHint" class="budget-hint" aria-live="polite"></div>' + action('unlimit', 'Снять лимит на эти даты') : '';
      if (collection || (hiding && state.result.offers.length)) {
        body += statusPanel('send', 'Пока без вариантов', 'Фильтры скрыли все найденные варианты.', hint)
          + `<div class="status-actions">${action('resetFilters', 'Сбросить фильтры', !hint)}</div>`;
      } else {
        const message = state.result.offers.length ? 'Попробуйте изменить длительность поездки.'
          : q.budget !== null ? 'Среди проверенных билетов нет подходящих в пределах бюджета.' : 'Среди проверенных городов предложений не найдено';
        body += statusPanel('send', 'Пока без вариантов', message, hint)
          + `<div class="status-actions">
            ${(state.result?.offers ?? []).some((offer) => facts(offer).dep > Date.now() && !FITS.any(facts(offer).days)) ? action('allLengths', 'Показать поездки любой длины') : ''}
            ${!hint && q.direct ? action('allowTransfers', 'Разрешить пересадки') : ''}
            ${!hint ? action('edit', 'Изменить даты и направление', false) : ''}
          </div>`;
      }
    } else {
      const pages = Math.ceil(rows.length / PAGE);
      state.page = Math.min(Math.max(1, state.page), pages);
      const page = rows.slice((state.page - 1) * PAGE, state.page * PAGE);
      const photos = portraitGroup();
      body += `<div class="${specific && !collection ? 'route-list' : 'grid'}">${page.map(offer => offerCard(offer, holiday, photos)).join('')}</div>${pager(pages)}`;
      if (!collection) body += '<p class="source">Цены из кеша Aviasales за одного взрослого туда и обратно. Время местное. Прилёт рассчитан по длительности рейса.</p>';
    }
    if (collection?.hint) body += `<p class="caption">${esc(collection.hint)}.</p>`;
  }
  const back = homeVariant === 'B' ? `<button type="button" class="chip" data-action="showcase">${icon('arrow-left')}Подборки</button>` : '';
  const links = `${back}<button type="button" class="chip chip--fav" data-action="favorites">${icon('heart')}Избранное <span id="favCount">${state.favs.size}</span></button>`;
  const focused = searchShortcuts.contains(document.activeElement) ? document.activeElement : null;
  section.innerHTML = `<div class="results-head"><h2>${esc(title)}</h2>${tools}${links}</div>${body}`;
  if (status === 'done') addCollections(section, [...state.shown.values()], q.budget, o => openDetail(o, collection?.key), state.fromNames);
  // На телефоне условия открываются под кнопкой. Переносим те же элементы вместе с обработчиками.
  if (!collection && mobileResults.matches) {
    if ($('resultFilters')) $('resultFilters').prepend(searchShortcuts);
    else searchShortcuts.remove();
  } else if (!flightTools.contains(searchShortcuts)) periods.before(searchShortcuts);
  if (focused && focused !== document.activeElement) focused.focus({ preventScroll: true });
  if ($('budgetHint')) updateBudgetHint();
}

function endpoint(date, estimated, zone, city, airport, code) {
  return `<div class="endpoint">
    <div class="endpoint-time"${date && estimated ? ' title="Расчётное время прилёта"' : ''}><b>${date ? esc(fmtTime(date, zone)) : '—'}</b><span class="caption">${date ? esc(fmtDay(date, zone, true)) : 'время не указано'}</span></div>
    <div class="endpoint-place"><b>${esc(city)}</b><span>${esc(airport)}, ${esc(code)}</span></div>
  </div>`;
}
function routeCard(offer, outbound) {
  const x = facts(offer), transfers = outbound ? offer.transfers : offer.return_transfers, minutes = outbound ? offer.duration_to : offer.duration_back;
  const from = outbound ? offer.origin_city : offer.city, to = outbound ? offer.city : offer.origin_city;
  return `<section class="card route">
    <div class="route-head"><h3>${icon(outbound ? 'takeoff' : 'landing')}${outbound ? 'Туда' : 'Обратно'}</h3>${minutes ? `<span class="caption">${esc(duration(minutes))} в пути</span>` : ''}</div>
    ${outbound
      ? endpoint(x.dep, false, offer.origin_timezone, from, offer.origin_name, offer.origin_airport) + endpoint(x.arr, true, offer.destination_timezone, to, offer.destination_name, offer.destination_airport)
      : endpoint(x.ret, false, offer.destination_timezone, from, offer.destination_name, offer.destination_airport) + endpoint(x.home, true, offer.origin_timezone, to, offer.origin_name, offer.origin_airport)}
    <p class="route-note">${transfers > 0 ? icon('swap') : ''}<span>${transfers == null ? 'Пересадки неизвестны' : transfers === 0 ? 'Без пересадок' : `Пересадок: ${esc(transfers)}. Где и сколько ждать, смотрите на Aviasales`}${outbound ? `, ${carrier(offer)}${offer.flight_number ? `, рейс ${esc(offer.flight_number)}` : ''}` : ''}</span></p>
  </section>`;
}
// Редакционные заметки о городах из приложения (backend/app/city_guides.json); только где они есть.
function guideBlock(code) {
  const guide = state.guides[code];
  if (!guide) return '';
  const list = (items) => `<ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`;
  return `<section class="card guide">
    <h3>О городе</h3>
    <p>${esc(guide.summary)}</p>
    <div class="tags">${guide.tags.filter((tag) => TAGS[tag]).map((tag) => `<span class="tag">${TAGS[tag]}</span>`).join('')}</div>
    <h4>Идеи прогулок</h4>${list(guide.places)}
    <h4>Районы</h4>${list(guide.areas)}
    <p class="caption">${esc(guide.days)}. Заметки редакции от ${esc(fmtDate(new Date(guide.editorial_updated + 'T00:00:00Z'), 'UTC'))}.</p>
  </section>`;
}
function hotelBlock(offer, hotel) {
  const guests = currentPassengers();
  const params = new URLSearchParams({
    service: 'stays', 'stay-city': offer.city_code, checkin: hotel.checkin, checkout: hotel.checkout
  });
  setPassengerParams(params, guests);
  return `<section class="card lodging">
    <h3>${icon('bed')}Где жить</h3>
    <p>${esc(offer.city)}, ${esc(hotel.dates)}, ${esc(nightsLabel(hotel.nights))}. ${esc(passengerLabel(guests))}.</p>
    <a class="btn-inline" href="/?${esc(params.toString())}">Найти жильё на эти даты</a>
  </section>`;
}
function openDetail(offer, tripRow = null) {
  state.backFrom = null;
  const x = facts(offer), past = x.dep <= Date.now(), link = past ? null : handoff(offer), hint = past ? null : longer(offer), hotel = lodging(offer, 'hotel');
  const alike = past ? [] : similar(offer, tripRow), nearby = past ? null : shifted(offer, tripRow);
  const holiday = state.home?.notes?.[offer.id];
  const holidayDetails = holiday && Number.isFinite(holidayLeave(offer)) && Number.isInteger(holiday.trip)
    ? leaveLine(holiday.leave, holiday.trip) : holidayLabel(offer);
  if (!past) rememberTrip(offer);
  state.detail = offer; state.alike = new Map(alike.map((other) => [other.id, other]));
  $('detailTitle').textContent = 'Билет';
  $('detailBody').innerHTML = `<div class="detail">
    <header class="detail-hero">${portrait(offer.city_code, offer.city, { action: favButton(offer), eager: true })}
      <div class="detail-head"><h2 id="detailCity">${esc(offer.city)}</h2>${offer.country && !cityOnly(offer.city_code) ? `<p class="caption">${esc(offer.country)}</p>` : ''}${offerRating(offer)}</div></header>
    ${past ? '<p class="caption">Даты прошли. Выполните новый поиск.</p>' : ''}
    <article class="pass">
      <div class="pass-main">
        <div class="codes"><span>${esc(offer.origin_airport)}</span><span class="flight">${icon('plane')}</span><span>${esc(offer.destination_airport)}</span></div>
        <div class="cities"><span>${esc(offer.origin_city)}</span><span>${esc(offer.city)}</span></div>
        <div class="legs">
          <span><small>Туда</small><b>${esc(fmtDay(x.dep, offer.origin_timezone, true))}</b><b>${esc(fmtTime(x.dep, offer.origin_timezone))}</b></span>
          <span><small>Обратно</small><b>${esc(fmtDay(x.ret, offer.destination_timezone, true))}</b><b>${esc(fmtTime(x.ret, offer.destination_timezone))}</b></span>
          <span><small>Длительность</small><b>${esc(stayLabel(offer))}</b></span>
        </div>
        ${tripTiming(offer)}
        ${holidayDetails && (holiday || (state.view === 'collection' && state.collection === 'holidays')) ? `<p class="caption trip-leave">${esc(holidayDetails)}</p>` : ''}
      </div>
      <div class="pass-stub">
        <p class="pass-price">${moneyHtml(offer.price_minor)}</p>
        <p class="caption">Билеты туда и обратно за одного взрослого.${groupSize(currentPassengers()) > 1 ? ' Цену на всех пассажиров покажет Aviasales.' : ''}</p>
        <details class="fare-explanation">
          <summary>О цене и времени</summary>
          <p class="caption">Цена получена из кеша Aviasales и может измениться к покупке. Время прилёта рассчитывается по длительности перелёта и показывается в местном времени аэропорта.</p>
          ${x.stay ? `<p class="caption">Время на месте включает ночи от прилёта до обратного вылета. Билеты стоят около ${esc(hourCost(x))} за час поездки.</p>` : ''}
        </details>
      </div>
    </article>
    <a class="btn-inline" href="/cabin-bags.html?airline=${encodeURIComponent(offer.airline || '')}" target="_blank" rel="noopener">Тарифы, багаж и ручная кладь</a>
    ${!past ? otherDates(offer) : ''}
    ${hotel ? hotelBlock(offer, hotel) : ''}
    ${hint ? `<section class="idea">
      <h3>Дольше — дешевле</h3>
      <p>Если вернуться ${esc(fmtDay(facts(hint.trip).ret, offer.destination_timezone, true))}, билеты будут на <b>${moneyHtml(hint.saving)} дешевле</b>, а на месте — на ${esc(daysLabel(hint.days))} больше.</p>
      <p class="caption">${hint.sameFlight ? 'Туда тот же рейс' : `Вылет в тот же день, в ${esc(fmtTime(facts(hint.trip).dep, offer.origin_timezone))}`}. Жильё и еда на лишние дни — отдельно.</p>
      <button type="button" class="btn-inline" data-longer>Посмотреть за ${moneyHtml(hint.trip.price_minor)}</button>
    </section>` : ''}
    ${nearby ? `<section class="idea">
      <h3>Дешевле в соседние дни</h3>
      <p>Вылет ${esc(fmtDay(facts(nearby.trip).dep, offer.origin_timezone, true))} — на ${esc(daysLabel(Math.abs(nearby.shift)))} ${nearby.shift < 0 ? 'раньше' : 'позже'} — и билеты на <b>${moneyHtml(nearby.saving)} дешевле</b>. Поездка той же длины.</p>
      <button type="button" class="btn-inline" data-shifted>Посмотреть за ${moneyHtml(nearby.trip.price_minor)}</button>
    </section>` : ''}
    ${guideBlock(offer.city_code)}
    ${routeCard(offer, true)}
    ${routeCard(offer, false)}
    ${alike.length ? `<section class="card alike">
      <h3>За эти же деньги</h3>
      ${alike.map((other) => `<button type="button" class="alike-row" data-similar="${esc(other.id)}">
        <span><b>${esc(other.city)}</b><span class="caption">${esc(fmtRange(facts(other).dep, facts(other).ret, other.origin_timezone, other.destination_timezone))}</span></span>
        <b class="alike-price">${moneyHtml(other.price_minor)}</b>
      </button>`).join('')}
    </section>` : ''}
    <p class="caption">Покупка и оплата на Aviasales. Ссылка откроется в новой вкладке.</p>
    <div class="detail-cta">
      ${!link && !past ? '<p class="caption">Не удалось сформировать безопасную ссылку.</p>' : ''}
      ${link ? `${adMark('aviasales')}<a class="btn-primary" href="${esc(link)}" target="_blank" rel="noopener" data-partner="aviasales" data-block="tickets">${ticketAction(currentPassengers())}</a>` : `<span class="btn-primary" aria-disabled="true">${ticketAction(currentPassengers())}</span>`}
    </div>
  </div>`;
  if (!past) {
    const score = document.createElement('div');
    score.className = 'trip-rating';
    $('detailBody').querySelector('.detail-hero').after(score);
    showTripRating(score, offer, contextOffers(tripRow).filter(accepts), state.view === 'results' ? state.performed?.budget : null);
  }
  $('detailBody').scrollTop = 0;
  if (!$('detail').open) $('detail').showModal();
  // У поездки свой адрес: «Назад» закрывает карточку, а ссылкой можно поделиться.
  // Поездка из подборки знает свой поиск (q с сервера): по этой ссылке её найдёт и откроет любой браузер.
  const params = new URLSearchParams(offer.q ?? searchAddress(state.performed ?? state.query));
  setPassengerParams(params, currentPassengers());
  params.set('city', offer.city_code);
  params.set('trip', offer.id);
  const href = '/?' + params;
  if (history.state?.trip) history.replaceState({ trip: offer.id, tripRow }, '', href); else history.pushState({ trip: offer.id, tripRow }, '', href);
  $('share').textContent = 'Поделиться';
  goal('view_city', { city: offer.city_code, from: offer.origin_city_code, page: 'trip' });
}
async function shareTrip() {
  const offer = state.detail;
  if (!offer) return;
  const url = new URL(tripPath(planFor(offer)), location.href).href, title = `${offer.city}, ${fmtMoney(offer.price_minor)} за одного взрослого туда и обратно`;
  goal('share', { city: offer.city_code });
  if (navigator.share) {
    try { await navigator.share({ title, text: title, url }); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); $('share').textContent = 'Ссылка скопирована'; } catch {
    $('portableLink')?.remove();
    $('detailBody').insertAdjacentHTML('afterbegin', `<a class="btn-inline" id="portableLink" href="${esc(url)}">Открыть ссылку на поездку</a>`);
    $('portableLink').focus();
  }
}
// Ссылка на поездку: когда её поиск загрузился, открыть эту поездку (если рейс ещё есть в ответе).
function openLinked(id) {
  const offer = state.result?.offers.find((other) => other.id === id);
  if (offer) openDetail(offer);
}

// --- главная-витрина (этап 3): подборки с сервера, /api/v1/home ---
const homeOffer = (id) => state.home?.offers.get(id);
const feedOffer = (key, id) => key === 'recent' ? state.recentOffers.get(id) : homeOffer(id);
const homeRow = (key) => state.home?.rows.find((row) => row.key === key) ?? null;
const rowOffers = (row) => row.items.map(homeOffer).filter(offer => offer && facts(offer).dep > Date.now()
  && (!offer.expires_at || Date.parse(offer.expires_at) > Date.now()));

const tripLabel = offer => `${offer.city}: ${fmtMoney(offer.price_minor)}, ${fmtRange(facts(offer).dep, facts(offer).ret, offer.origin_timezone, offer.destination_timezone)}`;
const openButton = (offer, row) => `<button type="button" class="tile-open" data-open="${esc(offer.id)}" data-row="${esc(row)}" aria-label="${row === 'hot' ? esc(offer.origin_city) + ' → ' : ''}${esc(tripLabel(offer))}"></button>`;

// Ближайшие вылеты показываем как посадочные талоны.
function passTile(offer, row, photos) {
  const x = facts(offer);
  const from = state.fromNames.get(offer.origin_city_code);
  const origin = state.home.origin ? `<span class="sr-only">${esc(offer.origin_city)}</span>`
    : `<span>${esc(from ? 'Из ' + from : offer.origin_city + ' →')}</span>`;
  return `<article class="tile tile--pass"><div class="pass">
    <div class="pass-main">
      <div class="pass-cover">
        ${photos(offer, { action: offerRating(offer, true), alternate: POPULAR.includes(offer.city_code) })}
        <h3 class="cities">${origin}<span>${esc(offer.city)}</span></h3>
      </div>
      <div class="pass-details">
        <div class="legs"><strong>${esc(fmtRange(x.dep, x.ret, offer.origin_timezone, offer.destination_timezone))}</strong>${esc(stayLabel(offer))}</div>
        <p class="pass-price"><small>от </small>${moneyHtml(offer.price_minor)}</p>
      </div>
    </div>
    <div class="pass-stub">
      ${flightMeta(offer)}
      <div class="codes"><span>${esc(offer.origin_city_code ?? offer.origin_airport)}</span><span class="flight">${icon('plane')}</span><span>${esc(offer.city_code)}</span></div>
    </div></div>${openButton(offer, row)}</article>`;
}
// Остальные подборки — марки: фото, город, цена, даты.
function stampTile(offer, row, note, photos) {
  const x = facts(offer);
  return `<article class="tile">
    ${photos(offer, { showName: true })}
    <div class="tile-body">
      <h3 class="tile-city sr-only">${esc(offer.city)}</h3>
      <b class="tile-price">от ${moneyHtml(offer.price_minor)}</b>
      <p class="tile-dates">${esc(fmtRange(x.dep, x.ret, offer.origin_timezone, offer.destination_timezone))}, ${esc(stayLabel(offer))}</p>
      ${flightMeta(offer)}
      ${note ? `<p class="tile-note">${note}</p>` : ''}
    </div>${openButton(offer, row)}</article>`;
}
function rowSection(key, title, hint, tiles, pass = false, mark = null, controls = '') {
  const label = pairLabel(key);
  const heading = key === 'recent' ? esc(title) :
    `<button type="button" class="row-all" data-row-all="${esc(key)}" title="Все варианты: ${esc(title)}">${esc(title)}</button>`;
  return `<section class="row" data-feed="${esc(key)}" aria-labelledby="row-${key}">
    <div class="row-head">${pass || !mark ? '' : `<span class="row-mark">${sticker(mark)}</span>`}<h2 id="row-${key}">${heading}</h2>${hint ? `<p class="row-hint">${esc(hint)}</p>` : ''}</div>
    ${controls}<div class="row-rail">
      <div id="strip-${key}" class="strip ${pass ? 'strip--pass' : key === 'recent' ? 'strip--recent' : 'strip--stamps'}">${tiles}</div>
      <button type="button" class="row-step" data-step="-1" aria-controls="strip-${key}" aria-label="Предыдущие варианты" hidden>${icon('arrow-left')}</button>
      <button type="button" class="row-step" data-step="1" aria-controls="strip-${key}" aria-label="Следующие варианты" hidden>${icon('arrow-right')}</button>
    </div>
    <div class="compare-prompt"${label ? '' : ' hidden'}>
      <span class="compare-count">${icon('heart')}Выбрано 2 поездки</span>
      <button type="button" class="btn-primary" data-compare-row="${esc(key)}" aria-haspopup="dialog" aria-controls="pairComparison"><span>${esc(label)}</span></button>
    </div>
  </section>`;
}
// «Недавно смотрели»: изменение цены — только если сегодня найден тот же самый вариант (тот же рейс и даты).
function recentPriceNote(item, latest) {
  const change = latest ? priceChange(item.price, latest.price_minor) : null;
  return !change ? `цена на ${esc(fmtDay(new Date(item.offer.received_at), localZone))}`
      : change.kind === 'down' ? `<span class="down">подешевело на ${moneyHtml(change.amount)}</span>`
      : change.kind === 'up' ? `подорожало на ${moneyHtml(change.amount)}` : 'цена та же';
}
function recentRow(photos = portraitGroup()) {
  const trips = state.recent.filter((item) => recommendable(item.offer.city_code) && facts(item.offer).dep > Date.now());
  state.recentOffers = new Map();
  if (!trips.length) return '';
  const tiles = trips.map((item) => {
    const now = state.recentPrices[item.offer.id];
    const offer = now ? { ...item.offer, price_minor: now.price_minor, received_at: now.received_at } : item.offer;
    state.recentOffers.set(offer.id, offer);
    const { dep, ret } = facts(offer);
    const dates = fmtRange(dep, ret, offer.origin_timezone, offer.destination_timezone);
    const route = [offer.origin_city || offer.origin_airport, offer.city].filter(Boolean).join(' → ');
    return `<button type="button" class="recent-flight" data-open="${esc(offer.id)}" data-row="recent">
      ${photos(offer)}
      <span><strong>${esc(route)}</strong><small>${esc(dates)}, ${esc(fmtTime(dep, offer.origin_timezone))}</small></span>
      <span><b>${moneyHtml(offer.price_minor)}</b><small>${recentPriceNote(item, now)}</small></span>
    </button>`;
  }).join('');
  return rowSection('recent', 'Недавно смотрели', '', tiles);
}
function showcaseRow(row, weekends, shown, photos) {
  const offers = rowOffers(row);
  if (row.key === 'holidays') offers.sort((a, b) => compareOffers(a, b, 'leave'));
  const ranked = row.key === 'holidays' ? offers : suggest('row.' + row.key, offers, o => o.city_code);
  const tiles = previewOffers(ranked, shown).map((offer) => {
    shown.add(offer.city_code);
    if (row.kind === 'pass') return passTile(offer, row.key, photos);
    const note = row.key === 'holidays' ? holidayLabel(offer) : '';
    return stampTile(offer, row.key, esc(note), photos);
  }).join('');
  const periods = weekends.map(period => {
    const date = period.hint || period.title;
    return `<button type="button" data-weekend="${esc(period.key)}" aria-pressed="${period.key === row.key}">${esc(date)}</button>`;
  }).join('');
  const controls = periods ? `<div class="weekend-periods" role="group" aria-label="Даты выходных">${periods}</div>` : '';
  return rowSection(row.key, periods ? 'На выходные' : row.title, periods ? '' : row.hint, tiles, row.kind === 'pass', rowSticker(row), controls);
}

function directionList(catalog = false) {
  const { origin, offers } = state.home;
  const cheapest = new Map();
  for (const offer of offers.values()) {
    if (facts(offer).dep <= Date.now()) continue;
    const previous = cheapest.get(offer.city_code);
    if (!previous || offer.price_minor < previous.price_minor) cheapest.set(offer.city_code, offer);
  }
  if (!cheapest.size) return '';
  const sorted = Array.from(cheapest.values()).sort((a, b) => a.price_minor - b.price_minor);
  const links = (catalog ? sorted : suggest('directions', sorted, o => o.city_code).slice(0, 6)).map(offer => {
    const params = new URLSearchParams({ from: origin.iata, to: offer.destination_airport, tc: offer.city_code, month: facts(offer).out.key.slice(0, 7), weekend: '0' });
    if (origin.all) params.set('fc', origin.code);
    setPassengerParams(params, state.query.passengers);
    return `<a class="direction-link" data-city="${esc(offer.city_code)}" href="/?${esc(params.toString())}">${portrait(offer.city_code, offer.city)}<span class="direction-info"><b>${esc(offer.city)}</b><span><small>от</small> ${moneyHtml(offer.price_minor)}</span></span></a>`;
  }).join('');
  if (catalog) return links;
  const toggle = sorted.length > 6 && $('directionCatalog') ? `<button type="button" class="directions-toggle" aria-label="Все направления (${sorted.length})" aria-haspopup="dialog" aria-controls="directionCatalog">Все ${sorted.length}</button>` : '';
  return `<section class="home-directions" aria-labelledby="direction-heading">
    <header class="direction-head"><h2 id="direction-heading">Направления из ${esc(origin.from || 'города ' + origin.name)}</h2>${toggle}</header>
    <div id="direction-links" class="direction-film">${links}</div></section>`;
}
function moreRows(rows) {
  if (!rows.length) return '';
  // По одному городу из разных подборок. Если подборка одна, берём ещё два её города.
  const groups = rows.map(rowOffers);
  const previews = new Map();
  for (const offers of groups) {
    const next = offers.find(offer => !previews.has(offer.city_code));
    if (next) previews.set(next.city_code, next.city);
    if (previews.size === 3) break;
  }
  if (previews.size < 3) for (const offer of groups.flat()) {
    previews.set(offer.city_code, offer.city);
    if (previews.size === 3) break;
  }
  const photos = Array.from(previews, ([code, name]) => portrait(code, name)).join('');
  return `<button type="button" class="more-rows" data-more-rows>
    <span class="more-photos" aria-hidden="true">${photos}</span>
    Ещё ${rows.length} ${plural(rows.length, 'подборку', 'подборки', 'подборок')}</button>`;
}
// У заголовка остаётся прямой переход к выдаче. На последнем экране он доступен и по правой стрелке.
function syncSteps(strip) {
  const rail = strip.parentElement;
  const prev = rail.querySelector('[data-step="-1"]'), next = rail.querySelector('[data-step="1"]');
  const end = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  const all = rail.closest('.row').querySelector('.row-all');
  const focused = document.activeElement;
  prev.hidden = strip.scrollLeft <= 1;
  next.hidden = end && !all;
  const label = end && all ? all.title : 'Следующие варианты';
  if (next.getAttribute('aria-label') !== label) {
    next.setAttribute('aria-label', label);
    next.title = label;
  }
  next.toggleAttribute('data-open-list', end && !!all);
  if (prev.hidden && focused === prev) next.focus({ preventScroll: true });
  if (next.hidden && focused === next) prev.focus({ preventScroll: true });
}
const railSize = new ResizeObserver(entries => {
  for (const { target: strip } of entries) {
    if (!strip.isConnected || !strip.offsetWidth) continue;
    const photo = strip.querySelector('.portrait');
    if (!photo) continue;
    const rail = strip.parentElement;
    const bounds = rail.getBoundingClientRect();
    const image = photo.getBoundingClientRect();
    rail.style.setProperty('--photo-middle', (image.top - bounds.top + image.height / 2) + 'px');
    const last = strip.lastElementChild.getBoundingClientRect();
    let inset = Math.max(0, bounds.right - last.right - strip.scrollLeft);
    if (strip.classList.contains('strip--stamps') && strip.children.length > 1) {
      // Если виден только край следующего фото, ставим стрелку на стыке карточек.
      const stride = strip.children[1].offsetLeft - strip.children[0].offsetLeft;
      const peek = bounds.width % stride;
      if (peek < 76 && bounds.width >= stride) inset = Math.max(inset, peek + (stride - photo.offsetWidth) / 2);
    }
    rail.style.setProperty('--rail-end', inset + 'px');
    syncSteps(strip);
  }
});
function observeRails() {
  railSize.disconnect();
  for (const strip of $('showcase').querySelectorAll('.row-rail .strip')) railSize.observe(strip);
}
function renderShowcase() {
  renderShowcaseRows();
  observeRails();
}
function renderShowcaseRows() {
  const section = $('showcaseRows'), tickets = $('departureRow');
  const mixed = !state.query.origin;
  for (const tile of $('startCities').children) {
    const city = startingCities.get(tile.dataset.startCity);
    tile.setAttribute('aria-pressed', String(city.iata === state.query.origin && (city.all ? city.code : null) === state.query.originCity));
  }
  section.setAttribute('aria-busy', String(state.homeStatus === 'loading' || state.homeStatus === 'partial'));
  if (!state.home) { tickets.replaceChildren(); tickets.renderedRow = null; }
  if (mixed && (state.homeStatus !== 'done' || !state.home)) {
    section.innerHTML = recentRow();
    $('resultsStatus').textContent = 'Выберите город вылета';
    return;
  }
  if (state.homeStatus === 'loading') {
    section.innerHTML = '<p class="caption" role="status">Подбираем билеты из вашего города…</p>' + recentRow();
    $('resultsStatus').textContent = 'Подбираем билеты';
    return;
  }
  if (state.homeStatus === 'error' || !state.home) {
    section.innerHTML = recentRow() + statusPanel('alert', 'Подборки не загрузились', 'Поиск в форме выше работает. Подборки можно загрузить ещё раз.')
      + `<div class="status-actions">${action('retryHome', 'Загрузить подборки')}</div>`;
    return;
  }
  const available = state.home.rows.filter(row => rowOffers(row).length >= 3);
  const weekends = available.filter(row => row.key.startsWith('weekend'));
  const weekend = weekends.find(row => row.key === state.weekendKey) ?? weekends[0];
  const first = [available.find(row => row.key === 'hot'), weekend, available.find(row => row.key.startsWith('budget'))].filter(Boolean);
  const ordered = [...first, ...available.filter(row => !first.includes(row) && !weekends.includes(row))];
  const visible = ordered.slice(0, state.allRows ? ordered.length : 4);
  const more = moreRows(ordered.slice(visible.length));
  const photos = portraitGroup();
  const shown = new Set(state.recent.map(item => item.offer.city_code));
  const hot = visible[0]?.key === 'hot' ? visible.shift() : null;
  const departures = hot ? showcaseRow(hot, [], shown, photos) : '';
  // Сохраняем фокус и горизонтальную прокрутку первого ряда, пока загружаются остальные.
  if (tickets.renderedRow !== hot || (!tickets.firstElementChild && departures)) {
    tickets.innerHTML = departures;
    tickets.renderedRow = hot;
  }
  const recent = recentRow(photos);
  // В небольших подборках заменить фото нечем. Учитываем их при выборе соседних рядов.
  for (const row of ordered.slice(0, 4)) {
    const offers = rowOffers(row);
    if (offers.length <= PREVIEW_SIZE) for (const offer of offers) shown.add(offer.city_code);
  }
  const rows = visible.map(row => {
    // При возврате к тем же датам нижние ряды не должны менять набор рейсов.
    if (row === weekend) state.weekendReservedCities = new Set(shown);
    return showcaseRow(row, row === weekend ? weekends : [], shown, photos);
  }).join('');
  const empty = !mixed && !departures && !rows ? statusPanel('send', 'Подборок пока нет', 'Для этого города вылета не нашлось поездок на ближайшие недели. Попробуйте поиск в форме выше.') : '';
  section.innerHTML = recent + rows + more + empty + (mixed || state.homeStatus === 'partial' ? '' : directionList());
  if (state.homeStatus === 'done' && !mixed) addCollections(section, [...state.home.offers.values()], null, o => openDetail(o), state.fromNames);
  $('resultsStatus').textContent = mixed && !departures ? 'Выберите город вылета' : 'Подборки загружены';
}
// До выбора города не делаем предположений о маршруте, ценах и местоположении.
const startingCities = new Map();
function originButton() {
  return [$('searchLine').querySelector('[data-field=origin]'), $('originPick'), $('searchSummary')]
    .find(el => el?.getClientRects().length);
}
function showOriginChoices() {
  $('startCities').innerHTML = POPULAR.map(code => startingCities.get(code)).filter(Boolean).map(city =>
    `<button class="start-city" type="button" data-start-city="${esc(city.code)}">
      <img src="/photos/s/${encodeURIComponent(city.code)}.webp" width="195" height="138" loading="lazy" decoding="async" alt=""><b>${esc(city.name)}</b></button>`).join('');
}
const homeWaiters = [];
function loadHomeThen(callback) { if (state.homeStatus === 'done') callback(); else homeWaiters.push(callback); }
let homeRequest;
function scrollToDepartures() {
  const row = $('row-hot')?.closest('section');
  if (!row || state.view !== 'showcase' || document.querySelector('dialog[open]')) return;
  const shared = new URLSearchParams(location.search).get('departures');
  if (shared && state.home?.origin?.code === shared && !scrollY) row.scrollIntoView({ block: 'center' });
  else if (document.activeElement?.matches('[data-start-city][aria-pressed=true]')) row.scrollIntoView({ block: 'nearest' });
}
async function requestRows(url, signal) {
  const response = await fetch(url, { signal });
  const data = response.ok ? await response.json() : null;
  if (!Array.isArray(data?.rows)) throw new Error('home');
  const rows = data.rows.map(row => {
    if (row.key === 'hot') return { ...row, title: 'Ближайшие вылеты', hint: '' };
    if (row.key.startsWith('weekend') && row.hint) return { ...row, hint: row.hint.split(',')[0] };
    if (row.key.startsWith('budget') && row.hint?.startsWith('От ')) return { ...row, hint: '' };
    return row;
  });
  return { ...data, rows, offers: new Map(Object.entries(data.offers).filter(([, offer]) => listedOffer(offer) && recommendable(offer.city_code))) };
}
async function loadHome() {
  const q = state.query, params = new URLSearchParams();
  if (q.origin) params.set('from', q.origin);
  if (q.originCity) params.set('fc', q.originCity);
  const key = params.toString();
  if (['loading', 'partial'].includes(state.homeStatus) && homeRequest?.key === key) return;
  if (homeRequest?.key !== key) {
    rowPicks.clear();
    state.weekendKey = null;
    state.allRows = false;
  }
  homeRequest?.controller.abort();
  const controller = new AbortController();
  homeRequest = { key, controller };
  state.home = null;
  state.homeStatus = 'loading';
  renderShowcase();
  // Обычно /home уже в кеше. При холодной загрузке не ждём расчёта всех подборок ради первой ленты.
  const early = key && setTimeout(async () => {
    try {
      const sample = await requestRows('/api/v1/departures?' + key, controller.signal);
      if (controller.signal.aborted || state.homeStatus !== 'loading' || !sample.rows.length) return;
      state.home = sample;
      state.homeStatus = 'partial';
      if (state.view === 'showcase') { renderShowcase(); scrollToDepartures(); }
    } catch { /* Основной запрос ещё выполняется. */ }
  }, 900);
  try {
    const data = await requestRows(key ? '/api/v1/home?' + key : '/api/v1/departures', controller.signal);
    if (controller.signal.aborted) return;
    if (state.homeStatus === 'partial') {
      data.rows = [...state.home.rows, ...data.rows.filter(row => row.key !== 'hot')];
      for (const [id, offer] of state.home.offers) data.offers.set(id, offer);
    }
    state.home = data;
    state.homeStatus = 'done';
  } catch {
    if (controller.signal.aborted) return;
    state.homeStatus = state.home ? 'done' : 'error';
  } finally { clearTimeout(early); }
  if (state.view === 'showcase') { renderShowcase(); scrollToDepartures(); }
  if (state.homeStatus === 'done') for (const callback of homeWaiters.splice(0)) callback();
  if (!state.home?.origin) return;
  const wanted = state.recent.filter((item) => item.offer.origin_city_code === state.home.origin.code).map((item) => item.offer.id);
  if (wanted.length) {
    fetch(`/api/v1/home/prices?${params}&ids=${wanted.join(',')}`, { signal: controller.signal }).then((response) => response.ok ? response.json() : null)
      .then(data => {
        if (controller.signal.aborted) return;
        state.recentPrices = data?.prices ?? {};
        if (state.view === 'showcase' && Object.keys(state.recentPrices).length) renderShowcase();
      }).catch(() => {});
  }
}
// Активная вкладка шапки: «Избранное» — когда показано избранное, иначе «Поиск».
function markNav(view) {
  for (const link of document.querySelectorAll('.top .nav a')) {
    const href = link.getAttribute('href'), active = view === 'fav' ? href === '/#fav' : href === '/';
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
}
const homeTitle = document.title;
function setView(view) {
  const fromFavorites = state.view === 'fav';
  if ($('favoritePicker').open) $('favoritePicker').close();
  state.view = view;
  document.body.classList.toggle('flight-results', view === 'results');
  if (view === 'results' && state.performed) renderPeriods(state.performed);
  else {
    document.body.classList.remove('filters-open');
    periods.hidden = true;
    resultMenus.hidden = true;
    resultMenus.replaceChildren();
  }
  document.body.classList.toggle('has-hero', view !== 'fav');
  document.body.classList.toggle('favorites-page', view === 'fav');
  document.querySelector('.skip').textContent = view === 'fav' ? 'К избранному' : 'К поиску';
  if (view !== 'fav') {
    document.title = homeTitle;
    if (fromFavorites) { removedFavorite = null; fitHero(); }
  }
  markNav(view);
  $('showcase').hidden = view !== 'showcase';
  if (view !== 'results' && !flightTools.contains(searchShortcuts)) periods.before(searchShortcuts);
  searchShortcuts.hidden = view !== 'showcase' && view !== 'results';
  if (view === 'showcase') $('results').hidden = true;
}
function setHomeOrigin(origin) {
  Object.assign(state.query, { origin: origin.iata, originCity: origin.all ? origin.code : null });
  state.labels.origin = `${origin.name}, ${origin.all ? 'все аэропорты' : origin.iata}`;
  originHint = origin;
  if (origin.from) state.fromNames.set(origin.code, origin.from);
}
let ideasRequest;
function showShowcase() {
  setView('showcase');
  ideasRequest ??= import('./home-ideas.js')
    .then(({ showIdeas }) => showIdeas(state.query, suggest))
    .catch(error => {
      ideasRequest = null;
      console.warn('Подборки для поездки недоступны', error);
    });
  renderQuickFilters();
  collapseForm(true);
  const origin = state.home?.origin;
  const same = origin ? origin.iata === state.query.origin && (origin.all ? origin.code : null) === state.query.originCity : !state.query.origin;
  if (state.homeStatus === 'done' && same) renderShowcase();
  else loadHome();
}
function showCollection(key, push = true) {
  if (!homeRow(key)) return;
  Object.assign(state, { collection: key, page: 1 });
  if (push && key === 'holidays') state.holidaySort = 'leave';
  if (push) history.pushState({ row: key }, '', `${location.pathname}${location.search}#row=${key}`);
  setView('collection');
  renderResults();
  $('results').scrollIntoView({ block: 'start' });
}
// Последние открытые поездки: целиком (без лишних полей), с ценой на момент просмотра.
function rememberTrip(offer) {
  const { trip_rating: _rating, outbound_segments: _out, inbound_segments: _in, ...saved } = offer;
  state.recent = [{ offer: saved, price: offer.price_minor, at: Date.now() }, ...state.recent.filter((item) => item.offer.id !== offer.id)].slice(0, 8);
  try { localStorage.setItem('aviator.recent', JSON.stringify(state.recent)); } catch { /* частный режим */ }
}
// «Назад» и «Вперёд» между подборками, «Все» и выдачей.
function syncView() {
  const row = /^#row=([a-z0-9]+)$/.exec(location.hash)?.[1];
  if (row && homeRow(row)) { if (state.view !== 'collection' || state.collection !== row) showCollection(row, false); return; }
  if (favoritesHash()) { showFavorites(); return; }
  if ((homeVariant === 'B' || !state.query.origin) && (!location.search || new URLSearchParams(location.search).has('departures'))) { if (state.view !== 'showcase') showShowcase(); return; }
  if (state.view === 'fav' && !location.search && !state.performed) { search({ scroll: false, auto: true }); return; }
  if ((location.search || state.view === 'fav') && state.view !== 'results' && state.performed) { setView('results'); renderResults(); }
}

// --- форма ---
let originReady = false;
let originHint;
function renderQuickFilters() {
  const query = state.view === 'results' && state.performed ? state.performed : state.query;
  for (const button of searchShortcuts.children) {
    const name = button.dataset.quick;
    button.hidden = (name === 'noLeave' && state.view === 'results' && Boolean(query.friday))
      || (name === 'russia' && (!mobileResults.matches || state.view !== 'results' || query.region !== 'any' || Boolean(query.destination)));
    button.setAttribute('aria-pressed', String(name === 'direct' ? query.direct : state.filters[name]));
  }
}
function renderPeriods(q) {
  const today = zoned(new Date(), originZone()).key;
  const dates = weekendDates(today, q.month, q.friday);
  const month = q.exact ? q.departure.slice(0, 7) : q.friday?.slice(0, 7) ?? q.month;
  const label = formatter('UTC', { month: 'long' }).format(new Date(month + '-01'));
  const options = q.exact ? [[q.departure, shortRange(q.departure, q.returning)]]
    : dates.map(day => [day, shortRange(day, addDays(day, 2))]);
  const key = q.exact ? q.departure : q.friday || month;
  options.push([month, 'Весь ' + label]);
  periods.hidden = false;
  periods.innerHTML = options.map(([value, name]) =>
    `<button type="button" class="chip" data-period="${esc(value)}" aria-pressed="${value === key}">${esc(name)}</button>`).join('');
}
function changePeriod(value) {
  const friday = value.length === 10 ? value : null;
  if (state.view === 'results' && state.performed) {
    Object.assign(state.query, state.performed);
    state.labels = { ...state.performedLabels };
  }
  Object.assign(state.query, { month: value.slice(0, 7), exact: false, friday });
  state.filters.noLeave = false;
  renderForm();
  search({ scroll: false });
  periods.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
}
periods.addEventListener('click', event => {
  const period = event.target.closest('[data-period]');
  if (period && period.getAttribute('aria-pressed') !== 'true') changePeriod(period.dataset.period);
});
function renderForm() {
  const q = state.query, zone = originZone(), list = months(zone), today = zoned(new Date(), zone).key;
  if (!q.exact && !list.includes(q.month)) q.month = list[0];
  const originLabel = $('originLabel');
  originLabel.textContent = state.labels.origin || 'Выберите город';
  const knownCity = originHint?.iata === q.origin ? originHint.code : q.originCity;
  const originCity = state.byIata.get(q.origin)?.city_code ?? knownCity ?? q.origin ?? '';
  if (originReady && originLabel.dataset.city !== originCity) originLabel.dataset.city = originCity;
  const originName = state.byIata.get(q.origin)?.city ?? state.labels.origin.split(', ')[0];
  $('destinationLabel').textContent = state.labels.destination ?? DESTINATION_SCOPES[q.region].label;
  $('searchAction').textContent = q.destination ? 'Найти билеты' : 'Показать направления';
  document.querySelector(`input[name="dateMode"][value="${q.exact ? 'exact' : 'month'}"]`).checked = true;
  $('monthFields').hidden = q.exact;
  $('exactFields').hidden = !q.exact;
  $('month').innerHTML = list.map((month) => `<option value="${month}">${esc(monthLabel(month))}</option>`).join('');
  $('month').value = q.month;
  $('weekendOnly').checked = Boolean(q.friday || state.filters.noLeave);
  if (q.exact) {
    const last = addDays(list[5].slice(0, 7) + '-01', 31).slice(0, 7) + '-01';
    $('departureDate').min = today; $('departureDate').max = addDays(last, -1); $('departureDate').value = q.departure;
    $('returnDate').min = addDays(q.departure, 1); $('returnDate').max = addDays(q.departure, 60); $('returnDate').value = q.returning;
  }
  const passengerText = passengerLabel(q.passengers);
  $('passengerValue').textContent = $('linePassengers').textContent = passengerText;
  $('linePassengers').parentElement.title = passengerText;
  const family = groupSize(q.passengers) > 1;
  $('budgetUnit').hidden = !family;
  const budgetText = q.budget === null ? 'Без лимита' : fmtMoney(q.budget * 100);
  if (!budgetForm) {
    budgetInput.value = q.budget ?? budgetInput.min;
    $('budgetValue').textContent = budgetText;
    budgetInput.setAttribute('aria-valuetext', budgetText);
    $('directOnly').checked = q.direct;
  }
  renderQuickFilters();
  const line = summary(q);
  $('summaryCode').textContent = line.code;
  $('summaryRoute').textContent = line.route;
  $('summaryDetails').textContent = line.dates + (q.budget === null ? '' : ', до ' + budgetText + (family ? ' на взрослого' : ''));
  $('summaryPassengers').textContent = passengerText + ', туда и обратно';
  $('lineCode').textContent = q.originCity ?? q.origin;
  $('lineOrigin').textContent = (q.originCity ? originName : state.labels.origin) || 'Выберите город';
  $('searchLine').classList.toggle('needs-origin', !q.origin);
  $('lineTo').textContent = q.destinationCity ? state.byIata.get(q.destination)?.city || line.route : line.route;
  $('whenCaption').textContent = q.exact ? 'Туда' : 'Когда';
  $('lineWhen').textContent = q.exact ? shortDay(q.departure) : line.dates;
  $('lineWhen').closest('button').setAttribute('aria-label', 'Изменить даты, ' + line.dates);
  $('returnValue').textContent = q.exact ? shortDay(q.returning) : '';
  $('returnValue').parentElement.hidden = !q.exact;
  $('lineBudget').textContent = q.budget === null ? 'Бюджет' : `До ${budgetText}${family ? ' на взрослого' : ''}`;
}
function setExact(enabled) {
  const q = state.query;
  q.exact = enabled;
  if (!enabled) return;
  const today = zoned(new Date(), originZone()).key;
  if (q.departure && q.returning && q.departure >= today) return;
  const tomorrow = addDays(today, 1);
  q.departure = q.month === today.slice(0, 7)
    ? (tomorrow.startsWith(q.month) ? tomorrow : today)
    : q.month + '-01';
  q.returning = addDays(q.departure, 2);
}
function setDeparture(key) {
  const q = state.query;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
  q.departure = key;
  const lower = addDays(key, 1), upper = addDays(key, 60);
  q.returning = !q.returning || q.returning < lower ? lower : q.returning > upper ? upper : q.returning;
}
function summary(q, labels = state.labels) {
  const day = (key) => fmtDay(new Date(key + 'T00:00:00Z'), 'UTC');
  const dates = q.exact ? `${day(q.departure)} – ${day(q.returning)}`
    : q.friday ? shortRange(q.friday, addDays(q.friday, 2)) : monthLabel(q.month);
  // Свёрнутая форма: код города вылета, куда и когда — как на талоне.
  const details = [dates];
  if (groupSize(q.passengers) > 1) details.push(passengerLabel(q.passengers));
  if (q.budget !== null) details.push('до ' + fmtMoney(q.budget * 100) + (groupSize(q.passengers) > 1 ? ' на взрослого' : ''));
  return { code: q.originCity ?? q.origin, route: labels.destination ?? DESTINATION_SCOPES[q.region].label, dates, details: details.join(', ') };
}
// После поиска на телефоне поля остаются доступны. Подтверждение в поле сразу обновляет выдачу.
function collapseForm(collapsed) {
  $('search').classList.toggle('search--collapsed', collapsed);
  $('searchSummary').setAttribute('aria-expanded', String(!collapsed));
}
const compactSearch = () => state.view === 'results' && state.performed &&
  $('search').classList.contains('search--collapsed') && mobileResults.matches;

// --- поиск ---
// Адрес страницы и запрос поиска используют одни параметры (/api/v1/search/web).
function toParams(q) {
  const params = new URLSearchParams({ from: q.origin });
  if (q.budget !== null) params.set('budget', q.budget);
  if (q.originCity) params.set('fc', q.originCity);
  if (q.destination) params.set('to', q.destination);
  if (q.destinationCity) params.set('tc', q.destinationCity);
  if (q.region !== 'any') params.set('region', q.region);
  if (q.exact) {
    params.set('dep', q.departure); params.set('ret', q.returning);
  } else {
    params.set('month', q.month);
    // Для «любых выходных» проверяем весь месяц по местному прилёту, как быстрый фильтр.
    params.set('weekend', '0');
    if (q.friday) params.set('friday', q.friday);
  }
  if (q.direct) params.set('direct', '1');
  return params;
}
function searchAddress(q) {
  const params = toParams(q);
  setPassengerParams(params, q.passengers);
  for (const name of Object.keys(CHIPS)) {
    if (name !== 'direct' && state.filters[name]) params.append('filter', name);
  }
  setFlightOptions(params, state.flightOptions);
  if (state.length !== null) params.set('length', state.length);
  if (state.sort !== 'price') params.set('sort', state.sort);
  return '?' + params;
}
function updateFilterAddress() {
  if (state.view === 'results' && state.performed) history.replaceState(history.state, '', searchAddress(state.performed));
}
let searchAfterOrigin = false;
async function search({ scroll = true, auto = false } = {}) {
  if (!state.query.origin) {
    if (auto) { showShowcase(); return; }
    const trigger = originButton();
    if (trigger && !$('picker').open) {
      openPicker('origin', trigger);
      searchAfterOrigin = true;
    }
    return;
  }
  request?.abort();
  request = new AbortController();
  budgetPool = null;
  const q = { ...state.query }, signal = request.signal, fromShowcase = state.view === 'showcase' || state.view === 'collection';
  if (q.destination || q.region !== 'any') state.filters.russia = false;
  if (state.filters.cheap) {
    q.budget = state.query.budget = Math.min(q.budget ?? 20000, 20000);
    state.filters.cheap = false;
    renderForm();
  }
  Object.assign(state, { performed: q, performedLabels: { ...state.labels }, status: 'loading', page: 1 });
  if (!auto) {
    history[fromShowcase ? 'pushState' : 'replaceState'](null, '', searchAddress(q));
    goal('search', { from: q.originCity ?? q.origin, region: q.region });
  }
  setView('results');
  collapseForm(true);
  const quickFocus = searchShortcuts.contains(document.activeElement) ? document.activeElement : null;
  renderResults();
  if (scroll) window.scrollTo({ top: 0 });
  try {
    // GET с параметрами страницы: повторные запросы (прежде всего первый экран) отвечает CDN, не трогая поиск.
    const response = await fetch('/api/v1/search/web?' + toParams(q), { signal });
    const data = await response.json().catch(() => null);
    if (signal.aborted) return;
    if (!response.ok || !Array.isArray(data?.offers)) {
      Object.assign(state, { status: auto ? 'idle' : 'error', error: data?.error?.message || 'Сервер вернул неожиданный ответ. Попробуйте позже.' });
    } else {
      Object.assign(state, { status: 'done', result: { ...data, offers: data.offers.filter(o => listedOffer(o) && (q.destination || recommendable(o.city_code))) } });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    state.status = auto ? 'idle' : 'offline';
  }
  // Если не загрузился первый экран, остаётся форма — значит, она должна быть раскрыта.
  if (state.status === 'idle') collapseForm(false);
  renderResults();
  if (quickFocus?.isConnected && document.activeElement === document.body) quickFocus.focus({ preventScroll: true });
}

// --- аэропорты ---
let airportRequest;
function loadAirports() {
  if (!airportRequest) airportRequest = fetchAirports().catch(error => { airportRequest = null; throw error; });
  return airportRequest;
}
async function fetchAirports() {
  const response = await fetch('/api/v1/airports');
  if (!response.ok) throw new Error('airports');
  // Поиск принимает только трёхбуквенные латинские коды; в справочнике есть и местные кириллические.
  state.airports = (await response.json()).filter((airport) => listed(airport.iata) && listed(airport.city_code) && airport.timezone && /^[A-Z]{3}$/.test(airport.iata) && /^[A-Z]{3}$/.test(airport.city_code));
  state.cities = new Map();
  for (const airport of state.airports) {
    state.byIata.set(airport.iata, airport);
    if (!state.cities.has(airport.city_code)) state.cities.set(airport.city_code, { id: airport.city_code, name: airport.city, country: cityOnly(airport.city_code) ? null : airport.country, airports: [] });
    state.cities.get(airport.city_code).airports.push(airport);
  }
}
function airportLabel(iata, cityCode) {
  const airport = state.byIata.get(iata);
  if (!airport) return cityCode ?? iata;
  return cityCode ? `${airport.city}, все аэропорты` : `${airport.city}, ${airport.iata}`;
}
const matchesText = (text, term) => text.toLocaleLowerCase('ru').replaceAll('ё', 'е').includes(term);
function renderScopeCoverage() {
  $('pickerScopeCities').innerHTML = Object.entries(DESTINATION_SCOPES)
    .filter(([key, scope]) => scope.cities.length && (!COUNTRIES_ON_INPUT[key] || key === state.query.region))
    .map(([, { label, cities }]) => `<div><dt>${esc(label)}</dt><dd>${esc(cities.map(code => state.cities?.get(code)?.name ?? code).join(', '))}</dd></div>`)
    .join('');
}
function renderPicker() {
  const list = $('pickerList');
  const term = $('pickerInput').value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const origin = state.pickerTarget === 'origin';
  if (!origin) {
    for (const option of $('pickerRegions').querySelectorAll('[data-region]')) {
      const { region } = option.dataset;
      if (!state.query.destination && region === state.query.region) option.setAttribute('aria-current', 'true');
      else option.removeAttribute('aria-current');
      const aliases = COUNTRIES_ON_INPUT[region];
      if (aliases) {
        const name = term.replace(/^тай(?=л|$)/, 'таи');
        option.hidden = !name || !aliases.some(alias => alias.startsWith(name));
      } else {
        option.hidden = !matchesText(DESTINATION_SCOPES[region].label, term) && !matchesText(SCOPE_TERMS[region] ?? '', term);
      }
    }
  }
  const matchedScope = !origin && Boolean($('pickerRegions').querySelector('[data-region]:not([hidden])'));
  $('pickerScopeHeading').hidden = !term || !matchedScope;
  $('pickerRegions').hidden = !matchedScope;
  $('pickerRegions').classList.toggle('scope-matches', Boolean(term));
  $('pickerCoverage').hidden = origin || Boolean(term);
  if (!state.cities) {
    list.innerHTML = airportRequest ? '<p class="picker-note">Загружаем аэропорты…</p>'
      : '<p class="picker-note">Не удалось загрузить аэропорты.</p><button class="btn-inline" type="button" data-retry-airports>Повторить</button>';
    return;
  }
  const current = origin ? state.query.origin : state.query.destination;
  const allAirports = origin ? state.query.originCity : state.query.destinationCity;
  const currentCity = allAirports ?? state.byIata.get(current)?.city_code;
  const fromCity = state.query.originCity ?? state.byIata.get(state.query.origin)?.city_code;
  let cities = [...state.cities.values()].filter(city => origin || city.id !== fromCity);
  const cityMatch = city => matchesText(city.name, term) || matchesText(city.id, term);
  const airportMatch = a => matchesText(a.name, term) || matchesText(a.iata, term);
  if (term) {
    const rank = c => c.id.toLowerCase() === term || c.airports.some(a => a.iata.toLowerCase() === term) ? 0
      : c.name.toLowerCase().startsWith(term) ? 1 : 2;
    cities = cities.filter(c => cityMatch(c) || c.airports.some(airportMatch))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ru')).slice(0, 40);
  } else {
    const scope = DESTINATION_SCOPES[origin ? 'any' : state.query.region];
    if (scope.countries.length) cities = cities.filter(city => scope.countries.includes(city.airports[0].country_code));
    cities = cities.filter(c => recommendable(c.id) || c.id === currentCity);
    const eligible = new Map(cities.map(city => [city.id, city]));
    const order = [...new Set([currentCity, ...(scope.cities.length ? scope.cities : POPULAR)])];
    const popular = order.map(id => eligible.get(id)).filter(Boolean);
    cities = popular.length ? popular : cities.sort((a,b) => a.name.localeCompare(b.name, 'ru')).slice(0, 40);
  }
  const row = (title, subtitle, code, iata, group, selected) => `<button class="airport-option" type="button" data-iata="${esc(iata)}"${group ? ` data-city="${esc(group)}"` : ''}${selected ? ' aria-current="true"' : ''}>
    <span><b>${esc(title)}</b>${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</span><span class="airport-code">${esc(code)}</span></button>`;
  const groups = cities.map(c => {
    const [first] = c.airports;
    const individual = (airport, context) => row(airport.name, context, airport.iata, airport.iata, null, !allAirports && current === airport.iata);
    if (term && !cityMatch(c)) return c.airports.filter(airportMatch).map(a => individual(a, c.name)).join('');
    if (c.airports.length === 1) return row(c.name, first.name === c.name ? (c.country ?? 'Аэропорт') : first.name, first.iata, first.iata, null, currentCity === c.id);
    const group = row(c.name, 'Все аэропорты города', c.id, first.iata, c.id, allAirports === c.id);
    const expanded = term ? cities.length === 1 || [c.name, c.id].some(name => name.toLocaleLowerCase('ru') === term) : currentCity === c.id;
    return group + `<details class="airport-group"${expanded ? ' open' : ''}><summary>
      <span class="airport-expand">Показать аэропорты (${c.airports.length})</span><span class="airport-collapse">Скрыть аэропорты</span><span class="sr-only">, ${esc(c.name)}</span></summary>
      <div class="airport-members">${c.airports.map(a => individual(a, '')).join('')}</div></details>`;
  });
  const heading = matchedScope ? '<p class="picker-section">Города и аэропорты</p>' : '';
  list.innerHTML = groups.length ? heading + groups.join('')
    : matchedScope ? '' : '<p class="picker-note">Ничего не найдено. Введите другое название или трёхбуквенный код.</p>';
}
async function loadPickerCities() {
  if (state.cities) { renderPicker(); return; }
  const request = loadAirports();
  renderPicker();
  try { await request; } catch { /* renderPicker offers a retry while keeping region choices available. */ }
  if ($('picker').open) { renderScopeCoverage(); renderPicker(); }
}
const pickerDesktop = matchMedia('(min-width: 900px), (horizontal-viewport-segments: 2)');
let pickerTrigger;
function positionPicker() {
  const picker = $('picker');
  if (!picker.open || !pickerDesktop.matches || !pickerTrigger) return;
  // После смены ширины та же форма может показывать другой вариант кнопки.
  if (!pickerTrigger.getClientRects().length) {
    const alternate = [...document.querySelectorAll(`[data-field="${state.pickerTarget}"], #${state.pickerTarget}Pick, #searchSummary`)]
      .find(button => button.getClientRects().length);
    if (!alternate) return;
    if (pickerTrigger.id !== 'searchSummary') pickerTrigger.removeAttribute('aria-expanded');
    pickerTrigger = alternate;
    if (pickerTrigger.id !== 'searchSummary') pickerTrigger.setAttribute('aria-expanded', 'true');
  }
  const rect = pickerTrigger.getBoundingClientRect();
  if (rect.bottom <= 0 || rect.top >= innerHeight) { picker.close(); return; }
  const gap = 6, edge = 8;
  const below = innerHeight - rect.bottom - gap - edge, above = rect.top - gap - edge;
  const flip = below < 280 && above > below;
  const styles = getComputedStyle(picker);
  const secondPane = Number.parseFloat(styles.getPropertyValue('--picker-second-pane'));
  const inFirstPane = rect.left + rect.width / 2 < secondPane;
  const paneLeft = Number.isFinite(secondPane) && !inFirstPane ? secondPane : 0;
  const paneRight = inFirstPane ? Number.parseFloat(styles.getPropertyValue('--picker-first-pane-end')) : document.documentElement.clientWidth;
  picker.style.setProperty('--picker-available-width', `${paneRight - paneLeft - edge * 2}px`);
  const left = Math.max(paneLeft + edge, Math.min(rect.left, paneRight - picker.offsetWidth - edge));
  picker.style.setProperty('--picker-left', `${left}px`);
  picker.style.setProperty('--picker-top', flip ? 'auto' : `${Math.max(edge, rect.bottom + gap)}px`);
  picker.style.setProperty('--picker-bottom', flip ? `${Math.max(edge, innerHeight - rect.top + gap)}px` : 'auto');
  picker.style.setProperty('--picker-space', `${Math.min(innerHeight - edge * 2, flip ? above : below)}px`);
}
addEventListener('resize', positionPicker);
addEventListener('scroll', positionPicker, { passive: true });
function openPicker(target, trigger) {
  state.pickerTarget = target;
  const picker = $('picker'), input = $('pickerInput'), destination = target === 'destination';
  pickerTrigger = trigger;
  trigger.setAttribute('aria-expanded', 'true');
  $('pickerTitle').textContent = destination ? 'Куда' : 'Откуда';
  const placeholder = destination ? 'Страна, город или аэропорт' : 'Город, аэропорт или код';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  input.value = '';
  if (destination) {
    $('pickerRegions').innerHTML = Object.entries(DESTINATION_SCOPES).map(([key, { label }]) =>
      `<button type="button" class="region-option" data-region="${key}">${esc(label)}</button>`
    ).join('');
    $('pickerCoverage').open = false;
    renderScopeCoverage();
  }
  const focusSearch = matchMedia('(hover: hover) and (pointer: fine)').matches;
  input.toggleAttribute('autofocus', focusSearch);
  $('pickerTitle').toggleAttribute('autofocus', !focusSearch);
  trigger.focus({ preventScroll: true });
  picker.showModal();
  positionPicker();
  picker.querySelector('.sheet-body').scrollTop = 0;
  loadPickerCities();
}
function clearSharedOrigin() {
  const url = new URL(location.href);
  if (!url.searchParams.has('departures')) return;
  url.searchParams.delete('departures');
  history.replaceState(history.state, '', url);
}
function choose(iata, cityCode) {
  const q = state.query;
  const originChanged = state.pickerTarget === 'origin' && (q.origin !== iata || q.originCity !== cityCode);
  if (state.pickerTarget === 'origin') {
    if (originChanged) clearSharedOrigin();
    q.origin = iata; q.originCity = cityCode; state.labels.origin = airportLabel(iata, cityCode);
    const airport = state.byIata.get(iata);
    if (airport && state.byIata.get(q.destination)?.city_code === airport.city_code) {
      q.destination = q.destinationCity = state.labels.destination = null;
    }
    // Выбор запоминается: в следующий раз и на страницах городов цены будут из этого города.
    if (airport) saveOrigin({ code: airport.city_code, iata, all: Boolean(cityCode), name: airport.city, from: state.fromNames.get(airport.city_code) ?? null }, true);
  } else {
    const { countries } = DESTINATION_SCOPES[q.region];
    if (countries.length && !countries.includes(state.byIata.get(iata).country_code)) q.region = 'any';
    q.destination = iata; q.destinationCity = cityCode; state.labels.destination = airportLabel(iata, cityCode);
  }
  $('picker').close();
  renderForm();
  if (searchAfterOrigin && state.pickerTarget === 'origin') {
    searchAfterOrigin = false;
    search({ scroll: false });
  } else if (state.pickerTarget === 'destination' && compactSearch()) search({ scroll: false });
  else if (originChanged) {
    if (state.view === 'showcase') showShowcase();
    else if ((state.view === 'results' && state.performed) || state.view === 'collection') search({ scroll: false });
  }
}
function showFavorites(focusTitle = true) {
  const detailed = location.hash === '#fav/compare';
  const switching = state.view === 'fav';
  if (switching && detailed === state.favoriteDetails) return;
  state.favoriteDetails = detailed;
  setView('fav');
  renderFavorites();
  if (switching) {
    $('results').querySelector('.favorite-switch [aria-current]')?.focus({ preventScroll: true });
    return;
  }
  window.scrollTo({ top: 0 });
  if (focusTitle) $('favoriteTitle').focus({ preventScroll: true });
}

// --- события ---
$('originPick').addEventListener('click', event => openPicker('origin', event.currentTarget));
$('destinationPick').addEventListener('click', event => openPicker('destination', event.currentTarget));
for (const trigger of document.querySelectorAll('#originPick, #destinationPick, [data-field="origin"], [data-field="destination"]')) {
  const preload = () => loadAirports().catch(() => {});
  trigger.addEventListener('pointerenter', preload, { once:true });
  trigger.addEventListener('focus', preload, { once:true });
}
$('pickerInput').addEventListener('input', () => {
  $('picker').querySelector('.sheet-body').scrollTop = 0;
  renderPicker();
});
$('picker').addEventListener('close', () => {
  if ($('picker').open || !pickerTrigger) return;
  searchAfterOrigin = false;
  if (pickerTrigger.id !== 'searchSummary') pickerTrigger.removeAttribute('aria-expanded');
  const target = pickerTrigger.getClientRects().length ? pickerTrigger : $('searchSummary');
  target.focus({ preventScroll: true });
  pickerTrigger = null;
});
$('picker').addEventListener('keydown', event => {
  if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    $('picker').close();
    return;
  }
  const input = $('pickerInput');
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) && !(event.key === 'Enter' && event.target === input && input.value.trim())) return;
  // WebKit возвращает прямоугольники и для кнопок внутри закрытого details.
  const options = [...$('picker').querySelectorAll('.sheet-body button, .sheet-body summary')]
    .filter(el => el.getClientRects().length && (el.tagName === 'SUMMARY' || !el.closest('details:not([open])')));
  if (!options.length) return;
  event.preventDefault();
  if (event.key === 'Enter') { options[0].click(); return; }
  const index = options.indexOf(event.target);
  const next = event.key === 'ArrowDown' ? options[Math.min(index + 1, options.length - 1)] : options[index - 1] ?? input;
  next.focus();
});
$('pickerList').addEventListener('click', (event) => {
  if (event.target.closest('[data-retry-airports]')) { loadPickerCities(); return; }
  const row = event.target.closest('[data-iata]');
  if (row) choose(row.dataset.iata, row.dataset.city ?? null);
});
$('pickerRegions').addEventListener('click', (event) => {
  const option = event.target.closest('[data-region]');
  if (!option) return;
  const q = state.query;
  const region = option.dataset.region;
  Object.assign(q, { region, destination: null, destinationCity: null });
  state.labels.destination = null;
  $('picker').close();
  renderForm();
  if (compactSearch()) search({ scroll: false });
});
for (const input of document.querySelectorAll('input[name="dateMode"]')) input.addEventListener('change', () => { setExact(input.value === 'exact'); renderForm(); });
$('month').addEventListener('change', (event) => { state.query.month = event.target.value; renderForm(); });
$('weekendOnly').addEventListener('change', (event) => {
  state.query.friday = null;
  state.filters.noLeave = event.target.checked;
});
$('departureDate').addEventListener('change', (event) => { setDeparture(event.target.value); renderForm(); });
$('returnDate').addEventListener('change', (event) => { if (event.target.value) state.query.returning = event.target.value; renderForm(); });
if (budgetForm) {
  function applyBudget(value) {
    const changed = state.query.budget !== value;
    state.query.budget = value;
    flightBudget.open = false;
    flightBudget.querySelector('summary').focus({ preventScroll: true });
    renderForm();
    if (changed && ['showcase', 'results'].includes(state.view)) search({ scroll: false });
  }
  budgetForm.addEventListener('submit', event => {
    event.preventDefault();
    applyBudget(budgetInput.value === '' ? null : budgetInput.valueAsNumber);
  });
  flightBudget.addEventListener('click', event => {
    const option = event.target.closest('[data-budget]');
    if (option) applyBudget(option.dataset.budget === '' ? null : Number(option.dataset.budget));
    else if (!flightBudget.open && event.target.closest('summary')) budgetInput.value = state.query.budget ?? '';
  });
  document.addEventListener('click', event => {
    if (flightBudget.open && !flightBudget.contains(event.target)) flightBudget.open = false;
  });
  flightBudget.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !flightBudget.open) return;
    event.preventDefault();
    flightBudget.open = false;
    flightBudget.querySelector('summary').focus({ preventScroll: true });
  });
} else {
  // Старый HTML может сохраниться в кеше при обновлении скрипта.
  budgetInput.addEventListener('input', () => {
    state.query.budget = budgetInput.value === budgetInput.min ? null : budgetInput.valueAsNumber;
    renderForm();
  });
  $('directOnly').addEventListener('change', event => { state.query.direct = event.target.checked; });
}
$('search').addEventListener('submit', (event) => { event.preventDefault(); search(); });
function planFor(offer) {
  const saved = savedTrips().find(p => p.id === offer.id);
  const passengers = currentPassengers();
  return { ...(saved ?? snapshot(offer)), passengers, people: groupSize(passengers) };
}
function showWaiting(offer) {
  if (!$('detail').open || state.detail !== offer || $('waiting')) return;
  const plan = planFor(offer);
  $('detailTitle').textContent = 'Моя поездка';
  $('detailBody').innerHTML = `<div class="detail waiting" id="waiting">
    <header class="plan-hero"><div><p class="label">Пока смотрите билет</p><h2 id="detailCity">${esc(plan.city)}</h2>
    <p>${esc(plan.from)} → ${esc(plan.city)}, ${esc(tripDates(plan).label)}</p></div>
    ${portrait(plan.cityCode, plan.city)}</header>
    <div id="returnPrompt"></div><div id="waitingOptions" class="plan-options"></div>
    <a class="btn-inline" href="${esc(tripPath(plan))}">Открыть план поездки</a>
    <button type="button" class="btn-inline" data-ticket-details>Вернуться к билету</button></div>`;
  $('detailBody').scrollTop = 0;
  const options = $('waitingOptions');
  import('./lib/plan-links.js').then(async ({planCatalog, localActivities}) => {
    options.innerHTML = localActivities(plan, await planCatalog(), 'wait', testVariant);
  }).catch(() => {});
}
function onReturn() {
  const offer = state.detail;
  if (document.visibilityState !== 'visible' || !offer || state.backFrom !== offer.id || !$('detail').open) return;
  state.backFrom = null;
  if (afterTicket === 'B') {
    showWaiting(offer);
    if (firstPrompt(offer.id)) $('returnPrompt').innerHTML = `<section class="card plan-prompt" aria-label="Сохранение поездки">
      <h3>Купили билет?</h3><button class="btn-primary" data-save-plan type="button">Сохранить поездку</button>
      <button class="btn-inline" type="button" data-dismiss-plan>Скрыть</button></section>`;
    return;
  }
  if (state.nudged.has(offer.id)) return;
  const hotel = lodging(offer, 'hotelback'), cta = $('detailBody').querySelector('.detail-cta');
  if (!hotel || !cta) return;
  state.nudged.add(offer.id);
  cta.insertAdjacentHTML('afterbegin', `<div class="cta-hotel">
    <a class="cta-hotel-link" href="${esc(hotel.link)}" target="_blank" rel="noopener" data-partner="aviasales" data-block="hotelback">${icon('bed')}<span>Билеты — на Aviasales. А жильё? <b>Отели: ${esc(offer.city)}, ${esc(hotel.dates)}</b><small class="ad-mark">Реклама: Aviasales</small></span></a>
    <button type="button" class="cta-hotel-close" aria-label="Скрыть подсказку про жильё" data-hotel-close>${icon('close')}</button>
  </div>`);
}
document.addEventListener('visibilitychange', onReturn);
window.addEventListener('focus', onReturn);
$('share').addEventListener('click', shareTrip);
const openPassengers = passengerPicker(passengers => {
  state.query.passengers = passengers;
  renderForm();
  if (state.view !== 'results' || !state.performed) return;
  state.performed = { ...state.performed, passengers };
  updateFilterAddress();
  renderResults();
});
$('passengerPick').addEventListener('click', event => openPassengers(event.currentTarget, state.query.passengers));
$('searchLine').addEventListener('click', (event) => {
  const field = event.target.closest('[data-field]')?.dataset.field;
  if (!field) return;
  if (field === 'passengers') { openPassengers(event.target.closest('[data-field]'), state.query.passengers); return; }
  if (field === 'origin' || field === 'destination') { openPicker(field, event.target.closest('[data-field]')); return; }
  if (field === 'when' || field === 'returning') {
    const trigger = event.target.closest('[data-field]');
    const calendarQuery = { ...state.query, weekend: state.filters.noLeave || Boolean(state.query.friday) };
    openCalendar(trigger, calendarQuery, months(originZone()), zoned(new Date(), originZone()).key, draft => {
      const { weekend, ...dates } = draft;
      state.filters.noLeave = Boolean(weekend);
      Object.assign(state.query, dates, { friday: null });
      renderForm();
      if (compactSearch()) search({ scroll: false });
    }, async (month, signal) => {
      const params = toParams({ ...state.query, month, exact: false, friday: null });
      const response = await fetch('/api/v1/search/web?' + params, { signal });
      if (!response.ok) throw new Error('calendar fares');
      return response.json();
    });
  }
});
function filterCatalog() {
  const normalize = text => text.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();
  const query = normalize($('catalogSearch').value);
  let matches = 0;
  for (const link of $('catalogLinks').children) {
    link.hidden = !normalize(link.querySelector('b').textContent).includes(query);
    if (!link.hidden) matches++;
  }
  $('catalogEmpty').hidden = matches > 0;
}
const catalog = $('directionCatalog');
const catalogBody = catalog?.querySelector('.sheet-body');
function openCatalog(saved) {
  const trigger = $('showcase').querySelector('.directions-toggle');
  if (!catalog || !trigger) return;
  $('catalogTitle').textContent = $('direction-heading').textContent;
  $('catalogSearch').value = saved?.query ?? '';
  $('catalogLinks').innerHTML = directionList(true);
  filterCatalog();
  trigger.focus({ preventScroll: true });
  if (!catalog.open) catalog.showModal();
  const target = saved && [...$('catalogLinks').children].find(link => !link.hidden && link.dataset.city === saved.city);
  (target || $('catalogSearch')).focus({ preventScroll: true });
  catalogBody.scrollTop = saved?.listTop ?? 0;
  if (saved) window.scrollTo({ top: saved.pageTop, behavior: 'instant' });
}
$('catalogSearch')?.addEventListener('input', filterCatalog);
$('catalogLinks')?.addEventListener('click', event => {
  const link = event.target.closest('.direction-link');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  const { iata, code, all } = state.home.origin;
  history.replaceState({ ...history.state, catalog: {
    iata, code, all, query: $('catalogSearch').value, city: link.dataset.city,
    listTop: catalogBody.scrollTop, pageTop: scrollY, allRows: state.allRows, weekendKey: state.weekendKey
  } }, '');
});
function clearCatalogHistory() {
  if (!history.state?.catalog) return;
  const rest = { ...history.state };
  delete rest.catalog;
  history.replaceState(rest, '');
}
catalog?.addEventListener('close', () => {
  if (catalog.open) return;
  clearCatalogHistory();
  $('showcase').querySelector('.directions-toggle')?.focus({ preventScroll: true });
});
function restoreCatalog() {
  const saved = history.state?.catalog;
  if (!saved || state.view !== 'showcase' || !state.home?.origin) return;
  const { iata, code, all } = state.home.origin;
  if (saved.iata !== iata || saved.code !== code || saved.all !== all) {
    clearCatalogHistory();
    return;
  }
  if (saved.allRows !== state.allRows || saved.weekendKey !== state.weekendKey) {
    state.allRows = saved.allRows;
    state.weekendKey = saved.weekendKey;
    renderShowcase();
  }
  openCatalog(saved);
}
window.addEventListener('pageshow', event => {
  if (!event.persisted || state.view !== 'showcase' || !history.state?.catalog) return;
  const origin = storedOrigin();
  if (origin && (state.query.origin !== origin.iata || state.query.originCity !== (origin.all ? origin.code : null))) {
    clearCatalogHistory();
    if (catalog?.open) catalog.close();
    setHomeOrigin(origin);
    renderForm();
    showShowcase();
    return;
  }
  restoreCatalog();
});
$('showcase').addEventListener('scroll', event => {
  if (event.target.matches('.row-rail .strip')) syncSteps(event.target);
}, { capture: true, passive: true });
$('showcase').addEventListener('wheel', event => {
  if (!event.cancelable || event.ctrlKey || event.shiftKey || !event.target.closest('.strip')) return;
  const mode = event.deltaMode;
  const { deltaX, deltaY } = event;
  if (!deltaX || Math.abs(deltaY) <= Math.abs(deltaX)) return;

  // Небольшое боковое движение трекпада может привязать вертикальный жест к ленте.
  let pixels = deltaY;
  if (mode === WheelEvent.DOM_DELTA_LINE) pixels *= parseFloat(getComputedStyle(document.body).lineHeight);
  if (mode === WheelEvent.DOM_DELTA_PAGE) pixels *= window.innerHeight;
  event.preventDefault();
  window.scrollBy({ top: pixels, behavior: 'instant' });
}, { passive: false });
$('showcase').addEventListener('click', (event) => {
  if (event.target.closest('[data-all-origins]')) {
    openPicker('origin', originButton());
    return;
  }
  const start = startingCities.get(event.target.closest('[data-start-city]')?.dataset.startCity);
  if (start) {
    clearSharedOrigin();
    const q = state.query;
    if (q.destination && (q.destinationCity || state.byIata.get(q.destination)?.city_code) === start.code) {
      q.destination = q.destinationCity = state.labels.destination = null;
    }
    setHomeOrigin(start);
    saveOrigin(start, true);
    renderForm();
    if (q.destination || q.region !== 'any' || q.exact || q.friday || q.direct || q.budget !== null) search();
    else {
      event.target.closest('[data-start-city]').focus({ preventScroll: true });
      showShowcase();
      scrollToDepartures();
    }
    return;
  }
  const period = event.target.closest('[data-weekend]');
  if (period) {
    state.weekendKey = period.dataset.weekend;
    const weekends = state.home.rows.filter(row => row.key.startsWith('weekend') && rowOffers(row).length >= 3);
    const selected = weekends.find(row => row.key === state.weekendKey);
    if (selected) {
      const current = period.closest('.row');
      const other = Array.from($('showcase').querySelectorAll('.row .portrait[data-city-code]'))
        .filter(photo => !current.contains(photo));
      const shown = new Set(state.weekendReservedCities);
      const photos = portraitGroup(other.map(photo => photo.dataset.view || photo.dataset.cityCode));
      current.outerHTML = showcaseRow(selected, weekends, shown, photos);
      observeRails();
      $('showcase').querySelector('[data-weekend][aria-pressed="true"]').focus({ preventScroll: true });
    }
    return;
  }
  const directions = event.target.closest('.directions-toggle');
  if (directions) {
    openCatalog();
    return;
  }
  const compare = event.target.closest('[data-compare-row]');
  if (compare) {
    compare.focus({ preventScroll: true });
    history.pushState({ compareRow: compare.dataset.compareRow }, '');
    syncComparison();
    return;
  }
  const step = event.target.closest('.row-step');
  if (step) {
    if (step.hasAttribute('data-open-list')) {
      step.closest('.row').querySelector('.row-all').click();
      return;
    }
    const strip = $(step.getAttribute('aria-controls'));
    const stride = strip.children[1]?.offsetLeft - strip.firstElementChild.offsetLeft || strip.clientWidth;
    const count = Math.max(1, Math.floor((strip.parentElement.clientWidth + stride - strip.firstElementChild.offsetWidth) / stride));
    strip.scrollBy({ left: Number(step.dataset.step) * count * stride,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    return;
  }
  const all = event.target.closest('[data-row-all]');
  if (all) {
    const row = homeRow(all.dataset.rowAll);
    goal('select_idea', { idea: `row-${all.dataset.rowAll}` });
    if (row?.friday) {
      setHomeOrigin(state.home.origin);
      Object.assign(state.query, { destination: null, destinationCity: null, region: 'any' });
      state.labels.destination = null;
      changePeriod(row.friday);
      window.scrollTo({ top: 0 });
    } else showCollection(all.dataset.rowAll);
    return;
  }
  if (event.target.closest('[data-action="retryHome"]')) { loadHome(); return; }
  if (event.target.closest('[data-more-rows]')) { state.allRows = true; renderShowcase(); return; }
  const open = event.target.closest('[data-open]');
  const offer = open && feedOffer(open.dataset.row, open.dataset.open);
  if (offer) { goal('select_idea', { idea: `row-${open.dataset.row}` }); openDetail(offer, open.dataset.row); }
});
// Закрытие карточки рукой отступает на её запись в истории, один раз: сюда приходят и щелчок, и событие закрытия диалога.
let leaving = false;
function leaveTrip() { if (!leaving && history.state?.trip) { leaving = true; history.back(); } }
window.addEventListener('popstate', () => {
  leaving = false;
  if (history.state?.compareRow || $('pairComparison').open) syncComparison();
  const tripId = history.state?.trip;
  if (tripId && !$('detail').open) {
    const offer = state.detail?.id === tripId ? state.detail : state.shown.get(tripId) ?? homeOffer(tripId) ?? state.favs.get(tripId);
    if (offer) openDetail(offer, history.state.tripRow);
  }
  if (!tripId && $('detail').open) $('detail').close();
  if (!history.state?.trip) syncView();
});
$('pairComparison').addEventListener('close', () => {
  if (!$('pairComparison').open && history.state?.compareRow) history.back();
});
window.addEventListener('storage', (event) => {
  if (event.storageArea !== localStorage || ![null, 'aviator.favorites', choiceKey].includes(event.key)) return;
  savedTickets = readFavs();
  state.favs = visibleFavs();
  favoriteChoice = readChoice();
  removedFavorite = null;
  if ($('favoritePicker').open) $('favoritePicker').close();
  refreshFavorites();
});
window.addEventListener('hashchange', () => { if (favoritesHash()) showFavorites(); });
document.querySelector('.skip').addEventListener('click', event => {
  if (state.view === 'fav') { event.preventDefault(); $('favoriteTitle').focus(); }
});
$('favoriteOptions').addEventListener('change', updateFavoriteOptions);
$('applyFavoriteChoice').addEventListener('click', () => {
  const ids = [...$('favoriteOptions').querySelectorAll('input:checked')].map(input => input.value).filter(id => state.favs.has(id));
  if (ids.length < 2 || ids.length > 4) return;
  saveChoice(ids);
  removedFavorite = null;
  $('favoritePicker').close();
  renderFavorites();
  $('results').querySelector('[data-choose-favorites]')?.focus({ preventScroll: true });
});
$('searchSummary').addEventListener('click', () => { collapseForm(false); $('originPick').focus(); });
$('detailBody').addEventListener('click', (event) => {
  const datesLink = event.target.closest('.other-dates');
  if (datesLink && history.state?.trip && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    // «Назад» вернёт к списку выходных. Ссылка по-прежнему открывается в новой вкладке.
    event.preventDefault();
    location.replace(datesLink.href);
    return;
  }
  const fav = event.target.closest('[data-fav]');
  if (fav) {
    const row = history.state?.tripRow;
    toggleFav(fav.dataset.fav, row);
    if (row) $('resultsStatus').textContent = pairLabel(row);
    return;
  }
  if (event.target.closest('[data-hotel-close]')) { event.target.closest('.cta-hotel').remove(); return; }
  if (event.target.closest('[data-dismiss-plan]')) {
    $('returnPrompt').replaceChildren();
    $('waiting').querySelector('a[href^="/trip.html"]').focus();
    return;
  }
  if (event.target.closest('[data-ticket-details]')) { openDetail(state.detail); return; }
  if (event.target.closest('[data-save-plan]')) {
    const plan = planFor(state.detail);
    saveTrip(plan);
    goal('save_trip', { city: plan.cityCode, page:'waiting', variant:afterTicket });
    location.assign(tripPath(plan));
    return;
  }
  const partner = event.target.closest('a[data-partner]');
  if (partner) {
    goal('affiliate_click', { partner: partner.dataset.partner, block: partner.dataset.block, city: state.detail?.city_code, variant:afterTicket });
    if (partner.dataset.block === 'tickets') {
      const offer = state.detail;
      state.backFrom = offer.id;
      if (afterTicket === 'B') setTimeout(() => { if (state.backFrom === offer.id) showWaiting(offer); }, 0);
    }
  }
  const hint = event.target.closest('[data-longer]') && longer(state.detail);
  if (hint) { goal('select_idea', { idea: 'longer' }); openDetail(hint.trip); return; }
  const row = history.state?.tripRow;
  const nearby = event.target.closest('[data-shifted]') && shifted(state.detail, row);
  if (nearby) { goal('select_idea', { idea: 'shifted' }); openDetail(nearby.trip, row); return; }
  const other = state.alike?.get(event.target.closest('[data-similar]')?.dataset.similar);
  if (other) { goal('select_idea', { idea: 'similar' }); openDetail(other, row); }
});

searchShortcuts.addEventListener('click', event => {
  const name = event.target.closest('[data-quick]')?.dataset.quick;
  if (!QUICK_FILTERS.includes(name)) return;
  const performed = state.view === 'results' ? state.performed : null;
  if (name === 'noLeave' && !performed && !state.query.exact) {
    const today = zoned(new Date(), originZone()).key;
    changePeriod(weekendDates(today, state.query.month)[0]);
    return;
  }
  if (name === 'direct') {
    if (performed) {
      Object.assign(state.query, performed);
      state.labels = { ...state.performedLabels };
    }
    state.query.direct = !state.query.direct;
  } else {
    state.filters[name] = !state.filters[name];
    if (state.filters[name]) goal('select_idea', { idea: `filter-${name}` });
    if (!performed) document.body.classList.add('filters-open');
    if (performed) {
      state.page = 1;
      updateFilterAddress();
      renderResults();
      return;
    }
  }
  renderForm();
  search({ scroll: false });
});

$('results').addEventListener('click', (event) => {
  if (event.target.closest('[data-choose-favorites]')) { openFavoritePicker(); return; }
  if (event.target.closest('#undoFavorite')) { undoFavorite(); return; }
  const chip = event.target.closest('[data-chip]'), act = event.target.closest('[data-action]'), open = event.target.closest('[data-offer]'), fav = event.target.closest('[data-fav]');
  const page = event.target.closest('[data-page]');
  if (fav) { toggleFav(fav.dataset.fav); return; }
  if (page && !page.disabled) { state.page = Number(page.dataset.page); renderResults(); $('results').scrollIntoView({ block: 'start' }); return; }
  if (chip) {
    const name = chip.dataset.chip;
    if (name === 'all') resetResultFilters();
    if (state.view === 'results' && name === 'all' && state.performed.direct) {
      Object.assign(state.query, state.performed, { direct: false });
      state.labels = { ...state.performedLabels };
      renderForm();
      search({ scroll: false }).then(() => $('results').querySelector(`[data-chip="${name}"]`)?.focus({ preventScroll: true }));
      return;
    }
    if (name !== 'all') {
      state.filters[chip.dataset.chip] = !state.filters[chip.dataset.chip];
      if (state.filters[chip.dataset.chip]) goal('select_idea', { idea: `filter-${chip.dataset.chip}` });
    }
    state.page = 1;
    updateFilterAddress();
    renderResults();
    $('results').querySelector(`[data-chip="${name}"]`)?.focus({ preventScroll: true });
  } else if (act) {
    const name = act.dataset.action, q = state.query;
    if (name === 'showMatches') {
      closeResultFilters();
      return;
    }
    if (name === 'filters') {
      act.setAttribute('aria-expanded', String(document.body.classList.toggle('filters-open')));
      return;
    }
    if (name === 'budgetTicket') {
      const offer = closestOverBudget();
      if (offer && offer.id === act.dataset.ticket) {
        // A shared detail URL must still find this ticket. Back restores the original capped search.
        openDetail({ ...offer, q: searchAddress({ ...state.performed, budget: null }) });
      } else {
        updateBudgetHint();
      }
      return;
    }
    if (name === 'favorites') { history.pushState(null, '', '/#fav'); showFavorites(); return; }
    if (name === 'showcase' || (name === 'results' && !state.performed && homeVariant === 'B')) { history.pushState(null, '', location.pathname); showShowcase(); window.scrollTo({ top: 0 }); return; }
    if (name === 'results') { setView(state.collection && !state.performed ? 'collection' : 'results'); if (location.hash === '#fav') history.replaceState(history.state, '', location.pathname + location.search); renderResults(); $('results').scrollIntoView({ block: 'start' }); return; }
    if (name === 'allLengths') { state.length = 'all'; state.page = 1; updateFilterAddress(); renderResults(); return; }
    if (name === 'resetFilters') { resetResultFilters(); updateFilterAddress(); renderResults(); return; }
    if (name === 'edit') { collapseForm(false); $('search').scrollIntoView({ block: 'start' }); return; }
    if (name !== 'retry') { Object.assign(q, state.performed); state.labels = { ...state.performedLabels }; }
    if (name === 'allowTransfers') q.direct = false;
    if (name === 'unlimit') q.budget = null;
    renderForm();
    search({ scroll: false });
  } else if (open && state.shown.has(open.dataset.offer)) {
    openDetail(state.shown.get(open.dataset.offer));
  }
});
function closeResultFilters() {
  document.body.classList.remove('filters-open');
  const toggle = $('results').querySelector('.more-filters');
  toggle?.setAttribute('aria-expanded', 'false');
  toggle?.focus({ preventScroll: true });
  if (toggle && toggle.getBoundingClientRect().top < 0) toggle.scrollIntoView({ block: 'nearest' });
}
$('results').addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.target.closest('#resultFilters, .more-filters')) closeResultFilters();
});
function changeOrder(event) {
  const { id, value } = event.target;
  if (id === 'length') {
    state.length = null;
    if (value !== effectiveLength()) state.length = value;
    updateFilterAddress();
    goal('select_idea', { idea: `length-${value}` });
  } else if (Object.hasOwn(state.flightOptions, id)) {
    state.flightOptions[id] = id === 'minStay' ? Number(value) : value;
    updateFilterAddress();
  } else if (id === 'sort') {
    if (state.view === 'collection' && state.collection === 'holidays') state.holidaySort = value;
    else { state.sort = value; updateFilterAddress(); }
  } else return;
  state.page = 1;
  renderResults();
  $(id)?.focus({ preventScroll: true });
}
$('results').addEventListener('change', changeOrder);
resultMenus.addEventListener('change', changeOrder);
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => { if (event.target === dialog || event.target.closest('[data-close]')) { dialog.close(); if (dialog.id === 'detail') leaveTrip(); } });
  if (dialog.id === 'detail') dialog.addEventListener('close', () => { if (!dialog.open) leaveTrip(); });
}

// --- запуск ---
async function restore() {
  const params = new URLSearchParams(location.search), q = state.query;
  const code = (name) => /^[A-Z]{3}$/.test(params.get(name) ?? '') ? params.get(name) : null;
  const day = (name) => /^\d{4}-\d{2}-\d{2}$/.test(params.get(name) ?? '') ? params.get(name) : null;
  if (!code('from')) return false;
  try { await loadAirports(); } catch { return false; }
  if (!state.byIata.has(code('from'))) return false;
  for (const name of params.getAll('filter')) {
    if (Object.hasOwn(CHIPS, name) && name !== 'direct') state.filters[name] = true;
  }
  state.flightOptions = readFlightOptions(params);
  if (Object.hasOwn(LENGTHS, params.get('length'))) state.length = params.get('length');
  if (Object.hasOwn(SORTS, params.get('sort'))) state.sort = params.get('sort');
  q.passengers = passengersFromParams(params);
  q.origin = code('from'); q.originCity = code('fc');
  state.labels.origin = airportLabel(q.origin, q.originCity);
  if (Object.hasOwn(DESTINATION_SCOPES, params.get('region'))) q.region = params.get('region');
  if (code('to') && state.byIata.has(code('to'))) { q.destination = code('to'); q.destinationCity = code('tc'); state.labels.destination = airportLabel(q.destination, q.destinationCity); }
  const budget = Number(params.get('budget'));
  if (Number.isInteger(budget) && budget >= 5000 && budget <= 500000) q.budget = budget;
  q.direct = params.get('direct') === '1';
  if (day('dep') && day('ret')) { q.exact = true; q.departure = day('dep'); q.returning = day('ret'); q.month = q.departure.slice(0, 7); }
  else {
    if (months(originZone()).includes(params.get('month'))) q.month = params.get('month');
    const friday = day('friday');
    if (friday?.startsWith(q.month) && new Date(friday).getUTCDay() === 5 && addDays(friday, 0) === friday) {
      q.friday = friday;
      state.filters.noLeave = false;
    } else if (params.get('weekend') === '1' || (params.has('month') && !params.has('weekend'))) {
      state.filters.noLeave = true;
    }
  }
  return true;
}
// Фото в шапке — до низа свёрнутой формы (+ немного воздуха): тёмные заголовки ниже не попадают на фото.
function fitHero() {
  if (document.body.classList.contains('other-service') || state.view === 'fav') return;
  document.documentElement.style.setProperty('--hero-h', `${Math.round($('search').getBoundingClientRect().bottom + scrollY + 28)}px`);
}
const heroLayout = new ResizeObserver(fitHero);
for (const element of [document.querySelector('.top'), document.querySelector('.intro'), $('search')]) {
  heroLayout.observe(element);
}
document.fonts?.ready.then(fitHero);
(async () => {
  renderForm();
  fitHero();
  loadPortraits();
  fetch('/data/hotel-locations.json').then((response) => response.ok ? response.json() : {}).then((hotels) => { state.hotels = hotels; }).catch(() => {});
  const originsReady = fetch('/data/origins.json').then(response => response.ok ? response.json() : null).then(data => {
    for (const city of data?.cities ?? []) {
      state.fromNames.set(city.code, city.from);
      if (POPULAR.includes(city.code)) startingCities.set(city.code, city);
    }
    renderForm();
    showOriginChoices();
    if (state.view === 'showcase') renderShowcase();
    return data?.cities;
  }).catch(() => {});
  fetch('/data/city-guides.json').then(response => response.ok ? response.json() : {}).then(guides => { state.guides = guides; }).catch(() => {});
  if (favoritesHash()) showFavorites(false);
  const restored = await restore();
  // Ссылка имеет приоритет над сохранённым ручным выбором.
  // Ссылка открывает подборку из конкретного города, не меняя сохранённый выбор.
  const departures = !restored && new URLSearchParams(location.search).get('departures');
  const sharedOrigin = departures && (await originsReady)?.find(city => city.code === departures);
  if (!restored) {
    const origin = sharedOrigin || storedOrigin();
    if (origin) setHomeOrigin(origin);
    // В общей ленте сразу подписываем каждый город вылета в родительном падеже.
    else await originsReady;
  }
  originReady = true;
  renderForm();
  fitHero();
  if (favoritesHash()) return;
  if (restored && $('picker').open) { renderScopeCoverage(); renderPicker(); }
  // Прочитать до поиска: поиск переписывает адрес и убирает хеш.
  const tripId = new URLSearchParams(location.search).get('trip') ?? location.hash.replace(/^#trip=/, '');
  const linked = restored && /^[0-9a-f]{32}$/.test(tripId) && tripId;
  // Вариант A эксперимента — голая форма: ничего не грузится, пока посетитель не начнёт поиск.
  const wantRow = !restored && /^#row=([a-z0-9]+)$/.exec(location.hash)?.[1];
  if (restored) search({ scroll: false }).then(() => { if (linked && state.status === 'done') openLinked(linked); });
  // Эксперимент home: A — прежняя главная (форма и сразу список), B — витрина с подборками.
  else if (homeVariant === 'A' && state.query.origin) search({ scroll: false, auto: true });
  else {
    // На прямой ссылке в «Жильё», «Авто» или «Туры» ждём фактического открытия «Авиа».
    if (['stays', 'cars', 'tours'].includes(new URLSearchParams(location.search).get('service'))) {
      setView('showcase');
      const visible = new ResizeObserver(() => {
        if (!$('showcase').getClientRects().length) return;
        visible.disconnect();
        showShowcase();
      });
      visible.observe($('showcase'));
    } else showShowcase();
    if (wantRow) loadHomeThen(() => showCollection(wantRow, false));
    else if (history.state?.catalog) loadHomeThen(restoreCatalog);
  }
})();

// Украшения выключены по умолчанию. Изображения запрашиваются только через активные CSS-правила.
function initWinter(winter) {
  if (!winter) return;
  const winterKey = 'aviator.winter';
  function winterSettings() {
    const effects = [];
    for (const input of winter.querySelectorAll('input')) {
      document.body.classList.toggle('winter-' + input.name, input.checked);
      if (input.checked) effects.push(input.name);
    }
    return effects;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(winterKey));
    for (const input of winter.querySelectorAll('input')) input.checked = Array.isArray(saved) && saved.includes(input.name);
  } catch { /* Работает и без хранилища. */ }
  winterSettings();
  winter.addEventListener('change', () => {
    const effects = winterSettings();
    try { localStorage.setItem(winterKey, JSON.stringify(effects)); } catch { /* Только в этой вкладке. */ }
  });
  winter.querySelector('button').addEventListener('click', () => {
    document.querySelector('.site-header .brand').focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && winter.open && winter.contains(e.target)) {
      winter.open = false;
      winter.querySelector('summary').focus();
    }
  });
  const sky = document.querySelector('.hero-photo');
  if (sky && 'IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => sky.classList.toggle('sky-visible', entry.isIntersecting)).observe(sky);
  }
}
initWinter($('winter'));
