import { recommendable } from './catalog.js';

import { destinations } from './discovery-data.js';

// Небольшой приоритет спроса. Просмотры путеводителя слабее данных о рейсах.
function demand(city) {
  const entry = destinations[city];
  if (!entry) return 0;
  const [booked, views] = entry;
  return booked ? .4 : .18 * Math.min(1, Math.log1p(views) / Math.log1p(10000));
}

const themes = [
  'AER AYT AAQ HKT DPS HRG UTP DXB MLE BJV DLM',
  'MOW LED KZN KGD GOJ MSQ IST TBS EVN TAS ROM AMS PRG PKV',
  'AER TBS EVN MRV GRV MCX',
  'KZN TBS EVN IST TAS BKK UFA',
].map(group => new Set(group.split(' ')));

export function affinity(favorites, recent) {
  const interest = new Map();
  function add(city, strength) {
    for (const group of themes) if (group.has(city)) {
      for (const other of group) if (other !== city) {
        interest.set(other, Math.min(1.5, (interest.get(other) || 0) + strength));
      }
    }
  }
  for (const city of new Set(favorites)) add(city, .65);
  [...new Set(recent)].forEach((city, i) => add(city, .32 / (i + 1)));
  return (code, demandWeight = 1) => 1 + demandWeight * demand(code) + (interest.get(code) || 0);
}

// Веса задают вероятность выбора без повторной выборки. Первые три города
// уступают место другим до следующей загрузки документа.
export function rotate(items, code, weight, previous, random = Math.random, older = []) {
  const seen = new Set(previous);
  const earlier = new Set(older);
  return items.map((item, i) => {
    const city = code(item);
    const priority = weight(city, item) / (1 + i / 6);
    return { item, group: city === previous[0] ? 3 : seen.has(city) ? 2 : Number(earlier.has(city)),
      key: -Math.log(1 - random()) / priority };
  }).sort((a, b) => a.group - b.group || a.key - b.key).map(row => row.item);
}

// Время на месте — разница моментов с учётом часовых поясов, без пути туда.
function flight(offer) {
  const origin = offer?.origin_city_code || offer?.origin_airport;
  const depart = Date.parse(offer?.departure_at);
  const back = Date.parse(offer?.return_at);
  if (!origin || !(back > depart)) return null;
  const minutes = offer.duration_to;
  // Месяц в локальной дате билета, независимо от часового пояса браузера.
  const month = Number(String(offer.departure_at).slice(5, 7));
  const temperature = destinations[offer.city_code]?.[2]?.[month - 1];
  const hours = (back - depart) / 3600000 - minutes / 60;
  const known = [offer.transfers, offer.return_transfers].every(n => Number.isInteger(n) && n >= 0);
  return {
    origin, depart, temperature,
    price: Number.isFinite(offer.price_minor) && offer.price_minor > 0 ? offer.price_minor : null,
    hours: Number.isFinite(minutes) && minutes > 0 && hours > 0 ? hours : null,
    direct: known && !offer.transfers && !offer.return_transfers,
  };
}

export function travelAffinity(saved, recent, now = Date.now()) {
  const seen = new Set(), examples = new Map();
  function add(offer, strength) {
    if (!offer?.id || seen.has(offer.id)) return;
    const trip = flight(offer);
    if (!trip || trip.depart <= now) return;
    const group = examples.get(trip.origin) || [];
    if (group.length >= 12) return;
    group.push({ ...trip, strength });
    seen.add(offer.id);
    examples.set(trip.origin, group);
  }
  for (const offer of saved.slice(-12).reverse()) add(offer, 2);
  for (const {offer, at} of recent.slice(0, 8)) {
    const age = (now - at) / 86400000;
    if (age >= 0 && age <= 30) add(offer, 1 / (1 + age / 7));
  }

  return offer => {
    const group = examples.get(offer?.origin_city_code || offer?.origin_airport);
    if (!group) return 0;
    const trip = flight(offer);
    if (!trip || trip.depart <= now) return 0;
    let sum = 0, evidence = 0, climate = 0, climateEvidence = 0;
    for (const sample of group) {
      // Более дешёвый билет не теряет вес. Вдвое дороже — без прибавки за цену.
      const price = trip.price && sample.price ? Math.max(0, 2 - Math.max(1, trip.price / sample.price)) : 0;
      const duration = trip.hours && sample.hours ? Math.min(trip.hours / sample.hours, sample.hours / trip.hours) : 0;
      const direct = trip.direct && sample.direct ? 1 : 0;
      sum += sample.strength * (.45 * price + .35 * duration + .2 * direct);
      evidence += sample.strength;
      if (Number.isFinite(trip.temperature) && Number.isFinite(sample.temperature)) {
        const distance = Math.abs(trip.temperature - sample.temperature);
        climate += sample.strength * Math.max(0, 1 - distance / 12);
        climateEvidence += sample.strength;
      }
    }
    // Один случайный просмотр слабее нескольких сохранённых вариантов.
    const fit = sum / (1 + evidence);
    // Один просмотр не означает предпочтения погоды. Бонус ограничен 0,10.
    return climateEvidence < 2 ? fit : Math.min(.999, fit + .1 * climate / (1 + climateEvidence));
  };
}

export function discovery(favorites, recent, storage, travel = () => 0) {
  const theme = affinity(favorites.filter(recommendable), recent.filter(recommendable));
  const memory = new Map();
  return (key, items, code, immediate = false) => {
    items = items.filter(item => recommendable(code(item)));
    if (items.length < 2) return items;
    const name = 'aviator.rotation.' + key;
    if (!memory.has(name)) {
      let last;
      try { last = JSON.parse(storage()?.getItem(name)); } catch { /* Хранилище отключено. */ }
      const trio = value => Array.isArray(value) ? value.filter(c => typeof c === 'string').slice(0, 3) : [];
      memory.set(name, { last: trio(last?.last ?? last), older: trio(last?.older), random: [] });
    }
    const { last, older, random } = memory.get(name);
    let i = 0;
    // При наличии личных примеров уменьшаем вклад общего спроса для всего ряда.
    const scores = new Map(items.map(item => [item, travel(item)]));
    const personalized = items.some(item => scores.get(item) > 0);
    const weight = (city, item) => theme(city, personalized ? .2 : 1) + scores.get(item);
    const ordered = immediate || last.length || personalized
      ? rotate(items, code, weight, last, () => {
          if (i === random.length) random.push(Math.random());
          return random[i++];
        }, older)
      : items;
    // Повторные рейсы в тот же город остаются доступны за первой тройкой.
    const first = new Set(), front = [], rest = [];
    for (const item of ordered) {
      const city = code(item);
      if (first.size < 3 && !first.has(city)) {
        first.add(city);
        front.push(item);
      } else rest.push(item);
    }
    try { storage()?.setItem(name, JSON.stringify({ last: [...first], older: last })); } catch { /* Частный режим. */ }
    return front.concat(rest);
  };
}
