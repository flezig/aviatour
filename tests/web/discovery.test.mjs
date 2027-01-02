import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discovery, affinity, rotate, travelAffinity } from '../../web/js/lib/discovery.js';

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

const now = Date.parse('2027-01-02T00:00:00Z');
const offer = {
  id: 'a', origin_city_code: 'MOW', origin_airport: 'SVO', price_minor: 1000000,
  departure_at: '2027-01-10T09:00:00+03:00', return_at: '2027-01-12T11:00:00+03:00',
  duration_to: 120, transfers: 0, return_transfers: 0,
};

test('Бюджет, время на месте и прямые рейсы сопоставляем в пределах города вылета', () => {
  const score = travelAffinity([offer], [], now);
  const best = score(offer);
  assert.ok(best > 0 && best < 1);
  assert.equal(score({ ...offer, origin_airport: 'VKO', price_minor: 500000 }), best);
  assert.equal(score({ ...offer, return_at: '2027-01-12T13:00:00+05:00' }), best);
  assert.equal(score({ ...offer, origin_city_code: 'LED' }), 0);
  for (const change of [{ price_minor: 2000000 }, { duration_to: 750 }, { transfers: 1 },
    { return_transfers: null }, { price_minor: null }, { duration_to: null }]) {
    assert.ok(score({ ...offer, ...change }) < best);
  }
  assert.equal(score({ ...offer, return_at: 'invalid' }), 0);
  assert.equal(score('LED'), 0);
});

test('Сохранение сильнее просмотра, интерес затухает, дубли не дают прибавки', () => {
  const viewed = days => ({ offer, at: now - days * 86400000 });
  const score = (saved, recent) => travelAffinity(saved, recent, now)(offer);
  assert.ok(score([offer], []) > score([], [viewed(0)]));
  assert.ok(score([], [viewed(0)]) > score([], [viewed(7)]));
  assert.equal(score([offer, offer], [viewed(0)]), score([offer], []));
  assert.equal(score([], [viewed(31), viewed(-1), { offer }]), 0);
  assert.equal(score([{ ...offer, departure_at: '2026-12-01T10:00:00Z' }], []), 0);
});

test('В новой вкладке предпочтения влияют уже на первый ряд билетов', t => {
  t.mock.method(Math, 'random', () => .5);
  const expensive = { ...offer, id: 'b', price_minor: 3000000, transfers: 1 };
  const tickets = [expensive, { ...offer, id: 'c' }];
  const first = travel => discovery([], [], () => null, travel)('row', tickets, o => o.id)[0].id;
  assert.equal(first(travelAffinity([], [], now)), 'b');
  assert.equal(first(travelAffinity([offer], [], now)), 'c');
});

test('Прямой поиск доступен независимо от показа в подборках', async () => {
  const { listedOffer, cityOnly } = await import('../../web/js/lib/catalog.js');
  const direct = ['EGO', 'URS', 'СОЛ', 'SIP'];
  const order = discovery(direct, direct, () => null);
  for (const city_code of direct) {
    assert.ok(listedOffer({city_code}));
    assert.deepEqual(order('solo', [city_code], x => x), []);
  }
  assert.deepEqual(new Set(order('mix', [...direct,'SUI','PRN'], x => x)), new Set(['SUI','PRN']));
  assert.ok(['SIP', 'SUI', 'PRN'].every(cityOnly));
});

test('Спрос и интерес к путеводителю влияют на показ с разным весом', async () => {
  const { destinations } = await import('../../web/js/lib/discovery-data.js');
  const { recommendable } = await import('../../web/js/lib/catalog.js');
  const entries = Object.entries(destinations);
  assert.equal(entries.length, 150);
  for (const [code, [booked,views,temperatures]] of entries) {
    assert.ok(recommendable(code));
    assert.ok(booked || views > 0);
    assert.equal(temperatures.length, 12);
    assert.ok(temperatures.every(Number.isFinite));
  }
  const score = affinity([], []);
  assert.ok(score('HKT') > score('IAR') && score('IAR') > score('XXX'));
});

test('Схожая погода даёт небольшой бонус только после сохранения или нескольких просмотров', () => {
  const beach = {...offer, city_code:'HKT'};
  const warm = {...offer, city_code:'BKK'};
  const cold = {...offer, city_code:'LED'};
  const score = travelAffinity([beach], [], now);
  assert.ok(score(warm) > score(cold) && score(warm) - score(cold) < .1);
  assert.equal(score(cold), score(offer));
  const once = travelAffinity([], [{offer:beach, at:now}], now);
  assert.equal(once(warm), once(cold));
  assert.equal(score({...warm,origin_city_code:'LED'}),0);
});

test('Две прошлые тройки уступают место новым городам, все рейсы остаются', () => {
  const cities = ['LED','LED','KUF','KZN','AER','IST','HKT','HRG','UFA','PEE'];
  let value = '[]';
  const storage = () => ({ getItem: () => value, setItem: (_, v) => { value = v; } });
  const show = () => discovery([], [], storage)('hot', cities, c => c);
  const trios = Array.from({length: 3}, () => {
    const row = show();
    assert.deepEqual([...row].sort(), [...cities].sort());
    return row.slice(0, 3);
  });
  assert.equal(new Set(trios.flat()).size, 9);
  value = JSON.stringify(trios[0]);
  assert.ok(show().slice(0, 3).every(c => !trios[0].includes(c)));
  value = '{"last":3,"older":null}';
  assert.doesNotThrow(show);
});
