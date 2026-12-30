const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const { join } = require('node:path');

const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';
const when = '2026-12-26T14:00:00Z';
const path = '/?service=stays&stay-city=KZN&checkin=2027-01-15&checkout=2027-01-17&adults=2';
const ids = page => page.locator('#stayCards article').evaluateAll(cards => cards.map(c => c.dataset.hotel));
const filter = (page, key) => page.locator('[data-stay-filter="' + key + '"]');
const data = { latitude: 55.7864321, longitude: 49.1243443, accuracy: 18 };
const mapRequest = '**/api/v1/stays/*/map.png';
const testPng = { contentType: 'image/png', path: join(__dirname, '../../web/airlines/UT.png') };

async function setup(t, engine, width, options = {}) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width, height: 812 }, hasTouch: width < 700, isMobile: width < 700,
    timezoneId: 'Europe/Moscow', locale: 'ru-RU', reducedMotion: 'reduce', ...options
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(7500);
  await page.clock.setFixedTime(new Date(when));
  // В CI запросы реального лимита Яндекса не расходуем.
  await page.route(mapRequest, route => route.fulfill(testPng));
  await page.route('https://yandex.ru/map-widget/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Тест</title>' }));
  return page;
}

for (const [engine, width] of [[webkit, 390], [chromium, 1280]]) {
  test('Без геопозиции доступны подборки, фото и переход к отелю — ' + engine.name(), async t => {
    const page = await setup(t, engine, width);
    await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', { value: {
      getCurrentPosition(ok, fail) { fail({ code: 1 }); }
    } }));
    await page.goto(base + '/?service=stays');
    const picks = page.locator('#stayPicks');
    const buttons = picks.locator('[data-pick-hotel]');
    await buttons.first().waitFor();
    assert.equal(await page.locator('#stayPlace').innerText(), 'Куда едете?');
    assert.equal(await picks.locator('section').count(), 2);
    assert.equal(new Set(await picks.locator('.stay-pick-city').allTextContents()).size, 6);
    assert.equal(await picks.locator('[data-level=excellent]').count(), 6);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await picks.locator('.stay-shelf').first().evaluate(el => el.scrollWidth > el.clientWidth), width < 700);
    const card = picks.locator('section').last().locator('article').first();
    const hotel = await card.locator('button[data-pick-hotel]').getAttribute('data-pick-hotel');
    const city = await card.locator('.stay-pick-city').innerText();
    await card.locator('.stay-photo').click();
    await page.locator('#stayPhoto [data-close]').click();
    await card.locator('[data-pick-hotel]').click();
    const selected = page.locator('#stayCards article[data-hotel="' + hotel + '"]');
    await selected.waitFor();
    assert.equal(await page.locator('#stayPlace').innerText(), city);
    assert.equal(await page.locator('#stayQuick').isVisible(), false);
    assert.equal(await page.locator('#stayCalendar').isVisible(), false);
    await page.waitForFunction(() => document.activeElement.matches('#stayCards article'));
    assert.ok(await selected.evaluate(el => el === document.activeElement && el.getBoundingClientRect().top < innerHeight));
  });

  test('миниатюры Яндекса загружаются возле экрана, ссылка сохраняется при сбое — ' + engine.name(), async t => {
    const page = await setup(t, engine, width);
    const calls = [];
    await page.route(mapRequest, route => {
      const request = route.request();
      const url = new URL(request.url());
      calls.push({ path: url.pathname, query: url.search, referrer: request.headers().referer });
      return route.fulfill(testPng);
    });
    await page.goto(base + path.replace('KZN', 'MCX'));
    const maps = page.locator('#stayCards .stay-map');
    const first = maps.first();
    const last = maps.last();
    await first.locator(':scope > img').waitFor();
    assert.equal(await maps.count(), 10);
    assert.ok(calls.length > 0 && calls.length < 10);
    assert.equal(await last.locator(':scope > img').count(), 0);
    const card = page.locator('#stayCards article').first();
    const id = await card.getAttribute('data-hotel');
    assert.equal(await first.getAttribute('href'), await card.locator('.stay-address').getAttribute('href'));
    assert.equal(await first.getAttribute('title'), 'Открыть в Картах');
    assert.equal(await first.getAttribute('target'), '_blank');
    assert.match(await first.getAttribute('rel'), /noreferrer/);
    assert.ok(await first.locator(':scope > img').evaluate((img, id) => {
      const box = img.getBoundingClientRect();
      return img.naturalWidth > 0 && img.getAttribute('src') === '/api/v1/stays/' + id + '/map.png' &&
        Math.abs(box.width - box.height * 1.84) <= 1 && getComputedStyle(img).objectFit === 'contain' &&
        getComputedStyle(img).filter === 'none';
    }, id));
    assert.equal(await page.locator('img[src*="/maps/stays/"],img[src*="apikey="]').count(), 0);
    assert.equal(await page.locator('#stayMetroCredit').isVisible(), false);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const partnerTop = () => page.locator('#stayPartner').evaluate(button => button.offsetTop);
    const before = await partnerTop();
    await page.route(mapRequest, route => route.fulfill({ status: 204 }));
    const lastCard = page.locator('#stayCards article').last();
    const lastLink = await last.getAttribute('href');
    const failed = page.waitForResponse('**/api/v1/stays/' + await lastCard.getAttribute('data-hotel') + '/map.png');
    await last.scrollIntoViewIfNeeded();
    assert.equal((await failed).status(), 204);
    await lastCard.locator('.stay-map[aria-controls="stayMap"]').waitFor();
    assert.equal(await partnerTop(), before);
    assert.equal(await page.locator('iframe').count(), 0);
    if (width < 700) await last.tap();
    else await last.click();
    const dialog = page.locator('#stayMap[open]');
    const widget = dialog.locator('iframe');
    await widget.waitFor();
    const sheet = await dialog.boundingBox();
    const open = await dialog.locator('#stayMapOpen').boundingBox();
    assert.ok(Math.abs(sheet.y + sheet.height - open.y - open.height) <= 1);
    assert.ok((await widget.boundingBox()).height >= 160);
    assert.equal(await dialog.locator('#stayMapOpen').getAttribute('href'), lastLink);
    assert.equal(await dialog.locator('#stayMapName').innerText(), await lastCard.locator('h3').innerText());
    assert.equal(await dialog.locator('#stayMapAddress').innerText(), await lastCard.locator('.stay-address').innerText());
    const url = new URL(await widget.getAttribute('src'));
    const pt = new URL(lastLink).searchParams.get('pt');
    assert.equal(url.origin + url.pathname, 'https://yandex.ru/map-widget/v1/');
    assert.deepEqual(Object.fromEntries(url.searchParams), { ll: pt, pt, z: '16', l: 'map', lang: 'ru_RU' });
    assert.equal(await widget.getAttribute('referrerpolicy'), 'no-referrer');
    assert.match(await widget.getAttribute('allow'), /geolocation 'none'/);
    assert.ok((await widget.getAttribute('title')).includes(await lastCard.locator('h3').innerText()));
    assert.equal(await lastCard.locator('.stay-address').getAttribute('href'), lastLink);
    assert.equal(await page.locator('#stayCards iframe').count(), 0);
    await dialog.locator('[data-close]').click();
    await page.locator('#stayMapPanel iframe').waitFor({ state: 'detached' });
    assert.ok(await last.evaluate(el => document.activeElement === el));
    assert.equal(await partnerTop(), before);
    assert.equal(await page.locator('img[src*="/maps/stays/"]').count(), 0);
    assert.ok(calls.every(q => /^\/api\/v1\/stays\/mcx\d+\/map\.png$/.test(q.path) && !q.query && !q.referrer));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  });

  test('из описания проекта можно открыть жильё на выходные для двоих — ' + engine.name(), async t => {
    const page = await setup(t, engine, width);
    // Ссылка на выходные использует текущее время сервера, а не дату фикстуры цен.
    await page.clock.setFixedTime(new Date());
    await page.goto(base + '/about.html');
    assert.ok(await page.locator('a[href="/privacy.html"]').isVisible());
    await page.locator('a[href="/stays/kazan/weekend"]').click();
    const card = page.locator('#stayCards .stay-check').first();
    await card.waitFor();
    assert.equal(await page.locator('#stayPlace').innerText(), 'Казань');
    assert.equal(await page.locator('#tab-stays').getAttribute('aria-selected'), 'true');
    const target = new URL(await card.getAttribute('href'));
    assert.equal(target.host, '101hotels.com');
    assert.equal(target.searchParams.get('adults'), '2');
    const start = new Date(target.searchParams.get('in'));
    assert.equal(start.getUTCDay(), 5);
    assert.equal(new Date(target.searchParams.get('out')) - start, 2 * 86400000);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  });

  test('сначала город не задан, учитывается только явный выбор — ' + engine.name(), async t => {
    const page = await setup(t, engine, width);
    const calls = [];
    await page.addInitScript(() => {
      if (!localStorage.getItem('aviator.origin')) localStorage.setItem('aviator.origin',
        JSON.stringify({ code: 'MOW', iata: 'SVO', all: true, name: 'Москва', manual: false, at: Date.now() }));
    });
    page.on('request', req => {
      if (/\/api\/v1\/(origin|home|search\/web|fares)(\?|$)/.test(req.url())) calls.push(req.url());
    });
    await page.route('**/api/v1/search/web?*', route => route.fulfill({ json: { offers: [], warnings: [], received_at: when } }));
    await page.route('**/api/v1/home?*', route => route.fulfill({ json: {
      origin: { code: 'KZN', iata: 'KZN', all: false, name: 'Казань' }, rows: [], offers: {}, notes: {}, usual: {}
    } }));
    await page.goto(base);
    await page.locator('[data-start-city=KZN]').waitFor();
    assert.equal(await page.locator('#lineOrigin').textContent(), 'Выберите город');
    assert.equal(await page.locator('#lineCode').textContent(), '');
    assert.equal(await page.locator('[data-start-city=MOW]').innerText(), 'Москва');
    await page.locator('#searchButton').click();
    await page.locator('#picker[open] [data-iata=KZN]').first().waitFor();
    assert.equal(await page.locator('#picker [data-iata][aria-current=true]').count(), 0);
    assert.deepEqual(calls, []);
    const search = page.waitForRequest('**/api/v1/search/web?*');
    await page.locator('#picker [data-iata=KZN]').first().click();
    assert.equal(new URL((await search).url()).searchParams.get('from'), 'KZN');
    await page.goto(base + '/');
    await page.waitForFunction(() => document.getElementById('originLabel').dataset.city === 'KZN');
    assert.ok(!calls.some(url => url.includes('/api/v1/origin') || url.includes('from=SVO') || url.includes('from=null')));
    assert.equal(await page.locator('.ai-hint:is(button,a),.ai-hint :is(input,button,a)').count(), 0);
  });

  test('даты, фотографии, оценка и фильтры без второй строки — ' + engine.name(), async t => {
    const page = await setup(t, engine, width);
    await page.goto(base + path);
    await page.locator('#stayCards article').first().waitFor();
    await page.locator('.stay-submit').click();
    const card = page.locator('[data-hotel=kzn6]');
    assert.equal(await page.locator('#stayCards .stay-card').count(), 12);
    const rating = card.locator('.stay-score');
    const layout = await card.evaluate(el => {
      const { top } = el.getBoundingClientRect();
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      return {
        columns: [...el.parentElement.children].filter(c => c.getBoundingClientRect().top === top).length,
        photoThenPrice: rect('.stay-gallery').bottom <= rect('.stay-cost strong').top,
        priceThenTitle: rect('.stay-cost strong').bottom <= rect('h3').top
      };
    });
    assert.deepEqual(layout, { columns: width < 700 ? 1 : 3, photoThenPrice: true, priceThenTitle: true });
    assert.equal(await rating.locator('b').getAttribute('title'), 'Оценка гостей 4,55 из 5');
    assert.equal(await rating.locator('b [aria-hidden=true]').textContent(), '4.6');
    assert.equal((await rating.locator('.stay-reviews').innerText()).replace(/\s+/g,' '), '1 346 отзывов');
    assert.equal(await rating.locator('b svg').count(), 0);
    assert.ok(await rating.locator('.stay-reviews svg[aria-hidden=true]').isVisible());
    assert.ok(await rating.evaluate(el => {
      const photo = el.closest('.stay-gallery').getBoundingClientRect();
      const score = el.getBoundingClientRect();
      const green = getComputedStyle(el.querySelector('b'));
      return Math.abs(score.left - photo.left - 8) < 1 && Math.abs(photo.bottom - score.bottom - 8) < 1 &&
        green.backgroundColor === 'rgb(0, 196, 81)' && green.color === 'rgb(255, 255, 255)' &&
        getComputedStyle(el.querySelector('.stay-reviews')).backgroundColor === 'rgb(255, 255, 255)';
    }));
    assert.doesNotMatch(await rating.innerText(), /[★☆⭐]/);
    const text = (await card.innerText()).replace(/\s+/g,' ');
    assert.match(text, /10 900 ₽ за 2 ночи/);
    const source = page.getByRole('button', { name: 'Средние цены 101Hotels' });
    assert.ok(await source.isVisible());
    assert.ok(await page.locator('#stayExplanation').isHidden());
    await source.click();
    assert.match(await page.locator('#stayExplanation').innerText(), /среднюю цену за ночь/);
    await source.click();
    assert.equal(await source.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#staySortLabel').innerText(), 'Сортировка');
    assert.ok(await card.locator('.stay-amount .price-digits').evaluate(el => {
      const css = getComputedStyle(el);
      return parseFloat(css.wordSpacing) < 0 && parseFloat(css.wordSpacing) >= -2 && !el.textContent.includes('₽');
    }));
    assert.doesNotMatch(text, /Ориентир|Остал[ао]с|−\d+%/);
    assert.equal(await card.locator('del').count(), 0);
    const rooms = card.getByRole('link', { name: /К номерам на 101Hotels, Гранд Отель Казань/ });
    assert.equal(await rooms.innerText(), 'К номерам');
    assert.equal(await rooms.locator('svg').count(), 0);
    assert.ok((await rooms.boundingBox()).height >= 44);
    const url = new URL(await rooms.getAttribute('href'));
    assert.equal(url.host, '101hotels.com');
    assert.deepEqual(Object.fromEntries(url.searchParams), { in: '2027-01-15', out: '2027-01-17', adults: '2' });
    const images = require('../../web/data/stay-photos.json').kzn6;
    const count = images.more.length + 1;
    const track = card.locator('.stay-track');
    assert.equal(await track.locator('img').count(), 1);
    assert.equal(await track.evaluate(el => Math.round(el.scrollWidth / el.clientWidth)), count);
    await card.locator('.stay-photo').click();
    assert.equal(await card.locator('.stay-map > img').count(), 0);
    await page.locator('#stayPhoto[open]').waitFor();
    const viewer = page.locator('#stayPhoto');
    assert.ok(await viewer.locator('.stay-track img').first().evaluate(async img => { await img.decode(); return img.naturalWidth >= 300; }));
    assert.equal(await viewer.locator('p a').count(), 2);
    assert.equal(await viewer.locator('.stay-thumbs button').count(), count);
    await viewer.locator('.stay-thumbs button').nth(1).click();
    assert.equal(await viewer.locator('.stay-counter').textContent(), '2/' + count);
    assert.equal(await viewer.locator('.stay-thumbs [aria-current=true]').evaluate(el => getComputedStyle(el).boxShadow), 'none');
    assert.ok(await viewer.locator('.stay-track img').nth(1).evaluate(async img => {
      await img.decode();
      const box = img.getBoundingClientRect();
      const stage = img.parentElement.getBoundingClientRect();
      return getComputedStyle(img).clipPath !== 'none' && box.width <= stage.width + 1 &&
        box.height <= stage.height + 1 && Math.abs(box.width / box.height - img.naturalWidth / img.naturalHeight) < 0.01;
    }));
    await viewer.locator('.stay-thumbs button').last().click();
    assert.equal(await viewer.locator('.stay-counter').textContent(), count + '/' + count);
    assert.equal(await viewer.locator('p a').first().getAttribute('href'), images.more.at(-1).source);
    await page.keyboard.press('ArrowLeft');
    assert.equal(await viewer.locator('.stay-counter').textContent(), (count - 1) + '/' + count);
    await page.keyboard.press('Escape');
    await page.locator('#stayPhoto').waitFor({ state: 'hidden' });
    // Удаление содержимого и возврат кадра происходят в асинхронном событии close.
    await viewer.locator('.sheet-body:empty').waitFor({ state: 'attached' });
    assert.ok(await card.locator('.stay-photo').evaluate(el => el === document.activeElement));
    assert.equal(await card.locator('.stay-counter').textContent(), (count - 1) + '/' + count);
    if (width > 700) {
      await card.locator('[data-step="-1"]').click();
      assert.equal(await card.locator('.stay-counter').textContent(), (count - 2) + '/' + count);
    }
    const address = card.getByRole('link', { name: /открыть в Яндекс Картах/ });
    const map = new URL(await address.getAttribute('href'));
    assert.equal(map.origin + map.pathname, 'https://yandex.ru/maps/');
    assert.deepEqual(Object.fromEntries(map.searchParams), { pt: '49.12434,55.78643', z: '17', l: 'map' });
    assert.ok(await address.locator('img').evaluate(async img => { await img.decode(); return img.naturalWidth === 16; }));
    const period = page.getByRole('button', { name: /Изменить даты, 15–17 января, 2 ночи/ });
    await period.click();
    await page.locator('#stayCalendar[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#stayCalendar').waitFor({ state: 'hidden' });
    assert.ok(await period.evaluate(el => el === document.activeElement));
    assert.ok(await page.locator('#stayQuickFilters').evaluate(el => el.scrollWidth > el.clientWidth));
    const arrow = page.locator('#stayToolbar [aria-controls=stayQuickFilters]');
    assert.equal(await arrow.count(), 1);
    if (width < 700) {
      for (const w of [320, 375, 390, 430]) {
        await page.setViewportSize({ width: w, height: 812 });
        const layout = await page.evaluate(() => {
          const rects = [...document.querySelectorAll('[data-stay-filter]')].map(b => b.getBoundingClientRect());
          return {
            peek: rects.some(r => r.left < innerWidth - 8 && r.right > innerWidth + 8),
            lines: new Set(rects.map(r => r.top)).size, width: document.documentElement.scrollWidth,
            slider: !!document.querySelector('#stayResults input[type=range]'),
            singlePeriod: document.getElementById('stayNights').getBoundingClientRect().height < 24
          };
        });
        assert.deepEqual(layout, { peek: true, lines: 1, width: w, slider: false, singlePeriod: true });
        assert.ok(await arrow.isHidden());
      }
      await page.setViewportSize({ width: 844, height: 390 });
      assert.ok(await arrow.isHidden());
      await page.setViewportSize({ width, height: 812 });
      await page.locator('#stayQuickFilters').evaluate(el => { el.scrollLeft = el.scrollWidth; });
      await page.waitForFunction(() => document.getElementById('stayQuickFilters').scrollLeft > 0);
      assert.ok(await arrow.isHidden());
    } else {
      assert.ok(await arrow.evaluate(el => el.getBoundingClientRect().left >= document.getElementById('stayQuickFilters').getBoundingClientRect().right));
      const next = page.getByRole('button', { name: 'Следующие фильтры' });
      await next.click();
      await page.getByRole('button', { name: 'К началу фильтров' }).click();
      await page.waitForFunction(() => document.getElementById('stayQuickFilters').scrollLeft < 1);
      // После мгновенной прокрутки браузер доставляет событие scroll на следующем кадре.
      await next.waitFor({ state: 'visible' });
    }
    await filter(page,'rating').click();
    assert.equal(await filter(page,'rating').getAttribute('aria-pressed'), 'true');
    assert.equal(await filter(page,'rating').evaluate(b => getComputedStyle(b).textDecorationLine), 'none');
    const palette = await page.evaluate(() => {
      const style = selector => getComputedStyle(document.querySelector(selector));
      const selected = style('[data-stay-filter=rating]');
      return {
        ink: style('body').color, button: style('.stay-check').color, rating: style('.stay-score b').color,
        active: selected.backgroundColor, inactive: style('[data-stay-filter=jacuzzi]').backgroundColor,
        primary: style('.stay-submit').backgroundColor
      };
    });
    assert.equal(palette.button, palette.primary);
    assert.ok(await page.locator('.stay-check').first().evaluate(a => {
      const css = getComputedStyle(a);
      return css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.textDecorationLine === 'underline';
    }));
    assert.notEqual(palette.rating, palette.ink);
    assert.equal(palette.active, palette.primary);
    assert.notEqual(palette.active, palette.inactive);
    assert.ok(!(await ids(page)).includes('kzn7'));
    await filter(page,'jacuzzi').click();
    assert.deepEqual(await ids(page), ['kzn8']);
    assert.ok(await page.locator('[data-hotel=kzn8] .stay-photo').isVisible());
    const tags = page.locator('.stay-features .stay-feature');
    assert.deepEqual((await tags.allTextContents()).slice(-3), ['Сауна', 'Джакузи', 'Бассейн']);
    assert.ok(await tags.evaluateAll(items => items.every(tag =>
      getComputedStyle(tag).backgroundColor !== getComputedStyle(tag.parentElement).backgroundColor)));
    await filter(page,'metro').click();
    await page.getByText('Нет совпадений').waitFor();
    await page.locator('#stayReset').click();
    assert.equal((await ids(page)).length, 12);
    await filter(page,'metro').click();
    assert.ok((await ids(page)).includes('kzn6'));
    assert.ok(!(await ids(page)).includes('kzn8'));
    await page.locator('#stayOrder').selectOption('price');
    assert.equal(await page.locator('#staySortLabel').innerText(), 'По цене');
    const prices = await page.locator('.stay-cost strong').evaluateAll(els => els.map(el => Number(el.innerText.replace(/[^\d]/g,''))));
    assert.deepEqual(prices, [...prices].sort((a,b) => a-b));
    await period.click();
    const calendar = page.locator('#stayCalendar[open]');
    await calendar.locator('[data-day="2027-01-15"]').click();
    await calendar.locator('[data-day="2027-01-18"]').click();
    await calendar.locator('[data-apply]').click();
    await card.waitFor();
    assert.match(await page.locator('#stayNights').innerText(), /15–18 января, 3 ночи/);
    assert.equal(new URL(await rooms.getAttribute('href')).searchParams.get('out'), '2027-01-18');
    assert.match((await card.locator('.stay-amount').innerText()).replace(/\s+/g,' '), /16 350 ₽ за 3 ночи/);
    assert.equal(await page.locator('#stayOrder').inputValue(), 'price');
    assert.equal(await filter(page, 'metro').getAttribute('aria-pressed'), 'true');
    assert.ok(await page.locator('#stayEditDates').evaluate(el => el === document.activeElement));
    await page.locator('#hotelSearch select').selectOption('3');
    await page.locator('#stayCards article').first().waitFor();
    assert.equal(await page.locator('.stay-cost strong').count(), 0);
    assert.match(await page.locator('.stay-check').first().getAttribute('href'), /adults=3/);
  });
}

