const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';
const moscow = { code: 'MOW', iata: 'SVO', all: true, name: 'Москва', from: 'Москвы' };
const kazan = { code: 'KZN', iata: 'KZN', all: false, name: 'Казань', from: 'Казани' };
const month = new Date().getFullYear() + 1 + '-03';
const destinations = 'UFA AER KUF PEE OVB IKT OMS LED VOG GOJ SVX ROV KGD ASF KRR KEJ'.split(' ');

function home(origin) {
  const trips = destinations.map((code, i) => ({
    id: code, city: 'Город ' + (i + 1), city_code: code, destination_airport: code,
    origin_city: origin.name, origin_city_code: origin.code, origin_airport: origin.iata,
    origin_timezone: 'Europe/Moscow', destination_timezone: 'Europe/Moscow',
    departure_at: month + '-10T09:00:00+03:00', return_at: month + '-12T18:00:00+03:00',
    price_minor: (i + 1) * 100000, transfers: 0, return_transfers: 0, duration_to: 90, duration_back: 90,
    country: 'Россия', country_code: 'RU', airline: 'SU', flight_number: '100', received_at: new Date().toISOString(),
  }));
  Object.assign(trips[0], { airline: 'Y7', airline_name: 'NordStar' });
  Object.assign(trips[1], { airline: '5N', airline_name: 'Smartavia' });
  Object.assign(trips[2], { airline: 'XX', airline_name: 'Тестовая авиакомпания' });
  const items = destinations.slice(0, 5);
  return {
    origin, received_at: trips[0].received_at, offers: Object.fromEntries(trips.map(trip => [trip.id, trip])),
    usual: { ['UFA|' + month + '|0']: [200000, 10] },
    notes: { UFA: { leave: null }, AER: { leave: 1 }, KUF: { leave: 0 }, PEE: { leave: 1 } },
    rows: [
      { key: 'hot', title: 'Ближайшие вылеты', kind: 'pass', items },
      { key: 'weekend-1', title: 'Первые выходные', hint: '10–12 марта', items },
      { key: 'weekend-2', title: 'Вторые выходные', hint: '17–19 марта, без отпуска', items },
      { key: 'budget10000', title: 'До 10 000 ₽', hint: 'От 5 000 до 10 000 ₽ туда и обратно', items },
      { key: 'holidays', title: 'Каникулы', hint: 'Праздничные дни', items },
    ],
  };
}

async function openPage(t, engine, width, initialOrigin = moscow, homeResponse = home) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 580 } });
  await page.addInitScript(city => {
    if (!localStorage.getItem('aviator.origin')) localStorage.setItem('aviator.origin', JSON.stringify({ ...city, manual: true }));
  }, initialOrigin);
  await page.route('**/api/v1/home?*', route => {
    const origin = new URL(route.request().url()).searchParams.get('from') === 'KZN' ? kazan : moscow;
    return route.fulfill({ json: homeResponse(origin) });
  });
  await page.route('**/api/v1/search/web?*', route => route.fulfill({ json: { offers: [] } }));
  await page.goto(base);
  return page;
}

function sample() {
  const data = home(moscow);
  data.origin = null;
  data.rows = [data.rows[0]];
  data.rows[0].hint = 'Из Москвы в ближайшие 14 дней';
  Object.assign(data.offers.UFA, { city: 'Уфа', q: 'from=SVO&fc=MOW&month=' + month });
  Object.assign(data.offers.AER, { city: 'Сочи', origin_city: 'Казань', origin_city_code: 'KZN', origin_airport: 'KZN', q: 'from=KZN&month=' + month });
  Object.assign(data.offers.KUF, { city: 'Петропавловск-Камчатский', price_minor: 10350000 });
  data.offers.PEE.expires_at = '2020-01-01T00:00:00Z';
  return data;
}

