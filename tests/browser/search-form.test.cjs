const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';
const origin = { code: 'MOW', iata: 'SVO', all: true, name: 'Москва', from: 'Москвы' };
const today = '2030-02-05T09:00:00Z';

function offer(id, city, airport, day, price) {
  const istanbul = city === 'Стамбул';
  return {
    id, city, city_code: istanbul ? 'IST' : 'KZN', destination_airport: airport,
    origin_airport: 'SVO', origin_city_code: 'MOW', origin_city: 'Москва',
    origin_timezone: 'Europe/Moscow', destination_timezone: istanbul ? 'Europe/Istanbul' : 'Europe/Moscow',
    departure_at: '2030-02-' + day + 'T09:00:00+03:00', return_at: '2030-02-' + (day + 2) + 'T14:00:00+03:00',
    price_minor: price * 100, duration_to: 120, duration_back: 120, transfers: 0, return_transfers: 0,
    received_at: today,
  };
}

const offers = [
  offer('ist-12', 'Стамбул', 'IST', 12, 18000),
  offer('saw-14', 'Стамбул', 'SAW', 14, 17000),
  offer('saw-17', 'Стамбул', 'SAW', 17, 19000),
  { ...offer('saw-19-nights', 'Стамбул', 'SAW', 18, 22000), return_at: '2030-03-09T14:00:00+03:00' },
  offer('kzn-16', 'Казань', 'KZN', 16, 12000),
];

const sundayReturn = '2030-02-17T14:00:00+03:00';
const filterOffers = [
  { ...offer('near-weekend', 'Казань', 'KZN', 16, 12000), return_at: sundayReturn, duration_to: 180 },
  { ...offer('near-weekday', 'Стамбул', 'IST', 12, 9000), return_transfers: 1 },
  { ...offer('long-weekend', 'Стамбул', 'IST', 16, 15000), return_at: sundayReturn, duration_back: 181 },
];

async function setup(t, mobile, sample = offers) {
  const browser = await (mobile ? webkit : chromium).launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    isMobile: mobile, hasTouch: mobile, timezoneId: 'Europe/Moscow', reducedMotion: 'reduce',
    viewport: { width: mobile ? 390 : 1280, height: 844 },
  });
  page.setDefaultTimeout(7000);
  await page.clock.setFixedTime(new Date(today));
  await page.addInitScript(city => {
    if (!localStorage.getItem('aviator.origin')) localStorage.setItem('aviator.origin', JSON.stringify({ ...city, manual: true }));
  }, origin);
  await page.route('**/api/v1/home?*', route => route.fulfill({ json: { origin, rows: [], offers: {}, notes: {}, usual: {} } }));
  await page.route('**/api/v1/search/web?*', route => {
    const p = new URL(route.request().url()).searchParams;
    const matches = sample.filter(offer => {
      if (p.has('fc') ? offer.origin_city_code !== p.get('fc') : offer.origin_airport !== p.get('from')) return false;
      if (p.has('budget') && offer.price_minor > Number(p.get('budget')) * 100) return false;
      if (p.get('direct') === '1' && (offer.transfers || offer.return_transfers)) return false;
      if (p.has('tc')) return p.get('tc') === offer.city_code;
      return !p.has('to') || p.get('to') === offer.destination_airport;
    });
    return route.fulfill({ json: { offers: matches, received_at: today, incomplete: false, warnings: [] } });
  });

  await page.goto(base + '/#ab=B');
  await page.getByText('Подборок пока нет', { exact: true }).waitFor();
  return page;
}

async function searchParams(page, action) {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/search/web'),
    action(),
  ]);
  await page.locator('#results .more-filters').waitFor();
  const params = new URL(response.url()).searchParams;
  const address = new URL(page.url()).searchParams;
  for (const localFilter of ['filter', 'group', 'length', 'adults', 'ages', 'sort', 'takeoff', 'minStay', 'airline']) {
    assert.equal(params.has(localFilter), false);
    address.delete(localFilter);
  }
  assert.deepEqual(Object.fromEntries(address), Object.fromEntries(params));
  return params;
}

const submit = page => searchParams(page, () => page.locator('#searchButton').click());
async function showFilters(page) {
  const toggle = page.locator('#results .more-filters');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}
async function applyChoice(page, mobile, option) {
  if (mobile) return searchParams(page, () => option.click());
  await option.click();
  return submit(page);
}
const visibleIds = page => page.locator('#results [data-offer]:visible').evaluateAll(nodes => nodes.map(node => node.dataset.offer));

