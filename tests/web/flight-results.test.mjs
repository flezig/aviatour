import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrivalLabel, facts, fitsWeekend, previewOffers, shortRange, stayTime, visibleOffers, weekendDates } from '../../web/js/lib/flight-results.js';

const ticket = {
  id: 'one', city_code: 'KZN', origin_timezone: 'Europe/Moscow', destination_timezone: 'Europe/Moscow',
  departure_at: '2026-12-26T06:45:00+03:00', duration_to: 100,
  return_at: '2026-12-27T17:20:00+03:00', duration_back: 110,
  price_minor: 696600, transfers: 0, return_transfers: 0,
};

test('подборки сохраняют приоритет, минимальную цену и порядок, заполняют ряд разными городами', () => {
  const codes = ['KZN', 'LED', 'KGD', 'LED', 'UFA', 'KUF', 'AER', 'CEK', 'GOJ', 'SVO'];
  const all = codes.map((city_code, index) => ({ city_code, id: String(index), price_minor: 10 - index }));
  const shown = new Set(['KZN', 'LED', 'KGD', 'SVO']);
  const preview = previewOffers(all, shown);
  assert.deepEqual(preview.map(o => o.city_code), ['KZN', 'UFA', 'KUF', 'AER', 'CEK', 'SVO']);
  assert.deepEqual(all.map(o => o.city_code), codes);
  assert.deepEqual(previewOffers(all, new Set(codes)).map(o => o.id), ['0', '1', '2', '4', '5', '9']);
  assert.deepEqual(previewOffers(all.slice(0, 4), shown), all.slice(0, 4));
  assert.deepEqual(previewOffers([all[0], all[0], all[1]], shown), all.slice(0, 2));
  const dates = all.map(o => ({ ...o, city_code: 'KZN' }));
  assert.deepEqual(previewOffers(dates, shown).map(o => o.id), ['0', '1', '2', '3', '4', '9']);
  assert.deepEqual(previewOffers([], shown), []);
});

test('выходные привязаны к пятнице, включая границу месяца и года', () => {
  assert.deepEqual(weekendDates('2026-12-19', '2026-12'), ['2026-12-25', '2027-01-01']);
  assert.deepEqual(weekendDates('2026-12-25', '2027-01', '2027-01-01'), ['2026-12-25', '2027-01-01']);
  assert.deepEqual(weekendDates('2026-12-26', '2027-02'), ['2027-02-05', '2027-02-12']);
  assert.equal(shortRange('2027-12-31', '2028-01-02'), '31 дек – 2 янв');
  assert.equal(shortRange('2026-12-26', '2026-12-27'), '26–27 дек');
  assert.ok(fitsWeekend(facts(ticket), '2026-12-25'));
  assert.ok(!fitsWeekend(facts(ticket), '2027-01-01'));
  const holiday = { ...ticket, departure_at: '2027-12-31T18:00:00+03:00', return_at: '2028-01-02T18:00:00+03:00' };
  assert.ok(fitsWeekend(facts(holiday)));
});

test('в пятницу с 18, дома в ближайшее воскресенье или до 09:00 понедельника', () => {
  const fits = fields => fitsWeekend(facts({ ...ticket, ...fields }));
  assert.equal(fits({ departure_at: '2026-12-25T17:59:00+03:00' }), false);
  assert.equal(fits({ departure_at: '2026-12-25T18:00:00+03:00' }), true);
  assert.equal(fits({ return_at: '2026-12-28T07:09:00+03:00' }), true);
  assert.equal(fits({ return_at: '2026-12-28T07:10:00+03:00' }), false);
  assert.equal(fits({ departure_at: '2026-12-25T18:00:00+03:00', return_at: '2027-01-03T14:00:00+03:00' }), false);
  assert.equal(fits({ return_at: '2026-12-26T23:00:00+03:00' }), false);
  assert.equal(fits({ duration_back: 0 }), false);
  assert.equal(fits({ duration_back: null }), false);
});

test('время на месте включает минуты и ночи, прилёт указан в зоне отправления', () => {
  assert.equal(Math.round(facts(ticket).stay * 60), 32 * 60 + 55);
  assert.equal(stayTime(facts(ticket)), '≈ 32 ч 55 мин');
  assert.equal(stayTime({ stay: 637 + 50 / 60 }), '≈ 26 дн. 13 ч 50 мин');
  assert.equal(stayTime({ stay: 72 }), '≈ 3 дн.');
  assert.equal(stayTime({ stay: null }), 'Нет данных');
  assert.equal(arrivalLabel(ticket), 'вс, ≈ 19:10');
  const night = { ...ticket, destination_timezone: 'Asia/Yekaterinburg', return_at: '2026-12-27T23:30:00+05:00', duration_back: 165 };
  assert.equal(arrivalLabel(night), '28 дек, ≈ 00:15');
  assert.ok(fitsWeekend(facts(night)));
  assert.equal(facts({ ...ticket, duration_to: null }).stay, null);
  assert.equal(arrivalLabel({ ...ticket, duration_back: 0 }), 'Нет данных');
});

test('у одного направления сохраняются даты и разные вылеты в день, у общей выдачи один город', () => {
  const later = { ...ticket, id: 'two', departure_at: '2026-12-26T11:00:00+03:00' };
  const otherDate = { ...ticket, id: 'three', departure_at: '2026-12-25T21:00:00+03:00' };
  const list = [ticket, later, ticket, otherDate];
  assert.deepEqual(visibleOffers(list, true), [ticket, later, otherDate]);
  assert.deepEqual(visibleOffers([...list, { id: 'four', city_code: 'LED' }], false).map(o => o.id), ['one', 'four']);
});