test('карта сохраняет место обложки, при сбое виды города подписаны и не повторяются', async t => {
  const page = await setup(t, chromium, 1280);
  await page.route(mapRequest, route => route.fulfill({ status: 204 }));
  await page.goto(base + path);
  const row = page.locator('#stayCards article');
  await row.nth(7).scrollIntoViewIfNeeded();
  for (const id of ['kzn1', 'kzn0']) {
    const link = page.locator(`[data-hotel="${id}"] .stay-map`);
    await link.getByText('Вид города').waitFor();
    assert.ok(await link.locator('.stay-city-view').evaluate(img => img.naturalWidth > 0));
    assert.equal(await link.getAttribute('aria-controls'), 'stayMap');
  }
  const sources = await page.locator('.stay-city-view').evaluateAll(images => images.map(img => img.src));
  assert.equal(new Set(sources).size, sources.length);
  const prices = await row.evaluateAll(cards => cards.slice(6, 9).map(card => card.querySelector('.stay-cost').getBoundingClientRect().top));
  assert.ok(Math.max(...prices) - Math.min(...prices) < 1);
});

test('недоступная обложка заменяется следующим снимком с его автором', async t => {
  const page = await setup(t, chromium, 390);
  await page.route('**/photos/stays/kzn6.jpg', route => route.abort());
  await page.goto(base + path);
  const card = page.locator('[data-hotel=kzn6]');
  const photos = require('../../web/data/stay-photos.json').kzn6.more;
  await card.locator('.stay-track img[src$="kzn6-2.jpg"]').waitFor();
  assert.ok(await card.locator('.stay-map').isHidden());
  assert.equal(await card.locator('.stay-counter').innerText(), '1/' + photos.length);
  await card.locator('.stay-photo').click();
  assert.equal(await page.locator('#stayPhoto p a').first().getAttribute('href'), photos[0].source);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-hotel=kzn2] .stay-counter').count(), 0);
});

