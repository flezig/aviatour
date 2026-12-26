import { addDays, formatter, fmtTime, zoned } from './format.js';

// Даты вылета и прилёта относятся к местному календарю аэропорта. Длительности — разница моментов.
const factCache = new WeakMap();
export function facts(offer) {
  if (factCache.has(offer)) return factCache.get(offer);
  const dep = new Date(offer.departure_at), ret = new Date(offer.return_at);
  const arr = offer.duration_to > 0 ? new Date(dep.getTime() + offer.duration_to * 60000) : null;
  const home = offer.duration_back > 0 ? new Date(ret.getTime() + offer.duration_back * 60000) : null;
  const stay = arr && ret > arr ? (ret - arr) / 3600000 : null;
  const out = zoned(dep, offer.origin_timezone), back = zoned(ret, offer.destination_timezone);
  const value = {
    dep, ret, arr, home, stay, cost: stay ? Math.ceil(offer.price_minor / stay) : null,
    out, back, homeZone: home ? zoned(home, offer.origin_timezone) : null,
    days: Math.round((Date.parse(back.key) - Date.parse(out.key)) / 86400000),
    direct: offer.transfers === 0 && offer.return_transfers === 0,
    flight: offer.duration_to > 0 && offer.duration_back > 0 ? offer.duration_to + offer.duration_back : Infinity,
  };
  factCache.set(offer, value);
  return value;
}

export function fitsWeekend({ out, homeZone, days }, friday = null) {
  if (!homeZone || days < 1 || !(out.weekday === 6 && out.hour >= 18 || out.weekday === 7)) return false;
  const start = addDays(out.key, 6 - out.weekday);
  if (friday && friday !== start) return false;
  return homeZone.key === addDays(start, 2) || (homeZone.key === addDays(start, 3) && homeZone.hour < 9);
}

// Пятницы главной и поиска совпадают даже на стыке месяцев.
export function weekendDates(today, month, selected = null) {
  const next = day => addDays(day, (5 - new Date(day).getUTCDay() + 7) % 7);
  const first = next(today), second = addDays(first, 7);
  if (selected === first || selected === second || (!selected && today.startsWith(month))) return [first, second];
  const start = next(month + '-01');
  if (selected && selected !== start && selected !== addDays(start, 7)) return [selected, addDays(selected, 7)];
  return [start, addDays(start, 7)];
}

export function shortDate(key) {
  return formatter('UTC', { day: 'numeric', month: 'short' }).format(new Date(key)).replace(/\.$/, '');
}

export function shortRange(from, to) {
  if (from === to) return shortDate(to);
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8))}–${shortDate(to)}`
    : `${shortDate(from)} – ${shortDate(to)}`;
}

export function stayTime({ stay }) {
  if (stay == null) return 'Нет данных';
  const minutes = Math.round(stay * 60);
  const days = minutes >= 72 * 60 ? Math.floor(minutes / 1440) : 0;
  const hours = Math.floor(minutes / 60) - days * 24;
  const rest = minutes % 60;
  return '≈ ' + [days && days + ' дн.', hours && hours + ' ч', rest && rest + ' мин'].filter(Boolean).join(' ');
}

export function arrivalLabel(offer) {
  const { home, homeZone, back } = facts(offer);
  if (!home) return 'Нет данных';
  const date = homeZone.key === back.key
    ? formatter(offer.origin_timezone, { weekday: 'short' }).format(home).toLocaleLowerCase('ru').replace(/\.$/, '')
    : shortDate(homeZone.key);
  return `${date}, ≈ ${fmtTime(home, offer.origin_timezone)}`;
}

// После сортировки первый билет в город — лучший по выбранному критерию.
// Для конкретного маршрута различаем рейсы, в том числе в один день.
export function visibleOffers(sorted, specific) {
  const seen = new Set();
  return sorted.filter(offer => {
    const key = specific ? offer.id : offer.city_code;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// В коротком ряду оставляем ведущий и самый дешёвый варианты. Остальные места
// сначала отдаём городам, которых ещё не видно. Исходный порядок и полный список не меняются.
export const PREVIEW_SIZE = 6;

export function previewOffers(ranked, shown) {
  const tickets = visibleOffers(ranked, true);
  if (tickets.length <= PREVIEW_SIZE) return tickets;
  const cheapest = tickets.reduce((a, b) => b.price_minor < a.price_minor ? b : a);
  const keep = new Set([tickets[0], cheapest]);
  const cities = new Set([...keep].map(o => o.city_code));
  // Заполняем свободные места сначала новыми городами, затем остальными
  // направлениями, затем другими датами уже показанных городов.
  for (const accept of [
    code => !cities.has(code) && !shown.has(code),
    code => !cities.has(code),
    () => true,
  ]) {
    for (const offer of tickets) {
      if (keep.size >= PREVIEW_SIZE) break;
      if (!accept(offer.city_code)) continue;
      keep.add(offer);
      cities.add(offer.city_code);
    }
  }
  return tickets.filter(offer => keep.has(offer));
}
