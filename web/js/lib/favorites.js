// На всех экранах билет опознаётся по сохранённому id, даже если города и даты совпадают.
import { facts } from './flight-results.js';
import { portraitGroup } from './portrait.js';
import { esc, icon } from './ui.js';
import { fmtDay, fmtRange, fmtTime, moneyHtml, formatter, nightsLabel } from './format.js';

const dateTime = offer => {
  const dep = new Date(offer.departure_at);
  return fmtDay(dep, offer.origin_timezone) + ', ' + fmtTime(dep, offer.origin_timezone);
};
const dates = offer => fmtRange(new Date(offer.departure_at), new Date(offer.return_at), offer.origin_timezone, offer.destination_timezone);
const route = offer => [offer.origin_airport, offer.destination_airport].filter(Boolean).join(' → ');
export function hoursMinutes(minutes) {
  if (minutes == null) return 'Нет данных';
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours && hours + ' ч', (rest || !hours) && rest + ' мин'].filter(Boolean).join(' ');
}

// Даты вылета и возвращения читаем в местном календаре каждого аэропорта.
// Для далёких друг от друга поездок не сжимаем несколько месяцев в одну неделю.
function schedule(chosen, { detailed, airlineLabel, transferLabel, hourCost }, ticket) {
  const trips = chosen.map(facts);
  const day = date => Date.parse(date.key) / 86400000;
  const start = Math.min(...trips.map(x => day(x.out)));
  const count = Math.max(...trips.map(x => day(x.back))) - start + 1;
  const calendar = !detailed && count >= 2 && count <= 14 && trips.every(x => x.days >= 0);
  const columns = detailed ? ['На месте', 'В пути', 'Рейс'] : ['Поездка', 'На месте', 'Час поездки'];
  const header = calendar ? Array.from({ length: count }, (_, i) => {
    const date = new Date((start + i) * 86400000);
    const weekday = formatter('UTC', { weekday: 'short' }).format(date);
    const weekend = [0, 6].includes(date.getUTCDay());
    return `<time datetime="${date.toISOString().slice(0, 10)}"${weekend ? ' class="weekend"' : ''}>
      ${weekday} <b>${date.getUTCDate()}</b></time>`;
  }).join('') : columns.map(title => `<span>${title}</span>`).join('');
  const items = chosen.map((offer, i) => {
    const x = trips[i];
    const label = x.days > 0 ? nightsLabel(x.days) : '1 день';
    const duplicate = chosen.some(o => o.id !== offer.id && o.city === offer.city);
    const name = `<span class="schedule-name">${esc(offer.city)}${duplicate ? `<small>${esc(dateTime(offer))}</small>` : ''}</span>`;
    if (calendar) {
      const first = day(x.out) - start;
      const span = x.days + 1;
      return `<div class="trip-period">
        ${ticket(offer, true)}
        <div class="schedule-row" data-first="${first}" data-span="${span}">
          ${header}
          <span class="schedule-trip"></span>
          <span class="schedule-length">${label}</span>
        </div>
      </div>`;
    }
    const stay = hoursMinutes(x.stay == null ? null : Math.round(x.stay * 60));
    const flight = hoursMinutes(Number.isFinite(x.flight) ? x.flight : null);
    const cost = x.stay ? hourCost(x) : 'Нет данных';
    const cells = detailed
      ? [[stay, x.stay ? cost + ' за час' : ''], [flight, transferLabel(offer)],
         [[airlineLabel(offer), offer.flight_number].filter(Boolean).join(' '), route(offer)]]
      : [[label], [stay], [cost]];
    const values = cells.map(([value, note]) =>
      `<span>${esc(value)}${note ? `<small>${esc(note)}</small>` : ''}</span>`).join('');
    return `<div class="schedule-row">${name}<div class="schedule-values">${values}</div></div>`;
  }).join('');
  if (calendar) return items;
  return chosen.map(o => ticket(o, true)).join('') + `<div class="favorite-schedule">
    <div class="schedule-header">${header}</div>${items}</div>`;
}

