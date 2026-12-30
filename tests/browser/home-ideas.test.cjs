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
    assert.equal(await page.locator('[data-explore]').count(), 16);
    await page.locator('#homeIdeas img').evaluateAll(nodes => Promise.all(nodes.map(img => {
      img.loading = 'eager';
      return img.decode();
    })));
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('.city-rail span').evaluateAll(nodes =>
      nodes.every(label => label.offsetWidth <= label.parentNode.clientWidth)), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(await page.locator('[data-season-place]').evaluateAll(nodes => nodes.map(n => n.dataset.seasonPlace)), ['DPS', 'DXB', 'BKK', 'HKT']);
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
    await page.locator('[data-range="1"]').click();
    assert.equal(await page.locator('.month-word span').textContent(), 'марте');
    assert.equal(await page.locator('[data-season-place]').count(), 4);
    const cover = page.locator('#part-guide .story img');
    const plan = page.locator('#part-guide .trip-plan');
    assert.notEqual(await cover.getAttribute('src'), await page.locator('[data-explore="IST"] img').getAttribute('src'));
    const photoBounds = await cover.boundingBox();
    const planBounds = await plan.boundingBox();
    if (width > 760) assert.ok(photoBounds.x + photoBounds.width >= planBounds.x + planBounds.width);
    else assert.ok(planBounds.y >= photoBounds.y + photoBounds.height - 18);
    await page.locator('#part-guide .story span').click();
    assert.equal(await page.locator('#ideaTitle').textContent(), 'Стамбул');
    await close();
    await page.locator('[data-day="1"]').click();
    assert.match(await page.locator('.stops').textContent(), /Кадыкёй/);
    await page.locator('[data-next]').click();
    assert.match(await page.locator('.story').textContent(), /Тбилиси/);
    await page.locator('[data-break="0"]').click();
    assert.equal(await page.inputValue('#ideaPlan [name="start"]'), '2027-01-16');
    await close();
    await page.locator('[data-deal="0"]').click();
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
