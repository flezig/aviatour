import { nightsLabel, fmtDay, fmtRange, zoned, localZone } from './lib/format.js';
import { passengerLabel, passengersFromParams } from './lib/passengers.js';
import { $, adMark, esc } from './lib/ui.js';
import { partnerLink } from './lib/links.js';
import { openStayCalendar } from './lib/stay-calendar.js';
import { createStayFeed, locateStayCity, stayPicks } from './lib/stay-feed.js';
import { setupCityRail } from './lib/city-rail.js';
import { NEAR_METERS } from './lib/stay-results.js';
import { matchStayCities } from './lib/stay-city-search.js';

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

  function loadCities() {
    if (!request) request = Promise.all(['cities', 'hotel-locations', 'origins'].map(async name => {
      const response = await fetch('/data/' + name + '.json');
      if (!response.ok) throw Error(name);
      return response.json();
    })).then(([directory, locations, origins]) => {
      const names = new Map([...origins.cities, ...directory.cities].map(city => [city.code, city]));
      catalog = Object.entries(locations).filter(([code, location]) => names.has(code) && Number.isInteger(location))
        .map(([code, location]) => ({ code, name: names.get(code).name, country: names.get(code).country_code, location }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      return catalog;
    }).catch(error => { request = null; throw error; });
    return request;
  }

  function status(message = '') {
    $('stayStatus').classList.remove('sr-only');
    $('stayStatus').textContent = message;
    $('stayStatus').hidden = !message;
  }

  function save() {
    try { sessionStorage.setItem(storageKey, JSON.stringify(point ? { ...stay, city: '' } : stay)); return true; }
    catch { return false; }
  }

  setupCityRail(quick);
  let discovery;
  let revision = 0;
  async function showDiscovery() {
    if (panel.hidden || quick.hidden) return;
    const id = ++revision;
    const rail = $('stayDestinations');
    const picks = $('stayPicks');
    try {
      if (!discovery) discovery = fetch('/data/home-ideas.json').then(r => r.json()).catch(() => null);
      const [cities, ideas] = await Promise.all([loadCities(), discovery]);
      if (id !== revision || quick.hidden) return;
      if (!rail.children.length) {
        const popular = Object.keys(ideas?.names ?? {}).map(code => cities.find(c => c.code === code)).filter(Boolean);
        rail.innerHTML = (popular.length ? popular : cities).map(({ code, name }) =>
          `<button type="button" data-stay-city="${esc(code)}"><img alt="" loading="lazy" draggable="false" src="${esc(ideas?.img?.[code] || '/photos/s/' + code + '.webp')}"><span>${esc(name)}</span></button>`
        ).join('');
      }
      const sections = await stayPicks(cities, { ...stay });
      if (id === revision && !quick.hidden) picks.replaceChildren(sections);
    } catch {
      if (id !== revision || quick.hidden) return;
      picks.innerHTML = '<button type="button" class="btn-inline">Загрузить подборки ещё раз</button>';
      picks.firstElementChild.onclick = showDiscovery;
    }
  }

  function render() {
    const selected = catalog?.find(city => city.code === stay.city);
    $('stayPlace').textContent = selected?.name ?? (stay.city && !catalog ? 'Загружаем город…' : 'Куда едете?');
    submit.textContent = selected && !stay.checkout ? 'Выбрать даты' : 'Показать отели';
    quick.hidden = Boolean(selected || (stay.city && !catalog));
    $('stayCheckin').textContent = stay.checkin ? fmtDay(date(stay.checkin), 'UTC', true) : 'Выберите дату';
    $('stayCheckout').textContent = stay.checkout ? fmtDay(date(stay.checkout), 'UTC', true) : 'Выберите дату';
    guests.value = stay.adults;
    const count = stay.checkout ? Math.round((date(stay.checkout) - date(stay.checkin)) / 86400000) : 0;
    $('stayRange').textContent = count ? fmtRange(date(stay.checkin), date(stay.checkout), 'UTC', 'UTC') : '';
    $('stayDuration').textContent = count ? ', ' + nightsLabel(count) : '';
    $('stayFamily').textContent = stay.ages.length
      ? passengerLabel(stay) + '. В поиск передадим взрослых. Детей и их возраст добавьте на Авиасейлс.' : '';
    $('stayFamily').hidden = !stay.ages.length;
    if (quick.hidden) {
      ++revision;
      $('stayPicks').replaceChildren();
    } else if (autoStarted || catalog) showDiscovery();
    return feed(selected ? stay : { ...stay, city: '' }, point);
  }

  function changed() { status(); save(); return render(); }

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
    return changed();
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
      if (automatic && denied) $('stayStatus').classList.add('sr-only');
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
      showDiscovery();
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
    const term = query.value.trim();
    const matches = new Set(matchStayCities(catalog, term).map(city => city.code));
    citiesDialog.querySelector('[data-stay-near]').hidden = Boolean(term);
    for (const button of list.children) {
      const code = button.dataset.stayCity;
      button.hidden = !matches.has(code);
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
  function fallbackImage(event) {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    if (img.src.endsWith('.webp')) img.src = img.src.replace(/\.webp$/, '.jpg');
    else img.hidden = true;
  }
  for (const container of [list, $('stayDestinations')]) container.addEventListener('error', fallbackImage, true);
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
  quick.addEventListener('click', async event => {
    if (event.target.closest('.stay-gallery')) cancelLocation();
    const pick = event.target.closest('[data-pick-hotel]');
    if (pick) {
      const city = pick.dataset.city;
      await chooseCity(city);
      if (stay.city !== city || panel.hidden) return;
      const card = $('stayCards')?.querySelector(`[data-hotel="${CSS.escape(pick.dataset.pickHotel)}"]`);
      const target = card || $('stayResults');
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center' });
      return;
    }
    const choice = event.target.closest('[data-stay-city]');
    if (!choice) return;
    chooseCity(choice.dataset.stayCity);
    submit.focus({ preventScroll: true });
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
  if (stay.city) {
    loadCities().then(render).catch(() => status('Города пока не загрузились. Попробуйте открыть список городов.'));
  }
}
