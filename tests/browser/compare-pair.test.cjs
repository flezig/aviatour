const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';
const origin = { code: 'MOW', iata: 'SVO', all: true, name: 'Москва', from: 'Москвы' };
const year = new Date().getFullYear() + 1;
function trip(id, city, code, day) {
  return {
    id, city, city_code: code, destination_airport: code, origin_airport: 'SVO',
    origin_city_code: 'MOW', origin_city: 'Москва', country: 'Россия', country_code: 'RU',
    origin_timezone: 'Europe/Moscow', destination_timezone: 'Europe/Moscow',
    departure_at: `${year}-06-${day}T09:30:00+03:00`, return_at: `${year}-06-28T18:00:00+03:00`,
    price_minor: Number(day) * 100000, duration_to: 100, duration_back: 100, transfers: 0, return_transfers: 0,
    airline: 'SU', flight_number: day, received_at: new Date().toISOString(),
  };
}
const pskov = trip('psk1', 'Псков', 'PKV', '10'), murmansk = trip('mur', 'Мурманск', 'MMK', '11');
const later = trip('psk2', 'Псков', 'PKV', '12'), ufa = trip('ufa', 'Уфа', 'UFA', '14');
const saved = ['Казань', 'Сочи', 'Омск', 'Пермь'].map((city, i) => trip('old' + i, city, ['KZN', 'AER', 'OMS', 'PEE'][i], '20'));
const home = {
  origin, received_at: pskov.received_at, usual: {}, notes: {},
  offers: Object.fromEntries([pskov, murmansk, later, ufa].map(o => [o.id, o])),
  rows: [
    { key: 'hot', title: 'Горячие билеты', kind: 'pass', items: ['psk1', 'mur', 'psk2'] },
    { key: 'weekend', title: 'На выходные', kind: 'stamp', items: ['ufa', 'mur', 'psk1'] },
  ],
};

