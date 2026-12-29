import './site.js';
import { stayOptions, selectStays } from './lib/stay-results.js';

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
  let revision = 0;
  async function update() {
    const current = ++revision;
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
      setTimeout(() => {
        if (revision === current) output.textContent = 'Срок тарифа истёк. Проверьте цену в подборке.';
      }, Math.max(0, best.quote.until - Date.now()));
    } catch {
      if (current === revision) output.textContent = 'Не удалось проверить тарифы.';
    }
  }
  dates.querySelector('input').addEventListener('change', update);
}
