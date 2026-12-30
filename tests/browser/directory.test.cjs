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
