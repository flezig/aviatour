const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';

for (const [engine, width] of [[chromium, 1240], [webkit, 390]]) {
  test(engine.name() + ': направления перед сезоном, переходы и смена раздела', async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ru-RU' });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
    await page.addInitScript(() => { window.open = url => { window.lastLink = url; }; });
    // Редакционные блоки доступны даже без цен на рейсы.
    await page.route('**/api/v1/home?*', route => route.fulfill({ status: 503, json: {} }));
    await page.goto(base + '/');
    await page.locator('#part-popular + #part-climate').waitFor();
    assert.equal(await page.locator('#part-popular').count(), 1);
    const icons = await page.evaluate(() => {
      const picture = selector => getComputedStyle(document.querySelector(selector), '::before').backgroundImage;
      return [picture('.month-word'), picture('#part-guide h2'), picture('#part-weekends h2')];
    });
    assert.match(icons[0], /idea-calendar\.svg/);
    assert.equal(icons[1], 'none');
    assert.match(icons[2], /idea-weekender\.svg/);
    const title = await page.locator('.month-word').boundingBox();
    const picker = await page.locator('#weatherMonth').boundingBox();
    assert.ok(picker.height >= 44 && picker.x <= title.x && picker.width >= title.width);
    const popular = page.locator('[data-explore]');
    assert.equal(await popular.count(), 15);
    const airportCities = new Set(require('../../backend/app/airports.json').map(a => a.city_code));
    const codes = await popular.evaluateAll(items => items.map(el => el.dataset.explore));
    assert.ok(codes.every(code => airportCities.has(code) || code === 'AAQ'));
    await page.locator('#homeIdeas img').evaluateAll(nodes => Promise.all(nodes.map(img => {
      img.loading = 'eager';
      return img.decode();
    })));
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('.city-rail span').evaluateAll(nodes =>
      nodes.every(label => label.offsetWidth <= label.parentNode.clientWidth)), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(await page.locator('[data-season-place]').evaluateAll(nodes => nodes.map(n => n.dataset.seasonPlace)), ['DPS', 'MLE', 'BKK', 'HKT']);
    await page.locator('[data-explore="MOW"]').click();
    assert.equal(await page.locator('#ideaTitle').textContent(), 'Москва');
    assert.equal(await page.locator('#ideaPlan option[value="MOW"]').count(), 0);
    const close = () => page.locator('#ideaPlan [data-close]').click();
    await close();
    await page.locator('[data-season-place="DPS"]').click();
    await page.selectOption('#ideaPlan [name="departure"]', 'MOW');
    await page.locator('#ideaPlan .go-price').click();
    const flight = new URL(await page.evaluate(() => window.lastLink), base);
    assert.equal(flight.pathname, '/go');
    assert.equal(flight.searchParams.get('u'), 'https://www.aviasales.ru/search/MOW1501DPS22011');
    await close();
    await page.selectOption('#weatherMonth', '2');
    const hot = page.getByRole('radio', { name: 'Жарко' });
    assert.ok(await hot.isChecked());
    const warm = page.getByRole('radio', { name: 'Тепло' });
    const bounds = await warm.boundingBox();
    await warm.click({ position: { x: bounds.width / 2, y: bounds.height - 8 } });
    assert.ok(await warm.isChecked());
    assert.equal(await warm.evaluate(el => getComputedStyle(el.nextElementSibling, '::after').width), '11px');
    await page.locator('[data-season-place="HRG"]').waitFor();
    assert.equal(await hot.isChecked(), false);
    assert.equal(await page.locator('.month-word span').textContent(), 'марте');
    assert.equal(await page.locator('[data-season-place]').count(), 4);
    const cover = page.locator('#part-guide .story img');
    const plan = page.locator('#part-guide .trip-plan');
    assert.notEqual(await cover.getAttribute('src'), await page.locator('[data-explore="IST"] img').getAttribute('src'));
    const photoBounds = await cover.boundingBox();
    const planBounds = await plan.boundingBox();
    if (width > 760) assert.ok(photoBounds.x + photoBounds.width >= planBounds.x + planBounds.width);
    else assert.ok(planBounds.y >= photoBounds.y + photoBounds.height - 18);
    const tripAction = page.locator('#part-guide .story span');
    assert.equal(await tripAction.innerText(), 'Выбрать даты');
    const actionBounds = await tripAction.boundingBox();
    const cityBounds = await page.locator('#part-guide .story strong').boundingBox();
    assert.ok(actionBounds.height < 24);
    assert.ok(actionBounds.x > cityBounds.x + cityBounds.width);
    assert.ok(actionBounds.y + actionBounds.height <= cityBounds.y + cityBounds.height + 1);
    await tripAction.click();
    assert.equal(await page.locator('#ideaTitle').textContent(), 'Стамбул');
    await close();
    const days = page.locator('#part-guide [data-day]');
    const indicators = () => days.evaluateAll(tabs => tabs.map(tab => getComputedStyle(tab).boxShadow));
    const [active, inactive] = await indicators();
    assert.notEqual(active, inactive);
    await days.nth(1).click();
    assert.deepEqual(await indicators(), [inactive, active]);
    assert.equal(await days.nth(1).getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('.stops').textContent(), /Кадыкёй/);
    const cards = page.locator('#part-guide .postcards button');
    assert.deepEqual(await cards.allTextContents(), ['Тбилиси', 'Будапешт']);
    await cards.last().click();
    assert.match(await page.locator('.stops').textContent(), /Парламента/);
    await tripAction.click();
    assert.equal(await page.locator('#ideaTitle').textContent(), 'Будапешт');
    await close();
    const story = page.locator('#part-guide .story');
    await story.press('ArrowLeft');
    assert.match(await story.textContent(), /Тбилиси/);
    assert.equal(await days.nth(1).getAttribute('aria-pressed'), 'true');
    const rect = await story.boundingBox();
    await page.mouse.move(rect.x + 185, rect.y + 130);
    await page.mouse.down();
    await page.mouse.move(rect.x + 60, rect.y + 132, { steps: 4 });
    await page.mouse.up();
    assert.match(await story.textContent(), /Будапешт/);
    assert.equal(await page.locator('#ideaPlan[open]').count(), 0);
    await page.locator('[data-break="0"]').click();
    assert.equal(await page.inputValue('#ideaPlan [name="start"]'), '2027-01-16');
    await close();
    const deal = page.locator('[data-deal="0"]');
    assert.match(await deal.locator('.foreign-city').innerText(), /отзыв/);
    assert.ok(await deal.locator('.guest-mark').evaluate(el => {
      const photo = el.parentElement.getBoundingClientRect();
      const mark = el.getBoundingClientRect();
      return el.textContent.endsWith('/5') && Math.abs(mark.top - photo.top) < 1 && Math.abs(mark.right - photo.right) < 1;
    }));
    await deal.click();
    await page.locator('#ideaPlan .go-price').click();
    const hotel = new URL(await page.evaluate(() => window.lastLink));
    assert.equal(hotel.hostname, '101hotels.com');
    assert.equal(hotel.searchParams.get('in'), '2027-03-15');
    await close();
    await page.locator('#tab-stays').click();
    await page.locator('#homeIdeas').waitFor({ state: 'hidden' });
    await page.locator('#tab-flights').click();
    await page.locator('#homeIdeas').waitFor();
    await page.locator('[data-start-city=KZN]').click();
    await page.locator('[data-explore="MOW"]').click();
    assert.equal(await page.inputValue('#ideaPlan [name="departure"]'), 'KZN');
    await close();
    await page.route('**/api/v1/search/web?*', route => route.fulfill({ json: { offers: [] } }));
    await page.locator('#search').evaluate(form => form.requestSubmit());
    await page.locator('#homeIdeas').waitFor({ state: 'hidden' });
    await page.clock.setFixedTime(new Date('2027-04-04T12:00:00Z'));
    await page.goto(base + '/');
    await page.locator('#part-hotelDeals').waitFor();
    assert.equal(await page.locator('#part-weekends').count(), 0);
    assert.doesNotMatch(await page.locator('#part-hotelDeals').textContent(), /₽|Выгодные/);
    assert.deepEqual(errors, []);
  });
}

