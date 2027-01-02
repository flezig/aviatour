const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
// Start rating_fixture.py for these historical checks. Other suites use the real clock.
const base = process.env.AVIATOR_RATING_TEST_URL ?? process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8001';
const asOf = '2026-12-29T12:00:00Z';
const origin = { code: 'MOW', iata: 'SVO', all: true, name: 'Москва', from: 'Москвы' };
const offer = {
  id: 'kzn-test', city: 'Казань', city_code: 'KZN', destination_airport: 'KZN', origin_airport: 'SVO',
  origin_city_code: 'MOW', origin_city: 'Москва', country: 'Россия', country_code: 'RU',
  origin_timezone: 'Europe/Moscow', destination_timezone: 'Europe/Moscow',
  departure_at: '2026-12-30T09:30:00+03:00', return_at: '2026-12-31T18:00:00+03:00',
  price_minor: 1000000, duration_to: 100, duration_back: 100, transfers: 0, return_transfers: 0,
  airline: 'SU', flight_number: '100', received_at: asOf,
};
const trips = [offer, { ...offer, id: 'sochi-test', city: 'Сочи', city_code: 'AER', transfers: 1,
  departure_at: '2026-12-31T23:30:00+03:00', return_at: '2027-01-03T18:00:00+03:00' },
  { ...offer, id: 'omsk-test', city: 'Омск', city_code: 'OMS', transfers: null, return_transfers: null }];
const home = {
  origin, received_at: offer.received_at, usual: {}, notes: {}, offers: Object.fromEntries(trips.map(trip => [trip.id, trip])),
  rows: [{ key: 'hot', title: 'Горячие билеты', kind: 'pass', items: trips.map(trip => trip.id) }],
};

for (const mobile of [false, true]) {
  test('расшифровка рейтинга в билете и в открытой поездке · ' + (mobile ? 'касание' : 'мышь и клавиатура'), async t => {
    const browser = await (mobile ? webkit : chromium).launch();
    t.after(() => browser.close());
    const context = await browser.newContext(mobile
      ? { isMobile: true, hasTouch: true, reducedMotion: 'reduce', viewport: { width: 375, height: 812 } }
      : { viewport: { width: 1280, height: 850 } });
    await context.addInitScript(city => {
      if (!localStorage.getItem('aviator.origin')) localStorage.setItem('aviator.origin', JSON.stringify({ ...city, manual: true }));
    }, origin);
    await context.route('**/api/v1/home?*', route => route.fulfill({ json: home }));
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(asOf));
    const details = [];
    page.on('request', req => {
      if (new URL(req.url()).pathname === '/api/v1/city-rating/KZN') details.push(req.url());
    });
    await page.goto(base);
    const firstTile = page.locator('.tile--pass').first();
    const card = firstTile.locator('.portrait > .city-rating--photo');
    const panel = page.locator('#city-rating-popover:popover-open');
    await card.waitFor();
    assert.match(await card.getAttribute('aria-label'), /^Рейтинг города Казань, /);
    assert.doesNotMatch(await card.innerText(), /Рейтинг города|[★☆⭐]/);
    assert.equal(await firstTile.locator('.flight-transfers').innerText(), 'Без пересадок');
    assert.equal(await page.locator('.tile--pass .flight-transfers').nth(1).innerText(), 'На пути туда — 1 пересадка');
    assert.equal(await page.locator('.tile--pass .flight-transfers').nth(2).innerText(), 'Пересадки неизвестны');
    const photo = firstTile.locator('.portrait');
    const withinPhoto = await photo.evaluate(el => {
      const photo = el.getBoundingClientRect();
      const badge = el.querySelector('.city-rating--photo').getBoundingClientRect();
      return Math.abs(photo.top - badge.top) < 1 && Math.abs(photo.right - badge.right) < 1 &&
        getComputedStyle(el.querySelector('.city-rating-value')).color === 'rgb(255, 255, 255)';
    });
    assert.equal(withinPhoto, true);
    assert.equal(await card.getAttribute('data-rating-month'), '12');
    assert.equal(await card.getAttribute('data-rating-year'), '2026');
    // The overnight flight is rated for the month and year of arrival.
    const overnight = page.locator('.tile--pass .city-rating[data-rating-city="AER"]').first();
    assert.equal(await overnight.getAttribute('data-rating-month'), '1');
    assert.equal(await overnight.getAttribute('data-rating-year'), '2027');

    if (mobile) await card.tap(); else await card.hover();
    await panel.locator('tbody tr').first().waitFor();
    assert.equal(await panel.locator('tbody tr').count(), 9);
    assert.equal(await panel.locator('tbody .rating-scale').count(), 9);
    assert.ok(await panel.locator('tbody tr').evaluateAll(rows => rows.every(row => {
      const label = row.querySelector('th'), scale = row.querySelector('.rating-scale');
      return label.querySelector('use') && scale.getBoundingClientRect().width <= row.clientWidth &&
        scale.getBoundingClientRect().width > 160 && scale.getBoundingClientRect().top >= label.getBoundingClientRect().bottom;
    })));
    assert.equal(await panel.locator('h2').innerText(), 'Казань');
    assert.equal(await panel.locator('.rating-caption').innerText(), 'декабрь 2026');
    assert.match(await panel.innerText(), /Росстат/);
    assert.match(await card.innerText(), /^7,2/);
    assert.equal(await panel.locator('.rating-lead strong').innerText(), await card.innerText());
    assert.equal(await page.locator('#detail').isVisible(), false);
    const box = await panel.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1);
    if (mobile) {
      await panel.getByRole('button', { name: 'Закрыть рейтинг' }).tap();
    } else {
      await page.keyboard.press('Escape');
      await card.focus();
      await panel.waitFor();
      await page.keyboard.press('Escape');
    }
    await panel.waitFor({ state: 'hidden' });
    const trip = page.locator('[data-open="kzn-test"]').first();
    await trip.press('Enter');
    await page.locator('#detail:modal').waitFor();
    await page.locator('#detail .trip-rating summary').waitFor({ timeout: 5000 });
    assert.match(await page.locator('#detail .trip-rating').innerText(), /Рейтинг поездки/);
    const detailBadge = page.locator('#detail .city-rating');
    if (mobile) await detailBadge.tap(); else await detailBadge.hover();
    await panel.locator('tbody').waitFor();
    assert.equal(details.length, 1);
    assert.equal(await panel.locator('.rating-interests input').count(), 10);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#detail').isVisible(), true);
    await panel.waitFor({ state: 'hidden' });
    await page.locator('#detail [data-close]').click();
    await page.locator('[data-row-all="hot"]').click();
    const resultBadge = page.locator('#results .offer .portrait > .city-rating--photo[data-rating-city="KZN"]');
    await resultBadge.waitFor();
    assert.equal(await resultBadge.innerText(), await resultBadge.locator('.city-rating-value').innerText());
    const style = () => resultBadge.evaluate(el => {
      const value = el.querySelector('.city-rating-value').getBoundingClientRect();
      const photo = el.parentElement.getBoundingClientRect();
      return {
        corner: Math.abs(el.getBoundingClientRect().top - photo.top) < 1 && Math.abs(el.getBoundingClientRect().right - photo.right) < 1,
        textDecoration: getComputedStyle(el).textDecorationLine,
        surface: getComputedStyle(el).backgroundColor !== 'rgb(245, 246, 247)' && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)',
        fits: value.right < photo.right && value.bottom < photo.bottom,
      };
    });
    const expected = { corner: true, textDecoration: 'none', surface: true, fits: true };
    assert.deepEqual(await style(), expected);
    if (mobile) await resultBadge.tap(); else await resultBadge.hover();
    await panel.locator('tbody').waitFor();
    assert.deepEqual(await style(), expected);
    assert.equal(await page.locator('#detail').isVisible(), false);
  });
}

