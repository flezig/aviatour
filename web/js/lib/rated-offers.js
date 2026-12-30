import { esc } from './ui.js';
import { fmtMoney, zoned } from './format.js';
import { facts, shortRange } from './flight-results.js';
import { reportFor } from './city-rating.js';
import { collections, rank, tripScore } from './trip-score.js';

const decimal = value => value.toFixed(1).replace('.', ',');
function limit(offers, budget) {
  const prices = offers.map(o => o.price_minor).filter(n => n > 0).sort((a, b) => a - b);
  return budget ? budget * 100 : prices[Math.floor((prices.length - 1) / 2)];
}
async function row(offer, budget) {
  const x = facts(offer);
  const when = zoned(x.arr ?? x.dep, offer.destination_timezone);
  const report = await reportFor({ dataset: { ratingCity: offer.city_code, ratingMonth: when.month, ratingYear: when.year } });
  const w = report.weekend;
  if (!w) return null;
  const city = w.score;
  const stops = [offer.transfers, offer.return_transfers].every(Number.isInteger)
    ? offer.transfers + offer.return_transfers : null;
  const price = offer.price_minor;
  const parts = tripScore({ city, price, budget, hours: x.stay, minutes: x.flight, stops });
  return { offer, city, price, parts, trip: parts?.score, code: offer.city_code, period: when.key.slice(0, 7),
    hours: x.stay, tags: w.themes || [], url: w.url, coverage: w.coverage, cheaperParis: w.cheaperParis,
    ...Object.fromEntries(w.components.map(c => [c.key, c.score])) };
}

export async function showTripRating(box, offer, offers, budget) {
  const reference = limit(offers.length ? offers : [offer], budget);
  const data = await row(offer, reference).catch(() => null);
  if (!box.isConnected || !data) return;
  if (!data.parts) {
    box.textContent = 'Оценка поездки недоступна. Нужны рейтинг города, длительность обоих рейсов и пересадки.';
    return;
  }
  const { score, fare, stay, route } = data.parts;
  box.innerHTML = `<details><summary>Рейтинг поездки <b>${decimal(score)}/10</b></summary>
    <p>Город (50%) — ${decimal(data.city)}. Билеты (20%) — ${decimal(fare)} относительно
    ${budget ? 'лимита' : 'середины цен в выборке'} ${fmtMoney(reference)}. Время на месте (15%) — ${decimal(stay)}.
    Дорога и пересадки (15%) — ${decimal(route)}.</p>
    <a class="btn-inline" href="${esc(data.url)}">Оценить расходы на месте</a></details>`;
}

const reasons = {
  hidden: 'От 7 за город и до 6 за популярность.',
  value: 'Балл досуга на рубль стоимости перелёта.',
  short: 'От 36 до 60 часов на месте, по рейтингу поездки.',
  weather: 'Климат в текущем месяце от 8 из 10 по многолетним нормам.',
  beauty: 'Атмосфера от 7 и билеты до медианы выборки.',
  month: 'По рейтингу города в текущем месяце.',
  paris: 'История и романтика, атмосфера и досуг от 7. Расходы на месте ниже парижских по Budget Your Trip.',
};

export function addCollections(section, offers, budget, open) {
  if (!offers.length) return;
  const box = document.createElement('details');
  box.className = 'rated-collections';
  box.innerHTML = '<summary>Подборки по рейтингу</summary><nav>' +
    Object.entries(collections).map(([key, name]) => `<button type="button" class="chip" data-kind="${key}">${name}</button>`).join('') +
    '</nav><div aria-live="polite"></div>';
  section.append(box);
  const output = box.querySelector('div');
  let loading, selected;
  async function load() {
    const reference = limit(offers, budget);
    const queue = [...offers], rows = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (queue.length && box.isConnected) {
        const data = await row(queue.shift(), reference).catch(() => null);
        if (data) rows.push(data);
      }
    }));
    return rows;
  }
  box.querySelector('nav').onclick = async event => {
    const kind = event.target.dataset.kind;
    if (!kind) return;
    selected = kind;
    for (const button of box.querySelectorAll('[data-kind]')) button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    output.textContent = 'Сравниваем доступные билеты…';
    loading ??= load();
    const rows = await loading;
    if (selected !== kind) return;
    const current = zoned(new Date(), 'Europe/Moscow').key.slice(0, 7);
    const list = rank(kind, rows, current).slice(0, 8);
    output.innerHTML = `<p>${reasons[kind]}</p>`;
    if (!list.length) output.append('Среди этих билетов пока нет подходящих вариантов с достаточными данными.');
    for (const item of list) {
      const button = document.createElement('button');
      const x = facts(item.offer);
      button.type = 'button';
      button.textContent = `${item.offer.origin_city} → ${item.offer.city}, ${shortRange(x.out.key, x.back.key)}, ${fmtMoney(item.price)}. Город ${decimal(item.city)}/10, данные ${item.coverage}%`;
      button.onclick = () => open(item.offer);
      output.append(button);
    }
  };
}
