import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carrierChoices, fitsFlightOptions, readFlightOptions, setFlightOptions } from '../../web/js/lib/flight-filters.js';
import { facts } from '../../web/js/lib/flight-results.js';

const ticket = {
  origin_timezone: 'Europe/Moscow', destination_timezone: 'Asia/Yekaterinburg', airline: 'DP',
  departure_at: '2030-01-03T03:00:00Z', duration_to: 120, return_at: '2030-01-04T05:00:00Z',
};
const matches = (offer, options) => fitsFlightOptions(offer, facts(offer), options);

test('Для времени вылета берём часы аэропорта, включая начало интервала', () => {
  for (const [time, slot] of [['00:00', 'night'], ['05:59', 'night'], ['06:00', 'morning'],
    ['11:59', 'morning'], ['12:00', 'day'], ['17:59', 'day'], ['18:00', 'evening'], ['23:59', 'evening']]) {
    const offer = { ...ticket, departure_at: '2030-01-03T' + time + ':00+03:00' };
    const allowed = ['morning', 'day', 'evening', 'night'].filter(outboundTime => matches(offer, { outboundTime }));
    assert.deepEqual(allowed, [slot], time);
  }
  const late = { ...ticket, return_at: '2030-01-04T18:00:00Z' };
  assert.ok(matches(late, { outboundTime: 'morning' }));
  assert.equal(matches(late, { outboundTime: 'comfy' }), false);
  assert.ok(matches(ticket, { outboundTime: 'comfy' }));
});

test('Время на месте исключает перелёт и учитывает точную границу и неизвестную длительность', () => {
  assert.ok(matches(ticket, { minStay: 24, airline: 'DP', outboundTime: 'morning' }));
  assert.equal(matches(ticket, { airline: 'SU' }), false);
  for (const duration_to of [121, 0, null]) {
    assert.equal(matches({ ...ticket, duration_to }, { minStay: 24 }), false);
    assert.ok(matches({ ...ticket, duration_to }, {}));
  }
});

test('Новые параметры и прежние ссылки сохраняют условия, ошибки игнорируются', () => {
  for (const query of ['takeoff=evening&minStay=48&airline=S7', 'filter=comfy', 'takeoff=night&airline=U6']) {
    const params = new URLSearchParams('filter=near');
    setFlightOptions(params, readFlightOptions(new URLSearchParams(query)));
    assert.equal(String(params), 'filter=near&' + query);
  }
  assert.deepEqual(readFlightOptions(new URLSearchParams('takeoff=constructor&airline=%3Ca%3E&minStay=25')), readFlightOptions());
  assert.equal(readFlightOptions(new URLSearchParams('takeoff=day&filter=comfy')).outboundTime, 'day');
});

test('Перевозчики в списке уникальны, выбранного можно сбросить и после смены маршрута', () => {
  const label = o => o.airline === 'DP' ? 'Победа' : 'Аэрофлот';
  assert.deepEqual(carrierChoices([ticket, ticket, {}, { airline: 'SU' }], 'S7', label),
    [['SU', 'Аэрофлот'], ['DP', 'Победа'], ['S7', 'S7']]);
});
