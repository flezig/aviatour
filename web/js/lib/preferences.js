export const labels = {
  beach: '🏖 Пляжный отдых', history: '🏛 Архитектура и история', food: '🍷 Гастрономия',
  mountains: '🏔 Природа и горы', night: '🎉 Ночная жизнь', romance: '❤️ Романтические поездки',
  family: '👨‍👩‍👧 Отдых с детьми', shopping: '🛍 Шопинг', walk: '🚶 Пешие прогулки', budget: '💰 Максимальная экономия',
};
const key = 'aviator.interests.v1';
let saved;
try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* session only */ }
if (!Array.isArray(saved)) saved = null;

export function match(selected, tags) {
  const hits = selected.filter(id => tags.includes(id));
  return { percent: selected.length ? Math.round(100 * hits.length / selected.length) : null, hits };
}

export function initInterests(root) {
  for (const box of root.querySelectorAll('[data-interests]')) {
    const tags = box.dataset.interests.split(' ').filter(Boolean);
    if (!tags.length) continue;
    box.className = 'rating-interests';
    box.innerHTML = '<output aria-live="polite"></output><details' + (saved ? '' : ' open') +
      '><summary>Что вам интересно?</summary><div>' + Object.entries(labels).map(([id, label]) =>
      `<label><input type="checkbox" value="${id}" ${saved?.includes(id) ? 'checked' : ''}>${label}</label>`).join('') +
      '</div><p>Доля выбранных интересов в подборке города. Выбор хранится в этом браузере.</p>' +
      '<button type="button" class="btn-inline">Готово</button></details>';
    function update() {
      const { percent, hits } = match(saved || [], tags);
      box.querySelector('output').textContent = percent == null ? '' :
        `Вам подходит на ${percent}%. ` + (hits.length ? 'Совпали ' + hits.map(id => labels[id]).join(', ') : 'Пока нет подтверждённых совпадений.');
    }
    function save() {
      saved = Array.from(box.querySelectorAll('input:checked'), input => input.value);
      try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* session only */ }
      update();
    }
    box.onchange = save;
    box.querySelector('button').onclick = () => { save(); box.querySelector('details').open = false; };
    update();
  }
}
