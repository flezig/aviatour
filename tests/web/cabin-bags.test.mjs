import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { carriers, fits, groupFor } from '../../web/js/lib/cabin-bags.js';

const airline = code => carriers.find(row => row[0] === code);
test('У каждого перевозчика есть уникальный код, локальный логотип и правила', () => {
  assert.ok(carriers.length >= 30);
  assert.equal(new Set(carriers.map(row => row[0])).size, carriers.length);
  for (const [code, name, sides, kg, fare, price, detail, source] of carriers) {
    assert.ok(existsSync(new URL('../../web/airlines/' + code + '.png', import.meta.url)), code);
    assert.ok(name && fare && price && detail && source.startsWith('https://'));
    assert.equal(sides.length, 3);
    assert.deepEqual(sides, [...sides].sort((a,b) => b-a));
    assert.ok(kg === null || kg >= 0);
  }
  assert.equal(groupFor(airline('SU')), 'large');
  assert.equal(groupFor(airline('QR')), 'regular');
  assert.equal(groupFor(airline('DP')), 'compact');
});

test('Проверка всех сторон, веса, неизвестных лимитов и меньшего калибратора', () => {
  assert.equal(fits(airline('SU'), [40,25,55], 10), true);
  assert.equal(fits(airline('S7'), [40,25,55], 10), false);
  assert.equal(fits(airline('UT'), [40,30,20], 5.1), false);
  assert.equal(fits(airline('DP'), [27,36,30], 9), true);
  assert.equal(fits(airline('FR'), [30,40,20], 3), false);
  assert.equal(fits(airline('IO'), [50,35,15], 4), false);
  assert.equal(fits(airline('IO'), [45,35,15], 4), true);
});

import { fares, matchesFare } from '../../web/js/lib/airline-fares.js';

test('Тарифы связаны с перевозчиками и источниками, фильтры различают деньги и ваучеры', () => {
  for (const [code, { rows, url, note }] of Object.entries(fares)) {
    assert.ok(airline(code) && url.startsWith('https://') && note && rows.length);
    assert.equal(new Set(rows.map(row => row[0])).size, rows.length);
    for (const row of rows) {
      assert.equal(row.length, 5);
      assert.equal(matchesFare(row, {}), true);
    }
  }
  for (const row of fares.FZ.rows) assert.equal(matchesFare(row, {refund:true}), false);
  assert.equal(matchesFare(fares.G9.rows[0], {refund:true}), false);
  assert.equal(matchesFare(fares.WZ.rows[1], {seat:true}), false);
  const all = {refund:true, change:true, seat:true, hold:true};
  assert.deepEqual(fares.SU.rows.filter(row => matchesFare(row, all)).map(row => row[0]), ['Максимум']);
});
