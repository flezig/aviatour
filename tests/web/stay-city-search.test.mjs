import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchStayCities } from '../../web/js/lib/stay-city-search.js';

const read = name => JSON.parse(readFileSync(new URL('../../web/data/' + name + '.json', import.meta.url)));
const directory = new Map([...read('origins').cities, ...read('cities').cities].map(c => [c.code, c.name]));
const hotels = read('hotel-locations');
const cities = Object.keys(hotels).map(code => ({ code, name: directory.get(code) })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
const find = query => matchStayCities(cities, query).map(c => c.code);

test('все исходные названия, префиксы и коды в поиске жилья остаются доступны', () => {
  assert.deepEqual(find('  '), cities.map(c => c.code));
  for (const { code, name } of cities) {
    assert.equal(find(code)[0], code);
    assert.equal(find(name)[0], code);
    for (let i = 1; i < name.length; i++) {
      const prefix = name.slice(0, i).toLowerCase().trim();
      const original = cities.filter(c => c.name.toLowerCase().includes(prefix) || c.code.toLowerCase().includes(prefix));
      assert.deepEqual(find(prefix), original.map(c => c.code), prefix);
    }
  }
});

test('раскладка, латиница, сокращения и опечатки в длинных названиях', () => {
  for (const [q, code] of [
    ['Мосвка', 'MOW'], ['Санкт Петербург', 'LED'], ['SPB', 'LED'], ['питер', 'LED'], ['gbnth', 'LED'],
    ['Moscow', 'MOW'], ['novosib', 'OVB'], ['нск', 'OVB'], ['лят', 'KZN'], ['rfpfym', 'KZN'], ['Kazan', 'KZN'],
    ['Мин воды', 'MRV'], ['Dubai', 'DXB'], ['İstanbul', 'IST'], ['Kaliningad', 'KGD'], ['Yerevan', 'EVN'],
    ['St Petersburg', 'LED'], ['Владивовсток', 'VVO'], ['yekaterinburg', 'SVX'], ['Адлер', 'AER']
  ]) assert.equal(find(q)[0], code, q);
});

test('у коротких и отсутствующих городов нет ложных совпадений', () => {
  for (const q of ['Пинск', 'NSK', 'Дубна', 'Казанка', 'Москва-река', 'Моква', 'б'.repeat(10000), '---', 'нет такого города']) {
    assert.deepEqual(find(q), [], q.slice(0, 40));
  }
  for (const [code, name] of directory) {
    if (!(code in hotels)) assert.deepEqual(find(name), [], name);
  }
});