const chooseButton = label => `<button class="favorite-link" type="button" data-choose-favorites aria-haspopup="dialog">${label}</button>`;
function removalNotice(removed) {
  return removed ? `<div class="favorite-undo"><span>Убрали билет — ${esc(removed.city)}, ${esc(dateTime(removed))}</span><button type="button" class="favorite-link" id="undoFavorite">Вернуть</button></div>` : '';
}
export function renderFavoriteList(section, offers, chosen, removed, recent, view) {
  const photos = portraitGroup();
  const header = `<header class="favorite-heading"><h1 id="favoriteTitle" tabindex="-1">Избранное</h1>
    <a class="favorite-link" href="/">${offers.length ? 'Найти ещё билеты' : 'Найти билеты'}</a></header>`;
  function ticket(offer, saved) {
    const { dep } = facts(offer);
    const time = fmtTime(dep, offer.origin_timezone);
    const origin = offer.origin_city || offer.origin_airport || '';
    const action = saved ? 'Убрать из избранного' : 'Добавить в избранное';
    const other = chosen.length === 2 && chosen.includes(offer) ? chosen.find(item => item !== offer) : null;
    const saving = other ? other.price_minor - offer.price_minor : 0;
    const sharedDeparture = offers.some(o => o.id !== offer.id && o.city === offer.city && o.departure_at === offer.departure_at);
    const flight = sharedDeparture && offer.flight_number ? 'рейс\u00a0' + offer.flight_number : '';
    const departure = [origin, 'вылет в ' + time, flight].filter(Boolean).join(', ');

    return `<article class="favorite-ticket">
      ${photos(offer)}
      <div class="favorite-info">
        <div class="favorite-title">
          <h3><button type="button" class="favorite-open" data-offer="${esc(offer.id)}" aria-label="${esc([offer.city, dateTime(offer), offer.flight_number].filter(Boolean).join(', '))}">${esc(offer.city)}</button></h3>
          <button type="button" class="fav fav--inline" data-fav="${esc(offer.id)}" aria-pressed="${saved}" aria-label="${action} — ${esc(offer.city)}, ${esc(dateTime(offer))}">${icon('heart')}</button>
        </div>
        <span>${esc(dates(offer))}</span>
        <span class="favorite-route" title="${esc(route(offer))}">${esc(departure)}</span>
        <strong><span class="sr-only">${saved ? 'Сохранённая цена' : 'При просмотре'} </span>${moneyHtml(offer.price_minor)}</strong>
        ${saving > 0 ? `<small>на ${moneyHtml(saving)} дешевле</small>` : ''}
      </div>
    </article>`;
  }
  const group = (items, saved = true) => `<div class="favorite-list">${items.map(o => ticket(o, saved)).join('')}</div>`;
  const others = offers.filter(o => !chosen.includes(o));
  let content = header + removalNotice(removed);
  if (chosen.length === 1) content += group(chosen);
  if (chosen.length > 1) {
    content += `<section class="favorite-board" aria-label="Сравнение билетов">
      <nav class="favorite-switch" aria-label="Что сравнить">
        <a href="#fav"${view.detailed ? '' : ' aria-current="page"'}>Даты</a>
        <a href="#fav/compare"${view.detailed ? ' aria-current="page"' : ''}>Детали</a>
        ${offers.length > 2 ? chooseButton('Выбрать билеты') : ''}
      </nav>
      ${schedule(chosen, view, ticket)}
    </section>`;
    if (others.length) content += '<h2>Остальные билеты</h2>' + group(others);
  }
  if (recent.length) {
    content += `<section class="favorite-recent"><h2>${offers.length ? 'С чем сравнить?' : 'Недавно смотрели'}</h2>
      <p>Нажмите на сердце, чтобы ${offers.length ? 'сравнить билеты' : 'сохранить билет здесь'}.</p>${group(recent, false)}</section>`;
  } else if (!offers.length) {
    content += `<section class="favorite-empty"><div><h2>Сохраните первый билет</h2>
      <p>Нажмите на сердце у рейса, чтобы вернуться к нему позже или сравнить с другим.</p></div>
      <div aria-hidden="true">${photos({ city: 'Будапешт', city_code: 'BUD' })}${photos({ city: 'Стамбул', city_code: 'IST' })}</div></section>`;
  }
  section.innerHTML = content;
  // CSP сайта блокирует атрибуты style в HTML. Задаём свойства сетки через CSSOM.
  const table = section.querySelector('.favorite-schedule');
  if (table) table.style.setProperty('--rows', chosen.length + 1);
  for (const row of section.querySelectorAll('.trip-period .schedule-row')) {
    const count = row.querySelectorAll('time').length;
    const first = Number(row.dataset.first);
    const span = Number(row.dataset.span);
    row.style.setProperty('--days', count);
    row.querySelector('.schedule-trip').style.gridColumn = `${first + 1} / span ${span}`;
    const length = row.querySelector('.schedule-length');
    length.style.setProperty('--at', 100 * (first + span / 2) / count + '%');
    length.style.gridRow = span * 4 < count ? '3' : '2';
  }
}

export function favoriteOptions(offers, ids) {
  return offers.map(offer => `<label class="favorite-option"><input type="checkbox" value="${esc(offer.id)}" ${ids.includes(offer.id) ? 'checked' : ''}>
    <span><b><span class="favorite-option-city">${esc(offer.city)}</span>, ${moneyHtml(offer.price_minor)}</b><small>${esc([dates(offer), fmtTime(new Date(offer.departure_at), offer.origin_timezone), route(offer), offer.flight_number].filter(Boolean).join(', '))}</small></span></label>`).join('');
}
