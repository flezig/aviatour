// AVIATOR_TEST_URL=http://127.0.0.1:8000 node --test tests/browser/responsive.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';
const origin = { code: 'MOW', iata: 'SVO', all: true, name: 'Москва', from: 'Москвы' };

async function openPage(browser, viewport, touch, density = 1) {
  const page = await browser.newPage({ viewport, isMobile: touch, hasTouch: touch, deviceScaleFactor: density, reducedMotion: 'reduce' });
  await page.addInitScript(city => {
    if (!localStorage.getItem('aviator.origin')) localStorage.setItem('aviator.origin', JSON.stringify({ ...city, manual: true }));
  }, origin);
  await page.route('**/api/v1/home?*', route => route.fulfill({ json: {
    origin, rows: [], offers: {}, notes: {}, usual: {}, received_at: new Date().toISOString(),
  } }));
  return page;
}

async function visit(page, path) {
  const response = await page.goto(base + path, { waitUntil: 'domcontentloaded' });
  if (path === '/#fav') await page.waitForSelector('body.favorites-page');
  else assert.equal(response.status(), 200, path);
  if (path === '/credits.html') await page.locator('#credits li').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const [viewport, documentWidth, contentWidth] = await page.evaluate(() => [
    innerWidth, document.documentElement.clientWidth, document.documentElement.scrollWidth,
  ]);
  assert.equal(viewport, page.viewportSize().width, path + ' расширилась');
  assert.ok(contentWidth <= documentWidth + 1, path + ' на ширине ' + viewport + ' прокручивается до ' + contentWidth);
}

async function rect(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  assert.ok(box?.width, selector);
  return box;
}

test('Ссылка на поездки появляется после сохранения и обновляется между вкладками', async t => {
  for (const [engine, width] of [[chromium, 1360], [webkit, 390]]) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: width < 400, hasTouch: width < 400 });
    const page = await context.newPage();
    const other = await context.newPage();
    const link = tab => tab.locator('.site-header a[href="/trip.html"]');
    await visit(page, '/about.html');
    await page.evaluate(() => localStorage.setItem('aviator.plans.v1', '[{}]'));
    await visit(other, '/trip.html');
    assert.equal(await link(other).isVisible(), false);
    assert.equal(await other.locator('footer a[href="/trip.html"]').isVisible(), true);
    assert.equal(await page.evaluate(async () => {
      const { saveTrip } = await import('/js/lib/trip.js');
      return saveTrip({
        v: 1, id: 'a'.repeat(32), fromCode: 'SVO', toCode: 'IST', cityCode: 'IST',
        city: 'Стамбул', from: 'Москва', fromZone: 'Europe/Moscow', zone: 'Europe/Istanbul',
        out: '2027-01-16T05:00Z', arrive: '2027-01-16T10:00Z', back: '2027-01-18T16:00Z',
        quoted: '2026-12-30T12:00Z', fare: 1000000, people: 1, stay: null, food: null,
      });
    }), true);
    for (const tab of [page, other]) await link(tab).waitFor({ state: 'visible' });
    await link(page).click();
    await page.waitForURL('**/trip.html');
    await page.locator('.plan-list-item').first().waitFor();
    assert.equal(await link(page).getAttribute('aria-current'), 'page');
    await other.evaluate(() => localStorage.removeItem('aviator.plans.v1'));
    await link(page).waitFor({ state: 'hidden' });
  }
});