test('цвет оценки гостей соответствует пятибалльной шкале и фильтру 4,5+', async t => {
  const page = await setup(t, chromium, 320);
  const catalog = require('../../web/data/stay-catalog.json');
  const cases = [[10, 'excellent'], [9, 'excellent'], [8.9, 'good'], [8, 'good'],
    [7.9, 'fair'], [6, 'fair'], [5.9, 'low'], [0, null]];
  const hotels = catalog.hotels.filter(h => h.city === 'KZN').slice(0, cases.length)
    .map((hotel, i) => ({ ...hotel, score: cases[i][0] }));
  await page.route('**/data/stay-catalog.json', route => route.fulfill({ json: { ...catalog, hotels } }));
  await page.goto(base + path);
  await page.locator('#stayCards article').first().waitFor();
  const colors = new Map();
  for (const [i, hotel] of hotels.entries()) {
    const badge = page.locator(`[data-hotel="${hotel.id}"] .stay-score b`);
    const level = cases[i][1];
    if (!level) {
      assert.equal(await badge.count(), 0);
      continue;
    }
    assert.equal(await badge.getAttribute('data-level'), level);
    const fill = await badge.evaluate(el => getComputedStyle(el).backgroundColor);
    assert.notEqual(fill, 'rgba(0, 0, 0, 0)');
    if (level === 'excellent' || level === 'good') {
      const [r, g, b] = fill.match(/\d+/g).map(Number);
      assert.ok(g > r && g > b);
    }
    colors.set(level, fill);
  }
  assert.equal(new Set(colors.values()).size, 4);
  assert.equal(await page.locator(`[data-hotel="${hotels[2].id}"] .stay-score b [aria-hidden=true]`).innerText(), '4.4');
  await filter(page,'rating').click();
  assert.deepEqual((await ids(page)).sort(), hotels.slice(0, 2).map(h => h.id).sort());
});