for (const [engine, width] of [[chromium, 1280], [webkit, 320]]) {
  test('Ближайшие вылеты сразу за выбором города, без подписи и автоподстановки — ' + engine.name(), async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/v1/departures', route => route.fulfill({ json: sample() }));
    await page.route('**/api/v1/home?*', route => route.fulfill({ json: home(kazan) }));
    await page.goto(base);
    const hot = page.locator('.start-origins + #departureRow [data-feed=hot]');
    await hot.getByRole('heading', { name: 'Ближайшие вылеты' }).waitFor();
    assert.equal(await hot.locator('.row-mark, .row-hint').count(), 0);
    assert.equal(await hot.locator('.pass').count(), 4);
    // Города, которые уже видны в расположенной выше мозаике, получают второй ракурс.
    assert.deepEqual(await hot.locator('.portrait[data-view]').evaluateAll(photos => photos.map(p => p.dataset.cityCode)),
      ['UFA', 'AER', 'KUF', 'OVB']);
    assert.equal(await hot.locator('.cities > span:first-child').nth(1).innerText(), 'Из Казани');
    assert.equal(await page.locator('#lineOrigin').textContent(), 'Выберите город');
    assert.equal(await page.evaluate(() => localStorage.getItem('aviator.origin')), null);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await hot.evaluate(row => {
      const rect = el => el.getBoundingClientRect();
      const tickets = [...row.querySelectorAll('.tile')];
      return document.documentElement.scrollWidth <= innerWidth &&
        rect(tickets[innerWidth > 900 ? 2 : 0]).right <= innerWidth &&
        tickets.every(t => {
          const box = s => rect(t.querySelector(s));
          return box('.cities').bottom <= box('.pass-cover').bottom && box('.cities').top >= box('.pass-cover').top &&
            box('.pass-cover').bottom <= box('.legs').top && box('.legs').right < box('.pass-price').left &&
            box('.pass-price').right <= rect(t).right && box('.pass-price').bottom <= box('.pass-stub').top;
        });
    }));
    await hot.locator('[data-open=AER]').click();
    await page.locator('#detail[open]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('from'), 'KZN');
    await page.goBack();
    await hot.locator('.row-all').click();
    await page.locator('#results .offer-city').filter({ hasText: 'Казань → Сочи' }).waitFor();
    await page.goBack();
    await page.locator('[data-start-city=KZN]').click();
    await hot.locator('.cities .sr-only').first().waitFor({ state: 'attached' });
    assert.ok((await hot.locator('.cities span:first-child').allTextContents()).every(city => city === 'Казань'));
    assert.equal(await page.locator('[data-start-city=KZN]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
  });

  test('Быстрые вылеты сохраняют карточки и прокрутку до загрузки остальных подборок — ' + engine.name(), async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 740 } });
    let finish;
    const full = new Promise(resolve => { finish = resolve; });
    const quick = home(moscow);
    quick.rows = [quick.rows[0]];
    quick.rows[0].items.reverse();
    await page.route('**/api/v1/departures?from=SVO&fc=MOW', route => route.fulfill({ json: quick }));
    await page.route('**/api/v1/home?*', async route => { await full; await route.fulfill({ json: home(moscow) }); });
    await page.goto(base + '/?departures=MOW');
    const strip = page.locator('[data-feed=hot] .strip');
    await strip.waitFor();
    const ticket = await strip.locator('.tile').first().elementHandle();
    await strip.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await page.waitForFunction(() => document.querySelector('[data-feed=hot] .strip').scrollLeft > 10);
    finish();
    await page.locator('[data-feed=weekend-1]').waitFor();
    assert.ok(await ticket.evaluate(el => el.isConnected));
    assert.ok(await strip.evaluate(el => el.scrollLeft > 10));
    assert.equal(await strip.locator('[data-open]').first().getAttribute('data-open'), 'OVB');
    await strip.locator('[data-open=OVB]').click();
    await page.locator('#detail[open]').waitFor();
  });

  test('Ссылка на ближайшие вылеты не подменяет сохранённый город — ' + engine.name(), async t => {
    const page = await openPage(t, engine, width, kazan);
    await page.goto(base + '/?departures=MOW');
    const hot = page.locator('[data-feed=hot]');
    await hot.getByRole('heading', { name: 'Ближайшие вылеты' }).waitFor();
    assert.equal(await hot.locator('.pass .cities span').first().textContent(), 'Москва');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('aviator.origin')).code), 'KZN');
    await page.goto(base + '/');
    await hot.locator('.pass').first().waitFor();
    assert.equal(await hot.locator('.pass .cities span').first().textContent(), 'Казань');
  });

  test('Рядом с авиакомпанией помещается подпись прямого рейса — ' + engine.name(), async t => {
    const page = await openPage(t, engine, width, moscow, origin => {
      const response = home(origin);
      const year = month.slice(0, 4);
      Object.assign(response.offers.UFA, { airline: 'DP', airline_name: 'Pobeda' });
      Object.assign(response.offers.AER, {
        airline: 'FV', airline_name: 'Rossiya Airlines',
        departure_at: year + '-09-29T09:00:00+03:00', return_at: year + '-10-06T18:00:00+03:00',
      });
      Object.assign(response.offers.PEE, { transfers: 1, return_transfers: 2 });
      return response;
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const budget = page.locator('[data-feed=budget10000]');
    await budget.getByRole('heading', { name: 'До 10 000 ₽' }).waitFor();
    await page.evaluate(async () => { await document.fonts.ready; });

    async function checkDirectFlights(section) {
      for (const name of ['Победа', 'Rossiya Airlines', 'Тестовая авиакомпания']) {
        const row = section.locator('.flight-meta').filter({ hasText: name });
        assert.equal(await row.locator('.flight-transfers').textContent(), 'Без пересадок');
        assert.ok(await row.evaluate(el => {
          const carrier = el.querySelector('.carrier').getBoundingClientRect();
          const label = el.querySelector('.flight-transfers');
          const text = document.createRange();
          text.selectNodeContents(label);
          const transfer = label.getBoundingClientRect();
          return Math.abs(carrier.top + carrier.height / 2 - transfer.top - transfer.height / 2) < 1
            && carrier.right <= transfer.left
            && text.getClientRects().length === 1
            && text.getBoundingClientRect().right <= el.closest('article').getBoundingClientRect().right + 1;
        }), name);
      }
    }

    async function checkAlignedRows(cards, dates) {
      const [short, long] = await Promise.all(['Победа', 'Rossiya Airlines'].map(name =>
        cards.filter({ hasText: name }).evaluate((card, selector) => {
          const dateText = document.createRange();
          dateText.selectNodeContents(card.querySelector(selector));
          return {
            dateHeight: dateText.getBoundingClientRect().height,
            rowTop: card.querySelector('.flight-meta').getBoundingClientRect().top,
          };
        }, dates),
      ));
      assert.ok(long.dateHeight > short.dateHeight, JSON.stringify({ short, long }));
      assert.ok(Math.abs(long.rowTop - short.rowTop) < 1, JSON.stringify({ short, long }));
    }

    await checkDirectFlights(page.locator('[data-feed=hot]'));
    await checkDirectFlights(budget);
    await checkAlignedRows(budget.locator('.tile'), '.tile-dates');
    await budget.locator('.row-all').click();
    const results = page.locator('#results');
    await checkDirectFlights(results);
    assert.equal(await results.getByText('Туда — 1 пересадка, обратно — 2 пересадки', { exact: true }).count(), 1);
    if (width > 600) await checkAlignedRows(results.locator('.offer'), '.offer-dates');
    await results.locator('.offer').filter({ hasText: 'Rossiya Airlines' }).locator('.offer-open').click();
    await page.locator('#detail .route-note').getByText('Rossiya Airlines', { exact: true }).waitFor();
    assert.equal(await page.locator('#detail .pass-stub > .caption').innerText(), 'Билеты туда и обратно за одного взрослого.');
  });
}

for (const [engine, width] of [[chromium, 1280], [webkit, 320]]) {
  test('Фотолента и раскрытие оставшихся подборок — ' + engine.name(), async t => {
    const page = await openPage(t, engine, width, moscow, origin => {
      const data = home(origin);
      data.rows.push({ key: 'sea', title: 'К морю', items: ['IKT', 'OMS', 'LED'] });
      return data;
    });
    await page.locator('[data-start-city=MOW]').waitFor({ state: 'attached' });
    const more = page.getByRole('button', { name: 'Ещё 1 подборку' });
    await more.waitFor();
    assert.deepEqual(await more.locator('.portrait').evaluateAll(nodes => nodes.map(n => n.dataset.cityCode)), ['IKT', 'OMS', 'LED']);
    const film = page.locator('#direction-links');
    assert.deepEqual(await film.locator('a').evaluateAll(nodes => nodes.map(n => n.dataset.city)), destinations.slice(0, 6));
    assert.equal(await page.locator('.directions-toggle').innerText(), 'Все 16');
    assert.equal(await film.evaluate(el => el.scrollWidth > el.clientWidth), width < 600);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await more.click();
    await page.locator('[data-feed=sea]').waitFor();
    assert.equal(await more.count(), 0);
    await film.locator('a').last().click();
    await page.waitForURL(url => url.searchParams.get('to') === 'IKT');
  });

  test('Каталог возвращает позицию и фокус после перехода — ' + engine.name(), async t => {
    const page = await openPage(t, engine, width);
    const trigger = page.locator('.directions-toggle');
    const dialog = page.locator('#directionCatalog');
    const link = dialog.locator('[data-city="KRR"]');
    await trigger.click();
    const insets = await dialog.evaluate(el => {
      const body = el.querySelector('.sheet-body');
      const { left, right } = body.getBoundingClientRect();
      const input = el.querySelector('#catalogSearch').getBoundingClientRect();
      const photo = el.querySelector('.direction-link .portrait').getBoundingClientRect();
      const title = el.querySelector('h2').getBoundingClientRect();
      return {
        inputStart: input.left - left,
        inputEnd: right - input.right,
        photoStart: photo.left - left,
        titleStart: title.left - left,
      };
    });
    assert.ok(insets.inputStart >= 16 && insets.inputEnd >= 16, JSON.stringify(insets));
    assert.equal(insets.photoStart, insets.titleStart);
    assert.equal(insets.inputStart, insets.titleStart);
    await dialog.getByRole('searchbox').fill('Город ');
    await link.focus();
    await link.scrollIntoViewIfNeeded();
    const position = () => dialog.locator('.sheet-body').evaluate(el => [scrollY, el.scrollTop]);
    const [top, list] = await position();
    assert.ok(top > 0 && list > 0);
    await link.press('Enter');
    await page.waitForURL(url => url.searchParams.get('to') === 'KRR');
    const homeAgain = async () => {
      await page.goBack();
      await dialog.waitFor();
      assert.equal(await dialog.getByRole('searchbox').inputValue(), 'Город ');
      assert.ok(await link.evaluate(el => document.activeElement === el));
      const [actualTop, actualList] = await position();
      assert.ok(Math.abs(top - actualTop) <= 2, JSON.stringify([top, actualTop]));
      assert.ok(Math.abs(list - actualList) <= 2, JSON.stringify([list, actualList]));
    };
    await homeAgain();
    await page.goForward();
    await page.waitForURL(url => url.searchParams.get('to') === 'KRR');
    await homeAgain();
    await page.reload(); // восстановление в новом документе, без кеша страниц
    await dialog.waitFor();
    assert.ok(await link.evaluate(el => document.activeElement === el));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    // В WebKit каталог может скрыться до события close, которое возвращает фокус.
    await trigger.and(page.locator(':focus')).waitFor({ timeout: 2000 });
    await trigger.click();
    assert.equal(await dialog.getByRole('searchbox').inputValue(), '');
    await link.click();
    await page.waitForURL(url => url.searchParams.get('to') === 'KRR');
    await page.evaluate(origin => localStorage.setItem('aviator.origin', JSON.stringify({ ...origin, manual: true })), kazan);
    await page.goBack();
    await page.getByRole('heading', { name: 'Направления из Казани' }).waitFor();
    assert.equal(await dialog.isVisible(), false);
  });
}

test('Карточки показывают логотипы, а подборка на выходные сохраняет выбор дат', async t => {
  const page = await openPage(t, chromium, 1280);
  const hot = page.locator('[data-feed=hot]');
  for (const [name, code] of [['NordStar', 'Y7'], ['Smartavia', '5N']]) {
    const meta = hot.locator('.flight-meta').filter({ hasText: name });
    const logo = meta.locator('.carrier img');
    await logo.scrollIntoViewIfNeeded();
    assert.equal(await logo.getAttribute('src'), '/airlines/' + code + '.png');
    await page.waitForFunction(img => img.complete && img.naturalWidth > 0, await logo.elementHandle());
    assert.match(await meta.innerText(), /Без пересадок/);
  }
  const fallback = hot.locator('.flight-meta').filter({ hasText: 'Тестовая авиакомпания' });
  assert.equal(await fallback.locator('.carrier img').count(), 0);

  const weekends = page.getByRole('region', { name: 'На выходные' });
  await weekends.waitFor();
  assert.equal(await weekends.locator('.row-mark img').getAttribute('src'), '/idea-weekender.svg');
  assert.equal(await page.locator('[data-feed=holidays] .row-mark img').getAttribute('src'), '/idea-calendar.svg');
  assert.equal(await page.locator('[data-feed=budget10000] .row-mark img').getAttribute('src'), '/idea-wallet.svg');
  assert.equal(await weekends.locator('.tile .trip-timing').count(), 0);
  assert.equal(await weekends.getByText('Без отпуска', { exact: true }).count(), 0);
  const second = weekends.getByRole('button', { name: '17–19 марта' });
  await second.click();
  assert.equal(await second.getAttribute('aria-pressed'), 'true');
  assert.equal(await weekends.getByText('Без отпуска', { exact: true }).count(), 0);
  assert.equal(await page.locator('[data-quick="noLeave"]').innerText(), 'На выходные');
  await weekends.locator('.row-all').click();
  const timing = page.locator('#results .offer .trip-timing').first();
  assert.match(await timing.innerText(), /На месте/);
  assert.match(await timing.innerText(), /Дома/);
  assert.equal(await page.locator('#results').getByText('Без отпуска', { exact: true }).count(), 0);
});

for (const [engine, width] of [[chromium, 960], [webkit, 320]]) {
  test('Прокрутка над подборкой следует направлению жеста — ' + engine.name(), async t => {
    const page = await openPage(t, engine, width);
    // Справочник городов и подборки загружаются независимо. Оба обновляют витрину.
    await page.locator('[data-start-city=MOW]').waitFor({ state: 'attached' });
    for (const feed of ['weekend-1', 'budget10000']) {
      const strip = page.locator(`[data-feed=${feed}] .strip`);
      const card = strip.locator('.tile').first();
      await card.scrollIntoViewIfNeeded();
      const stripElement = await strip.elementHandle();
      const position = () => strip.evaluate(el => ({
        pageTop: window.scrollY, stripLeft: el.scrollLeft, stripTop: el.scrollTop,
      }));

      for (const horizontalDrift of [0, 12]) {
        await card.hover();
        const beforeVertical = await position();
        await page.mouse.wheel(horizontalDrift, 140);
        await page.waitForFunction(top => window.scrollY > top, beforeVertical.pageTop);
        const afterVertical = await position();
        assert.equal(afterVertical.stripLeft, beforeVertical.stripLeft);
        assert.equal(afterVertical.stripTop, 0);
      }

      await card.hover();
      const beforeHorizontal = await position();
      await page.mouse.wheel(260, 0);
      await page.waitForFunction(el => el.scrollLeft > 0, stripElement);
      assert.equal((await position()).pageTop, beforeHorizontal.pageTop);
      assert.equal(await strip.evaluate(el => getComputedStyle(el).overflowY), 'hidden');
    }
  });
}

test('Бюджетная подборка без подписи с диапазоном и с ценой под городом', async t => {
  const page = await openPage(t, chromium, 1280);
  const row = page.locator('[data-feed=budget10000]');
  await row.getByRole('heading', { name: 'До 10 000 ₽' }).waitFor();
  assert.equal(await row.locator('.row-hint').count(), 0);
  assert.match(await row.locator('.tile-price').first().innerText(), /^от /);
  assert.equal(await page.locator('#showcase').getByText('Цены ориентировочные', { exact: false }).count(), 0);
  const direction = page.locator('.direction-info').first();
  assert.ok(await direction.evaluate(el =>
    el.querySelector('span').getBoundingClientRect().top >= el.querySelector('b').getBoundingClientRect().bottom));

  await row.locator('.row-all').click();
  const results = page.locator('#results');
  assert.equal(await results.getByText('Цены ориентировочные', { exact: false }).count(), 0);
  const card = results.locator('.offer').first();
  assert.match(await card.locator('.offer-price').innerText(), /^от /);
  assert.ok(await card.evaluate(el =>
    el.querySelector('.offer-price').getBoundingClientRect().top >= el.querySelector('.offer-city').getBoundingClientRect().bottom));
});

test('Пункты подвала раскрываются на месте без перехода', async t => {
  const page = await openPage(t, webkit, 320);
  const footer = page.locator('footer.footer--accordion');
  const summaries = footer.locator('summary:visible');
  const url = page.url();
  assert.ok(await summaries.count() >= 9);
  assert.equal(await summaries.locator('svg').count(), 0);
  assert.ok(await summaries.evaluateAll(els => els.every(el => getComputedStyle(el, '::after').content === 'none')));
  for (const summary of await summaries.all()) {
    const item = summary.locator('..');
    await summary.click();
    assert.equal(page.url(), url);
    assert.ok(await item.locator('.footer-answer').isVisible());
    const expectedLinks = {
      'Мои поездки': ['/trip.html'],
      'Как мы считаем': ['/how-we-count.html'],
      'Как мы зарабатываем': ['/how-we-earn.html'],
      'О проекте': ['/about.html'],
      'Авторы фото': ['/credits.html'],
      'Конфиденциальность': ['/privacy.html'],
    }[await summary.innerText()] ?? [];
    assert.deepEqual(await item.locator('a').evaluateAll(links => links.map(a => a.getAttribute('href'))), expectedLinks);
    await summary.press('Enter');
    assert.equal(await item.locator('.footer-answer').isVisible(), false);
  }
});

test('Фото городов не повторяются в соседних рядах и после смены выходных, выбор цены сохранён', async t => {
  const page = await openPage(t, chromium, 1280, moscow, origin => {
    const data = home(origin);
    for (const [index, code] of ['SKX', 'KZN', 'PKV'].entries()) {
      data.offers[code] = { ...data.offers[destinations[index]], city_code: code, destination_airport: code, id: code };
    }
    for (const row of data.rows) {
      row.items = ['SKX', 'KZN', row.key === 'holidays' ? 'LED' : 'PKV'];
    }
    return data;
  });
  const gallery = page.locator('#showcase .row .portrait > img');
  const check = async () => {
    await gallery.nth(11).waitFor({ state: 'attached' });
    const sources = await gallery.evaluateAll(async images => {
      await Promise.all(images.map(i => { i.loading = 'eager'; return i.decode(); }));
      return images.map(i => i.currentSrc);
    });
    assert.equal(new Set(sources).size, 12);
    assert.equal(await page.locator('[data-feed^="weekend"] [data-open]').first().getAttribute('data-open'), 'SKX');
    return sources;
  };
  const initial = await check();
  await page.locator('[data-weekend="weekend-2"]').click();
  assert.deepEqual(await check(), initial);
  await page.locator('[data-weekend="weekend-1"]').click();
  assert.deepEqual(await check(), initial);
});

test('Возврат к первым выходным восстанавливает те же рейсы в том же порядке', async t => {
  const page = await openPage(t, chromium, 1280, moscow, origin => {
    const data = home(origin);
    for (const row of data.rows) {
      if (row.key.startsWith('weekend')) row.items = destinations.slice(3, 12);
      else if (row.key === 'budget10000') row.items = destinations.slice(4, 11);
      else row.items = destinations.slice(0, 3);
    }
    return data;
  });
  const tickets = page.locator('[data-feed^="weekend"] [data-open]');
  await tickets.first().waitFor();
  const ids = () => tickets.evaluateAll(nodes => nodes.map(node => node.dataset.open));
  const initial = await ids();
  assert.equal(initial.length, 6);
  await page.locator('[data-weekend="weekend-2"]').click();
  await page.locator('[data-weekend="weekend-1"]').click();
  assert.deepEqual(await ids(), initial);
});

test('Когда фото закончились, все рейсы остаются на месте с временем вылета', async t => {
  const page = await openPage(t, webkit, 375, moscow, origin => {
    const data = home(origin);
    for (const [i, row] of data.rows.entries()) {
      const id = 'omsk-' + i;
      data.offers[id] = { ...data.offers.OMS, city: 'Омск', id,
        departure_at: month + '-10T1' + i + ':25:00+03:00' };
      row.items = [id, 'OVB', 'PEE'];
    }
    return data;
  });
  const gallery = page.locator('#showcase .row');
  await gallery.first().waitFor();
  for (const [index, time] of [[1, '11:25'], [2, '12:25'], [1, '11:25']]) {
    await page.locator('[data-weekend="weekend-' + index + '"]').click();
    assert.equal(await gallery.locator('.tile').count(), 12);
    assert.equal(await gallery.locator('.portrait[data-city-code="OMS"]').count(), 1);
    const stamp = gallery.locator('[data-open="omsk-' + index + '"]');
    const card = page.locator('.tile').filter({ has: page.locator('[data-open="omsk-' + index + '"]') });
    assert.equal(await card.locator('.departure-info b').innerText(), 'Омск');
    assert.equal(await card.locator('.departure-info strong').innerText(), time);
    assert.ok(await stamp.isEnabled());
  }
  await gallery.locator('[data-open="omsk-1"]').click();
  await page.locator('#detail[open]').waitFor();
  assert.equal(await page.locator('#detailCity').innerText(), 'Омск');
});

test('Каникулы учитывают отпуск до цены только в своей подборке', async t => {
  const page = await openPage(t, chromium, 1280);
  const row = page.locator('[data-feed=holidays]');
  await row.waitFor();
  const order = ['KUF', 'AER', 'PEE', 'UFA', 'OVB'];
  assert.deepEqual(await row.locator('[data-open]').evaluateAll(nodes => nodes.map(el => el.dataset.open)), order);
  assert.deepEqual(await row.locator('.tile-note').allTextContents(),
    ['1 день отпуска', '1 день отпуска', 'Дни отпуска неизвестны', 'Дни отпуска неизвестны']);
  await row.locator('.row-all').click();
  const results = page.locator('#results');
  const ids = () => results.locator('[data-offer]').evaluateAll(nodes => nodes.map(el => el.dataset.offer));
  assert.deepEqual(await ids(), order);
  assert.equal(await results.getByText('Дни отпуска неизвестны', { exact: true }).count(), 2);
  await results.locator('#sort').selectOption('price');
  assert.deepEqual(await ids(), destinations.slice(0, 5));
  await page.goBack();
  const hot = page.locator('[data-feed=hot]');
  await hot.locator('.row-all').click();
  assert.equal(await results.locator('#sort').inputValue(), 'price');
  assert.equal(await results.locator('option[value=leave]').count(), 0);
  assert.equal(await results.getByText('Дни отпуска неизвестны').count(), 0);
});

test('Талон на ПК показывает маршрут, даты и цену без сравнения с обычной', async t => {
  const page = await openPage(t, chromium, 1280);
  const tile = page.locator('[data-feed=hot] .tile').first();
  await tile.waitFor();
  const size = selector => tile.locator(selector).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(await size('.cities') > await size('.codes'));
  assert.match(await tile.locator('.legs').innerText(), /10.*мар/us);
  assert.match(await tile.locator('.legs').innerText(), /12.*мар/us);
  assert.match(await tile.innerText(), /2 ночи/u);
  assert.match(await tile.locator('.pass-price').innerText(), /^от /);
  assert.doesNotMatch(await tile.innerText(), /дешевле обычного/u);
  assert.equal(await tile.locator('[data-fav]').count(), 0);
  assert.equal(await tile.locator('.city-rating:visible').count(), 0);
  await tile.locator('[data-open]').press('Enter');
  const detail = page.locator('#detail[open]');
  await detail.waitFor();
  assert.equal(await detail.locator('nav').count(), 0);
  const url = page.url();
  await detail.getByText('О цене и времени', { exact: true }).press('Enter');
  assert.equal(await detail.locator('.fare-explanation').getAttribute('open'), '');
  assert.equal(page.url(), url);
  await detail.locator('[data-fav]').click();
  assert.equal(await detail.locator('[data-fav]').getAttribute('aria-pressed'), 'true');
});

test('Туры открывают Travelata по выбранным городу и стране на 320 пикселях', async t => {
  const page = await openPage(t, webkit, 320, { ...moscow, iata: 'DME', all: false });
  await page.getByRole('tab', { name: 'Туры', exact: true }).click();
  const panel = page.locator('#panel-tours');
  const origin = panel.getByRole('combobox', { name: 'Город вылета' });
  const links = panel.getByRole('link');
  const addresses = () => links.evaluateAll(items => items.map(item => item.href));
  await links.first().waitFor();
  assert.equal(await origin.inputValue(), 'MOW');
  assert.deepEqual(await addresses(), ['turkey', 'egypt', 'uae'].map(path => 'https://travelata.ru/' + path));
  await origin.selectOption('LED');
  assert.deepEqual(await addresses(), ['turkey', 'egypt', 'uae'].map(path => 'https://spb.travelata.ru/' + path));
  assert.equal(await panel.locator('input').count(), 0);
  assert.ok((await origin.boundingBox()).height >= 44);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const egypt = 'https://spb.travelata.ru/egypt';
  await page.route(egypt, route => route.fulfill({ body: 'OK' }));
  await panel.getByRole('link', { name: 'Египет На Travelata' }).press('Enter');
  await page.waitForURL(egypt);
});

test('Туры предлагают выбрать поддерживаемый вылет без подстановки Москвы', async t => {
  const page = await openPage(t, chromium, 1280);
  await page.goto(base + '/?from=KZN&fc=KZN&service=tours');
  const panel = page.locator('#panel-tours');
  const origin = panel.getByRole('combobox', { name: 'Город вылета' });
  await page.waitForFunction(() => document.querySelector('#originLabel').dataset.city === 'KZN');
  assert.equal(await origin.inputValue(), '');
  assert.equal(await panel.getByRole('link').count(), 0);
  assert.match(await panel.getByRole('status').innerText(), /выберите Москву или Санкт-Петербург/);
  await origin.selectOption('MOW');
  assert.equal(await panel.getByRole('link', { name: 'ОАЭ На Travelata' }).getAttribute('href'), 'https://travelata.ru/uae');
});

test('Поиск работает с сохранённой версией страницы без каталога и формы туров', async t => {
  const page = await openPage(t, chromium, 1280);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = base + '/?from=SVO&fc=MOW&to=KZN&tc=KZN&weekend=0';
  await page.route(url, async route => {
    const response = await route.fetch();
    const html = (await response.text())
      .replace(/<details class="flight-budget"[\s\S]*?<\/details>/, `<details class="flight-budget">
        <summary id="lineBudget">Бюджет</summary><output id="budgetValue"></output>
        <input type="range" id="budget" min="4000" max="500000" step="1000">
        <p id="budgetUnit" hidden></p><input type="checkbox" id="directOnly"></details>`)
      .replace(/<dialog[^>]+id="directionCatalog"[\s\S]*?<\/dialog>/, '')
      .replace(/(<section[^>]+id="panel-tours"[^>]*>)[\s\S]*?(<\/section>)/, '$1$2');
    await route.fulfill({ response, body: html });
  });
  await page.goto(url);
  await page.locator('#results').getByRole('heading', { name: 'Пока без вариантов' }).waitFor();
  assert.deepEqual(errors, []);
});

test('Размороженная главная сверяет город до повторного открытия каталога', async t => {
  const page = await openPage(t, chromium, 1280);
  await page.locator('.directions-toggle').click();
  await page.locator('#catalogLinks [data-city="KRR"]').click();
  await page.waitForURL(url => url.searchParams.get('to') === 'KRR');
  await page.goBack();
  await page.locator('#directionCatalog[open]').waitFor();
  // Автоматизация Chromium обычно отключает BFCache. Имитируем его событие на сохранившемся документе.
  await page.evaluate(origin => {
    localStorage.setItem('aviator.origin', JSON.stringify({ ...origin, manual: true }));
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }, kazan);
  await page.getByRole('heading', { name: 'Направления из Казани' }).waitFor();
  assert.equal(await page.locator('#directionCatalog').isVisible(), false);
  assert.equal(await page.evaluate(() => history.state?.catalog), undefined);
});

for (const [engine, width] of [[chromium, 1360], [webkit, 390]]) {
  test('Стрелки листают рейсы и открывают всю подборку в конце — ' + engine.name(), async t => {
    const page = await openPage(t, engine, width);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('[data-start-city=MOW]').waitFor({ state: 'attached' });
    const row = page.locator('[data-feed=hot]');
    const next = row.locator('.row-step[data-step="1"]');
    const prev = row.locator('.row-step[data-step="-1"]');
    await next.waitFor();
    assert.equal(await prev.isVisible(), false);
    await next.press('Enter');
    await prev.waitFor();
    await prev.press('Enter');
    await prev.waitFor({ state: 'hidden' });
    assert.equal(await row.locator('.strip').evaluate(el => el.scrollLeft), 0);
    for (let i = 0; i < 5 && !await next.evaluate(el => el.hasAttribute('data-open-list')); i++) {
      const strip = row.locator('.strip');
      const left = await strip.evaluate(el => el.scrollLeft);
      await next.click();
      // WebKit can update scrollLeft a frame before the scroll listener updates the last button.
      await page.waitForFunction(x => {
        const rail = document.querySelector('[data-feed=hot] .strip');
        const end = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1;
        const opensList = rail.parentElement.querySelector('[data-step="1"]').hasAttribute('data-open-list');
        return rail.scrollLeft > x && end === opensList;
      }, left);
    }
    assert.equal(await next.getAttribute('aria-label'), 'Все варианты: Ближайшие вылеты');
    await next.click();
    await page.locator('#results .offer').first().waitFor();
  });
}

test('Подборка по рейтингу показывает пару, открывает остальные города и меняет тему', async t => {
  const page = await openPage(t, chromium, 1360);
  await page.route('**/api/v1/city-rating/*', route => {
    const code = new URL(route.request().url()).pathname.split('/').pop();
    const components = [{ key: 'activities', score: 8 }, { key: 'popularity', score: code === 'UFA' ? 5 : 8 }];
    return route.fulfill({ json: { weekend: { score: 7.8, components } } });
  });
  await page.reload();
  const box = page.locator('#showcase .rated-collections');
  // A late home update may replace the section. Hover re-resolves the title while scrolling.
  await box.locator('.rated-title').hover();
  const cards = box.locator('.rated-card');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 2);
  assert.equal(await box.locator('option').count(), 7);
  assert.deepEqual(await cards.locator('strong').allTextContents(), ['Город 1', 'Город 2']);
  assert.equal(await cards.first().locator('.rated-grade').getAttribute('data-score'), '15');
  await box.locator('.rated-more').click();
  assert.equal(await cards.count(), 8);
  await box.locator('select').selectOption('paris');
  assert.equal(await cards.count(), 0);
  await box.getByText(/Подходящих билетов пока нет/).waitFor();
  await box.locator('select').selectOption('hidden');
  await box.locator('.rated-title').click();
  await box.locator('select').focus();
  const label = box.locator('label');
  assert.equal(await label.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await label.evaluate(el => getComputedStyle(el).textDecorationLine), 'underline');
  assert.equal(await cards.count(), 1);
  await cards.first().click();
  await page.locator('#detail[open]').waitFor();
});

