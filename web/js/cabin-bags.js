import { fares, matchesFare } from './lib/airline-fares.js';
import { carriers, fits, groupFor } from './lib/cabin-bags.js';
import { $, esc } from './lib/ui.js';

const groups = [
  ['large', 'Большая ручная кладь', 'от 55 × 40 × 23 см'],
  ['regular', 'Средняя ручная кладь', 'длинная сторона 50–56 см'],
  ['compact', 'Компактная сумка', 'до 45 см по длинной стороне'],
];
const search = $('carrier');
const form = $('bag-form');
const tables = $('bag-tables');
const requested = new URLSearchParams(location.search).get('airline')?.toUpperCase();
const selected = carriers.find(([code]) => code === requested);
if (selected) search.value = selected[1];
let bag;
let cabin = Boolean(selected);
const options = [...document.querySelectorAll('.fare-options input')];

function fareRow([code, name], [fare, ...values], index) {
  const { url, note } = fares[code];
  const id = 'fare-' + code + '-' + index;
  const labels = ['Багаж', 'Обмен', 'Возврат', 'Выбор места'];
  return `<tr class="bag-row">
    <th scope="row"><button type="button" aria-expanded="false" aria-controls="${id}">
      <img width="34" height="34" src="/airlines/${code}.png" alt="">
      <span>${esc(name)}<small>${esc(fare)}</small></span></button></th>
    ${values.map((value,i) => `<td class="term" data-label="${labels[i]}"><span class="${!value ? 'absent' : ['Включён','Без сбора'].includes(value) || !i ? 'included' : ''}">${esc(value || 'Нет')}</span></td>`).join('')}
    <td class="bag-arrow" aria-hidden="true"></td></tr>
    <tr hidden id="${id}"><td colspan="6"><p>${esc(note)}</p>
    <a target="_blank" rel="noopener" href="${esc(url)}">Условия тарифа ↗</a></td></tr>`;
}

function renderFares(items) {
  const filters = Object.fromEntries(options.map(input => [input.name, input.checked]));
  $('clear').hidden = !search.value && !options.some(input => input.checked);
  const groups = items.filter(([code]) => fares[code]).map(item =>
    fares[item[0]].rows.filter(row => matchesFare(row, filters)).map((row,i) => fareRow(item,row,i))
  ).filter(rows => rows.length);
  $('bag-result').textContent = `Авиакомпаний — ${groups.length}, тарифов — ${groups.flat().length}`;
  tables.innerHTML = groups.length ? `<section class="bag-group fare-table">
    <table aria-label="Тарифы экономкласса"><thead><tr><th>Авиакомпания</th><th>Багаж</th>
    <th>Обмен</th><th>Возврат</th><th>Выбор места</th><th aria-label="Подробнее"></th></tr></thead>
    <tbody>${groups.flat().join('')}</tbody></table></section>`
    : '<p class="bag-empty">' + (items.length && items.every(([code]) => !fares[code])
      ? 'Тарифы пока не проверены. Перейдите в раздел «Ручная кладь», чтобы посмотреть нормы.'
      : 'Нет совпадений. Измените поиск или снимите фильтры.') + '</p>';
}

const normal = value => value.trim().toLowerCase().replaceAll('ё', 'е');
function row([code, name, sides, kg, fare, price, detail, source, feeSource]) {
  const size = sides.join(' × ') + ' см';
  const weight = kg === null ? 'Без лимита' : kg ? kg + ' кг' : 'Уточнить';
  return `<tr class="bag-row">
    <th scope="row"><button type="button" aria-expanded="false" aria-controls="info-${code}">
      <img width="34" height="34" src="/airlines/${code}.png" alt="">
      <span>${esc(name)}<small>${esc(fare)}</small></span></button></th>
    <td class="bag-size">${size}</td><td class="bag-weight">${weight}</td>
    <td class="bag-price">${price}</td><td class="bag-arrow" aria-hidden="true"></td></tr>
    <tr hidden id="info-${code}"><td colspan="5"><p>${esc(detail)}</p>
    <a target="_blank" rel="noopener" href="${esc(source)}">Правила перевозчика ↗</a>
    ${feeSource ? `<a target="_blank" rel="noopener" href="${esc(feeSource)}">Условия доплаты ↗</a>` : ''}</td></tr>`;
}

function render() {
  const q = normal(search.value);
  $('tariffs').setAttribute('aria-pressed', String(!cabin));
  $('cabin').setAttribute('aria-pressed', String(cabin));
  $('fare-tools').hidden = $('fare-note').hidden = cabin;
  $('measure').hidden = $('bag-note').hidden = !cabin;
  $('weight-note').hidden = !cabin || !bag;
  const exact = carriers.find(([code]) => code.toLowerCase() === q);
  const items = carriers.filter(item => (exact ? item === exact : normal(item[1]).includes(q))
    && (!cabin || !bag || fits(item, bag.slice(0, 3), bag[3])));
  if (!cabin) return renderFares(items);
  $('clear').hidden = !bag && !search.value;
  $('bag-result').textContent = bag
    ? `${bag.slice(0,3).join(' × ')} см, ${bag[3]} кг. По указанным нормам — ${items.length}`
    : `Авиакомпаний — ${items.length}`;
  tables.innerHTML = groups.map(([key, title, caption]) => {
    const rows = items.filter(item => groupFor(item) === key);
    if (!rows.length) return '';
    return `<section class="bag-group ${key}"><header><h2>${title}</h2><span>${caption}</span></header>
      <table aria-label="${title}"><thead><tr><th>Авиакомпания</th><th>Габариты</th><th>Вес</th><th>Доплата</th><th aria-label="Подробнее"></th></tr></thead>
      <tbody>${rows.map(row).join('')}</tbody></table></section>`;
  }).join('') || '<p class="bag-empty">Нет совпадений. Проверьте название, размеры или вес.</p>';
}

tables.addEventListener('click', event => {
  const line = event.target.closest('.bag-row');
  if (!line) return;
  const button = line.querySelector('button');
  const panel = $(button.getAttribute('aria-controls'));
  panel.hidden = !panel.hidden;
  button.setAttribute('aria-expanded', String(!panel.hidden));
});
$('measure').onclick = () => {
  form.hidden = !form.hidden;
  $('measure').setAttribute('aria-expanded', String(!form.hidden));
  if (!form.hidden) form.querySelector('input').focus();
};
form.onsubmit = event => {
  event.preventDefault();
  bag = [...form.querySelectorAll('input')].map(input => input.valueAsNumber);
  form.hidden = true;
  $('measure').setAttribute('aria-expanded', 'false');
  $('measure').focus();
  render();
};
$('tariffs').onclick = () => {
  cabin = false;
  form.hidden = true;
  $('measure').setAttribute('aria-expanded', 'false');
  render();
};
$('cabin').onclick = () => { cabin = true; render(); };
$('fare-tools').onchange = render;
search.oninput = render;
$('clear').onclick = () => {
  search.value = '';
  if (cabin) {
    bag = null;
    form.reset();
  } else {
    options.forEach(input => { input.checked = false; });
  }
  search.focus();
  render();
};
render();