test('без отзывов нет оценки, короткой строке фильтров не нужна стрелка', async t => {
  const page = await setup(t, chromium, 1280);
  const catalog = require('../../web/data/stay-catalog.json');
  const hotel = catalog.hotels.find(h => h.id === 'kzn6');
  await page.route('**/data/stay-catalog.json', route => route.fulfill({
    json: { ...catalog, hotels: [{ ...hotel, reviews: 0 }] }
  }));
  await page.goto(base + path);
  await page.getByText('Пока нет оценок').waitFor();
  assert.equal(await page.locator('.stay-score').count(), 0);
  assert.equal(await filter(page, 'rating').count(), 0);
  assert.ok(await page.locator('#stayQuickFilters').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.locator('#stayNext').isHidden());
});

test('при экономии трафика карта по адресу доступна без тяжёлого виджета', async t => {
  const page = await setup(t, chromium, 390);
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
  await page.route(mapRequest, route => route.fulfill({ status: 204 }));
  const first = page.waitForResponse('**/api/v1/stays/mcx0/map.png');
  await page.goto(base + path.replace('KZN', 'MCX'));
  assert.equal((await first).status(), 204);
  const card = page.locator('[data-hotel=mcx0]');
  assert.ok(await card.locator('.stay-map').getByText('На карте').isVisible());
  assert.equal(await card.locator('.stay-map').getAttribute('href'), await card.locator('.stay-address').getAttribute('href'));
  assert.equal(await card.locator('.stay-map').getAttribute('aria-haspopup'), null);
  assert.equal(await page.locator('iframe').count(), 0);
});