test('Снег и гирлянда включаются отдельно, выбор сохраняется и учитывает уменьшение движения', async t => {
  const page = await openPage(t, webkit, 390);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const menu = page.locator('#winter');
  const summary = menu.locator('summary');
  const snow = menu.getByLabel('Снег');
  const lights = menu.getByLabel('Гирлянда');
  const effects = () => page.evaluate(() => ['snow', 'lights'].map(k => document.body.classList.contains('winter-' + k)));
  assert.deepEqual(await effects(), [false, false]);
  await summary.click();
  await snow.check();
  assert.deepEqual(await effects(), [true, false]);
  await lights.check();
  await menu.getByRole('button', { name: 'Наверх' }).click();
  await page.waitForFunction(() => window.scrollY === 0);
  assert.equal(await page.locator('.service-nav #winter').count(), 0);
  await page.reload();
  assert.deepEqual(await effects(), [true, true]);
  // WebKit может восстановить позицию прокрутки после выбора оформления в подвале.
  await page.locator('.site-header .brand').scrollIntoViewIfNeeded();
  await page.locator('.hero-photo.sky-visible').waitFor({ state: 'attached' });
  const animation = () => page.locator('.hero-photo picture').evaluate(el => getComputedStyle(el, '::after').animationName);
  assert.equal(await animation(), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await animation(), 'winter-fall');
  await summary.click();
  await snow.uncheck();
  assert.deepEqual(await effects(), [false, true]);
  await lights.uncheck();
  assert.deepEqual(await effects(), [false, false]);
  await summary.press('Escape');
  assert.equal(await menu.evaluate(el => el.open), false);
});

