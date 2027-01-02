// Слабый приоритет спроса. Источники и ограничения — docs/discovery.md.
const demand = new Set(['MOW', 'LED', 'AER', 'IST', 'AYT', 'DXB', 'EVN', 'TAS']);
const themes = [
  'AER AYT AAQ HKT DPS HRG UTP DXB MLE CRIMEA BJV DLM',
  'MOW LED KZN KGD GOJ MSQ IST TBS EVN TAS ROM AMS PRG PKV',
  'AER TBS EVN MRV GRV MCX',
  'KZN TBS EVN IST TAS BKK UFA',
].map(group => new Set(group.split(' ')));

export function affinity(favorites, recent) {
  const interest = new Map();
  function add(city, strength) {
    for (const group of themes) if (group.has(city)) {
      for (const other of group) if (other !== city) {
        interest.set(other, Math.min(1.5, (interest.get(other) || 0) + strength));
      }
    }
  }
  for (const city of new Set(favorites)) add(city, .65);
  [...new Set(recent)].forEach((city, i) => add(city, .32 / (i + 1)));
  return code => 1 + (demand.has(code) ? .4 : 0) + (interest.get(code) || 0);
}

// Веса задают вероятность выбора без повторной выборки. Первые три города
// уступают место другим до следующей загрузки документа.
export function rotate(items, code, weight, previous, random = Math.random) {
  const seen = new Set(previous);
  return items.map((item, i) => {
    const city = code(item);
    const priority = weight(city) / (1 + i / 6);
    return { item, group: city === previous[0] ? 2 : Number(seen.has(city)),
      key: -Math.log(1 - random()) / priority };
  }).sort((a, b) => a.group - b.group || a.key - b.key).map(row => row.item);
}

export function discovery(favorites, recent, storage) {
  const weight = affinity(favorites, recent);
  const memory = new Map();
  return (key, items, code, immediate = false) => {
    if (items.length < 2) return items;
    const name = 'aviator.rotation.' + key;
    if (!memory.has(name)) {
      let last;
      try { last = JSON.parse(storage()?.getItem(name)); } catch { /* Хранилище отключено. */ }
      memory.set(name, { last: Array.isArray(last) ? last : [], random: [] });
    }
    const { last, random } = memory.get(name);
    let i = 0;
    const ordered = immediate || last.length
      ? rotate(items, code, weight, last, () => {
          if (i === random.length) random.push(Math.random());
          return random[i++];
        })
      : items;
    try { storage()?.setItem(name, JSON.stringify(ordered.slice(0, 3).map(code))); } catch { /* Частный режим. */ }
    return ordered;
  };
}