test('даты двух месяцев, источник и сортировка помещаются без повторяющихся стрелок', async t => {
  const page = await setup(t, webkit, 320);
  await page.goto(base + path.replace('2027-01-15', '2027-02-26').replace('2027-01-17', '2027-03-20'));
  await page.locator('#stayCards article').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  assert.equal(await page.locator('#stayNights').innerText(), '26 февраля – 20 марта, 22 ночи');
  assert.equal(await page.locator('#panel-stays use[href="#ui-chevron-down"]').count(), 0);
  assert.ok(await page.locator('.stay-guests select').evaluate(el => getComputedStyle(el).backgroundImage === 'none'));
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 812 });
    assert.ok(await page.locator('#stayNights').evaluate(el => {
      const css = getComputedStyle(el);
      return el.getBoundingClientRect().height <= parseFloat(css.lineHeight) + 1 &&
        el.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
    }));
  }
});

test('ближайшие отели сразу по ссылке с датами, координаты не уходят в запросы и хранилища', async t => {
  const page = await setup(t, chromium, 390, { permissions: ['geolocation'], geolocation: data });
  const requests = [];
  page.on('request', req => requests.push([req.url(), req.postData()]));
  await page.goto(base + '/?service=stays&checkin=2027-01-15&checkout=2027-01-17&stay-city=');
  await page.locator('#stayCards .stay-card').first().waitFor();
  assert.equal((await ids(page))[0], 'kzn6');
  const nearbyMap = page.locator('[data-hotel=kzn6] .stay-address');
  assert.equal(new URL(await nearbyMap.getAttribute('href')).searchParams.get('pt'), '49.12434,55.78643');
  assert.equal(await page.locator('#stayPlace').innerText(), 'Казань');
  assert.match(await page.locator('#stayCount').innerText(), /отелей рядом/);
  assert.equal(await page.locator('#stayQuick').isVisible(), false);
  assert.match(await page.locator('.stay-cost').first().innerText(), /за 2 ночи/);
  assert.equal(await page.locator('#stayOrder').inputValue(), 'distance');
  assert.match(await page.locator('.stay-distance').first().innerText(), /Менее 100 м от вас/);
  await filter(page, 'near').tap();
  assert.ok((await ids(page)).length < 12);
  const local = await page.evaluate(() => [localStorage, sessionStorage, location.href, history.state]);
  for (const value of [data.latitude, data.longitude]) assert.ok(!JSON.stringify([local, requests]).includes(String(value)));
  await page.reload();
  await page.locator('#stayCards article').first().waitFor();
  assert.equal(await page.locator('#stayPlace').innerText(), 'Казань');
  assert.equal(await page.locator('#stayOrder').inputValue(), 'distance');
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('aviator.stay')).city), '');
});