test('из открытого билета можно одним касанием перейти к рейтингу выходных', async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    storageState: { cookies: [], origins: [{ origin: new URL(base).origin, localStorage: [
      { name: 'aviator.origin', value: JSON.stringify({ ...origin, manual: true }) },
    ] }] },
  });
  await page.clock.setFixedTime(new Date(asOf));
  await page.route('**/api/v1/home?*', route => route.fulfill({ json: home }));
  await page.goto(base);
  await page.locator('[data-open="kzn-test"]').first().tap();
  await page.locator('#detail:modal .city-rating').tap();
  const link = page.locator('#city-rating-popover:popover-open a[href^="/weekend/"]');
  await link.tap();
  await page.waitForURL(url => url.pathname === '/weekend/KZN');
  assert.equal(new URL(page.url()).searchParams.get('month'), '12');
  assert.equal(new URL(page.url()).searchParams.get('year'), '2026');
  assert.equal(await page.locator('.wk-total').innerText(), '7,2');
});

for (const mobile of [false, true]) {
  test('каталог рейтингов · ' + (mobile ? 'нижняя панель' : 'боковая панель'), async t => {
    const browser = await (mobile ? webkit : chromium).launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ hasTouch: mobile, viewport: { width: mobile ? 390 : 1280, height: 840 } });
    await page.clock.setFixedTime(new Date(asOf));
    await page.goto(base + '/season/?q=LED&month=12');
    const badge = page.locator('.city-rating[data-rating-city="LED"]');
    const panel = page.locator('#city-rating-popover');
    if (mobile) {
      assert.equal(await panel.isVisible(), false);
      await badge.tap();
      assert.equal(await page.locator('.rating-sheet').evaluate(dialog => dialog.matches(':modal')), true);
    }
    await panel.locator('tbody').waitFor();
    assert.equal(await panel.locator('tbody tr').count(), 9);
    assert.equal(await panel.locator('h2').innerText(), 'Санкт-Петербург');
    await panel.getByRole('button', { name: 'Источники и расчёт' }).click();
    assert.ok(await panel.locator('.rating-document li a').count() > 0);
    const back = panel.getByRole('button', { name: 'К рейтингу' });
    assert.equal(await back.evaluate(el => document.activeElement === el), true);
    await back.click();
    await panel.getByRole('button', { name: 'Закрыть рейтинг' }).click();
    assert.equal(await badge.evaluate(el => document.activeElement === el), true);
    await page.getByRole('searchbox').fill('SAW');
    const istanbul = page.locator('.rating-tile-city[href*="/season/IST?"]');
    await istanbul.waitFor();
    const istBadge = page.locator('.city-rating[data-rating-city="IST"]:visible');
    if (await istBadge.count()) assert.match(await istBadge.innerText(), /\d,\d/);
    await page.getByRole('combobox', { name: 'Месяц' }).selectOption('1');
    await page.locator('.rating-tile-city[href*="/season/IST?month=1&"]').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });
}