for (const mobile of [false, true]) {
  const screen = mobile ? 'телефон' : 'компьютер';

  test('Касание и мышь не рисуют рамок в поиске города и бюджете, ' + screen, async t => {
    const page = await setup(t, mobile);
    const press = async selector => mobile ? page.tap(selector) : page.click(selector);
    const edges = selector => page.locator(selector).evaluate(el => {
      const style = getComputedStyle(el);
      return [style.outlineStyle, style.borderTopWidth];
    });
    await press('[data-field="origin"]');
    await press('#pickerInput');
    await page.keyboard.type('New ');
    assert.deepEqual(await edges('#picker .picker-input'), ['none', '0px']);
    assert.deepEqual(await edges('#pickerInput'), ['none', '0px']);
    await page.keyboard.press('Escape');
    await press('#flightBudget summary');
    await press('#budget');
    assert.deepEqual(await edges('#budget'), ['none', '0px']);
  });

  test('Фильтры рейсов применяются до выбора цены города и сохраняются без повторного запроса, ' + screen, async t => {
    const sample = [
      { ...offer('late', 'Казань', 'KZN', 12, 3400), airline: 'SU', departure_at: '2030-02-12T21:00:00+03:00' },
      { ...offer('short', 'Казань', 'KZN', 14, 3500), airline: 'DP', return_at: '2030-02-15T10:59:00+03:00' },
      { ...offer('all', 'Казань', 'KZN', 15, 4000), airline: 'DP' },
      { ...offer('another', 'Стамбул', 'IST', 15, 5000), airline: 'SU' },
    ];
    const page = await setup(t, mobile, sample);
    let queries = 0;
    page.on('request', req => { if (new URL(req.url()).pathname === '/api/v1/search/web') queries++; });
    await searchParams(page, () => page.goto(base + '/?from=SVO&fc=MOW&month=2030-02&weekend=0&direct=1'));
    assert.deepEqual(await visibleIds(page), ['late', 'another']);
    await showFilters(page);
    const direct = page.locator('[data-quick="direct"]');
    assert.equal(await page.locator('#resultFilters .chip svg, #searchShortcuts svg').count(), 0);
    assert.equal(await direct.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
    assert.notEqual(await direct.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    const choose = async (id, value) => {
      const field = page.locator('#' + id);
      await field.selectOption(value);
      assert.deepEqual(await field.evaluate(el => {
        const s = getComputedStyle(el);
        return [s.borderTopWidth, s.outlineStyle, document.activeElement === el];
      }), ['0px', 'none', true]);
    };
    await choose('outboundTime', 'morning');
    assert.deepEqual(await visibleIds(page), ['short', 'another']);
    await choose('minStay', '24');
    assert.deepEqual(await visibleIds(page), ['all', 'another']);
    await choose('airline', 'DP');
    assert.deepEqual(await visibleIds(page), ['all']);
    assert.equal(await page.locator('.filter-count').innerText(), '4');
    assert.equal(queries, 1);
    await page.locator('.filter-done').click();
    assert.equal(await page.locator('#resultFilters').isVisible(), false);
    await searchParams(page, () => page.reload());
    await showFilters(page);
    assert.deepEqual(await visibleIds(page), ['all']);
    assert.equal(await page.locator('#airline').inputValue(), 'DP');
    await choose('minStay', '72');
    assert.deepEqual(await visibleIds(page), []);
    await page.locator('#minStay').press('Escape');
    assert.equal(await page.locator('.more-filters').getAttribute('aria-expanded'), 'false');
    await showFilters(page);
    await searchParams(page, () => page.locator('#resultFilters [data-chip="all"]').click());
    assert.deepEqual(await visibleIds(page), ['late', 'another']);
    assert.equal(await page.locator('.filter-count').count(), 0);
    assert.equal(queries, 3);
  });

  test('Семейный поиск сохраняет возраст и отправляет на проверку цены за троих, ' + screen, async t => {
    const sample = { ...offers[4], id: 'c'.repeat(32), search_url: 'https://www.aviasales.com/search/SVO1602KZN18021?t=adult-only' };
    const page = await setup(t, mobile, [sample]);
    const pick = page.locator('[data-field="passengers"]'), dialog = page.locator('#passengerPicker');
    await pick.click();
    const bounds = await dialog.boundingBox();
    if (mobile) assert.ok(Math.abs(bounds.y + bounds.height - 844) < 2);
    else assert.ok(bounds.width < 400);
    assert.equal(await page.locator('#adultMinus').isDisabled(), true);
    await page.locator('#addChild').click();
    assert.equal(await page.locator('#applyPassengers').isDisabled(), true);
    await page.locator('#childAge0').selectOption('0');
    assert.equal(await page.locator('#infantNote').isVisible(), true);
    await page.locator('#addChild').click();
    assert.equal(await page.locator('#childAge1 option[value="1"]').isDisabled(), true);
    await dialog.getByRole('button', { name: 'Убрать ребёнка 2' }).click();
    await page.locator('#childAge0').selectOption('7');
    await page.locator('#adultPlus').click();
    await page.locator('#applyPassengers').click();
    assert.match(await pick.innerText(), /2 взрослых, 1 ребёнок \(7 лет\)/);
    await submit(page);
    assert.equal(new URL(page.url()).searchParams.get('ages'), '7');
    await searchParams(page, () => page.reload());
    await page.locator('#results [data-offer]').click();
    const action = page.getByRole('link', { name: 'Проверить цену на троих' });
    const dest = async button => new URL(await button.getAttribute('href'), base).searchParams.get('u');
    assert.equal(await dest(action), 'https://www.aviasales.com/search/SVO1602KZN180221');
    assert.match(await page.locator('.pass-stub').innerText(), /за одного взрослого/);
    assert.equal(new URL(page.url()).searchParams.get('ages'), '7');
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async data => { window.sharedTrip = data.url; } }));
    await page.locator('#share').click();
    const shared = await page.evaluate(() => window.sharedTrip);
    await page.goBack();
    assert.equal(new URL(page.url()).searchParams.get('adults'), '2');
    await page.goForward();
    assert.equal(await dest(action), 'https://www.aviasales.com/search/SVO1602KZN180221');
    await page.goto(shared);
    assert.match(await page.locator('#plan').innerText(), /2 взрослых, 1 ребёнок \(7 лет\)/);
    assert.equal(await dest(page.locator('#planTicketLink')), 'https://www.aviasales.com/search/SVO1602KZN180221');
    assert.match(await page.locator('#planTotal').innerText(), /Билеты на всех уточните/);
  });

  test('Поиск везде, в городе и в аэропорту показывает нужные даты, ' + screen, async t => {
    const page = await setup(t, mobile);
    await searchParams(page, () => page.goto(base + '/?from=SVO&fc=MOW&month=2030-02&weekend=0&group=0'));
    assert.equal(new URL(page.url()).searchParams.has('group'), false);
    assert.deepEqual(await visibleIds(page), ['kzn-16', 'saw-14']);
    await showFilters(page);
    await page.locator('#results [data-chip="all"]').click();
    assert.deepEqual(await visibleIds(page), ['kzn-16', 'saw-14']);
    assert.equal(await page.getByText('Ещё варианты', { exact: true }).count(), 0);
    assert.equal(await page.locator('#results .offer .portrait').count(), 2);

    await page.locator('[data-field="destination"]').click();
    await page.locator('#pickerInput').fill('Стамбул');
    const city = await applyChoice(page, mobile, page.locator('#picker [data-city="IST"]'));
    assert.equal(city.get('tc'), 'IST');
    assert.deepEqual(await visibleIds(page), ['saw-14', 'ist-12', 'saw-17', 'saw-19-nights']);
    assert.equal(await page.locator('#results .offer .portrait').count(), 0);
    assert.equal(await page.locator('#results .offer.pass').count(), 4);
    assert.match(await page.locator('#results h2').innerText(), /4 варианта/);
    assert.match(await page.locator('#results .flight-route').first().innerText(), /09:00, SVO → SAW/);
    await page.locator('[data-field="destination"]').click();
    await page.locator('#pickerInput').fill('SAW');
    const airport = await applyChoice(page, mobile, page.locator('#picker [data-iata="SAW"]:not([data-city])'));
    assert.equal(airport.get('to'), 'SAW');
    assert.equal(airport.get('tc'), null);
    assert.deepEqual(await visibleIds(page), ['saw-14', 'saw-17', 'saw-19-nights']);
    await page.locator('#length').selectOption('short');
    assert.deepEqual(await visibleIds(page), ['saw-14', 'saw-17']);
  });

  test('Одни выходные, другие даты города и возврат назад, ' + screen, async t => {
    const leg = { ...offer('kzn', 'Казань', 'KZN', 16, 6966), return_at: '2030-02-17T17:20:00+03:00',
      departure_at: '2030-02-16T06:45:00+03:00', duration_to: 100, duration_back: 110, airline: 'DP' };
    const page = await setup(t, mobile, [
      leg,
      { ...leg, id: 'later', departure_at: '2030-02-16T08:10:00+03:00', return_at: '2030-02-17T21:40:00+03:00', price_minor: 880000 },
      { ...leg, id: 'nine', departure_at: '2030-02-15T19:00:00+03:00', return_at: '2030-02-24T11:00:00+03:00', price_minor: 500000 },
      { ...leg, id: 'early', departure_at: '2030-02-09T10:00:00+03:00', return_at: '2030-02-10T09:00:00+03:00' },
    ]);
    const first = await searchParams(page, () => page.locator('[data-quick="noLeave"]').click());
    assert.equal(first.get('friday'), '2030-02-08');
    assert.deepEqual(await visibleIds(page), ['early']);
    const second = await searchParams(page, () => page.locator('[data-period="2030-02-15"]').click());
    assert.equal(second.get('friday'), '2030-02-15');
    assert.deepEqual(await visibleIds(page), ['kzn']);
    assert.equal(await page.locator('#searchButton').isVisible(), !mobile);
    for (const selector of ['.brand', '.site-header .nav', '.service-tabs', '.hero-photo', '#results .offer .portrait']) {
      assert.equal(await page.locator(selector).isVisible(), true, selector);
    }
    assert.equal(await page.locator('#results .carrier img').getAttribute('src'), '/airlines/DP.png');
    assert.match(await page.locator('#results .offer-price').innerText(), /6\s966/);
    if (mobile) {
      for (const name of ['origin', 'destination', 'when', 'passengers']) {
        assert.equal(await page.locator(`#search [data-field="${name}"]`).isVisible(), true, name);
      }
      assert.equal(await page.locator('#length').isVisible(), false);
      assert.ok((await page.locator('#results .offer').boundingBox()).y < 450);
      const filters = page.locator('[data-action="filters"]');
      const anchor = await filters.boundingBox();
      await filters.click();
      assert.deepEqual(await filters.boundingBox(), anchor);
      assert.ok((await page.locator('#searchShortcuts').boundingBox()).y >= anchor.y + anchor.height);
      assert.equal(await page.locator('#length').isVisible(), true);
      await filters.click();
    }
    const timing = page.locator('#results .offer .trip-timing');
    assert.match(await timing.innerText(), /32 ч 55 мин/);
    assert.match(await timing.innerText(), /Дома вс, ≈ 19:10/);
    await page.locator('#results [data-offer="kzn"]').click();
    const detail = page.locator('#detail[open]');
    assert.deepEqual(await detail.locator('.endpoint-time b').allTextContents(), ['06:45', '≈ 08:25', '17:20', '≈ 19:10']);
    assert.match(await detail.locator('.trip-timing').innerText(), /Прилёт в Москву/);
    const other = await searchParams(page, () => detail.locator('.other-dates').click());
    assert.equal(other.get('tc'), 'KZN');
    assert.equal(other.get('month'), '2030-02');
    assert.equal(other.has('friday'), false);
    assert.deepEqual(await visibleIds(page), ['nine', 'kzn', 'early', 'later']);
    await page.locator('#sort').selectOption('stay');
    assert.deepEqual(await visibleIds(page), ['nine', 'later', 'kzn', 'early']);
    await page.locator('#sort').selectOption('home');
    assert.deepEqual(await visibleIds(page), ['early', 'kzn', 'later', 'nine']);
    await searchParams(page, () => page.reload());
    assert.equal(await page.locator('#sort').inputValue(), 'home');
    await page.goBack();
    await page.locator('[data-period="2030-02-15"][aria-pressed=true]').waitFor();
    await page.locator('[data-offer="kzn"]').waitFor();
    assert.equal(await page.locator('#detail').isVisible(), false);
    assert.deepEqual(await visibleIds(page), ['kzn']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });

  test('Все рейсы одного города доступны по страницам, сортировка применяется ко всему списку, ' + screen, async t => {
    const sample = Array.from({ length: 25 }, (_, i) => ({
      ...offer('fare-' + i, 'Казань', 'KZN', 16, 6000 + i),
      departure_at: '2030-02-16T08:' + String(i).padStart(2, '0') + ':00+03:00',
      return_at: sundayReturn,
    }));
    const page = await setup(t, mobile, sample);
    await searchParams(page, () => page.goto(base + '/?from=SVO&to=KZN&tc=KZN&month=2030-02&friday=2030-02-15'));
    assert.match(await page.locator('#results h2').innerText(), /25 вариантов/);
    assert.equal((await visibleIds(page)).length, 24);
    assert.equal(await page.locator('#results .route-list .pass').count(), 24);
    assert.equal(await page.locator('#results .portrait').count(), 0);
    await page.getByRole('button', { name: 'Следующая страница' }).click();
    assert.deepEqual(await visibleIds(page), ['fare-24']);
    await page.locator('[data-offer="fare-24"]').click();
    await page.locator('#detail[open]').waitFor();
    assert.equal(await page.locator('#detail .portrait[data-city-code="KZN"]').count(), 1);
    assert.equal(await page.locator('#detail .detail-hero .portrait-name:visible').count(), 0);
    assert.equal(await page.locator('#detailCity').innerText(), 'Казань');
    assert.equal(await page.locator('#detailTitle').innerText(), 'Билет');
    const breakdown = page.locator('#detail .fare-explanation');
    const toggle = breakdown.locator('summary');
    assert.ok(await toggle.evaluate(el => {
      const arrow = getComputedStyle(el, '::after');
      return getComputedStyle(el).listStyleType === 'none' && arrow.maskImage !== 'none'
        && el.offsetHeight >= 44 && el.offsetWidth === el.parentElement.clientWidth;
    }));
    await toggle.press('Enter');
    assert.ok(await breakdown.locator('p').first().isVisible());
    await toggle.press('Space');
    assert.ok(await breakdown.locator('p').first().isHidden());
    await page.goBack();
    await page.locator('#detail[open]').waitFor({ state: 'hidden' });
    assert.deepEqual(await visibleIds(page), ['fare-24']);
    await page.locator('#sort').selectOption('priceDescending');
    assert.equal((await visibleIds(page))[0], 'fare-24');
    assert.equal(await page.locator('.pager [aria-current="page"]').innerText(), '1');
  });

  test('Календарь и быстрый фильтр исключают девять ночей и неизвестный прилёт, ' + screen, async t => {
    const saturday = filterOffers[0];
    const page = await setup(t, mobile, [
      saturday, { ...saturday, id: 'unknown', price_minor: 400000, duration_back: null },
      { ...saturday, id: 'nine', price_minor: 490000, departure_at: '2030-02-15T19:00:00+03:00', return_at: '2030-02-24T11:00:00+03:00' },
    ]);
    await page.locator('[data-field=when]').click();
    await page.locator('[data-mode=month]').click();
    await page.locator('#calWeekend').check();
    await page.locator('#calApply').click();
    await submit(page);
    assert.deepEqual(await visibleIds(page), ['near-weekend']);
    await showFilters(page);
    const quick = page.locator('[data-quick=noLeave]');
    assert.equal(await quick.getAttribute('aria-pressed'), 'true');
    await quick.click();
    assert.deepEqual(await visibleIds(page), ['unknown']);
    assert.match(await page.locator('.trip-timing').innerText(), /Нет данных/);
    await quick.click();
    assert.deepEqual(await visibleIds(page), ['near-weekend']);
    await page.locator('#flightBudget summary').click();
    const limited = await searchParams(page, () => page.locator('[data-budget="5000"]').click());
    assert.equal(limited.get('budget'), '5000');
    assert.equal(await page.locator('#results .offer').count(), 0);
    await page.locator('#budgetHint [data-ticket="near-weekend"]').waitFor();
    await searchParams(page, () => page.locator('[data-action="unlimit"]').click());
    assert.deepEqual(await visibleIds(page), ['near-weekend']);
  });

  test('Выбор Москвы обновляет выдачу и исключает город вылета, ' + screen, async t => {
    const fromKazan = {
      ...offer('kazan-to-moscow', 'Москва', 'SVO', 14, 5000),
      city_code: 'MOW', origin_airport: 'KZN', origin_city_code: 'KZN', origin_city: 'Казань',
    };
    const inMoscow = {
      ...offer('moscow-to-moscow', 'Москва', 'DME', 14, 5000),
      city_code: 'MOW',
    };
    const page = await setup(t, mobile, [...offers, fromKazan, inMoscow]);
    await searchParams(page, () => page.goto(base + '/?from=KZN&month=2030-02&weekend=0'));
    assert.deepEqual(await visibleIds(page), ['kazan-to-moscow']);
    await page.locator('[data-field="origin"]').click();
    await page.locator('#pickerInput').fill('Москва');
    const updated = await searchParams(page, () => page.locator('#picker [data-city="MOW"]').click());
    assert.equal(updated.get('fc'), 'MOW');
    assert.deepEqual(await visibleIds(page), ['kzn-16', 'saw-14']);
    assert.equal(await page.locator('#results .offer-city').filter({ hasText: 'Москва' }).count(), 0);
  });

  test('Быстрый поиск до трёх часов и сочетание с выходными сохраняются в ссылке, ' + screen, async t => {
    const page = await setup(t, mobile, filterOffers);
    const chip = name => page.locator('[data-quick="' + name + '"]');
    const filters = () => new URL(page.url()).searchParams.getAll('filter').sort();
    const calls = [];
    page.on('request', req => {
      if (new URL(req.url()).pathname === '/api/v1/search/web') calls.push(req.url());
    });
    const quick = page.getByRole('group', { name: 'Быстрый поиск по условию' });
    const shortcut = quick.getByRole('button', { name: 'В пути до 3 ч' });
    await shortcut.focus();
    const position = await page.evaluate(() => {
      window.quickSearchScrollCalls = 0;
      const scroll = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (...args) {
        window.quickSearchScrollCalls++;
        return scroll.apply(this, args);
      };
      return scrollY;
    });
    await searchParams(page, () => shortcut.press('Enter'));
    assert.deepEqual(await page.evaluate(() => [scrollY, window.quickSearchScrollCalls]), [position, 0]);
    assert.equal(await page.locator('#results').getByText('Цены ориентировочные', { exact: false }).count(), 0);
    assert.equal(await shortcut.evaluate(el => el === document.activeElement), true);
    assert.equal(await chip('near').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(filters(), ['near']);
    assert.deepEqual(await visibleIds(page), ['near-weekday', 'near-weekend']);

    await chip('noLeave').press('Enter');
    assert.equal(await chip('noLeave').evaluate(el => el === document.activeElement), true);
    assert.deepEqual(await page.evaluate(() => [scrollY, window.quickSearchScrollCalls]), [position, 0]);
    assert.deepEqual(filters(), ['near', 'noLeave']);
    assert.deepEqual(await visibleIds(page), ['near-weekend']);
    assert.equal(calls.length, 1);
    await searchParams(page, () => page.reload());
    if (mobile) await showFilters(page);
    assert.equal(await chip('near').getAttribute('aria-pressed'), 'true');
    assert.equal(await chip('noLeave').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await visibleIds(page), ['near-weekend']);

    await chip('near').press('Enter');
    assert.deepEqual(filters(), ['noLeave']);
    assert.deepEqual(await visibleIds(page), ['near-weekend', 'long-weekend']);
    await chip('noLeave').press('Enter');
    assert.deepEqual(filters(), []);
    assert.deepEqual(await visibleIds(page), ['near-weekday', 'near-weekend']);
    assert.equal(calls.length, 2);
  });

  test('Старый параметр прямых рейсов доступен в выдаче и снимается запросом, ' + screen, async t => {
    const page = await setup(t, mobile, filterOffers);
    const direct = page.getByRole('button', { name: 'Без пересадок', exact: true });
    const oldLink = '/?from=SVO&fc=MOW&month=2030-02&weekend=0&direct=1';
    const original = await searchParams(page, () => page.goto(base + oldLink));
    await showFilters(page);
    assert.equal(original.get('direct'), '1');
    assert.equal(await direct.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await visibleIds(page), ['near-weekend', 'long-weekend']);

    const disabled = await searchParams(page, () => direct.press('Enter'));
    assert.equal(await direct.evaluate(el => el === document.activeElement), true);
    assert.equal(disabled.has('direct'), false);
    assert.equal(await direct.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await visibleIds(page), ['near-weekday', 'near-weekend']);
    const enabled = await searchParams(page, () => direct.press('Enter'));
    assert.equal(enabled.get('direct'), '1');
    assert.deepEqual(await visibleIds(page), ['near-weekend', 'long-weekend']);

    const clear = page.locator('#results [data-chip="all"]');
    const cleared = await searchParams(page, () => clear.press('Enter'));
    await page.locator('#results [data-chip="all"]:focus').waitFor();
    assert.equal(cleared.has('direct'), false);
    assert.equal(await direct.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await visibleIds(page), ['near-weekday', 'near-weekend']);

  });

  test('Месяц и точные даты сохраняются независимо при переключении и отправке, ' + screen, async t => {
    const page = await setup(t, mobile);
    const when = page.locator('[data-field="when"]');
    const calendarIcon = when.locator('svg');
    assert.equal(await calendarIcon.count(), 1);
    assert.equal(await calendarIcon.getAttribute('aria-hidden'), 'true');
    assert.ok(await when.evaluate(el =>
      el.querySelector('svg').getBoundingClientRect().right < el.querySelector('.line-value').getBoundingClientRect().left));
    const monthMode = page.locator('[data-mode="month"]');
    const done = page.locator('#calApply');
    await when.click();
    await page.locator('[data-day="2030-02-12"]').click();
    await page.locator('[data-day="2030-02-17"]').click();
    await done.click();
    const dates = await submit(page);
    assert.equal(dates.get('dep'), '2030-02-12');
    assert.equal(dates.get('ret'), '2030-02-17');
    assert.equal(dates.has('month'), false);
    await when.click();
    await monthMode.click();
    await page.locator('[data-month="2030-04"]').click();
    const month = await applyChoice(page, mobile, done);
    assert.equal(month.get('month'), '2030-04');
    assert.equal(month.has('dep') || month.has('ret'), false);
    await when.click();
    const restored = await applyChoice(page, mobile, done);
    assert.equal(restored.get('dep'), dates.get('dep'));
    assert.equal(restored.get('ret'), dates.get('ret'));
    await when.click();
    await monthMode.click();
    assert.equal(await page.locator('[data-month="2030-04"]').getAttribute('aria-pressed'), 'true');
  });

  test('Бюджет открывается поверх страницы, принимает сумму и поддерживает старые ссылки, ' + screen, async t => {
    const page = await setup(t, mobile);
    const trigger = page.locator('#flightBudget summary');
    const panel = page.locator('#budgetForm');
    const input = panel.getByRole('spinbutton', { name: 'Максимум за билет, ₽' });
    const filter = page.locator('[data-quick="near"]');
    const before = await filter.boundingBox();
    await trigger.click();
    assert.deepEqual(await filter.boundingBox(), before);
    const box = await panel.boundingBox();
    assert.ok(box.width <= 304 && box.x >= 0 && box.x + box.width <= (mobile ? 390 : 1280));
    assert.equal(await input.inputValue(), '');
    const preset = await searchParams(page, () => panel.getByRole('button', { name: '10 000 ₽' }).click());
    assert.equal(preset.get('budget'), '10000');
    assert.equal(await panel.isVisible(), false);
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);

    await trigger.click();
    await input.fill('18500');
    const custom = await searchParams(page, () => input.press('Enter'));
    assert.equal(custom.get('budget'), '18500');
    assert.deepEqual(await visibleIds(page), ['kzn-16', 'saw-14']);

    const oldLink = '/?from=SVO&fc=MOW&month=2030-02&weekend=0&budget=25000';
    const restored = await searchParams(page, () => page.goto(base + oldLink));
    assert.equal(restored.get('budget'), '25000');
    await trigger.click();
    assert.equal(await input.inputValue(), '25000');
    await input.press('Escape');
    assert.equal(await panel.isVisible(), false);
    await trigger.click();
    const unlimited = await searchParams(page, () => panel.getByRole('button', { name: 'Без лимита' }).click());
    assert.equal(unlimited.has('budget'), false);
  });
}