test('Температура меняет города без пустых фото и запоздалых результатов', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1360, height: 800 } });
  page.setDefaultTimeout(9000);
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  await page.route('**/photos/s/ARH.webp', async route => { await slow; await route.continue(); });
  await page.route('**/api/v1/home?*', route => route.fulfill({ status: 503, json: {} }));
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  const modes = page.getByRole('radiogroup', { name: 'Погода днём' });
  await modes.scrollIntoViewIfNeeded();
  const codes = () => page.locator('[data-season-place]').evaluateAll(nodes => nodes.map(n => n.dataset.seasonPlace));
  await page.getByRole('radio', { name: 'Холодно' }).check();
  assert.deepEqual(await codes(), ['DPS', 'MLE', 'BKK', 'HKT']);
  await page.getByRole('radio', { name: 'Прохладно' }).check();
  await page.locator('[data-season-place="DLM"]').waitFor();
  const loaded = page.waitForResponse('**/photos/s/ARH.webp');
  release();
  await loaded;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await codes(), ['AYT', 'LIS', 'BCN', 'DLM']);
  assert.ok(await page.locator('[data-season-place] img').evaluateAll(imgs => imgs.every(img => img.naturalWidth > 0)));
});

test('Погода на весь год без повторов и зимних фото в тепле', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  await page.route('**/api/v1/home?*', route => route.fulfill({ status: 503, json: {} }));
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  const { weather, winterPhotos } = require('../../web/data/home-ideas.json');
  for (let month = 0; month < 12; month++) {
    await page.selectOption('#weatherMonth', String(month));
    const seen = new Set();
    const modes = page.locator('.weather-modes input');
    assert.ok(await modes.count() >= 3);
    for (const input of await modes.all()) {
      await input.check();
      const mode = Number(await input.inputValue());
      await page.waitForFunction(({ month, mode, weather }) => {
        const tiles = [...document.querySelectorAll('[data-season-place]')];
        return tiles.length === 4 && tiles.every(tile => {
          const value = Math.round(weather[tile.dataset.seasonPlace].t[month]);
          return [6, 19, 27, Infinity].findIndex(x => value <= x) === mode &&
            tile.querySelector('img').naturalWidth && parseInt(tile.querySelector('strong').textContent.replace('−', '-')) === value;
        });
      }, { month, mode, weather }, { timeout: 5000 });
      const codes = await page.locator('[data-season-place]').evaluateAll(nodes => nodes.map(n => n.dataset.seasonPlace));
      for (const code of codes) {
        assert.ok(!seen.has(code), code);
        assert.ok(mode === 0 || !winterPhotos.includes(code), code);
        seen.add(code);
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});
