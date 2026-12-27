import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkedQuote, distanceM, hotelMapLink, nearestCity, nights, propertyLink, selectStays, stayOptions
} from '../../web/js/lib/stay-results.js';

const asset = path => readFileSync(new URL('../../web/' + path, import.meta.url));
const json = name => JSON.parse(asset('data/' + name + '.json'));
const catalog = json('stay-catalog');
const photos = json('stay-photos');
const metro = json('stay-metro').stations;
const stay = { city: 'KZN', checkin: '2027-01-15', checkout: '2027-01-17', adults: 2, ages: [] };
const now = Date.parse('2026-12-26T14:00:00Z');
const hotel = catalog.hotels.find(h => h.id === 'kzn6');
const original = { totalMinor: 1200000, currency: 'RUB', sameTerms: true, rateId: 'standard' };
const quote = {
  ...stay, source: '101hotels', hotelId: hotel.id, currency: 'RUB', available: true, totalMinor: 960000,
  rateId: original.rateId, original, room: 'Стандарт', roomsLeft: 2, breakfastIncluded: true, allFees: true,
  observedAt: '2026-12-26T13:59:00Z', expiresAt: '2026-12-26T14:10:00Z'
};

test('у отеля без корректных координат нет ссылки на карту', () => {
  for (const point of [{}, { lat: null, lon: 49 }, { lon: '49', lat: 55 },
    { lon: 181, lat: 0 }, { lon: 0, lat: -91 }, { lon: NaN, lat: 0 }]) {
    assert.equal(hotelMapLink(point), null);
  }
  assert.equal(hotelMapLink({ lon: -1.7, lat: 0 }), 'https://yandex.ru/maps/?pt=-1.7,0&z=17&l=map');
});