for (const mobile of [false, true]) {
  test('Ближайший билет сверх бюджета сохраняет все условия и ID, ' + (mobile ? 'телефон' : 'компьютер'), async t => {
    const page = await setup(t, mobile);
    const budget = 10000;
    const first = { ...offer('a-fare', 'Казань', 'KZN', 12, 10018), price_minor: 1000050 };
    const tied = { ...first, id: 'z-fare' };
    const cheaperButExpired = { ...first, id: 'expired', price_minor: 1000001, expires_at: today };
    const unavailable = { ...first, id: 'unavailable', price_minor: 1000002, availability: 'unavailable' };
    const more = { ...first, id: 'more', price_minor: 1001100 };
    let requests;
    await page.route('**/api/v1/search/web?*', route => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(params);
      const over = [tied, unavailable, more, cheaperButExpired, first];
      if (params.has('direct')) over.reverse();
      const outsideLocalFilters = { ...first, id: 'other', duration_to: 300, price_minor: 1000010 };
      if (params.get('region') === 'russia') over.push(outsideLocalFilters);
      return route.fulfill({ json: { offers: params.has('budget') ? [] : over,
        received_at: today, incomplete: true, warnings: ['Часть предложений недоступна.'] } });
    });
    for (const selection of [
      'month=2030-02', 'month=2030-02&fc=MOW', 'month=2030-02&to=KZN',
      'month=2030-02&to=KZN&tc=KZN', 'month=2030-02&direct=1', 'month=2030-02&filter=cheap',
      'month=2030-02&filter=comfy', 'month=2030-02&region=russia&filter=near',
      'dep=2030-02-12&ret=2030-02-14', 'dep=2030-02-12&ret=2030-02-14&direct=1&length=short',
    ]) {
      requests = [];
      await page.goto(base + '/?from=SVO&budget=' + budget + '&weekend=0&' + selection);
      const button = page.getByRole('button', { name: 'Открыть билет', exact: true });
      await button.waitFor();
      assert.equal(await button.getAttribute('data-ticket'), 'a-fare', selection);
      assert.match((await page.locator('#budgetHint').innerText()).replace(/\s/g, ''), /10000,50₽тудаиобратноНа0,50₽вышебюджета/);
      assert.match(await page.locator('#budgetHint').innerText(), /12–14 февраля/);
      assert.equal(requests.length, 2);
      const [original, broad] = requests.map(p => new URLSearchParams(p));
      assert.equal(original.get('budget'), String(budget));
      original.delete('budget');
      assert.deepEqual([...broad], [...original], selection);
      const address = page.url();
      await button.click();
      await page.locator('#detail[open]').waitFor();
      assert.equal(new URL(page.url()).searchParams.get('trip'), 'a-fare');
      assert.equal(new URL(page.url()).searchParams.has('budget'), false);
      await page.goBack();
      await button.waitFor();
      assert.equal(page.url(), address);
      assert.equal(requests.length, 2, 'открытие и возврат используют один снимок');
    }
  });
}

