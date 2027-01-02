const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';

test('Куда поехать — страны, билеты, интересы, подгрузка и возврат', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:760}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const offer = {source:'LIVE', currency:'RUB', transfers:0, return_transfers:0,
    departure_at:new Date(Date.now()+86400000).toISOString()};
  await page.route('**/api/v1/search/web?*',r=>r.fulfill({json:{offers:[
    {...offer,city_code:'IST',price_minor:1900000},
    {...offer,city_code:'AYT',price_minor:800000,return_transfers:1},
    {...offer,city_code:'KZN',price_minor:900000},
    {...offer,city_code:'KZN',price_minor:10000,availability:'unavailable'},
  ]}}));
  await page.route('**/api/v1/destinations/ratings?*',r=>r.fulfill({json:{}}));
  await page.route('https://yandex.ru/**',r=>r.abort());
  await page.goto(base+'/city/');
  const tr = page.locator('[data-country="TR"]');
  await tr.locator('em').waitFor();
  assert.match(await tr.innerText(),/8\s?000/);
  await page.evaluate(()=>document.querySelector('#more').scrollIntoView());
  await page.waitForFunction(()=>document.querySelectorAll('[data-country]').length>24);
  const y = await page.evaluate(()=>scrollY);
  await tr.evaluate(a=>a.click());
  await page.locator('#showMap').click();
  await page.locator('.dest-map iframe').waitFor();
  await page.getByText('Все города страны',{exact:false}).click();
  await page.locator('[data-city]').nth(12).waitFor();
  await page.goBack();
  await page.goBack();
  await tr.waitFor();
  assert.ok(Math.abs(await page.evaluate(()=>scrollY)-y)<5);
  await page.locator('#filters').click();
  await page.locator('[name=direct]').check();
  await page.locator('[name=sort]').selectOption('fare');
  const links = page.locator('[data-city]');
  assert.deepEqual(await links.evaluateAll(items=>items.map(a=>a.dataset.city)),['KZN','IST']);
  await page.locator('[name=free]').check();
  assert.equal(await links.count(),1);
  await page.locator('[name=tag_history]').check();
  assert.match(await page.locator('.destination-grid').innerText(),/100%/);
  await page.locator('[name=budget]').selectOption('10000');
  await page.locator('.directory-empty').waitFor();
  await page.goto(base+'/city/?region=EU');
  await page.locator('[data-country="FR"]').waitFor();
  assert.equal(await tr.count(),0);
  const month = page.locator('select[name=month]');
  const original = await month.inputValue();
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  await page.route('**/api/v1/destinations?month=*',async r => {
    await blocked;
    await r.abort();
  });
  await month.selectOption({index:1});
  await page.locator('#cityResults[aria-busy=true]').waitFor();
  await month.selectOption(original);
  release();
  await page.locator('#cityResults:not([aria-busy])').waitFor();
  assert.equal(await month.inputValue(),original);
  assert.deepEqual(errors,[]);
});

test('Фильтры переключаются по краю кнопки и с клавиатуры', async t => {
  for (const [engine,width] of [[chromium,1280],[require('playwright').webkit,320]]) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:740},isMobile:width===320});
    await page.route('**/api/v1/search/web?*', r=>r.fulfill({json:{offers:[]}}));
    await page.route('**/api/v1/destinations/ratings?*',r=>r.fulfill({json:{}}));
    await page.goto(base+'/city/');
    await page.locator('#filters').click();
    const choices = page.locator('.filter-choice input');
    assert.equal(await choices.count(),13);
    assert.ok(await choices.evaluateAll(items=>items.every(el=>{
      const box = el.getBoundingClientRect();
      return box.height >= 44 && box.width >= 44 && box.left >= 0 && box.right <= innerWidth;
    })));
    const beach = page.getByRole('checkbox',{name:'Пляжный отдых'});
    await beach.click({position:{x:8,y:22}});
    await page.locator('[name=tag_food]').check();
    assert.ok(await beach.isChecked());
    await beach.press('Space');
    assert.ok(!await beach.isChecked());
    assert.ok(await page.locator('[name=tag_food]').isChecked());
  }
});

