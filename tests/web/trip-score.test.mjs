import test from 'node:test';
import assert from 'node:assert/strict';
import { basket, collections, rank, tripScore } from '../../web/js/lib/trip-score.js';
import { match } from '../../web/js/lib/preferences.js';

test('Бюджет на два или три дня сохраняет неизвестные расходы отдельно', () => {
  const base = { night: 3000, meal: 450, bus: 50, days: 2 };
  assert.deepEqual(basket(base), { hotel: 3000, meals: 1800, transport: 200, subtotal: 5000, total: null });
  assert.equal(basket({...base, fun: 0}).total, 5000);
  assert.equal(basket({...base, days: 3, fun: 250}).total, 9250);
  assert.equal(basket({...base, fun: -1}), null);
});

test('Рейтинг поездки различает рейсы в один город и отсекает пропуски', () => {
  const good = { city: 8, price: 200, budget: 200, hours: 48, minutes: 200, stops: 0 };
  for (const worse of [{ stops: 2 }, { minutes: 500 }, { hours: 20 }, { price: 500 }]) {
    assert.ok(tripScore(good).score > tripScore({ ...good, ...worse }).score);
  }
  for (const key of Object.keys(good)) assert.equal(tripScore({ ...good, [key]: null }), null);
});

test('Процент совпадения объясняется только выбранными интересами', () => {
  assert.deepEqual(match(['walk','food'], ['food','history']), { percent: 50, hits: ['food'] });
  assert.equal(match([], ['walk']).percent, null);
});

test('Семь подборок фильтруют билеты, убирают дубли и пропуски', () => {
  const row = { code:'IST', city:8, activities:8, beauty:9, climate:9, cost:6, popularity:4,
    period:'2027-05', hours:46, trip:9, price:200, tags:['history','romance'], cheaperParis:true };
  assert.equal(Object.keys(collections).length, 7);
  for (const key of Object.keys(collections)) {
    const scored = rank(key, [row, {...row, price:300}, {...row, code:'MOW', city:null}], row.period);
    assert.equal(scored.length, 1);
    assert.equal(scored[0].price, 200);
  }
  assert.equal(rank('weather', [row], '2027-06').length, 0);
  assert.equal(rank('paris', [{...row, cheaperParis:false}]).length, 0);
  assert.equal(rank('hidden', [{...row, popularity:null}]).length, 0);
});
