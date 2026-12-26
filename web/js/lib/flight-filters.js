// Время вылета — местное в аэропорту отправления. На месте — от прилёта
// до обратного вылета, а не от первого вылета и не по числу ночей.
export const DEPARTURES = {
  morning: 'Утро, 06–12', day: 'День, 12–18', evening: 'Вечер, 18–00', night: 'Ночь, 00–06',
};
export const STAYS = [12, 24, 48, 72];
const periods = ['night', 'morning', 'day', 'evening'];
const airlineCode = /^[A-Z0-9]{2,3}$/;

export function readFlightOptions(params = new URLSearchParams()) {
  const slot = params.get('takeoff'), hours = Number(params.get('minStay')), code = params.get('airline');
  return {
    outboundTime: Object.hasOwn(DEPARTURES, slot) ? slot : params.getAll('filter').includes('comfy') ? 'comfy' : '',
    minStay: STAYS.includes(hours) ? hours : 0,
    airline: code && airlineCode.test(code) ? code : '',
  };
}

export function setFlightOptions(params, { outboundTime, minStay, airline }) {
  if (outboundTime === 'comfy') params.append('filter', 'comfy');
  else if (outboundTime) params.set('takeoff', outboundTime);
  if (minStay) params.set('minStay', minStay);
  if (airline) params.set('airline', airline);
}

export function fitsFlightOptions(offer, { out, back, stay }, { outboundTime, minStay, airline }) {
  if (airline && offer.airline !== airline) return false;
  if (minStay && !(stay >= minStay)) return false;
  if (outboundTime === 'comfy') return out.hour >= 6 && out.hour < 23 && back.hour >= 6 && back.hour < 23;
  return !outboundTime || periods[Math.floor(out.hour / 6)] === outboundTime;
}

export function carrierChoices(offers, selected, label) {
  const codes = new Map();
  for (const offer of offers) {
    if (offer.airline && airlineCode.test(offer.airline)) codes.set(offer.airline, label(offer));
  }
  // Если цена или дата изменились, выбранный перевозчик должен остаться доступен для сброса.
  if (selected && !codes.has(selected)) codes.set(selected, selected);
  return [...codes].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
}