test('В поездках первой идёт ближайшая, а прошедшие остаются доступны', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { width: 1360, height: 850 }, false);
  await page.clock.setFixedTime(new Date('2027-01-03T02:00:00Z'));
  await page.route('**/api/v1/city-rating-index*', route => route.fulfill({ json: { IST: '400000000000' } }));
  await page.route('**/api/v1/city-rating/IST?*', route => route.fulfill({ json: { available: 4, score: 7.8 } }));
  await visit(page, '/trip.html');
  await page.evaluate(async () => {
    const { saveTrip } = await import('/js/lib/trip.js');
    for (const [id, cityCode, city, month] of [['1', 'IST', 'Стамбул', '01'], ['2', 'KZN', 'Казань', '03']]) {
      saveTrip({
        v: 1, id: id.repeat(32), fromCode: 'SVO', toCode: cityCode, cityCode, city,
        from: 'Москва', fromZone: 'Europe/Moscow', zone: 'Europe/Istanbul',
        out: `2027-${month}-16T05:00Z`, arrive: `2027-${month}-16T10:00Z`, back: `2027-${month}-18T16:00Z`,
        quoted: '2026-12-30T12:00Z', fare: 1000000, people: 1, stay: null, food: null,
      });
    }
  });
  const title = page.locator('.trip-cover h2');
  assert.equal(await title.innerText(), 'Стамбул');
  await page.getByText('Вылет из Москвы в 08:00').waitFor();
  const badge = page.locator('.trip-cover .city-rating[data-score]');
  assert.deepEqual(await badge.evaluate(el => [
    getComputedStyle(el).backgroundColor, getComputedStyle(el.querySelector('.city-rating-value')).color,
  ]), ['rgb(51, 119, 36)', 'rgb(255, 255, 255)']);
  assert.equal(await page.locator('.trip-grid b').innerText(), 'Казань');
  await page.getByText('Открыть план').click();
  assert.equal(await page.locator('.plan-hero h1').innerText(), 'Стамбул');
  await page.clock.setFixedTime(new Date('2027-03-17T02:00:00Z'));
  await page.locator('.plan-back').click();
  assert.equal(await title.innerText(), 'Казань');
  await page.getByText('Поездка уже началась').waitFor();
  assert.equal(await page.locator('.trip-grid b').innerText(), 'Стамбул');
  await page.clock.setFixedTime(new Date('2027-04-01T02:00:00Z'));
  await visit(page, '/trip.html');
  assert.equal(await title.count(), 0);
  assert.deepEqual(await page.locator('.trip-grid b').allTextContents(), ['Казань', 'Стамбул']);
});

test('Шапка одинакова на страницах сайта, вкладки сервисов находятся над поиском', async t => {
  for (const [engine, width] of [[chromium, 1440], [webkit, 390], [webkit, 320]]) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await openPage(browser, { width, height: 850 }, width < 400);
    const header = page.locator('.site-header');
    const nav = header.getByRole('navigation', { name: 'Разделы сайта' });
    const links = nav.getByRole('link');
    const mobile = width < 900;
    const baseLinks = ['Поиск', 'Куда поехать', 'Избранное'].slice(mobile ? 1 : 0);
    const services = page.getByRole('tablist', { name: 'Что ищем' });
    const geometry = () => header.evaluate(el => [el, ...el.querySelectorAll('a')].map(link => {
      const { x, y, width, height } = link.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }));

    await visit(page, '/');
    assert.deepEqual(await links.allTextContents(), baseLinks);
    if (mobile) {
      assert.equal(await header.getByRole('link', { name: 'Поиск', exact: true }).count(), 0);
      assert.equal(await links.locator('svg:visible').count(), 2);
      assert.ok((await rect(page, '.site-header')).height <= 60);
      assert.ok(await links.evaluateAll(items => items.every(a => a.offsetHeight >= 44 && a.offsetWidth >= 44)));
      assert.equal(await services.locator('svg:visible').count(), 4);
    }
    const menuPositions = await links.evaluateAll(items => items.map(item => {
      const { top, right } = item.getBoundingClientRect();
      return [top, right];
    }));
    assert.equal(new Set(menuPositions.map(([top]) => top)).size, 1);
    assert.ok(menuPositions.every(([, right]) => right <= width));
    const expectedGeometry = await geometry();
    const method = page.locator('footer summary').filter({ hasText: /^Как мы считаем$/ });
    await method.click();
    assert.equal(await page.locator('footer a[href="/how-we-count.html"]').isVisible(), true);
    for (const [path, current] of [
      ['/city/', 'Куда поехать'], ['/city/kazan', 'Куда поехать'], ['/season/compare/', 'Куда поехать'],
      ['/trip.html', 'Мои поездки'], ['/how-we-count.html', null],
      ['/about.html', null], ['/#fav', 'Избранное'], ['/', 'Поиск'],
    ]) {
      await visit(page, path);
      assert.deepEqual(await links.allTextContents(), baseLinks, path);
      assert.equal(await links.locator('svg:visible').count(), baseLinks.length, path);
      assert.deepEqual(await geometry(), expectedGeometry, path);
      assert.deepEqual(await nav.locator('[aria-current]').allTextContents(), current ? [current] : [], path);
      assert.equal(await services.isVisible(), path === '/', path);
      if (path !== '/' && path !== '/#fav') {
        assert.equal(await page.locator('footer a[href="/how-we-count.html"]').isVisible(), true, path);
      }
    }

    const expectedServices = await rect(page, '.service-tabs');
    for (const [name, panel] of [
      ['Жильё', '#panel-stays'], [/^Авто/, '#panel-cars'], ['Туры', '#panel-tours'], ['Авиабилеты', '#flight-service'],
    ]) {
      const tab = services.getByRole('tab', { name });
      await tab.click();
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      assert.deepEqual(await geometry(), expectedGeometry);
      const serviceBox = await rect(page, '.service-tabs');
      assert.deepEqual(serviceBox, expectedServices);
      assert.ok(serviceBox.y + serviceBox.height <= (await rect(page, panel)).y);
      const tabPositions = await services.getByRole('tab').evaluateAll(tabs => tabs.map(tab => {
        const { top, right } = tab.getBoundingClientRect();
        return [top, right];
      }));
      assert.equal(new Set(tabPositions.map(([top]) => top)).size, 1);
      assert.ok(tabPositions.every(([, right]) => right <= width));
      assert.deepEqual(await tab.evaluate(el => {
        const other = el.parentElement.querySelector('[aria-selected=false]');
        return [getComputedStyle(el).color !== getComputedStyle(other).color,
          getComputedStyle(el).textDecorationLine, getComputedStyle(el, '::after').content];
      }), [true, 'none', 'none']);
      if (panel === '#panel-cars') {
        assert.equal(await tab.innerText(), 'Авто');
        assert.match(await page.locator('.intro-lead').innerText(), /бета-версии/);
      }
    }

    const flights = services.getByRole('tab', { name: 'Авиабилеты' });
    await flights.press('ArrowRight');
    assert.equal(await services.getByRole('tab', { name: 'Жильё' }).getAttribute('aria-selected'), 'true');
    await nav.getByRole('link', { name: 'Избранное' }).click();
    await page.locator('#favoriteTitle').waitFor();
    assert.equal(await services.isVisible(), false);
    assert.equal(await page.locator('#panel-stays').isVisible(), false);
    const home = mobile ? header.getByRole('link', { name: /Aviator/ }) : nav.getByRole('link', { name: 'Поиск' });
    await home.click();
    await services.waitFor();
    assert.deepEqual(await nav.locator('[aria-current]').allTextContents(), ['Поиск']);
  }
});