test('WebKit не меняет город после отказа, ошибки или запоздавшего ответа геопозиции', async t => {
  const page = await setup(t, webkit, 375);
  await page.addInitScript(() => {
    window.geoCount = 0;
    Object.defineProperty(navigator, 'geolocation', { value: {
      getCurrentPosition(win, lose) { window.geoCount++; window.win = win; window.lose = lose; }
    } });
  });
  await page.goto(base + '/?service=stays');
  assert.equal(await page.evaluate(() => window.geoCount), 1);
  const near = page.locator('#stayQuick [data-stay-near]');
  await page.evaluate(() => window.lose({ code: 1 }));
  assert.match(await page.locator('#stayStatus').innerText(), /Нет доступа/);
  assert.equal(await near.isVisible(), false);
  await page.locator('#tab-flights').tap();
  await page.locator('#tab-stays').tap();
  assert.equal(await page.evaluate(() => window.geoCount), 1);
  await page.locator('#stayAllCities').tap();
  await page.locator('#stayCities [data-stay-near]').tap();
  await page.evaluate(() => window.lose({ code: 3 }));
  assert.match(await page.locator('#stayGeoStatus').innerText(), /не успел/);
  await page.locator('#stayCities [data-stay-near]').tap();
  await page.evaluate(() => window.win({ coords: {latitude: 0, longitude: 0, accuracy: 50} }));
  assert.match(await page.locator('#stayGeoStatus').innerText(), /15 км/);
  await page.locator('#stayCities [data-stay-near]').tap();
  await page.locator('#stayCityList [data-stay-city=AER]').tap();
  await page.evaluate(coords => window.win({ coords }), data);
  assert.equal(await page.locator('#stayPlace').innerText(), 'Сочи');
  await page.locator('#stayCards article').first().waitFor();
  assert.equal(await page.locator('#stayCalendar').isVisible(), false);
  assert.doesNotMatch(await page.locator('#stayCount').innerText(), /рядом/);
});

