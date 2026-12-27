import { nightsLabel, fmtDay, fmtRange, zoned, localZone } from './lib/format.js';
import { passengerLabel, passengersFromParams } from './lib/passengers.js';
import { $, adMark, esc } from './lib/ui.js';
import { partnerLink } from './lib/links.js';
import { openStayCalendar } from './lib/stay-calendar.js';
import { createStayFeed, locateStayCity } from './lib/stay-feed.js';
import { NEAR_METERS } from './lib/stay-results.js';

const form = $('hotelSearch');
const citiesDialog = $('stayCities');
if (form && citiesDialog) setupStays();

function setupStays() {
  const place = form.querySelector('.stay-place');
  const checkin = form.querySelector('[data-stay-date=checkin]');
  const guests = form.elements.adults;
  const submit = form.querySelector('[type=submit]');
  const quick = $('stayQuick');
  const partner = $('stayPartner');
  const feed = createStayFeed();
  const nearButtons = document.querySelectorAll('[data-stay-near]');
  const quickNear = quick.querySelector('[data-stay-near]');
  const panel = $('panel-stays');
  let autoStarted = false;
  let point = null;
  let attempt = 0;
  const query = $('stayCityQuery');
  const list = $('stayCityList');
  const storageKey = 'aviator.stay';
  const url = new URL(location.href);
  const fromTrip = url.searchParams.get('service') === 'stays' && url.searchParams.has('stay-city');

  let stored;
  try { stored = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* Достаточно состояния формы. */ }
  const source = fromTrip ? {
    city: url.searchParams.get('stay-city'),
    checkin: url.searchParams.get('checkin'),
    checkout: url.searchParams.get('checkout'),
    ...passengersFromParams(url.searchParams)
  } : stored;
  const date = key => new Date(key + 'T00:00:00Z');
  const today = zoned(new Date(), localZone).key;
  const validDate = key => /^\d{4}-\d{2}-\d{2}$/.test(key) && Number.isFinite(+date(key)) && date(key).toISOString().startsWith(key) && key >= today;
  const stay = {
    city: /^[A-Z]{3}$/.test(source?.city) ? source.city : '',
    checkin: validDate(source?.checkin) ? source.checkin : '',
    checkout: '',
    adults: Number.isInteger(source?.adults) && source.adults >= 1 && source.adults <= 9 ? source.adults : 1,
    ages: Array.isArray(source?.ages) ? source.ages.filter(age => Number.isInteger(age) && age >= 0 && age <= 11).slice(0, 8) : []
  };
  if (stay.checkin && validDate(source?.checkout) && source.checkout > stay.checkin) stay.checkout = source.checkout;
  let catalog;
  let request;
  const normalize = text => text.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();

  function loadCities() {
    if (!request) request = Promise.all(['cities', 'hotel-locations', 'origins'].map(async name => {
      const response = await fetch('/data/' + name + '.json');
      if (!response.ok) throw Error(name);
      return response.json();
    })).then(([directory, locations, origins]) => {
      const names = new Map([...origins.cities, ...directory.cities].map(city => [city.code, city.name]));
      catalog = Object.entries(locations).filter(([code, location]) => names.has(code) && Number.isInteger(location))
        .map(([code, location]) => ({ code, name: names.get(code), location }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      return catalog;
    }).catch(error => { request = null; throw error; });
    return request;
  }

  function status(message = '') {
    $('stayStatus').textContent = message;
    $('stayStatus').hidden = !message;
  }

  function save() {
    try { sessionStorage.setItem(storageKey, JSON.stringify(point ? { ...stay, city: '' } : stay)); return true; }
    catch { return false; }
  }

  function render() {
    const selected = catalog?.find(city => city.code === stay.city);
    const quickName = !catalog ? quick?.querySelector(`[data-stay-city="${stay.city}"]`)?.textContent.trim() : null;
    $('stayPlace').textContent = selected?.name ?? quickName ?? (stay.city && !catalog ? 'Загружаем город…' : 'Куда едете?');
    submit.textContent = selected && !stay.checkout ? 'Выбрать даты' : 'Показать отели';
    if (quick) quick.hidden = Boolean(selected || (stay.city && !catalog));
    $('stayCheckin').textContent = stay.checkin ? fmtDay(date(stay.checkin), 'UTC', true) : 'Выберите дату';
    $('stayCheckout').textContent = stay.checkout ? fmtDay(date(stay.checkout), 'UTC', true) : 'Выберите дату';
    guests.value = stay.adults;
    const count = stay.checkout ? Math.round((date(stay.checkout) - date(stay.checkin)) / 86400000) : 0;
    $('stayRange').textContent = count ? fmtRange(date(stay.checkin), date(stay.checkout), 'UTC', 'UTC') : '';
    $('stayDuration').textContent = count ? ', ' + nightsLabel(count) : '';
    $('stayFamily').textContent = stay.ages.length
      ? passengerLabel(stay) + '. В поиск передадим взрослых. Детей и их возраст добавьте на Авиасейлс.' : '';
    $('stayFamily').hidden = !stay.ages.length;
    feed(selected ? stay : { ...stay, city: '' }, point);
  }

  function changed() { status(); save(); render(); }

  function locationMessage(text) {
    if (!citiesDialog.open) { status(text); return; }
    $('stayGeoStatus').hidden = !text;
    $('stayGeoStatus').textContent = text;
  }

  function cancelLocation() {
    ++attempt;
    $('stayGeoStatus').hidden = true;
    if (quickNear.disabled) {
      status();
      quickNear.hidden = false;
    }
    for (const button of nearButtons) button.disabled = false;
  }

  function chooseCity(code, position = null) {
    cancelLocation();
    point = position;
    stay.city = code;
    changed();
  }

  function findNearby(automatic = false) {
    if (!window.isSecureContext || !navigator.geolocation) {
      quickNear.hidden = true;
      locationMessage('Геолокация недоступна. Выберите город.');
      return;
    }
    const token = ++attempt;
    for (const button of nearButtons) button.disabled = true;
    quickNear.hidden = true;
    locationMessage('Ищем отели рядом…');
    function fail(message, denied = false) {
      if (token !== attempt) return;
      cancelLocation();
      quickNear.hidden = denied;
      locationMessage(message + ' Выберите город.');
    }
    const failed = error => error?.code === 1 ? fail('Нет доступа к геопозиции.', true) :
      fail(error?.code === 3 ? 'Браузер не успел определить местоположение.' : 'Местоположение недоступно.');
    async function found({ coords }) {
      if (token !== attempt) return;
      if (!Number.isFinite(coords.accuracy) || coords.accuracy < 0 || coords.accuracy > 5000) { fail('Недостаточная точность геопозиции.'); return; }
      const position = { lat: coords.latitude, lon: coords.longitude };
      try {
        const [city, cities] = await Promise.all([locateStayCity(position), loadCities()]);
        if (token !== attempt || panel.hidden) return;
        if (!cities.some(item => item.code === city)) {
          fail('В нашей подборке пока нет отелей в пределах ' + NEAR_METERS / 1000 + ' км.');
          return;
        }
        chooseCity(city, position);
        if (citiesDialog.open) citiesDialog.close();
        if (!automatic) $('stayResults').focus({ preventScroll: true });
      } catch { fail('Не удалось загрузить отели.'); }
    }
    try {
      navigator.geolocation.getCurrentPosition(found, failed, {
        enableHighAccuracy: false, maximumAge: 60000, timeout: 9000
      });
    } catch { failed(); }
  }

  for (const button of nearButtons) button.addEventListener('click', () => findNearby());
  // Не запрашиваем геопозицию на соседних вкладках и не заменяем выбранный город.
  function syncLocation() {
    if (panel.hidden || location.hash.startsWith('#fav') || document.body.classList.contains('favorites-page')) {
      // Прерванный поиск возобновляем при возвращении. После отказа не спрашиваем повторно.
      if (quickNear.disabled) autoStarted = false;
      cancelLocation();
    } else if (!autoStarted && !stay.city && !document.hidden && !citiesDialog.open) {
      autoStarted = true;
      findNearby(true);
    }
  }
  const visibility = new MutationObserver(syncLocation);
  visibility.observe(panel, { attributeFilter: ['hidden'] });
  visibility.observe(document.body, { attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', syncLocation);
  window.addEventListener('pagehide', cancelLocation);

  function showCities() {
    if (!catalog) return;
    // Собираем список при первом открытии. При вводе сохраняем уже загруженные фото.
    if (!list.firstElementChild) {
      list.innerHTML = catalog.map(city => `<button class="airport-option" type="button" data-stay-city="${esc(city.code)}">
        <img src="/photos/s/${encodeURIComponent(city.code)}.webp" width="56" height="40" alt="" loading="lazy" decoding="async">
        <b>${esc(city.name)}</b></button>`).join('');
    }
    const term = normalize(query.value);
    citiesDialog.querySelector('[data-stay-near]').hidden = Boolean(term);
    for (const button of list.children) {
      const code = button.dataset.stayCity;
      button.hidden = !normalize(button.textContent).includes(term) && !normalize(code).includes(term);
      if (code === stay.city) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    list.scrollTop = 0;
    $('stayCityStatus').textContent = list.querySelector('button:not([hidden])') ? '' : 'Город не найден. Попробуйте другой город или курорт.';
  }

  async function openCities() {
    cancelLocation();
    query.value = '';
    citiesDialog.showModal();
    if (matchMedia('(pointer: coarse)').matches) citiesDialog.querySelector('[data-stay-near]').focus();
    else query.focus();
    if (catalog) { showCities(); return; }
    list.textContent = '';
    $('stayCityStatus').textContent = 'Загружаем города…';
    try { await loadCities(); showCities(); }
    catch { $('stayCityStatus').textContent = 'Не удалось загрузить города. Закройте список и откройте его ещё раз.'; }
  }

  guests.innerHTML = Array.from({ length: 9 }, (_, index) => {
    const adults = index + 1;
    return `<option value="${adults}">${passengerLabel({ adults, ages: [] })}</option>`;
  }).join('');
  guests.addEventListener('change', () => { stay.adults = Number(guests.value); changed(); });
  place.addEventListener('click', openCities);
  $('stayAllCities').addEventListener('click', openCities);
  query.addEventListener('input', () => { cancelLocation(); showCities(); });
  query.addEventListener('keydown', event => {
    if (!['Enter', 'ArrowDown'].includes(event.key) || event.isComposing) return;
    event.preventDefault();
    list.querySelector('button:not([hidden])')?.focus();
  });
  list.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    if (img.src.endsWith('.webp')) img.src = img.src.replace(/\.webp$/, '.jpg');
    else img.hidden = true;
  }, true);
  list.addEventListener('click', event => {
    const choice = event.target.closest('[data-stay-city]');
    if (!choice) return;
    chooseCity(choice.dataset.stayCity);
    citiesDialog.close();
  });
  citiesDialog.addEventListener('close', () => {
    cancelLocation();
    // close приходит асинхронно. Не отнимаем фокус у уже выбранного города или календаря.
    if (document.activeElement === document.body || document.activeElement === $('stayAllCities')) {
      place.focus({ preventScroll: true });
    }
  });

  function pickDates(trigger) {
    cancelLocation();
    openStayCalendar(trigger, { ...stay, step: trigger.dataset.stayDate }, dates => {
      Object.assign(stay, dates);
      changed();
    });
  }
  quick?.addEventListener('click', event => {
    const choice = event.target.closest('[data-stay-city]');
    if (!choice) return;
    chooseCity(choice.dataset.stayCity);
    submit.focus({ preventScroll: true });
    if (!catalog) loadCities().then(render).catch(() => status('Города пока не загрузились. Попробуйте открыть список городов.'));
  });
  form.querySelectorAll('[data-stay-date]').forEach(button => button.addEventListener('click', () => pickDates(button)));
  $('stayEditDates').addEventListener('click', event => pickDates(event.currentTarget));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!stay.city) { await openCities(); return; }
    if (!stay.checkout) { pickDates(checkin); return; }
    try {
      const city = (await loadCities()).find(item => item.code === stay.city);
      if (!city) { await openCities(); return; }
      render();
      const results = $('stayResults');
      results.focus({ preventScroll: true });
      results.scrollIntoView({ block: 'start' });
    } catch { status('Не удалось загрузить города. Попробуйте ещё раз.'); }
  });

  partner.addEventListener('click', async () => {
    partner.disabled = true;
    status();
    try {
      const city = (await loadCities()).find(item => item.code === stay.city);
      if (!city) { await openCities(); return; }
      const params = new URLSearchParams({
        location_id: city.location, location_type: 'city', checkin: stay.checkin, checkout: stay.checkout, adults: stay.adults
      });
      const href = partnerLink('https://www.aviasales.ru/hotels/search?' + params, { kind: 'hotels', city: stay.city, page: 'home', block: 'stay' });
      if (!href) throw Error('hotel link');
      const saved = save();
      const address = new URL(location.href);
      address.searchParams.set('service', 'stays');
      if (!saved) {
        address.searchParams.set('stay-city', stay.city);
        address.searchParams.set('checkin', stay.checkin);
        address.searchParams.set('checkout', stay.checkout);
        address.searchParams.set('adults', stay.adults);
        if (stay.ages.length) address.searchParams.set('ages', stay.ages.join(','));
      }
      history.replaceState(history.state, '', address);
      location.assign(href);
    } catch { status('Не удалось открыть поиск жилья. Попробуйте ещё раз.'); }
    finally { partner.disabled = false; }
  });

  partner.insertAdjacentHTML('afterend', adMark('aviasales'));
  if (fromTrip && save()) {
    for (const key of ['stay-city', 'checkin', 'checkout', 'adults', 'ages']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
  }
  render();
  syncLocation();
  if (stay.city || url.searchParams.get('service') === 'stays') {
    loadCities().then(render).catch(() => status('Города пока не загрузились. Попробуйте открыть список городов.'));
  }
}