test('Подсказка о доплате появляется только при подтверждённом пустом поиске', async t => {
  const page = await setup(t, false);
  let mode, broadCount = 0;
  await page.route('**/api/v1/search/web?*', route => {
    const p = new URL(route.request().url()).searchParams;
    if (!p.has('budget')) {
      broadCount++;
      if (mode === 'error') return route.fulfill({ status: 503, json: {} });
    }
    const sample = mode === 'equal' || mode === 'nonempty' ? [offer('limit', 'Казань', 'KZN', 12, 20000)] : [];
    return route.fulfill({ json: { offers: p.has('budget') && mode !== 'nonempty' ? [] : sample, received_at: today } });
  });
  for (const current of ['error', 'equal', 'none', 'nonempty', 'hardcap', 'unlimited']) {
    mode = current;
    broadCount = 0;
    await page.goto(base + '/?from=SVO&month=2030-02&weekend=0' + (mode === 'unlimited' ? '' : '&budget=20000') + (mode === 'hardcap' ? '&filter=cheap' : ''));
    await page.locator('#results .more-filters').waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('[data-action="budgetTicket"]').count(), 0, mode);
    assert.equal(broadCount, mode === 'nonempty' ? 0 : 1, mode);
    if (mode === 'hardcap') {
      assert.equal(new URL(page.url()).searchParams.has('filter'), false);
      assert.equal(new URL(page.url()).searchParams.get('budget'), '20000');
    }
  }
});