test('свежий тариф даёт зачёркнутую цену, остаток и условия только для своей даты и гостей', async t => {
  const page = await setup(t, chromium, 390);
  const q = { source: '101hotels', hotelId: 'kzn6', city: 'KZN', checkin: '2027-01-15', checkout: '2027-01-17',
    adults: 2, ages: [], rateId: 'comfort', room: 'Комфорт', available: true, totalMinor: 960000, currency: 'RUB',
    allFees: true, original: { totalMinor: 1200000, currency: 'RUB', rateId: 'comfort', sameTerms: true },
    breakfastIncluded: true, privateBathroom: true, roomsLeft: 2, freeCancellationUntil: '2027-01-12T13:00:00Z',
    observedAt: when, expiresAt: '2026-12-26T14:10:00Z' };
  await page.route('**/data/stay-rates.json', route => route.fulfill({ json: { quotes: [q, { ...q, hotelId: 'kzn2', soldOut: true, available: false }] } }));
  await page.goto(base + path);
  const current = page.locator('[data-hotel=kzn6]');
  await current.waitFor();
  const content = (await current.innerText()).replace(/\s+/g,' ');
  assert.match(content, /Осталось 2 номера по этому тарифу/);
  assert.match(content, /12 000 ₽ −20%/);
  assert.match(content, /Завтрак включён/);
  assert.match(content, /Бесплатная отмена до 12 января 2027, 16:00/);
  assert.match(content, /9 600 ₽ за 2 ночи/);
  assert.doesNotMatch(content, /в среднем/);
  assert.equal(await current.locator('del').count(), 1);
  assert.ok(!(await ids(page)).includes('kzn2'));
  await page.locator('#hotelSearch select').selectOption('1');
  await current.waitFor();
  assert.ok((await ids(page)).includes('kzn2'));
  assert.equal(await current.locator('del,.stay-left').count(), 0);
  assert.match(await current.locator('.stay-amount[title]').innerText(), /за 2 ночи/);
});

test('на вкладке жилья до выбора дат сразу видны ближайшие варианты, без календаря и тарифов', async t => {
  const page = await setup(t, chromium, 1280, { permissions: ['geolocation'], geolocation: data });
  const calls = [];
  page.on('request', request => calls.push(request.url()));
  await page.goto(base + '/');
  assert.ok(!calls.some(url => url.includes('stay-catalog')));
  await page.locator('#tab-stays').click();
  await page.locator('#stayCards article').first().waitFor();
  assert.equal((await ids(page))[0], 'kzn6');
  assert.equal(await page.locator('#stayOrder').inputValue(), 'distance');
  assert.equal(await page.locator('#stayCalendar').isVisible(), false);
  assert.equal(await page.locator('#stayEditDates').isVisible(), false);
  assert.equal(await page.locator('#stayPartner').isVisible(), false);
  assert.equal(await page.locator('.stay-check').count(), 0);
  assert.match(await page.locator('.stay-cost').first().innerText(), /за ночь/);
  assert.match(await page.locator('.stay-proximity').first().innerText(), /Менее 100 м от вас/);
  assert.ok(!calls.some(url => url.includes('stay-rates')));
  await page.locator('#hotelSearch [type=submit]').click();
  const cal = page.locator('#stayCalendar[open]');
  for (let i = 0; i < 2; i++) await cal.locator('[data-day]:not([disabled])').first().click();
  await cal.locator('[data-apply]').click();
  await page.locator('.stay-check').first().waitFor();
  assert.equal(await page.locator('#stayEditDates').isVisible(), true);
  assert.ok(calls.some(url => url.includes('stay-rates')));
  assert.equal(await page.locator('#stayOrder').inputValue(), 'distance');
});

