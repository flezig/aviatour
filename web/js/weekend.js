import { initInterests } from './lib/preferences.js';
import { basket } from './lib/trip-score.js';
import './site.js';
import { stayOptions, selectStays } from './lib/stay-results.js';

function showNature() {
  if (location.hash === '#nature') {
    const nature = document.getElementById('nature');
    nature.open = true;
    nature.scrollIntoView({block:'center'});
  }
}
showNature();
window.addEventListener('hashchange', showNature);

const picker = document.querySelector('#weekend-picker');
picker.addEventListener('submit', event => {
  event.preventDefault();
  const url = new URL(location.href);
  url.pathname = '/weekend/' + picker.elements.city.value;
  const [year, month] = picker.elements.period.value.split('-');
  url.searchParams.set('month', month);
  url.searchParams.set('year', year);
  location.assign(url);
});
const change = document.querySelector('#wk-change');
change.hidden = false;
change.setAttribute('aria-controls', picker.id);
change.setAttribute('aria-expanded', 'false');
change.addEventListener('click', () => {
  picker.hidden = !picker.hidden;
  change.setAttribute('aria-expanded', String(!picker.hidden));
  change.textContent = picker.hidden ? 'Изменить' : 'Закрыть';
});

const dates = document.querySelector('#weekend-stay');
if (dates) {
  const output = dates.querySelector('output');
  const link = dates.querySelector('a');
  const useQuote = document.createElement('button');
  useQuote.type = 'button';
  useQuote.className = 'btn-inline';
  useQuote.textContent = 'Взять тариф для расчёта на три дня';
  useQuote.hidden = true;
  dates.append(useQuote);
  let revision = 0;
  async function update() {
    const current = ++revision;
    useQuote.hidden = true;
    const checkin = dates.querySelector('input').value;
    link.href = '/?service=stays&stay-city=' + dates.dataset.city;
    output.textContent = '';
    if (!checkin || !dates.querySelector('input').validity.valid) return;
    const checkout = new Date(Date.parse(checkin) + 2 * 86400000).toISOString().slice(0, 10);
    const stay = { city: dates.dataset.city, adults: 1, ages: [], checkin, checkout };
    link.href += '&checkin=' + checkin + '&checkout=' + checkout + '&adults=1';
    output.textContent = 'Проверяем тарифы…';
    try {
      const [catalog, rates] = await Promise.all(['stay-catalog', 'stay-rates'].map(async name => {
        const response = await fetch('/data/' + name + '.json', {cache: 'no-store'});
        if (!response.ok) throw Error();
        return response.json();
      }));
      if (current !== revision) return;
      const { variants } = stayOptions(catalog, rates.quotes, stay);
      const best = selectStays(variants.filter(v => v.quote), [], 'price')[0];
      if (!best) {
        output.textContent = 'Подтверждённых тарифов на эти даты нет.';
        return;
      }
      output.textContent = best.hotel.name + ' — ' + (best.price / 100).toLocaleString('ru-RU') + ' ₽ за две ночи со сборами.';
      useQuote.hidden = false;
      useQuote.onclick = () => {
        if (current !== revision || Date.now() >= best.quote.until) return;
        const calculator = document.querySelector('.trip-calc');
        calculator.querySelector('[name=days]').value = '3';
        calculator.querySelector('[name=night]').value = best.price / 200;
        calculator.dispatchEvent(new Event('input'));
        calculator.scrollIntoView({ block: 'nearest' });
      };
      setTimeout(() => {
        if (revision !== current) return;
        useQuote.hidden = true;
        output.textContent = 'Срок тарифа истёк. Проверьте цену в подборке.';
      }, Math.max(0, best.quote.until - Date.now()));
    } catch {
      if (current === revision) output.textContent = 'Не удалось проверить тарифы.';
    }
  }
  dates.querySelector('input').addEventListener('change', update);
}

initInterests(document);
for (const calc of document.querySelectorAll('.trip-calc')) {
  function calculate() {
    const values = Object.fromEntries(Array.from(calc.querySelectorAll('[name]'), field =>
      [field.name, field.value === '' ? null : Number(field.value)]));
    const amount = basket(values);
    const currency = n => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
    const out = calc.querySelector('output');
    if (!amount) {
      out.textContent = 'Укажите стоимость ночи, питания и проезда. Суммы не могут быть отрицательными.';
      return;
    }
    const total = amount.total == null ? 'Без развлечений ' + currency(amount.subtotal) : 'Всего ' + currency(amount.total);
    out.textContent = `Жильё ${currency(amount.hotel)}, питание ${currency(amount.meals)}, транспорт ${currency(amount.transport)}. По два приёма пищи и две поездки в день. ${total}`;
  }
  calc.addEventListener('input', calculate);
  calculate();
}
