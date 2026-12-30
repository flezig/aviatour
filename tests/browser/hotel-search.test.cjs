const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

for (const [engine, width] of [[chromium, 1280], [webkit, 375]]) {
  test('Жильё передаёт выбранный город, даты и взрослых — ' + engine.name(), async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
    await page.route('https://yandex.ru/map-widget/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto((process.env.AVIATOR_TEST_URL ?? 'http://localhost:8000') + '/?service=stays');
    const form = page.locator('#hotelSearch');
    const icons = page.locator('.service-tabs svg');
    assert.equal(await icons.count(), 4);
    assert.ok(await icons.evaluateAll(images => images.every(image =>
      image.querySelector('use')?.getBBox().width >= 12 && image.getAttribute('aria-hidden') === 'true')));
    await form.locator('.stay-place').click();
    const query = page.getByRole('searchbox', { name: 'Найти город' });
    const choices = page.locator('#stayCityList button');
    const dubai = page.locator('#stayCityList').getByRole('button', { name: 'Дубай', exact: true });
    await dubai.waitFor();
    await page.locator('#stayCities').evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
    const top = (await query.boundingBox()).y;
    const images = await choices.evaluateAll(async buttons => Promise.all(buttons.map(async button => {
      const img = button.querySelector('img');
      img.loading = 'eager';
      await img.decode();
      const photo = img.getBoundingClientRect(), name = button.querySelector('b').getBoundingClientRect();
      return img.alt === '' && img.naturalWidth > 0 && photo.width > 0 && photo.right < name.left
        && img.getAttribute('src') === '/photos/s/' + button.dataset.stayCity + '.webp';
    })));
    assert.ok(images.length > 3 && images.every(Boolean));
    const original = await dubai.locator('img').elementHandle();
    await query.fill('нет такого города');
    assert.equal(await page.locator('#stayCityList button:visible').count(), 0);
    for (const [text, expected] of [['Пинск', ''], ['Питер', 'LED'], ['rfpfym', 'KZN'], ['Мосвка', 'MOW'], ['Dubai', 'DXB']]) {
      await query.fill(text);
      const codes = await page.locator('#stayCityList button:visible').evaluateAll(nodes => nodes.map(n => n.dataset.stayCity));
      assert.deepEqual(codes, expected ? [expected] : []);
      assert.equal(await page.locator('#stayPlace').innerText(), 'Куда едете?');
    }
    await query.fill('LED');
    await query.press('Enter');
    assert.ok(await page.locator('#stayCityList [data-stay-city="LED"]').evaluate(el => el === document.activeElement));
    await query.fill('дуб');
    assert.equal((await query.boundingBox()).y, top);
    assert.ok(await dubai.locator('img').evaluate((img, before) => img === before, original));
    await dubai.locator('img').click();
    assert.equal(await form.locator('#stayPlace').innerText(), 'Дубай');
    await form.locator('.stay-place').click();
    assert.equal(await dubai.getAttribute('aria-current'), 'true');
    await page.keyboard.press('Escape');
    await form.locator('[name=adults]').selectOption('3');
    await form.locator('[data-stay-date=checkin]').click();
    const calendar = page.locator('#stayCalendar');
    const checkinButton = calendar.locator('[data-day]:not([disabled])').first();
    const date = await checkinButton.getAttribute('data-day');
    await checkinButton.click();
    const checkoutButton = calendar.locator('[data-day]:not([disabled])').first();
    const checkout = await checkoutButton.getAttribute('data-day');
    assert.ok(checkout > date);
    await checkoutButton.click();
    await calendar.locator('[data-apply]').click();
    await page.locator('#tab-flights').click();
    await page.locator('#tab-stays').click();
    assert.equal(await form.locator('#stayPlace').innerText(), 'Дубай');
    assert.equal(await form.locator('[name=adults]').inputValue(), '3');
    await page.route('**/go?*', route => route.fulfill({ body: 'OK' }));
    await form.getByRole('button', { name: 'Показать отели' }).click();
    await page.locator('#stayCards .stay-card').first().waitFor();
    await page.getByRole('button', { name: 'Найти жильё на Авиасейлс' }).click();
    await page.waitForURL('**/go?*');
    const redirect = new URL(page.url()).searchParams;
    assert.equal(redirect.get('s'), 'dxb-home-stay');
    const search = new URL(redirect.get('u'));
    assert.equal(search.origin + search.pathname, 'https://www.aviasales.ru/hotels/search');
    assert.deepEqual(Object.fromEntries(search.searchParams), {
      location_id: '6053839', location_type: 'city', checkin: date, checkout, adults: '3'
    });
  });
}

test('Потеря миниатюры оставляет название и выбор жилья доступными', async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 640 } });
  await page.route('**/photos/s/AYT.webp', route => route.abort());
  await page.route('**/photos/s/VVO.*', route => route.abort());
  await page.goto((process.env.AVIATOR_TEST_URL ?? 'http://localhost:8000') + '/?service=stays');
  await page.locator('#stayAllCities').tap();
  await page.locator('#stayCityList img[src$="/photos/s/AYT.jpg"]').evaluate(img => img.decode());
  await page.locator('#stayCityList [data-stay-city="VVO"] img[hidden]').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Владивосток', exact: true }).tap();
  assert.equal(await page.locator('#stayPlace').innerText(), 'Владивосток');
});