for (const [engine, viewport] of [[chromium, { width: 1280, height: 800 }], [webkit, { width: 375, height: 812 }]]) {
  test(`две сохранённые поездки в одной ленте — ${engine.name()} ${viewport.width}`, async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport });
    await context.addInitScript(city => {
      if (!localStorage.getItem('aviator.origin')) localStorage.setItem('aviator.origin', JSON.stringify({ ...city, manual: true }));
    }, origin);
    await context.route('**/api/v1/home?*', route => route.fulfill({ json: home }));
    const page = await context.newPage();
    await page.addInitScript(list => {
      if (!localStorage.getItem('aviator.favorites')) localStorage.setItem('aviator.favorites', JSON.stringify(list));
    }, saved);
    await page.goto(base);
    const hot = page.locator('[data-feed="hot"]'), other = page.locator('[data-feed="weekend"]');
    const detail = page.locator('#detail');
    const like = async (row, id) => {
      assert.equal(await row.locator('[data-fav]').count(), 0);
      await row.locator(`[data-open="${id}"]`).click();
      await detail.locator(`[data-fav="${id}"]`).click();
      await detail.locator('[data-close]').click();
      await page.waitForFunction(() => !history.state?.trip);
    };
    const isSaved = id => page.evaluate(id =>
      JSON.parse(localStorage.getItem('aviator.favorites')).some(offer => offer.id === id), id);
    const compare = hot.locator('[data-compare-row]'), sheet = page.locator('#pairComparison');
    const heads = sheet.locator('th[scope="col"]');
    await like(hot, 'psk1');
    await like(other, 'ufa');
    assert.equal(await page.locator('[data-compare-row]:visible').count(), 0);
    await like(hot, 'mur');
    assert.equal(await compare.innerText(), 'Сравнить Псков и Мурманск');
    assert.equal(await other.locator('[data-compare-row]').isVisible(), false);
    await compare.click();
    assert.deepEqual(await heads.allTextContents(), ['Псков', 'Мурманск']);
    const cells = name => sheet.getByRole('rowheader', { name, exact: true }).locator('..').locator('td').allTextContents();
    const prices = await cells('Цена');
    assert.deepEqual(prices.map(s => s.replace(/\s/g, '')), ['10000₽На1000₽дешевле', '11000₽']);
    assert.deepEqual(await cells('Даты'), ['10–28 июня', '11–28 июня']);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.goBack();
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await isSaved('psk1'), true);
    assert.equal(await compare.evaluate(el => document.activeElement === el), true);
    await page.goForward();
    await sheet.getByRole('button', { name: 'Назад к подборке' }).click();
    await page.waitForFunction(() => !history.state?.compareRow);
    await like(hot, 'psk2');
    assert.equal(await compare.innerText(), 'Сравнить Мурманск и Псков');
    await like(hot, 'mur');
    assert.equal(await compare.isVisible(), false);
    await like(hot, 'psk1');  // снять старую отметку, затем заново выбрать рейс
    await like(hot, 'psk1');
    await compare.click();
    const labels = await heads.allTextContents();
    assert.match(labels[0], /Псков.*12 июня/);
    assert.match(labels[1], /Псков.*10 июня/);
    assert.equal(await heads.locator('.portrait').count(), 0);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !history.state?.compareRow);
    await page.locator('.top a[href="/#fav"]').click();
    const pictures = page.locator('.favorite-ticket .portrait[data-city-code=PKV]');
    await pictures.nth(1).waitFor({ state: 'attached' });
    assert.equal(await pictures.evaluateAll(items => new Set(items.map(el => el.dataset.view || el.dataset.cityCode)).size), 2);
    await page.locator('#results [data-fav="psk1"]').click();
    await page.goBack();
    await hot.waitFor();
    assert.equal(await compare.isVisible(), false);
    await like(hot, 'psk1');
    await compare.click();
    const otherTab = await context.newPage();
    await otherTab.goto(base + '/#fav');
    await otherTab.locator('#results [data-fav="psk2"]').click();
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await compare.isVisible(), false);
    await otherTab.close();
    await like(hot, 'psk2');
    assert.equal(await compare.isVisible(), true);
    await page.reload();
    await hot.waitFor();
    assert.equal(await isSaved('psk1'), true);
    assert.equal(await isSaved('psk2'), true);
    assert.equal(await compare.isVisible(), false);
  });
}

test('Избранное на телефоне отличает недавние просмотры от сохранённых билетов', async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, hasTouch: true });
  await page.addInitScript(offers => {
    localStorage.setItem('aviator.recent', JSON.stringify(offers.map(offer => ({ offer, price: offer.price_minor }))));
  }, [pskov, murmansk]);
  await page.goto(base + '/#fav');
  const recent = page.locator('.favorite-recent');
  const heart = page.locator('#results [data-fav="psk1"]');
  await recent.waitFor();
  assert.equal(await recent.locator('[aria-pressed=false]').count(), 2);
  await heart.tap();
  assert.equal(await heart.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await heart.evaluate(el => [getComputedStyle(el).backgroundColor, el.offsetWidth, el.offsetHeight]),
    ['rgba(0, 0, 0, 0)', 44, 44]);
  await recent.locator('[data-fav="mur"]').tap();
  assert.equal(await recent.count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('.favorite-switch a[href="#fav/compare"]').tap();
  await page.locator('.favorite-switch a[href="#fav/compare"][aria-current]').waitFor();
  await page.locator('.favorite-switch a[href="#fav"]').tap();
  await heart.tap();
  assert.equal(await recent.locator('[data-fav="psk1"]').count(), 0);
  await page.locator('#undoFavorite').tap();
  assert.equal(await page.locator('#results [aria-pressed=true]').count(), 2);
});

