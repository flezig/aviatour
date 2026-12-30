const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

test('Мои выходные сохраняют профиль и показывают только подтверждённый тариф', async t => {
  const browser = await chromium.launch({ executablePath: process.env.AVIATOR_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  const base = process.env.AVIATOR_TEST_URL ?? 'http://127.0.0.1:8000';
  const date = new Date();
  const year = date.getUTCFullYear() + 1;
  await page.route('**/data/stay-rates.json', route => route.fulfill({ json: { quotes: [{
    hotelId: 'kzn6', source: '101hotels', city: 'KZN', adults: 1, ages: [], available: true,
    checkin: year + '-01-15', checkout: year + '-01-17', rateId: 'test', room: 'Номер',
    totalMinor: 750000, currency: 'RUB', allFees: true,
    observedAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  }] } }));
  await page.goto(base + '/weekend/KZN?month=1&year=' + year);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.locator('.rating-interests input[value="food"]').check();
  assert.match(await page.locator('.rating-interests output').innerText(), /100%/);
  await page.locator('.rating-interests button').click();
  assert.equal(await page.locator('.visit-months a').count(), 12);
  const input = page.locator('#weekend-stay input');
  await page.locator('.wk-row summary').filter({ hasText: 'Стоимость отдыха' }).click();
  await input.fill(year + '-01-15');
  await page.getByText(/за две ночи со сборами/).waitFor();
  await page.getByRole('button', { name: 'Взять тариф для расчёта на три дня' }).click();
  assert.equal(await page.locator('.trip-calc [name=days]').inputValue(), '3');
  assert.equal(await page.locator('.trip-calc [name=night]').inputValue(), '3750');
  await input.fill(year + '-01-16');
  await page.getByText(/Подтверждённых тарифов на эти даты нет/).waitFor();
  await page.getByText('Настроить', { exact: true }).click();
  await page.getByText('Сэкономить', { exact: true }).click();
  await page.locator('#wk-change').click();
  await page.locator('[name=city]').selectOption('LED');
  await page.getByText('Показать', { exact: true }).click();
  await page.waitForURL(/weekend\/LED/);
  assert.equal(new URL(page.url()).searchParams.get('profile'), 'budget');
});