for (const [engine, width] of [[chromium, 1360], [webkit, 390]]) {
  test('После обновления первые города меняются, дешёвый билет остаётся, ' + width, async t => {
    const page = await openPage(t, engine, width);
    const read = async () => {
      const rail = page.locator('[data-explore]');
      const tickets = page.locator('[data-feed="hot"] [data-open]');
      await rail.first().waitFor();
      await tickets.first().waitFor();
      return [await rail.evaluateAll(els => els.map(el => el.dataset.explore)),
        await tickets.evaluateAll(els => els.map(el => el.dataset.open))];
    };
    const [before, first] = await read();
    await page.reload();
    const [after, second] = await read();
    assert.ok(after.slice(0, 3).every(code => !before.slice(0, 3).includes(code)));
    assert.deepEqual(new Set(before), new Set(after));
    assert.notEqual(first[0], second[0]);
    assert.ok(second.includes('UFA'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });
}

for (const [engine, width] of [[chromium, 1360], [webkit, 390]]) {
  test('В новой вкладке учитываем сохранённый бюджет из Москвы, ' + width, async t => {
    const data = home(moscow);
    data.rows[0].items = ['UFA', 'KUF', 'PEE'];
    Object.assign(data.offers.UFA, { price_minor: 900000, transfers: 1 });
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width, height: 580 } });
    await context.route('**/api/v1/home?*', route => route.fulfill({ json: data }));
    await context.addInitScript(city => {
      localStorage.setItem('aviator.origin', JSON.stringify({ ...city, manual: true }));
      Math.random = () => .5;
    }, moscow);
    const page = await context.newPage();
    await page.goto(base);
    const first = page.locator('[data-feed="hot"] [data-open]').first();
    await first.waitFor();
    assert.equal(await first.getAttribute('data-open'), 'UFA');
    const saved = { ...data.offers.KUF, id: 'saved', city_code: 'OVB' };
    await page.evaluate(ticket => localStorage.setItem('aviator.favorites', JSON.stringify([ticket])), saved);
    const next = await context.newPage();
    await next.goto(base);
    const best = next.locator('[data-feed="hot"] [data-open]').first();
    await best.waitFor();
    assert.equal(await best.getAttribute('data-open'), 'KUF');
  });
}