test('у каждого города есть отдельные карточки, карты и проверяемые ссылки на отели', () => {
  const ids = new Set(), urls = new Set(), sources = new Set();
  const cities = new Set(Object.keys(json('hotel-locations')));
  assert.deepEqual(new Set(catalog.hotels.map(item => item.city)), cities);
  for (const h of catalog.hotels) {
    assert.ok(!ids.has(h.id) && !urls.has(h.path) && h.name && h.address);
    ids.add(h.id); urls.add(h.path);
    assert.ok(h.reviews > 0 && h.score > 0 && h.score <= 10 && Array.isArray(h.features));
    assert.ok(Math.abs(h.lat) <= 90 && Math.abs(h.lon) <= 180);
    const link = new URL(propertyLink(h, { ...stay, city: h.city }));
    assert.equal(link.origin, catalog.source);
    assert.equal(link.pathname, h.path);
    assert.deepEqual(Object.fromEntries(link.searchParams), { in: stay.checkin, out: stay.checkout, adults: '2' });
    const map = new URL(hotelMapLink(h));
    assert.equal(map.origin + map.pathname, 'https://yandex.ru/maps/');
    assert.deepEqual(Object.fromEntries(map.searchParams), { pt: h.lon + ',' + h.lat, z: '17', l: 'map' });
    assert.match(h.id, /^[a-z]{3}\d+$/);
  }
  for (const [id, cover] of Object.entries(photos)) {
    for (const [i, photo] of [cover, ...(cover.more || [])].entries()) {
      assert.ok(ids.has(id) && photo.author && photo.license && photo.title);
      assert.match(photo.source, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      assert.match(photo.licenseUrl, /^https:\/\/(commons\.wikimedia\.org|creativecommons\.org|artlibre\.org)\//);
      assert.ok(!sources.has(photo.source));
      sources.add(photo.source);
      const file = id + (i ? '-' + (i + 1) : '') + '.jpg';
      assert.equal(asset('photos/stays/' + file).readUInt16BE(), 0xffd8);
    }
  }
  for (const [id, station] of Object.entries(metro)) {
    assert.ok(ids.has(id) && station.station && station.metroM > 0);
    assert.equal(catalog.hotels.find(h => h.id === id).station, undefined);
  }
  assert.ok(photos.kzn8 && photos.kzn6);
  assert.notEqual(metro.led9.station, 'Фрунзенская');
});

test('порог 4,5 проверяется до округления, рядом с метро — не более 800 м', () => {
  const rows = [
    { ...hotel, id: 'a', score: 8.9, metroM: 801 },
    { ...hotel, id: 'b', score: 9, metroM: 800 },
    { ...hotel, id: 'c', score: 9.5, reviews: 0, station: null }
  ];
  const { variants } = stayOptions({ ...catalog, hotels: rows }, [], stay, null, now);
  for (const key of ['rating', 'metro']) {
    assert.deepEqual(selectStays(variants, [key], 'rating').map(x => x.hotel.id), ['b']);
  }
  assert.equal(variants[0].price, hotel.nightRub * 200);
  assert.equal(variants[0].quote, null);
  assert.equal(nights({ checkin: '2028-02-28', checkout: '2028-03-01' }), 2);
});

test('до выбора дат доступны средние цены за ночь, без тарифов и фиктивных ссылок', () => {
  const preview = { ...stay, checkin: '', checkout: '' };
  const row = (changes = {}, at = now) => stayOptions({ ...catalog, hotels: [hotel] }, [quote],
    { ...preview, ...changes }, hotel, at).variants[0];
  assert.equal(row().price, hotel.nightRub * 100);
  assert.equal(row().quote, null);
  assert.equal(row().distance, 0);
  assert.equal(propertyLink(hotel, preview), null);
  assert.equal(row({ ages: [5] }).price, null);
  assert.equal(row({ adults: 3 }).price, null);
  assert.equal(row({}, Date.parse('2027-02-01')).price, null);
});

test('не экстраполируем стоимость на семью, длинное размещение или устаревшие данные', () => {
  for (const changes of [{ adults: 3 }, { ages: [1, 6] }, { checkout: '2027-02-16' }]) {
    const { variants } = stayOptions(catalog, [], { ...stay, ...changes }, null, now);
    assert.ok(variants.length && variants.every(row => row.price === null));
  }
  assert.ok(stayOptions(catalog, [], stay, null, Date.parse('2027-02-01')).variants.every(row => row.price === null));
  assert.deepEqual(stayOptions(catalog, [], { ...stay, checkout: stay.checkin }, null, now).variants, []);
  assert.equal(propertyLink(hotel, { ...stay, adults: 9 }), null);
  for (const path of ['//example.org/hotel.html', '/x/../go.html', '/a/b.html?to=x', 'https://101hotels.com/a/b.html']) {
    assert.equal(propertyLink({ ...hotel, path }, stay), null);
  }
});

test('цена, скидка и остаток требуют подтверждения для тех же гостей, дат и тарифа', () => {
  const good = checkedQuote(quote, stay, now);
  assert.equal(good.total, 960000);
  assert.equal(good.previous, 1200000);
  assert.equal(good.roomsLeft, 2);
  assert.equal(checkedQuote({ ...quote, roomsLeft: 4 }, stay, now).roomsLeft, null);
  for (const change of [{ sameTerms: false }, { currency: 'EUR' }, { totalMinor: 940000 }, { rateId: 'other' }]) {
    assert.equal(checkedQuote({ ...quote, original: { ...original, ...change } }, stay, now).previous, null);
  }
  for (const change of [
    { currency: 'USD' }, { roomsLeft: 0 }, { roomsLeft: -1 }, { roomsLeft: '1' }, { available: false },
    { city: 'MOW' }, { checkout: '2027-01-18' }, { adults: 1 }, { ages: [3] }, { totalMinor: 0 },
    { room: '' }, { allFees: false }, { source: 'test' }, { expiresAt: '2026-12-26T14:00:00Z' },
    { observedAt: '2026-12-26T14:01:00Z' }, { observedAt: '2026-12-26T13:44:00Z' }
  ]) assert.equal(checkedQuote({ ...quote, ...change }, stay, now), null);
});

test('завтрак, отмена и ванная относятся к одному тарифу, без заимствования условий отеля', () => {
  const cancellation = { ...quote, rateId: 'flex', totalMinor: 1100000, breakfastIncluded: false,
    freeCancellationUntil: '2026-12-26T14:05:00Z' };
  const subset = { ...catalog, hotels: [hotel] };
  const { variants, refreshAt } = stayOptions(subset, [quote, cancellation], stay, null, now);
  assert.equal(refreshAt, Date.parse(cancellation.freeCancellationUntil));
  assert.equal(selectStays(variants, ['cancel'], 'price')[0].price, 1100000);
  assert.equal(selectStays(variants, ['breakfast'], 'price')[0].price, 960000);
  assert.deepEqual(selectStays(variants, ['breakfast', 'cancel'], 'price'), []);
  assert.deepEqual(selectStays(variants, ['bathroom'], 'price'), []);
  assert.equal(selectStays(variants, ['sauna'], 'price').length, 1);
  assert.ok(!checkedQuote(cancellation, stay, refreshAt).features.includes('cancel'));
  const sold = { ...quote, soldOut: true, available: false, observedAt: '2026-12-26T14:00:00Z' };
  assert.deepEqual(stayOptions(subset, [quote, sold], stay, null, now).variants, []);
  assert.equal(stayOptions(subset, [quote, sold], stay, null, now + 660000).variants[0].quote, null);
});

test('фильтр рядом возвращает только ближайший город и сортирует по расстоянию от пользователя', () => {
  assert.equal(nearestCity(catalog.hotels, { lat: 0, lon: 0 }), null);
  assert.equal(nearestCity(catalog.hotels, { lat: 96, lon: 0 }), null);
  assert.equal(nearestCity(catalog.hotels, hotel), 'KZN');
  assert.equal(distanceM(hotel, hotel), 0);
  assert.ok(Math.abs(distanceM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }) - 111195) < 1);
  const { variants } = stayOptions(catalog, [], stay, hotel, now);
  const sorted = selectStays(variants, [], 'distance');
  assert.equal(sorted[0].hotel.id, hotel.id);
  assert.ok(sorted.every(row => row.hotel.city === 'KZN' && row.distance <= 15000));
  assert.ok(selectStays(variants, ['near'], 'distance').every(row => row.distance <= 2000));
});