test('местоположение не запрашиваем для заданного города, в том числе при перезагрузке', async t => {
  const page = await setup(t, chromium, 390);
  await page.addInitScript(() => {
    window.calls = 0;
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition() { window.calls++; } } });
  });
  await page.goto(base + path);
  for (let i = 0; i < 2; i++) {
    if (i) await page.reload();
    await page.locator('#stayCards article').first().waitFor();
    assert.equal(await page.evaluate(() => window.calls), 0);
    assert.equal(await page.locator('#stayPlace').innerText(), 'Казань');
  }
});

test('ответ геопозиции после ухода с вкладки игнорируется, повторный запрос открывает ленту', async t => {
  const page = await setup(t, webkit, 390);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', { value: {
      getCurrentPosition(win) { window.sendPosition = win; }
    } });
  });
  await page.goto(base + '/');
  assert.equal(await page.evaluate(() => typeof window.sendPosition), 'undefined');
  await page.locator('#tab-stays').tap();
  await page.locator('#tab-flights').tap();
  await page.evaluate(coords => window.sendPosition({ coords }), data);
  await page.evaluate(() => { delete window.sendPosition; });
  await page.locator('#tab-stays').tap();
  assert.equal(await page.locator('#stayPlace').innerText(), 'Куда едете?');
  assert.equal(await page.locator('#stayCalendar').isVisible(), false);
  await page.evaluate(coords => window.sendPosition({ coords }), data);
  await page.locator('#stayCards article').first().waitFor();
  assert.equal(await page.locator('#stayCities').isVisible(), false);
  assert.equal(await page.locator('#stayPlace').innerText(), 'Казань');
  assert.equal(await page.locator('#stayCalendar').isVisible(), false);
  assert.match(await page.locator('#stayCount').innerText(), /отелей рядом/);
});

test('недоступный каталог можно загрузить повторно, у недоступного фото остаётся карта', async t => {
  const page = await setup(t, chromium, 390);
  await page.route('**/data/stay-catalog.json', route => route.abort(), { times: 1 });
  await page.route('**/data/stay-rates.json', route => route.abort());
  await page.route('**/photos/stays/kzn6*.jpg', route => route.abort());
  await page.goto(base + path);
  await page.locator('#stayLoad button').waitFor();
  assert.ok(await page.locator('#stayPartner').isVisible());
  await page.locator('#stayLoad button').click();
  const first = page.locator('[data-hotel=kzn6]');
  await first.locator('.stay-map').waitFor();
  assert.ok(await first.locator('.stay-photo').isHidden());
  assert.ok(await first.locator('.stay-description .stay-score').isVisible());
  assert.ok(await first.locator('.stay-map > img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
  assert.equal(await first.locator('.stay-map > img').getAttribute('src'), '/api/v1/stays/kzn6/map.png');
  assert.equal(await first.locator('.stay-map').getAttribute('href'), await first.locator('.stay-address').getAttribute('href'));
  assert.match(await first.locator('.stay-amount[title]').innerText(), /за 2 ночи/);
  assert.ok(await first.locator('.stay-check').isVisible());
});

test('город и сезон запрашивают перелёт только после выбора, прямой маршрут важнее сохранённого', async t => {
  const page = await setup(t, chromium, 390);
  const routes = [];
  await page.route('**/api/v1/season/KZN/fares?*', route => {
    const from = new URL(route.request().url()).searchParams.get('from');
    routes.push(from);
    return route.fulfill({ json: { month_fares: {}, origin: { from: from === 'LED' ? 'Петербурга' : 'Москвы' } } });
  });
  await page.route('**/api/v1/city/KZN?*', route => {
    routes.push(new URL(route.request().url()).searchParams.get('from'));
    return route.fulfill({ json: { price: '<button data-origin-pick>Из Петербурга</button>' } });
  });
  await page.goto(base + '/city/kazan');
  await page.locator('#fares [data-origin-pick]').first().waitFor();
  await page.goto(base + '/season/KZN?month=1');
  await page.locator('#seasonFareNote [data-origin-pick]').click();
  assert.deepEqual(routes, []);
  await page.locator('#originSheet [data-origin=LED]').first().click();
  await page.locator('#seasonFareNote').getByText(/Петербурга/).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('from'), 'LED');
  await page.goto(base + '/city/kazan');
  await page.locator('#fares').getByText('Из Петербурга').waitFor();
  await page.goto(base + '/season/KZN?month=1&from=SVO&fc=MOW');
  await page.locator('#seasonFareNote').getByText(/Москвы/).waitFor();
  assert.deepEqual(routes, ['LED', 'LED', 'SVO']);
});
