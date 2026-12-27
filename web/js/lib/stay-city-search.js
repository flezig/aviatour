// Сначала сохраняем обычный поиск по коду и названию. Расширяем запрос только при отсутствии совпадения.
const aliases = {
  LED: ['saintpetersburg', 'stpetersburg', 'питер', 'спб', 'spb'],
  MOW: ['moscow', 'мск', 'msk'], DXB: ['dubai'], IST: ['istanbul'],
  SVX: ['yekaterinburg', 'екб', 'ekb'], EVN: ['yerevan'],
  MRV: ['минводы'], OVB: ['нск'], AER: ['адлер']
};
const lower = text => text.toLowerCase().replaceAll('ё', 'е').trim();
const joinWords = text => text.replaceAll('i\u0307', 'i').replace(/[\s'’.-]+/g, '');
const alphabet = 'абвгдежзийклмнопрстуфхцчшщъыьэюя';
const latin = 'a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch  y  e yu ya'.split(' ');
const translit = name => name.replace(/[а-я]/g, c => latin[alphabet.indexOf(c)]);
const en = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const ru = 'йцукенгшщзхъфывапролджэячсмитьбю';

function swapLayout(text) {
  return [...text].map(c => en.includes(c) ? ru[en.indexOf(c)] : ru.includes(c) ? en[ru.indexOf(c)] : c).join('');
}

// Только одно изменение в длинном слове. Пинск и Минск должны остаться разными городами.
function near(a, b) {
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

export function matchStayCities(cities, raw) {
  const text = lower(raw);
  if (!text) return cities;
  if (text.length > 64) return [];
  const query = joinWords(text);
  const direct = cities.filter(c => lower(c.name).includes(text) || lower(c.code).includes(text));
  if (direct.length) {
    if (text.length < 3 || direct.some(c => lower(c.name) === text || lower(c.code) === text)) return direct;
    // «нск» целиком означает Новосибирск, хотя встречается и в конце слова «Минск».
    const alias = cities.find(c => aliases[c.code]?.includes(query));
    return alias ? [alias] : direct;
  }
  if (query.length < 2) return [];
  const terms = [query];
  if (text.length >= 3) terms.push(joinWords(swapLayout(text)));
  const matches = [], corrections = [];
  for (const city of cities) {
    const name = joinWords(lower(city.name));
    const forms = [name, translit(name), lower(city.code), ...(aliases[city.code] ?? [])];
    if (terms.some(q => forms.some(word => word === q || (q.length >= 4 && word.startsWith(q))))) {
      matches.push(city);
    } else if (terms.some(q => forms.some(word => near(q, word)))) {
      corrections.push(city);
    }
  }
  return matches.length ? matches : corrections;
}