test('Поиск вылета различает страну, город и отдельный аэропорт', async t => {
  for (const [engine,width] of [[chromium,1280],[require('playwright').webkit,320]]) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:780},isMobile:width===320,hasTouch:width===320});
    page.setDefaultTimeout(6000);
    await page.route('**/api/v1/search/web?*',r=>r.fulfill({json:{offers:[]}}));
    await page.route('**/api/v1/destinations/ratings?*',r=>r.fulfill({json:{}}));
    await page.goto(base+'/city/');
    const input = page.getByRole('combobox',{name:'Откуда вылетаете'});
    const to = page.getByRole('searchbox',{name:'Куда хотите поехать'});
    await to.fill('Казань');
    await page.locator('[data-city=KZN]').waitFor();
    await input.fill('Турция');
    assert.ok(await page.getByRole('option',{name:/Стамбул/}).count());
    await input.fill('DME');
    const next = page.waitForRequest(req=>req.url().includes('search/web?from=DME'));
    await input.press('Enter');
    assert.ok(!new URL((await next).url()).searchParams.has('fc'));
    assert.equal(await input.inputValue(),'Москва, DME');
    await input.fill('Москва');
    const group = page.getByRole('option',{name:/Все аэропорты.*MOW/});
    const request = page.waitForRequest(req=>req.url().includes('fc=MOW'));
    if (width===320) await group.tap(); else await group.click();
    await request;
    assert.equal(await to.inputValue(),'Казань');
    await input.fill('Шереметьево');
    await page.getByRole('option',{name:/SVO/}).waitFor();
    await input.press('Escape');
    assert.equal(await input.inputValue(),'Москва');
    await page.goBack();
    await page.waitForFunction(()=>document.querySelector('[role=combobox]').value==='Москва, DME');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});

test('Оценка природы ведёт к раскрытой методике', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:760}});
  page.setDefaultTimeout(8000);
  await page.route('**/api/v1/search/web?*', r=>r.fulfill({json:{offers:[]}}));
  await page.route('**/api/v1/destinations/ratings?*', r=>r.fulfill({json:{}}));
  await page.goto(base+'/city/?region=ru');
  await page.locator('[name=sort]').selectOption('nature');
  const scores = page.locator('.destination-grid a[href$="#nature"]');
  await scores.first().waitFor();
  const values = (await scores.allTextContents()).map(s=>parseFloat(s.slice(8).replace(',','.')));
  assert.ok(values.length >= 10 && values.every((v,i)=>!i || v <= values[i-1]));
  await scores.first().click();
  await page.locator('details#nature[open]').waitFor();
  assert.match(await page.locator('#nature').innerText(),/Национальный парк/);
});

test('Лондон без общей оценки показывает климат и природу', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:760}});
  const offer = {source:'LIVE', currency:'RUB', city_code:'LON', price_minor:1900000,
    departure_at:new Date(Date.now()+86400000).toISOString()};
  await page.route('**/api/v1/search/web?*', r=>r.fulfill({json:{offers:[offer]}}));
  await page.route('**/api/v1/destinations/ratings?*', r=>r.fulfill({json:{}}));
  await page.goto(base+'/city/?q=Лондон&sort=score');
  const card = page.locator('[data-city="LON"]');
  assert.match(await card.locator('.outdoor-score').innerText(), /Климат и природа \d+,\d/);
  const fare = await card.locator('em').boundingBox();
  const badge = await card.locator('.outdoor-score').boundingBox();
  assert.ok(badge.y + badge.height <= fare.y);
  assert.ok(fare.y + fare.height <= (await card.locator('strong').boundingBox()).y);
  assert.equal(await card.locator('.destination-score').count(), 1);
  assert.match(await page.locator('a[href^="/weekend/LON"][href$="#outdoor"]').innerText(), /Как рассчитана оценка/);
});

for (const [engine,width] of [[chromium,1360],[require('playwright').webkit,390]]) {
  test('Поиск по названию и смена месяца, ' + width, async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:800}});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/v1/search/web?*',r=>r.fulfill({json:{offers:[]}}));
    await page.route('**/api/v1/destinations/ratings?*',r=>r.fulfill({json:{}}));
    await page.route('https://yandex.ru/**',r=>r.abort());
    await page.goto(base+'/city/');
    const field = page.locator('#citySearch [name=q]');
    const month = page.locator('#citySearch [name=month]');
    await month.waitFor();
    assert.equal(await page.locator('[name=country] option:is([value=AB],[value=XK],[value=KX])').count(),0);
    for (const [q,code] of [['Симферополь','SIP'],['Ялта','yalta'],['Старый Оскол','СОЛ'],
      ['Сухум','SUI'],['Приштина','PRN'],['Тирасполь','tiraspol']]) {
      await field.fill(q);
      await page.locator('#cityResults [data-city="'+code+'"]').waitFor();
    }
    await field.fill('Ялта');
    const changed = page.waitForResponse(r=>r.url().includes('/api/v1/destinations?month='));
    await month.selectOption({index:1});
    await changed;
    await page.locator('#cityResults:not([aria-busy]) [data-city="yalta"]').waitFor();
    await field.fill('');
    await page.locator('#cityResults [data-country]').first().waitFor();
    assert.equal(await page.locator('#cityResults [data-city="yalta"]').count(),0);
    assert.deepEqual(errors,[]);
  });
}
