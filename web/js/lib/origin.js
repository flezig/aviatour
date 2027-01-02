import { listed } from './catalog.js';
// Сохраняем только явный выбор человека. Старые подсказки по IP не являются выбором.
const KEY = 'aviator.origin';
const code = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value) && listed(value);

export function validOrigin(value) {
  return Boolean(value && code(value.code) && code(value.iata) && typeof value.all === 'boolean' && typeof value.name === 'string' && value.name
    && (value.from == null || typeof value.from === 'string'));
}
export function storedOrigin() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return value?.manual === true && validOrigin(value) ? value : null;
  } catch { return null; }
}

export function saveOrigin(origin, manual) {
  if (!manual || !validOrigin(origin)) return;
  const { code: city, iata, all, name, from } = origin;
  try { localStorage.setItem(KEY, JSON.stringify({ code: city, iata, all, name, from: from ?? null, manual: true, at: Date.now() })); } catch { /* частный режим */ }
}