test('широкая таблица маршрутов прокручивается внутри рейтинга на телефоне', async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await page.clock.setFixedTime(new Date(asOf));
  const url = new URL('/season/KGD?month=12&year=2026', base);
  await page.goto(url.href);
  for (const width of [320, 390, 375]) {
    await page.setViewportSize({ width, height: 812 });
    assert.equal(await page.locator('#city-rating .rating-scale').count(), 9);
    assert.ok(await page.locator('.rating-overview').evaluate(el => el.scrollWidth <= el.clientWidth));
    const comparison = page.locator('#city-weekend-comparison table');
    assert.ok(await comparison.evaluate(table => {
      const months = [...table.querySelectorAll('thead th:not(:first-child)')];
      return table.scrollWidth <= table.parentElement.clientWidth && months.length === 2 &&
        months.every(th => {
          const range = document.createRange();
          range.selectNodeContents(th);
          return range.getClientRects().length === 1;
        });
    }), 'Месяцы без разрыва слова при ширине ' + width);
  }
  const evidence = page.locator('#city-rating .rating-evidence');
  assert.ok(await page.locator('.season-method, #city-rating details').evaluateAll(nodes =>
    nodes.length >= 2 && nodes.every(details => {
      const trigger = details.querySelector('summary');
      return getComputedStyle(trigger).listStyleType === 'none' &&
        (details.classList.contains('season-method') || getComputedStyle(trigger, '::after').content === 'none');
    })));
  await evidence.locator('summary').first().tap();

  // The layout also applies after the current route observations expire.
  await evidence.locator('dl').evaluate(list => {
    const row = list.appendChild(document.createElement('div'));
    row.innerHTML = `<dt>Передвижение</dt><dd><details class="rating-comparison">
      <summary>Время пешком</summary><div class="rating-comparison-scroll"><table><tbody><tr>
      <th>Кафедральный собор</th><td>Из гостиницы на Октябрьской улице</td><td>Из гостиницы на Московском проспекте</td>
      </tr></tbody></table></div></details></dd>`;
  });
  await evidence.getByText('Время пешком', { exact: true }).tap();
  const scroller = evidence.locator('details[open] .rating-comparison-scroll').last();
  assert.equal(await scroller.evaluate(el => el.scrollWidth > el.clientWidth), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('На фото города только цветной балл, он не перекрывает цену', async t => {
  for (const [engine,width] of [[chromium,1280],[webkit,320]]) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:770},isMobile:width===320});
    await page.route('**/api/v1/search/web?*',r=>r.fulfill({json:{offers:[{
      source:'LIVE',currency:'RUB',city_code:'KZN',price_minor:12100000,
      departure_at:new Date(Date.now()+86400000).toISOString(),
    }]}}));
    await page.route('**/api/v1/destinations/ratings?*',r=>r.fulfill({json:{}}));
    await page.goto(base+'/city/?q=Казань');
    const card = page.locator('[data-city=KZN]');
    await card.locator('em').waitFor({timeout:8000});
    const badge = card.locator('.destination-score');
    await badge.waitFor({timeout:5000});
    const price = await card.locator('em').boundingBox(), score = await badge.boundingBox();
    assert.ok(price.x + price.width <= score.x || score.y + score.height <= price.y);
    assert.doesNotMatch(await card.locator('..').innerText(),/%/);
    const color = await badge.evaluate(el=>getComputedStyle(el).backgroundColor);
    await card.click();
    const label = page.locator('.city-rating').first();
    assert.doesNotMatch(await label.innerText(),/%/);
    assert.equal(await label.locator('.city-rating-value').evaluate(el=>getComputedStyle(el).backgroundColor),color);
  }
});