test('Смена фильтра во время проверки доплаты и после неё сохраняет один запрос', async t => {
  const page = await setup(t, false);
  let release, requested;
  const pending = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { requested = resolve; });
  let broadCount = 0;
  await page.route('**/api/v1/search/web?*', async route => {
    const p = new URL(route.request().url()).searchParams;
    if (p.has('budget')) return route.fulfill({ json: { offers: [], received_at: today } });
    broadCount++;
    requested();
    await pending;
    return route.fulfill({ json: { offers: [
      { ...offer('slow', 'Казань', 'KZN', 12, 12000), duration_back: 181 },
      offer('fast', 'Казань', 'KZN', 12, 13000),
    ], received_at: today } });
  });
  await page.goto(base + '/?from=SVO&month=2030-02&weekend=0&budget=10000');
  await started;
  const quick = page.locator('[data-quick="near"]');
  try { await quick.click(); } finally { release(); }
  await page.locator('#budgetHint [data-ticket="fast"]').waitFor();
  await quick.click();
  await page.locator('#budgetHint [data-ticket="slow"]').waitFor();
  assert.equal(broadCount, 1);
});

for (const mobile of [false, true]) {
  test('Календарь сравнивает возвраты для выбранного вылета, mobile=' + mobile, async t => {
    const fare = (back, price, dep = '2030-02-11T23:00:00Z') => ({
      ...offers[0], source: 'LIVE', currency: 'RUB', departure_at: dep,
      return_at: back + 'T10:00:00+03:00', price_minor: price * 100,
    });
    const page = await setup(t, mobile, [
      fare('2030-02-12', 1000), fare('2030-04-14', 2000),
      fare('2030-03-04', 7000, '2030-03-01T10:00:00Z'),
      fare('2030-02-15', 15400), fare('2030-02-15', 16000), fare('2030-02-16', 12800),
      fare('2030-02-16', 8000, '2030-02-13T10:00:00Z'),
    ]);
    await page.locator('[data-field="destination"]').click();
    await page.locator('#pickerInput').fill('Стамбул');
    await page.locator('#picker [data-city="IST"]').click();
    await page.locator('[data-field="when"]').click();
    const day = number => page.locator('[data-day="2030-02-' + number + '"]');
    await day(12).locator('small').waitFor();
    assert.equal(await day(12).locator('small').innerText(), '12,8');
    assert.match(await day(12).getAttribute('aria-label'), /возврат 16 фев/);
    assert.equal(await day(13).locator('small').innerText(), '8');
    if (mobile) await page.locator('[data-shift="1"]').click();
    await page.locator('[data-day="2030-03-01"].lowest small').waitFor();
    if (mobile) await page.locator('[data-shift="-1"]').click();
    await day(12).click();
    assert.match(await page.locator('#calStatus').innerText(), /при возврате 16 фев/);
    const amount = day(15).locator('small');
    await amount.waitFor();
    assert.equal(await amount.innerText(), '15,4');
    assert.equal(await day(14).locator('small').count(), 0);
    const dateBounds = await day(15).locator('span').boundingBox();
    const priceBounds = await amount.boundingBox();
    assert.ok(dateBounds.y + dateBounds.height <= priceBounds.y + 0.1);
    await day(15).click();
    const better = page.locator('#calCheaper');
    assert.match(await better.innerText(), /2\s600\s₽ дешевле/);
    await better.click();
    assert.match(await page.locator('#calStatus').innerText(), /12\s800\s₽/);
    await page.locator('#calApply').click();
    const params = await submit(page);
    assert.deepEqual([params.get('dep'), params.get('ret')], ['2030-02-12', '2030-02-16']);
  });
}

test('Сортировка после клавиатурного выбора сохраняет фокус внутри списка', async t => {
  const page = await setup(t, false);
  await submit(page);
  const sort = page.getByRole('combobox', { name: 'Сортировка' });
  await sort.click();
  await sort.selectOption('departure');
  assert.equal(await sort.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await sort.press('ArrowDown');
  await sort.selectOption('price');
  await page.locator('#sort:focus-visible').waitFor();
  const outline = await sort.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.outlineStyle, style.outlineColor, style.outlineOffset];
  });
  assert.deepEqual(outline, ['solid', 'rgb(118, 103, 108)', '-3px']);
  await sort.press('Tab');
  await page.locator('#length:focus-visible').waitFor();
});