test('Единый календарь сравнивает местные даты, выбор до четырёх билетов сохраняется', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1360, height: 768 } });
  const csp = require('../../vercel.json').headers.flatMap(rule => rule.headers)
    .find(header => header.key === 'Content-Security-Policy').value;
  await page.route(base + '/', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
  });
  await page.addInitScript(list => {
    if (!localStorage.getItem('aviator.favorites')) localStorage.setItem('aviator.favorites', JSON.stringify(list));
  }, [pskov, murmansk, later, ufa]);
  await page.goto(base + '/#fav');
  const board = page.locator('.favorite-board');
  const select = board.locator('[data-choose-favorites]');
  async function checkRows() {
    const tickets = await board.locator('.favorite-ticket').all();
    const values = await board.locator('.schedule-values').all();
    assert.equal(values.length, tickets.length);
    const header = await board.locator('.schedule-header').boundingBox();
    let bottom = header.y + header.height;
    for (const [i, cell] of values.entries()) {
      const row = await cell.boundingBox();
      const ticket = await tickets[i].boundingBox();
      assert.ok(row.y >= bottom - 1, 'Значения перекрывают заголовки или предыдущий билет');
      assert.ok(row.y >= ticket.y - 1 && row.y + row.height <= ticket.y + ticket.height + 1);
      bottom = row.y + row.height;
    }
  }
  await checkRows();
  await board.locator('a[href="#fav/compare"]').click();
  await board.locator('a[href="#fav/compare"][aria-current]').waitFor();
  await checkRows();
  await board.locator('a[href="#fav"]').click();
  await board.locator('a[href="#fav"][aria-current]').waitFor();
  await select.click();
  const inputs = page.locator('#favoriteOptions input');
  await inputs.nth(2).check();
  await inputs.nth(3).check();
  await page.locator('#applyFavoriteChoice').click();
  assert.equal(await board.locator('.favorite-ticket').count(), 4);
  assert.equal(await board.locator('.schedule-row').count(), 4);
  await checkRows();
  assert.equal(await board.locator('time').count(), 0);
  await select.click();
  await inputs.nth(2).uncheck();
  await inputs.nth(3).uncheck();
  await page.locator('#applyFavoriteChoice').click();
  await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('aviator.favorites'));
    list[2].departure_at = '2027-01-21T22:30:00Z';
    list[2].return_at = '2027-01-24T11:00:00Z';
    list[3].departure_at = '2027-01-24T10:00:00Z';
    list[3].return_at = '2027-01-28T11:00:00Z';
    localStorage.setItem('aviator.favorites', JSON.stringify(list));
  });
  await page.reload();
  await board.locator('time').first().waitFor();
  const periods = board.locator('.trip-period');
  assert.equal(await periods.count(), 2);
  for (const row of await periods.all()) {
    const ticket = await row.locator('.favorite-ticket').boundingBox();
    const dates = await row.locator('.schedule-row').boundingBox();
    assert.ok(dates.x >= ticket.x + ticket.width - 1);
    const days = await row.locator('time').all();
    assert.equal(days.length, 7);
    const start = await days[(await row.locator('.schedule-length').innerText()) === '4 ночи' ? 2 : 0].boundingBox();
    const bar = await row.locator('.schedule-trip').boundingBox();
    assert.ok(Math.abs(bar.x - start.x) < 5);
    assert.ok(bar.width > dates.width / 3);
    assert.equal(await row.locator('time.weekend').count(), 2);
  }
  assert.deepEqual(await board.locator('.schedule-length').allTextContents(), ['4 ночи', '2 ночи']);
  assert.equal(await board.locator('time').first().getAttribute('datetime'), '2027-01-22');
  await page.setViewportSize({ width: 320, height: 720 });
  for (const row of await periods.all()) {
    const ticket = await row.locator('.favorite-ticket').boundingBox();
    const dates = await row.locator('.schedule-row').boundingBox();
    assert.ok(dates.y >= ticket.y + ticket.height - 1);
    assert.ok(dates.x + dates.width <= 320);
  }
  assert.equal(await board.locator('.favorite-ticket').count(), 2);
});
