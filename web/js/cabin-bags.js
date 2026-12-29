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
  $('weight-note').hidden = !bag;
  const items = carriers.filter(item => (item[0].toLowerCase() === q || normal(item[1]).includes(q))
    && (!bag || fits(item, bag.slice(0, 3), bag[3])));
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
search.oninput = render;
$('clear').onclick = () => {
  search.value = '';
  bag = null;
  form.reset();
  search.focus();
  render();
};
render();
