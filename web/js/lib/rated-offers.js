import { recommendable } from './catalog.js';
import { cityViews } from './portrait.js';
import { esc, icon } from './ui.js';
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
    hours: x.stay, tags: w.themes || [], url: w.url, cheaperParis: w.cheaperParis,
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
  value: 'Выше города, где больше занятий при меньшей цене билета.',
  short: 'От 36 до 60 часов на месте, по рейтингу поездки.',
  weather: 'Климат в текущем месяце от 8 из 10 по многолетним нормам.',
  beauty: 'Атмосфера от 7 и билеты до медианы выборки.',
  month: 'По рейтингу города в текущем месяце.',
  paris: 'История и романтика, атмосфера и досуг от 7. Расходы на месте ниже парижских по Budget Your Trip.',
};

const themes = { ...collections, value: 'Больше впечатлений за свои деньги' };

function ratedCard(item, origin, open) {
  const { offer, code, city, price } = item;
  const { out, back } = facts(offer);
  const score = decimal(city);
  const views = cityViews(code);
  const src = code === 'IST' ? '/photos/ideas/IST.jpg' : views[1] || views[0];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rated-card';
  button.innerHTML = `<img loading="lazy" decoding="async" alt="" src="${esc(src)}">
    <span class="rated-grade" data-score="${Math.floor(city * 2)}"><span class="sr-only">Рейтинг города </span>${score}/10</span>
    <strong>${esc(offer.city)}</strong><b>${esc(fmtMoney(price))}</b>
    <small>${origin ? '' : 'Вылет из города ' + esc(offer.origin_city) + ', '}${esc(shortRange(out.key, back.key))}</small>`;
  const image = button.querySelector('img');
  image.onerror = () => { image.hidden = true; };
  button.onclick = () => open(offer);
  return button;
}

export function addCollections(section, offers, budget, open, fromNames) {
  offers = offers.filter(offer => recommendable(offer.city_code) && facts(offer).dep > Date.now());
  if (!offers.length) return;
  const first = offers[0];
  const singleOrigin = offers.every(o => o.origin_city === first.origin_city);
  const from = fromNames.get(first.origin_city_code);
  const origin = singleOrigin ? (from ? 'Из ' + from : 'Город вылета — ' + first.origin_city) : '';
  const box = document.createElement('section');
  box.className = 'rated-collections';
  box.setAttribute('aria-label', 'Подборки по рейтингу');
  const heading = section.querySelector('.results-head') ? 'h3' : 'h2';
  box.innerHTML = `<header><${heading} class="rated-title">${themes.value}</${heading}>
    <label>Сменить подборку ${icon('chevron-down')}
      <select aria-label="Сменить подборку">${Object.entries(themes).map(([key, name]) =>
        `<option value="${key}"${key === 'value' ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select>
    </label></header>
    <p>${origin ? esc(origin) + ', туда и обратно' : 'Билеты туда и обратно'}</p>
    <div class="rated-output" aria-live="polite"></div>
    <footer><span></span><details><summary>Как считаем рейтинг</summary>
      <p>На фото указана оценка города из 10 за месяц поездки. Порядок городов зависит от темы подборки.</p>
    </details></footer>`;
  section.append(box);
  const select = box.querySelector('select');
  const output = box.querySelector('.rated-output');
  let loading;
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
  async function show() {
    const kind = select.value;
    box.querySelector('.rated-title').textContent = themes[kind];
    box.querySelector('footer span').textContent = reasons[kind];
    if (!loading) output.textContent = 'Сравниваем билеты…';
    loading ??= load();
    const rows = await loading;
    if (!box.isConnected || select.value !== kind) return;
    const current = zoned(new Date(), 'Europe/Moscow').key.slice(0, 7);
    const list = rank(kind, rows, current).slice(0, 8);
    if (!list.length) {
      output.textContent = rows.length ? 'Подходящих билетов пока нет. Попробуйте другую подборку.' : 'Для этих рейсов пока нет оценок городов.';
      return;
    }
    const cards = list.map(item => ratedCard(item, origin, open));
    output.replaceChildren(...cards.slice(0, 2));
    if (cards.length > 2) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'rated-more';
      more.textContent = 'Показать ещё ' + (cards.length - 2);
      more.onclick = () => {
        more.replaceWith(...cards.slice(2));
        cards[2].focus({ preventScroll: true });
      };
      output.append(more);
    }
  }
  // Данные нужны только при приближении к подборке. Запросы к уже открытым городам берём из общего кеша.
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    show();
  }, { rootMargin: '400px' });
  observer.observe(box);
  select.onchange = () => {
    observer.disconnect();
    show();
  };
}
