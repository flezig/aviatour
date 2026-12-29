const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

test('Справка по ручной клади, переход из билета, размеры и вес', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: {width: 375, height: 812} });
  await page.goto((process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000') + '/cabin-bags.html?airline=UT');
  assert.equal(await page.locator('.bag-row').count(), 1);
  await page.locator('.bag-row button').click();
  assert.ok(await page.locator('#info-UT').isVisible());
  assert.equal(await page.locator('#info-UT a').count(), 2);
  await page.locator('#clear').click();
  assert.ok(await page.locator('.bag-row').count() >= 30);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height:812});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.locator('#measure').click();
  for (const [i, value] of ['25', '40', '55', '10'].entries()) {
    await page.locator('#bag-form input').nth(i).fill(value);
  }
  await page.locator('#bag-form button').click();
  assert.deepEqual(await page.locator('.bag-row button').evaluateAll(nodes =>
    nodes.map(n => n.getAttribute('aria-controls')).sort()), ['info-BA','info-SU','info-U6']);
  await page.locator('#clear').click();
  await page.locator('#carrier').fill('нет такого перевозчика');
  assert.ok(await page.locator('.bag-empty').isVisible());
});

test('Сравнение тарифов и переключение на ручную кладь сохраняют поиск', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000') + '/cabin-bags.html');
  assert.equal(await page.locator('.fare-table .bag-row').count(), 23);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height:812});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.locator('#carrier').fill('SU');
  await page.locator('[name=refund]').check();
  await page.locator('[name=change]').check();
  assert.equal(await page.locator('.bag-row small').innerText(), 'Максимум');
  await page.locator('.bag-row button').click();
  assert.ok(await page.getByText('Условия тарифа ↗').isVisible());
  await page.locator('#cabin').click();
  assert.equal(await page.locator('.bag-row button').getAttribute('aria-controls'), 'info-SU');
  await page.locator('#tariffs').click();
  assert.equal(await page.locator('.bag-row small').innerText(), 'Максимум');
  await page.locator('#clear').click();
  assert.equal(await page.locator('.bag-row').count(), 23);
});
