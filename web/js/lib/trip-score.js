export function basket({ days, night, meal, bus, fun }) {
  if (![2, 3].includes(days) || [night, meal, bus, ...(fun == null ? [] : [fun])].some(n => !Number.isFinite(n) || n < 0)) return null;
  const hotel = night * (days - 1), meals = 2 * days * meal, transport = 2 * days * bus;
  const subtotal = hotel + meals + transport;
  return { hotel, meals, transport, subtotal, total: fun == null ? null : subtotal + fun };
}

export function tripScore({ city, price, budget, hours, minutes, stops }) {
  if (![city, price, budget, hours, minutes, stops].every(Number.isFinite) ||
      price <= 0 || budget <= 0 || hours <= 0 || minutes <= 0 || stops < 0) return null;
  const fare = Math.min(10, 7 * budget / price);
  const stay = Math.min(10, 10 * hours / 48);
  const route = 10 / (1 + minutes / 600 + stops / 2);
  const score = .5 * city + .2 * fare + .15 * stay + .15 * route;
  return { score, fare, stay, route };
}

export const collections = {
  hidden: 'Недооценённые города', value: 'Максимум впечатлений за свои деньги',
  short: 'Лучшие города на 48 часов', weather: 'Куда сейчас за хорошей погодой',
  beauty: 'Красивые города с дешёвыми билетами', month: 'Куда полететь в этом месяце',
  paris: 'Похож на Париж, но дешевле',
};

export function rank(kind, rows, thisMonth) {
  const valid = rows.filter(r => Number.isFinite(r.city) && r.price > 0);
  const prices = valid.map(r => r.price).sort((a, b) => a - b);
  const median = prices[Math.floor((prices.length - 1) / 2)];
  function metric(r) {
    switch (kind) {
      case 'hidden': return r.city >= 7 && Number.isFinite(r.popularity) && r.popularity <= 6 ? r.city - r.popularity : null;
      case 'value': return Number.isFinite(r.activities) ? r.activities / r.price : null;
      case 'short': return r.hours >= 36 && r.hours <= 60 ? r.trip : null;
      case 'weather': return r.period === thisMonth && r.climate >= 8 ? r.climate : null;
      case 'beauty': return r.price <= median && r.beauty >= 7 ? r.beauty : null;
      case 'month': return r.period === thisMonth ? r.city : null;
      case 'paris': return r.code !== 'PAR' && r.tags.includes('history') && r.tags.includes('romance')
        && r.beauty >= 7 && r.activities >= 7 && r.cheaperParis ? r.city : null;
    }
  }
  const seen = new Set();
  return valid.map(r => ({ ...r, metric: metric(r) })).filter(r => Number.isFinite(r.metric))
    .sort((a, b) => b.metric - a.metric || a.price - b.price)
    .filter(r => !seen.has(r.code) && seen.add(r.code));
}