for (const [engine, width] of [[chromium, 1360], [webkit, 390]]) {
  test('Старые записи не возвращают недоступный город, ' + width, async t => {
    const data = home(moscow);
    const stale = { ...data.offers.UFA, city_code: 'IEV', city: 'Архивный город', destination_airport: 'IEV' };
    data.offers.UFA = stale;
    const page = await openPage(t, engine, width, moscow, () => data);
    await page.evaluate(ticket => {
      localStorage.setItem('aviator.favorites', JSON.stringify([ticket]));
      localStorage.setItem('aviator.recent', JSON.stringify([{offer: ticket, price: ticket.price_minor, at: Date.now()}]));
    }, stale);
    await page.reload();
    await page.locator('[data-feed="hot"] [data-open]').first().waitFor({timeout: 8000});
    assert.equal(await page.locator('[data-open="UFA"]').count(), 0);
    await page.goto(base + '/#fav');
    await page.locator('#results').waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), /Архивный город/);
  });
}

for (const [engine, width] of [[chromium, 1360], [webkit, 390]]) {
  test('Лимит избранного учитывает порядок скрытых билетов, ' + width, async t => {
    const data = home(moscow);
    const page = await openPage(t, engine, width, moscow, () => data);
    const tickets = Array.from({length: 30}, (_, i) => ({
      ...data.offers.UFA, id: 'old' + i,
      ...(i === 29 ? {city_code: 'IEV', destination_airport: 'IEV'} : {}),
    }));
    await page.evaluate(rows => localStorage.setItem('aviator.favorites', JSON.stringify(rows)), tickets);
    await page.reload();
    await page.locator('[data-feed="hot"] [data-open]').first().click({timeout: 8000});
    const save = page.locator('#detail[open] [data-fav]');
    const id = await save.getAttribute('data-fav');
    await save.click();
    const ids = await page.evaluate(() => JSON.parse(localStorage.getItem('aviator.favorites')).map(o => o.id));
    assert.deepEqual(ids, [...tickets.slice(1).map(o => o.id), id]);
  });
}