test('Поиск городов обновляет карточки на месте по городу, стране и коду аэропорта', async t => {
  for (const [engine, width] of [[chromium, 1280], [webkit, 320]]) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await openPage(browser, { width, height: 720 }, width === 320);
    await visit(page, '/city/');
    const query = page.getByRole('searchbox');
    await query.click();
    assert.deepEqual(await query.evaluate(el =>
      [getComputedStyle(el).outlineStyle, getComputedStyle(el).borderTopWidth]), ['none', '0px']);
    const results = page.locator('#cityResults');
    assert.equal(await page.getByRole('button', { name: 'Найти', exact: true }).count(), 0);
    await page.evaluate(() => { window.catalogPage = true; });
    for (const [value, code] of [['Казань', 'KZN'], ['ОАЭ', 'DXB'], ['SVO', 'MOW']]) {
      await query.fill(value);
      await page.waitForURL(url => url.searchParams.get('q') === value);
      await results.locator('[data-city="' + code + '"]').waitFor();
      assert.equal(await page.evaluate(() => window.catalogPage), true);
    }
    await query.press('Enter');
    await page.waitForFunction(() => document.activeElement?.dataset.city === 'MOW');

    const fallback = await browser.newPage({ javaScriptEnabled: false });
    await fallback.goto(base + '/city/');
    const fallbackQuery = fallback.getByRole('searchbox');
    await fallbackQuery.fill('Казань');
    await fallbackQuery.press('Enter');
    await fallback.waitForURL(url => url.searchParams.get('q') === 'Казань');
    await fallback.locator('#cityResults [data-city="KZN"]').waitFor();
  }
});

