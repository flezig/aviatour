import { cityOnly, recommendable } from './catalog.js';
import { esc } from './ui.js';

const term = text => text.toLowerCase().replaceAll('ё','е').replace(/[-\s]+/g,' ').trim();
const valid = code => /^[A-Z]{3}$/.test(code);

export function originChoices(airports, defaults, cities) {
  const aliases = new Map(cities.map(city => [city.code, city.terms]));
  const groups = new Map();
  for (const a of airports) {
    if (!a.timezone || !valid(a.city_code) || !valid(a.iata)) continue;
    if (!groups.has(a.city_code)) groups.set(a.city_code, []);
    groups.get(a.city_code).push(a);
  }
  const preferred = new Map(defaults.map((o,i)=>[o.code,{...o,index:i}]));
  const options = [];
  for (const [code,list] of groups) {
    const saved = preferred.get(code);
    const first = list.find(a => a.iata === saved?.iata) || list[0];
    const name = first.city;
    const specific = new Set(list.flatMap(a=>[term(a.iata),term(a.name || '')]));
    const names = (aliases.get(code) || []).filter(key=>!specific.has(key));
    const country = cityOnly(code) ? '' : first.country;
    const city = [name,country || '',code,first.country_code || '',...names].map(term);
    const all = list.length > 1;
    const common = {code,name,country,priority:saved?.index ?? defaults.length};
    options.push({...common,all,iata:first.iata,keys:city,short:all ? code : first.iata,
      detail:all ? 'Все аэропорты' : first.name});
    if (all) for (const a of list) {
      options.push({...common,all:false,individual:true,iata:a.iata,short:a.iata,detail:a.name,
        keys:[term(a.iata),term(a.name || ''),term(name)]});
    }
  }
  return options.sort((a,b)=>a.priority-b.priority || a.name.localeCompare(b.name,'ru') || b.all-a.all);
}

function matches(options, value) {
  const q = term(value);
  const buckets = [[],[],[],[]];
  for (const o of options) {
    if (!q && (o.individual || !recommendable(o.code))) continue;
    const rank = !q || term(o.short) === q ? 0 : o.keys.includes(q) ? 1 :
      o.keys.some(k=>k.startsWith(q)) ? 2 : o.keys.some(k=>k.includes(q)) ? 3 : -1;
    if (rank !== -1) buckets[rank].push(o);
  }
  return buckets.flat().slice(0,60);
}

export function originPicker(container, options, choose) {
  container.insertAdjacentHTML('afterbegin', `<div class="departure-field">
    <label class="directory-search">Откуда вылетаете
      <svg class="icon" aria-hidden="true"><use href="/icons.svg#search"></use></svg>
      <input type="search" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="departure-options"
        maxlength="100" placeholder="Город, страна или код" autocomplete="off" spellcheck="false">
    </label>
    <div id="departure-options" role="listbox" aria-label="Города и аэропорты вылета" hidden></div>
  </div>`);
  const field = container.querySelector('.departure-field');
  const input = field.querySelector('input'), menu = field.querySelector('[role=listbox]');
  let current, items, active;
  function close() {
    menu.hidden = true;
    input.value = current.all || current.code === current.iata ? current.name : current.name + ', ' + current.iata;
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
  }
  function highlight(index) {
    if (!items.length) return;
    menu.children[active]?.setAttribute('aria-selected','false');
    active = (index + items.length) % items.length;
    const item = menu.children[active];
    item.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',item.id);
    menu.scrollTop = Math.max(0,item.offsetTop - (menu.clientHeight - item.offsetHeight)/2);
  }
  function show(value) {
    items = matches(options,value);
    active = -1;
    input.removeAttribute('aria-activedescendant');
    menu.innerHTML = items.map((o,i)=>`<div role="option" id="departure-${i}" data-index="${i}">
      <span>${esc(o.name)}<small>${[o.detail !== o.name && o.detail,o.country].filter(Boolean).map(esc).join(', ')}</small></span>
      <b>${esc(o.short || o.iata)}</b></div>`).join('') || '<p>Ничего не найдено. Уточните город или код аэропорта.</p>';
    menu.hidden = false;
    input.setAttribute('aria-expanded','true');
    menu.scrollTop = 0;
    if (value) highlight(0);
  }
  function commit(item) {
    if (!item) return;
    current = item;
    close();
    choose(item);
    input.blur();
  }
  input.onfocus = () => { input.select(); show(''); };
  input.onpointerdown = () => {
    if (document.activeElement !== input) requestAnimationFrame(() => input.select());
  };
  input.onclick = () => { if (menu.hidden) { input.select(); show(''); } };
  input.oninput = () => show(input.value);
  input.onblur = close;
  input.onkeydown = event => {
    if (event.isComposing || !['Escape','Enter','ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Escape') return close();
    if (event.key === 'Enter') {
      if (!menu.hidden) commit(items[active]);
      return;
    }
    if (menu.hidden) show('');
    highlight(active < 0 ? (event.key === 'ArrowDown' ? 0 : items.length-1) : active + (event.key === 'ArrowDown' ? 1 : -1));
  };
  menu.onmousedown = e=>e.preventDefault();
  menu.onclick = event => {
    const option = event.target.closest('[role=option]');
    if (option) commit(items[option.dataset.index]);
  };
  return value => { current = value; close(); };
}
