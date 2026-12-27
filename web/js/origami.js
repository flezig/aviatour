import { addDays } from './lib/format.js';
import { adMark } from './lib/ui.js';
import { partnerLink } from './lib/links.js';

const tabs = [...document.querySelectorAll('.service-tabs [role=tab]')];
const intro = document.querySelector('.intro');
const heading = intro.querySelector('h1');
const lead = intro.querySelector('.intro-lead');
const labels = {
  stays: ['Где остановиться', 'Выберите город, даты проживания и количество гостей.'],
  cars: ['Аренда авто', 'Раздел в бета-версии. Пока можно выбрать параметры аренды, бронирование недоступно.'],
  tours: ['Пакетные туры', 'Выберите страну. Даты и состав туристов укажите на Travelata.']
};
let selected = 'flights';
function sizeHero() {
  if (selected === 'flights') {
    if (!document.querySelector('.search--collapsed')) return;
  }
  const active = tabs.find(t => t.getAttribute('aria-selected') === 'true');
  let panel = document.getElementById(active.getAttribute('aria-controls'));
  // Фотография заканчивается под поиском, независимо от длины списка отелей.
  if (selected === 'stays' && !document.getElementById('stayResults')?.hidden) {
    panel = panel.querySelector('.stay-meta:has(> p:not([hidden]))') ?? panel.querySelector('#hotelSearch') ?? panel;
  }
  if (panel.offsetHeight) document.documentElement.style.setProperty('--hero-h', (panel.getBoundingClientRect().bottom + scrollY + 28) + 'px');
}
function choose(tab) {
  selected = tab.dataset.service;
  if (location.hash.startsWith('#fav') && !document.body.classList.contains('has-hero')) { location.assign('/?service=' + selected); return; }
  const flight = selected === 'flights';
  for (const button of tabs) {
    const on = button === tab;
    button.setAttribute('aria-selected',String(on));
    button.tabIndex = on ? 0 : -1;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !on;
  }
  document.body.classList.toggle('other-service', !flight);
  intro.hidden = flight;
  lead.hidden = selected === 'stays' && document.getElementById('stayCities') !== null;
  if (!flight) [heading.textContent, lead.textContent] = labels[selected];
  requestAnimationFrame(sizeHero);
}
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener('click', () => choose(tab));
  tab.addEventListener('keydown', e => {
    const n = { ArrowRight:(i+1)%4, ArrowLeft:(i+3)%4, Home:0, End:3 }[e.key];
    if (n === undefined) return;
    e.preventDefault(); tabs[n].focus(); choose(tabs[n]);
  });
}
const tourOrigin = document.getElementById('tourOrigin');
if (tourOrigin) {
  const flightOrigin = document.getElementById('originLabel');
  const countries = document.getElementById('tourCountries');
  const prompt = document.getElementById('tourOriginPrompt');
  const links = countries.querySelectorAll('[data-tour-path]');
  const origins = new Map([['MOW', 'https://travelata.ru'], ['LED', 'https://spb.travelata.ru']]);
  let chosenLocally = false;

  function renderTours() {
    const origin = origins.get(tourOrigin.value);
    for (const link of links) {
      if (origin) link.href = origin + link.dataset.tourPath;
      else link.removeAttribute('href');
    }
    countries.hidden = !origin;
    prompt.hidden = Boolean(origin);
  }

  function syncTourOrigin() {
    if (chosenLocally) return;
    const city = flightOrigin.dataset.city;
    tourOrigin.value = origins.has(city) ? city : '';
    renderTours();
  }

  tourOrigin.addEventListener('change', () => {
    chosenLocally = true;
    renderTours();
  });
  new MutationObserver(syncTourOrigin).observe(flightOrigin, { attributeFilter: ['data-city'] });
  syncTourOrigin();
}
function futureDay(days) {
  const d = new Date(); d.setDate(d.getDate()+days);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
for (const form of document.querySelectorAll('.service-form')) {
  const start = form.elements.start, end = form.elements.end;
  const isHotel = form.id === 'hotelSearch';
  const firstCheckout = () => isHotel && start.value ? addDays(start.value, 1) : start.value;
  start.min = futureDay(0); start.value = futureDay(14); end.min = firstCheckout(); end.value = futureDay(21);
  const status = form.nextElementSibling;
  if (isHotel) status.insertAdjacentHTML('afterend', adMark('aviasales'));
  form.addEventListener('input', () => {
    status.hidden = true; end.min = firstCheckout();
    if (start.value && end.value && end.value < end.min) end.value = end.min;
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (isHotel) {
      const city = form.elements.place.value;
      const query = new URLSearchParams({
        location_type: 'city', checkin: start.value, checkout: end.value, adults: form.elements.adults.value
      });
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const response = await fetch('/data/hotel-locations.json');
        if (!response.ok) throw new Error('locations');
        const locationId = (await response.json())[city];
        if (!Number.isInteger(locationId)) throw new Error('city');
        query.set('location_id', locationId);
        const href = partnerLink('https://www.aviasales.ru/hotels/search?' + query, { kind: 'hotels', city, page: 'home', block: 'stay' });
        if (!href) throw new Error('url');
        location.assign(href);
      } catch {
        status.textContent = 'Не удалось открыть поиск жилья. Попробуйте ещё раз.';
        status.hidden = false;
      } finally {
        submit.disabled = false;
      }
      return;
    }
    status.textContent = 'Это предпросмотр вкладки. Поиск предложений пока не подключён.';
    status.hidden = false;
  });
}
window.addEventListener('resize', sizeHero);
const observer = new ResizeObserver(() => { if (selected !== 'flights') sizeHero(); });
document.querySelectorAll('.service-panel').forEach(panel => observer.observe(panel));
const requested = new URLSearchParams(location.search).get('service');
const initial = tabs.find(tab => tab.dataset.service === requested);
if (initial) choose(initial);
