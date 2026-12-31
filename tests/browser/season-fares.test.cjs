const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';

test('Петербург → Лос-Анджелес показывает другие месяцы и завершает поиск', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:760}});
  page.setDefaultTimeout(5000);
  const fare = (month,minor) => ({minor, url:'/?from=LED&to=LAX&tc=LAX&month='+month, received:'2026-12-31T12:00:00Z'});
  const data = {origin:{from:'Петербурга'}, complete:true, search_urls:{'2026-12':fare('2026-12').url},
    month_fares:{'2027-05':fare('2027-05',8966900), '2027-01':fare('2027-01',9734900)}};
  await page.route('**/api/v1/season/LAX/advice', r=>r.fulfill({json:{status:'published'}}));
  await page.route('**/api/v1/season/LAX/fares?*', r=>r.fulfill({json:data}));
  const open = async month => {
    await page.goto(base+'/season/LAX?from=LED&month='+month);
    await page.locator('#seasonFareNote').getByText(/Петербурга/).waitFor();
  };
  await open(12);
  assert.match(await page.locator('#seasonPrice').innerText(),/Май 2027 от 89\s669/);
  const links = page.locator('#seasonFareLink a');
  assert.match(await links.first().getAttribute('href'), /month=2027-01/);
  assert.match(await links.nth(1).getAttribute('href'), /month=2027-05/);
  assert.match(await links.last().getAttribute('href'), /month=2026-12/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await open(1);
  assert.match(await page.locator('#seasonPrice').innerText(),/97\s349/);
  data.month_fares = {};
  data.search_urls['2027-01'] = fare('2027-01').url;
  await open(12);
  assert.match(await page.locator('#seasonFareNote').innerText(),/нет цен/);
  assert.equal(await links.count(), 2);
  data.complete = false;
  await open(12);
  assert.match(await page.locator('#seasonFareNote').innerText(),/полные данные/);
});