test('iPhone и один экран Duo: страницы, навигация, ввод без увеличения и доступный диалог', async t => {
  const safari = await webkit.launch(), chrome = await chromium.launch();
  t.after(() => Promise.all([safari.close(), chrome.close()]));
  for (const [browser, width, height, density] of [
    [safari, 320, 568, 2], [safari, 375, 667, 2], [safari, 390, 844, 3],
    [safari, 430, 932, 3], [safari, 844, 390, 3], [chrome, 540, 720, 2],
  ]) {
    const page = await openPage(browser, { width, height }, true, density);
    for (const url of ['/', '/#fav', '/trip.html', '/kuda/', '/about.html', '/credits.html',
      '/how-we-count.html', '/season/', '/season/compare/', '/season/KZN', '/city/', '/city/kazan']) {
      await visit(page, url);
      if (url === '/season/') {
        assert.ok(await page.locator('.rating-filters select').evaluate(el => {
          const s = getComputedStyle(el), context = document.createElement('canvas').getContext('2d');
          context.font = s.fontSize + ' ' + s.fontFamily;
          const available = el.clientWidth - parseFloat(s.paddingInlineStart) - parseFloat(s.paddingInlineEnd);
          return [...el.options].every(o => context.measureText(o.label).width <= available);
        }), 'В списке месяцев год должен быть виден целиком при ширине ' + width);
      }
    }
    const footer = page.locator('.footer nav a').last();
    await footer.scrollIntoViewIfNeeded();
    assert.ok((await footer.boundingBox()).height >= 44);
    await page.locator('[data-origin-pick]').first().click();
    const sheet = await rect(page, '#originSheet[open]');
    assert.ok(sheet.y >= -1 && sheet.y + sheet.height <= height + 1, JSON.stringify({ width, height, sheet }));
    const input = page.locator('#originFilter');
    await input.focus();
    assert.ok(await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16));
    await page.locator('#originSheet [data-close]').click();
    assert.equal(await page.locator('#originSheet').isVisible(), false);

    await visit(page, '/');
    const visibleLinks = await page.locator('.service-tabs [role=tab]').evaluateAll(links =>
      links.length === 4 && links.every(el => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth));
    assert.ok(visibleLinks, 'Вкладки поиска должны быть доступны без горизонтальной прокрутки');
    await page.locator('.hero-photo img').evaluate(img => img.decode());
    assert.equal(await page.locator('.sky-plane, .flyby-plane').count(), 0);
    const images = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(entry => new URL(entry.name).pathname.startsWith('/photos/hero-')).map(entry => entry.name));
    assert.equal(images.length, 1);
    if (width === 390) assert.match(images[0], /hero-balloons-mobile-1320\.avif$/);
    await page.close();
  }
});

test('широкий монитор: больше колонок для каталога и ограниченная ширина статьи и диалога', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [1440, 1920, 2560]) {
    const page = await openPage(browser, { width, height: 1080 }, false);
    await visit(page, '/');
    const main = await rect(page, 'main');
    assert.ok(main.width > 1184 && main.width <= 1728);
    await visit(page, '/city/');
    const cards = await page.locator('.directory-list > li').evaluateAll(items => items.slice(0, 3).map(el => el.offsetTop));
    assert.equal(new Set(cards).size, 1);
    await visit(page, '/about.html');
    assert.ok((await rect(page, '.prose')).width <= 736);
    await visit(page, '/city/kazan');
    await page.locator('[data-origin-pick]').first().click();
    assert.ok((await rect(page, '#originSheet[open]')).width <= 680);
    await page.close();
  }
});

test('две панели Duo: поиск, результаты, статьи и диалог помещаются по сторонам сгиба', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const width = 1114, height = 720, edge = 540, gap = 34;
  const page = await openPage(browser, { width, height }, true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, mobile: true, deviceScaleFactor: 1, devicePosture: { type: 'folded' },
    displayFeature: { orientation: 'vertical', offset: edge, maskLength: gap },
  });
  for (const [path, left, right] of [
    ['/', '#search', '#showcase'], ['/city/', '#citySearch', '#cityResults'],
    ['/season/', '.rating-filters', '.rating-slot'], ['/how-we-count.html', '.method-chapters', '.method-articles'],
    ['/about.html', '.page-head', '.prose'], ['/season/KZN', '.season-panel', '.season-facts'],
  ]) {
    await visit(page, path);
    await page.waitForFunction(() => matchMedia('(horizontal-viewport-segments: 2)').matches);
    const a = await rect(page, left), b = await rect(page, right);
    assert.ok(a.x + a.width <= edge && b.x >= edge + gap && b.x + b.width <= width, path);
  }
  await visit(page, '/city/kazan');
  await page.locator('[data-origin-pick]').first().click();
  assert.ok((await rect(page, '#originSheet[open]')).x >= edge + gap);
});

test('вырез и нижний индикатор оставляют ссылки внутри безопасной области', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await openPage(browser, { width: 844, height: 390 }, true);
  const cdp = await page.context().newCDPSession(page);
  await visit(page, '/city/');
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 47, right: 47, bottom: 21 } });
  const link = await rect(page, '.brand');
  const footer = await page.locator('.footer').evaluate(el => getComputedStyle(el).paddingBottom);
  assert.ok(link.x >= 47 && parseFloat(footer) >= 21 + 32);
  const field = await rect(page, '.directory-search input');
  assert.ok(field.x >= 47 && field.x + field.width <= 844 - 47);
});
