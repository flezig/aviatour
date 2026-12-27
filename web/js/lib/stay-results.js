// Здесь нет DOM, вызовов геолокации и передачи координат на сервер.
const DAY = 86400000;
const QUOTE_LIFETIME = 15 * 60 * 1000;
const RATE_FEATURES = ['bathroom', 'breakfast', 'cancel'];
export const METRO_METERS = 800;
export const NEAR_METERS = 15000;
export const nights = stay => (Date.parse(stay.checkout) - Date.parse(stay.checkin)) / DAY;

export function distanceM(a, b) {
  const rad = n => n * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function nearestCity(hotels, point) {
  if (!Number.isFinite(point.lat) || Math.abs(point.lat) > 90 || !Number.isFinite(point.lon) || Math.abs(point.lon) > 180) return null;
  let nearest = NEAR_METERS;
  let city = null;
  for (const hotel of hotels) {
    const distance = distanceM(point, hotel);
    if (distance <= nearest) { city = hotel.city; nearest = distance; }
  }
  return city;
}

// Яндекс Карты принимают сначала долготу, затем широту. Точку пользователя не передаём.
export function hotelMapLink({ lon, lat }) {
  if (!Number.isFinite(lon) || Math.abs(lon) > 180 || !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  return `https://yandex.ru/maps/?pt=${lon},${lat}&z=17&l=map`;
}

// Обычная ссылка на источник. Никогда не принимаем домен или ссылку от тарифа.
export function propertyLink(hotel, stay) {
  if (hotel.city !== stay.city || !/^\/(?:[a-z0-9_-]+\/)+[a-z0-9_.-]+\.html$/.test(hotel.path) ||
      !Number.isInteger(stay.adults) || stay.adults < 1 || stay.adults > 8 || !(nights(stay) > 0)) return null;
  const query = new URLSearchParams({ in: stay.checkin, out: stay.checkout, adults: stay.adults });
  return 'https://101hotels.com' + hotel.path + '?' + query;
}

const money = n => Number.isSafeInteger(n) && n > 0;
const instant = text => typeof text === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(text) ? Date.parse(text) : NaN;

// Подтверждение относится к одному номеру, составу гостей и тарифу со всеми сборами.
// Общие сведения отеля не должны дополнять неизвестные условия выбранного тарифа.
export function checkedQuote(q, stay, now) {
  if (!q || q.source !== '101hotels' || q.city !== stay.city || q.checkin !== stay.checkin ||
      q.checkout !== stay.checkout || q.adults !== stay.adults || !Array.isArray(q.ages) ||
      q.ages.length || stay.ages.length || stay.adults > 8 || !(nights(stay) > 0)) return null;
  const seen = instant(q.observedAt);
  const until = Math.min(instant(q.expiresAt), seen + QUOTE_LIFETIME);
  if (!(seen <= now && now < until)) return null;
  if (q.soldOut === true) return { soldOut: true, until, seen };
  if (q.available !== true || q.currency !== 'RUB' || !money(q.totalMinor) || q.allFees !== true ||
      !q.rateId || typeof q.rateId !== 'string' || typeof q.room !== 'string' || !q.room.trim() ||
      (q.roomsLeft != null && (!Number.isInteger(q.roomsLeft) || q.roomsLeft < 1))) return null;
  const features = [];
  if (q.privateBathroom === true) features.push('bathroom');
  if (q.breakfastIncluded === true) features.push('breakfast');
  const cancelUntil = instant(q.freeCancellationUntil);
  if (cancelUntil > now) features.push('cancel');
  const before = q.original;
  const previous = before?.sameTerms === true && before.rateId === q.rateId && before.currency === q.currency &&
    money(before.totalMinor) && before.totalMinor > q.totalMinor ? before.totalMinor : null;
  return {
    seen, until, total: q.totalMinor, previous, room: q.room.trim(), features,
    roomsLeft: q.roomsLeft <= 3 ? q.roomsLeft : null,
    cancelUntil: cancelUntil > now ? cancelUntil : null
  };
}

export function stayOptions(catalog, quotes, stay, point = null, now = Date.now()) {
  const variants = [];
  let refreshAt = Infinity;
  // Без дат сравниваем справочные цены за ночь, не подставляя даты проживания.
  const preview = !stay.checkout;
  const nightsCount = preview ? 1 : nights(stay);
  if (!Number.isInteger(nightsCount) || nightsCount < 1 || !stay.city) return { variants, refreshAt };
  const date = Date.parse(catalog.observed);
  const limit = date + 30 * DAY;
  const canEstimate = now >= date && now < limit && !stay.ages.length && stay.adults <= 2 && nightsCount <= 30;
  if (canEstimate) refreshAt = limit;
  const rates = new Map();
  for (const raw of preview ? [] : quotes) {
    const quote = checkedQuote(raw, stay, now);
    if (!quote) continue;
    if (!rates.has(raw.hotelId)) rates.set(raw.hotelId, new Map());
    const byId = rates.get(raw.hotelId);
    const id = quote.soldOut ? null : raw.rateId;
    if (!byId.has(id) || quote.seen > byId.get(id).seen) byId.set(id, quote);
    refreshAt = Math.min(refreshAt, quote.until, quote.cancelUntil ?? Infinity);
  }
  for (const hotel of catalog.hotels) {
    if (hotel.city !== stay.city) continue;
    const distance = point ? distanceM(point, hotel) : hotel.centerM;
    if (point && !(distance <= NEAR_METERS)) continue;
    const group = rates.get(hotel.id);
    const closed = group?.get(null);
    const choices = [...(group?.values() ?? [])].filter(q => !q.soldOut && (!closed || q.seen > closed.seen));
    if (closed && !choices.length) continue;
    const estimate = canEstimate && hotel.nightRub > 0 ? Math.round(hotel.nightRub * 100) * nightsCount : null;
    for (const quote of choices.length ? choices : [null]) {
      const flags = new Set(quote ? [...hotel.features.filter(f => !RATE_FEATURES.includes(f)), ...quote.features] : hotel.features);
      if (hotel.score >= 9 && hotel.reviews > 0) flags.add('rating');
      if (hotel.station && Number.isFinite(hotel.metroM) && hotel.metroM >= 0 && hotel.metroM <= METRO_METERS) flags.add('metro');
      if (point && distance <= 2000) flags.add('near');
      variants.push({ hotel, distance, quote, price: quote?.total ?? estimate, flags });
    }
  }
  return { variants, refreshAt };
}

// Сначала применяем все кнопки к одному тарифу, потом берём самый дешёвый из подходящих.
export function selectStays(variants, filters, order) {
  const best = new Map();
  for (const row of variants) {
    if (![...filters].every(key => row.flags.has(key))) continue;
    const previous = best.get(row.hotel.id);
    if (!previous || row.price < previous.price) best.set(row.hotel.id, row);
  }
  return [...best.values()].sort((a, b) => {
    const tie = b.hotel.reviews - a.hotel.reviews;
    if (order === 'price') return (a.price ?? Infinity) - (b.price ?? Infinity) || tie;
    if (order === 'rating') return b.hotel.score - a.hotel.score || tie;
    if (order === 'distance') return a.distance - b.distance || tie;
    return Number(Boolean(b.quote)) - Number(Boolean(a.quote)) ||
      Number(Boolean(b.hotel.photo)) - Number(Boolean(a.hotel.photo));
  });
}
