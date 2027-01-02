import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discovery, affinity, rotate } from '../../web/js/lib/discovery.js';

test('Веса спроса, просмотров и избранного разделены, дубли не накручивают вес', () => {
  const neutral = affinity([], []);
  assert.ok(neutral('LED') > neutral('KUF'));
  const viewed = affinity([], ['HKT']);
  const liked = affinity(['HKT'], []);
  assert.ok(liked('HRG') > viewed('HRG') && viewed('HRG') > neutral('HRG'));
  assert.equal(affinity(['HKT','HKT'], [])('HRG'), liked('HRG'));
  assert.equal(liked('KUF'), neutral('KUF'));
});

test('Карточки стабильны до перезагрузки, новая тройка без повторов при достаточном выборе', () => {
  const data = new Map(), storage = () => ({ getItem: k => data.get(k), setItem: (k,v) => data.set(k,v) });
  const cities = ['AER','GOJ','KZN','IST','DXB','UFA','KUF'];
  const show = order => order('popular', cities, c => c, true);
  let last = [];
  for (let i=0; i<10; i++) {
    const order = discovery([], [], storage);
    const list = show(order);
    assert.deepEqual(list, show(order));
    assert.deepEqual(new Set(list), new Set(cities));
    assert.ok(list.slice(0,3).every(c => !last.includes(c)));
    last = list.slice(0,3);
  }
  assert.deepEqual(rotate(['A','B'], c => c, () => 1, ['A','B']), ['B','A']);
  assert.doesNotThrow(() => show(discovery([], [], () => { throw Error(); })));
});