test('Быстрый город сразу показывает отели и сохраняет ранее выбранные даты', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto((process.env.AVIATOR_TEST_URL ?? 'http://localhost:8000') + '/?service=stays');
  const quick = page.getByRole('group', { name: 'Быстрый выбор города' });
  const calendar = page.locator('#stayCalendar');
  await quick.waitFor();
  const cities = quick.locator('[data-stay-city]');
  await cities.first().waitFor();
  const names = await cities.allTextContents();
  assert.deepEqual(names.slice(0, 5), ['Москва', 'Санкт-Петербург', 'Сочи', 'Казань', 'Минск']);
  assert.ok(names.includes('Стамбул') && new Set(names).size === names.length);
  await cities.first().press('End');
  assert.ok(await cities.last().evaluate(button => button === document.activeElement));
  await quick.getByRole('button', { name: 'Все города и курорты' }).click();
  await page.locator('#stayCityQuery').waitFor();
  await page.locator('#stayCityQuery').click();
  assert.deepEqual(await page.locator('#stayCityQuery').evaluate(el =>
    [getComputedStyle(el).outlineStyle, getComputedStyle(el).borderTopWidth]), ['none', '0px']);
  const petersburg = page.locator('#stayCityList [data-stay-city="LED"] b');
  assert.equal(await petersburg.evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getClientRects().length;
  }), 1);
  await page.keyboard.press('Escape');
  await page.locator('#stayCities').waitFor({ state: 'hidden' });
  await quick.getByRole('button', { name: 'Казань', exact: true }).press('Enter');
  await page.locator('#stayCards article').first().waitFor();
  assert.equal(await calendar.isVisible(), false);
  assert.equal(await page.locator('#stayPlace').innerText(), 'Казань');
  assert.equal(await quick.isVisible(), false);
  await page.getByRole('button', { name: 'Выбрать даты', exact: true }).click();
  await calendar.waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('[data-stay-date=checkin]').evaluate(button => button === document.activeElement));

  await page.evaluate(() => sessionStorage.removeItem('aviator.stay'));
  await page.reload();
  await page.locator('[data-stay-date=checkin]').click();
  await calendar.locator('[data-day]:not([disabled])').first().click();
  await calendar.locator('[data-day]:not([disabled])').first().click();
  await calendar.locator('[data-apply]').click();
  const dates = await page.locator('#stayNights').innerText();
  await quick.getByRole('button', { name: 'Сочи', exact: true }).click();
  await page.getByRole('button', { name: 'Город или курорт Сочи' }).waitFor();
  assert.equal(await calendar.isVisible(), false);
  await page.reload();
  await page.getByRole('button', { name: 'Город или курорт Сочи' }).waitFor();
  assert.equal(await quick.isVisible(), false);
  assert.equal(await page.locator('#stayNights').innerText(), dates);
});

test('Из билета в жильё передаются местная дата прилёта и состав семьи', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const year = new Date().getFullYear() + 1;
  const base = process.env.AVIATOR_TEST_URL ?? 'http://localhost:8000';
  const offer = {
    id: '0123456789abcdef0123456789abcdef', city: 'Казань', city_code: 'KZN', destination_airport: 'KZN',
    origin_airport: 'SVO', origin_city_code: 'MOW', origin_city: 'Москва', country: 'Россия', country_code: 'RU',
    origin_timezone: 'Europe/Moscow', destination_timezone: 'Europe/Moscow',
    departure_at: `${year}-12-04T23:30:00+03:00`, return_at: `${year}-12-07T19:00:00+03:00`,
    duration_to: 120, duration_back: 100, transfers: 0, return_transfers: 0,
    price_minor: 700000, airline: 'SU', flight_number: '100', received_at: new Date().toISOString()
  };
  await page.route('**/api/v1/search/web?*', route => route.fulfill({ json: { offers: [offer], received_at: offer.received_at } }));
  await page.goto(base + '/?from=SVO&fc=MOW&to=KZN&tc=KZN&adults=2&ages=6');
  await page.locator('.offer-open').click();
  await page.getByRole('link', { name: /Найти жильё на эти даты/ }).click();
  await page.waitForURL('**/?service=stays');
  const form = page.locator('#hotelSearch');
  await page.getByText('Казань', { exact: true }).first().waitFor();
  assert.equal(await form.locator('#stayPlace').innerText(), 'Казань');
  assert.match(await form.locator('#stayCheckin').innerText(), /5 декабря/);
  assert.match(await page.locator('#stayNights').innerText(), /2 ночи/);
  assert.match(await page.locator('#stayFamily').innerText(), /2 взрослых, 1 ребёнок.*6 лет.*добавьте на Авиасейлс/);
  assert.equal(await form.locator('[name=adults]').inputValue(), '2');
  assert.equal(await page.locator('#stayQuick').isVisible(), false);
  await page.goBack();
  await page.locator('#detail[open]').waitFor();
  assert.equal(await page.locator('#detailCity').innerText(), 'Казань');
  assert.ok(await page.getByRole('dialog', { name: 'Билет Казань' }).isVisible());
});
