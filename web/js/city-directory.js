import { listed, recommendable, cityOnly } from './lib/catalog.js';
import './lib/measure.js';
import { $, esc } from './lib/ui.js';
import { originChoices, originPicker } from './lib/directory-origin.js';
import { storedOrigin } from './lib/origin.js';
import { labels, match } from './lib/preferences.js';

const form = $('citySearch'), query = form.elements.q, results = $('cityResults');
const areas = { all: 'Все', RU: 'Россия', EU: 'Европа', AS: 'Азия', AM: 'Америка', AF: 'Африка', OC: 'Океания', abroad: 'За рубежом' };
const picks = {
  best: 'Лучшие направления месяца', hidden: 'Недооценённые города', warm: 'Где сейчас тепло',
  cheap: 'Недорогой отдых', beach: 'К морю', mountains: 'Горы и природа',
  europe: 'Красивые европейские города', romance: 'Романтические выходные',
};
const featured = 'RU TR TH AE GE AM IT FR ES CN KZ UZ EG RS VN AZ'.split(' ');
const months = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ');
const amount = n => Math.round(n).toLocaleString('ru-RU');
const cityWord = new Intl.PluralRules('ru');
const count = n => amount(n) + ' ' + ({ one: 'город', few: 'города' }[cityWord.select(n)] || 'городов');
const normalize = v => v.toLowerCase().replaceAll('ё', 'е').replace(/[-\s]+/g, ' ').trim();
const options = items => Object.entries(items).map(([v, title]) => `<option value="${esc(v)}">${esc(title)}</option>`).join('');
const select = (key, name, items) => `<label>${name}<select name="${key}">${options(items)}</select></label>`;
const check = (key, title) => `<label class="filter-choice"><input type="checkbox" name="${key}" value="1"><span>${title}</span></label>`;
let setDeparture, defaultOrigin, data, origins, params, period, origin, interests, prices, message, rows, shown, observer;
let loadId = 0, flightId = 0;
const airports = new Map();
const get = async url => {
  const response = await fetch(url);
  if (!response.ok) throw Error(response.status);
  return response.json();
};

function controls() {
  const countries = Object.entries(data.countries).filter(([,c]) => c.name).sort((a,b) => a[1].name.localeCompare(b[1].name, 'ru'));
  const periods = Object.fromEntries(data.months.map(m => [m, months[+m.slice(5)-1] + ' ' + m.slice(0,4)]));
  form.querySelector('.directory-regions').remove();
  form.querySelector('.directory-guide').remove();
  form.querySelector('.directory-controls').insertAdjacentHTML('beforeend',
    select('month', 'Месяц поездки', periods) +
    select('country', 'Страна назначения', { '': 'Все страны', ...Object.fromEntries(countries.map(([cc,c]) => [cc,c.name])) }) +
    '<button type="button" id="filters" aria-expanded="false" aria-controls="extra">Фильтры</button>');
  form.insertAdjacentHTML('beforeend', `<div id="extra" hidden>
    ${select('budget','Билеты туда и обратно',{'':'Любая цена',10000:'До 10 000 ₽',20000:'До 20 000 ₽',40000:'До 40 000 ₽',80000:'До 80 000 ₽'})}
    ${select('temp','Средняя температура',{'':'Любая',cold:'Ниже +10 °C',mild:'От +10 до +19 °C',warm:'От +20 до +27 °C',hot:'От +28 °C'})}
    ${check('free','Без визы для граждан РФ') + check('direct','Прямые рейсы') + check('guide','С путеводителем')}
    <fieldset><legend>Интересы <small>Можно выбрать несколько</small></legend>${Object.entries(labels).map(([id,title]) => check('tag_' + id, title.replace(/^([^ ]+) /, '<b aria-hidden="true">$1</b> '))).join('')}</fieldset>
    <small>Безвизовые направления по <a href="${data.mfa}">справке МИД</a> от 13.11.2026. Уточните условия въезда перед поездкой.</small>
    </div><div id="areas" class="dest-buttons"></div><div id="ideas" class="dest-buttons"></div>
    <div class="dest-order">${select('sort','Сортировка',{'':'Рекомендуем',score:'По рейтингу',nature:'По оценке природы',pop:'По популярности',cost:'Сначала недорогой отдых',fare:'Сначала дешёвые билеты',fit:'По моим интересам'})}
    <a href="/city/" data-nav id="reset">Сбросить всё</a></div><p id="fareNote" role="status"></p>`);
  $('filters').onclick = () => {
    $('extra').hidden = !$('extra').hidden;
    $('filters').setAttribute('aria-expanded', String(!$('extra').hidden));
  };
}
function url(changes) {
  const next = new URLSearchParams(params);
  for (const [k,v] of Object.entries(changes)) v ? next.set(k,v) : next.delete(k);
  return '/city/' + (next.size ? '?' + next : '');
}
function buttons(items, active, changes) {
  return Object.entries(items).map(([id,name]) => `<a data-nav href="${esc(url(changes(id)))}" ${active === id ? 'aria-current="true"' : ''}>${name}</a>`).join('');
}

function sync() {
  params = new URLSearchParams(location.search);
  const field = form.elements;
  period = data.months.includes(params.get('month')) ? params.get('month') : data.months[0];
  const airport = params.get('airport');
  origin = origins.find(o => o.code === params.get('origin') && (!airport || !o.all && o.iata === airport)) || defaultOrigin;
  for (const el of form.querySelectorAll('[name]')) {
    if (el === query && query.value === (params.get('q') || '')) continue;
    if (el.type === 'checkbox') el.checked = params.get(el.name) === '1';
    else el.value = params.get(el.name) || '';
  }
  field.month.value = period;
  setDeparture(origin);
  interests = Object.keys(labels).filter(id => field['tag_' + id].checked);
  const filters = [...$('extra').querySelectorAll('input:checked,select')].filter(el => el.value).length;
  $('filters').textContent = 'Фильтры' + (filters ? ' (' + filters + ')' : '');
  $('reset').hidden = !params.size;
  if (filters && $('extra').hidden && !form.dataset.ready) $('filters').click();
  form.dataset.ready = '1';
  const area = params.get('region') === 'ru' ? 'RU' : params.get('region') || 'all';
  $('areas').innerHTML = buttons(areas, area, id => ({ region:id === 'all' ? '' : id === 'RU' ? 'ru' : id, country:id === 'RU' ? 'RU' : '', all:'' }));
  $('ideas').innerHTML = buttons({...picks, warm:period === data.months[0] ? picks.warm : 'Где будет тепло'}, params.get('pick'), id => ({pick: params.get('pick') === id ? '' : id, all:''}));
}

function card(c) {
  if (c.local) return `<li><div class="destination-cover" data-city="${esc(c.code)}">
    <strong>${esc(c.name)}</strong><span>${esc(c.walk || 'Нет аэропорта в каталоге')}</span></div></li>`;
  const country = c.group;
  const title = country ? data.countries[c.cc].name : c.name;
  const href = country ? url({country:c.cc,all:''}) : c.main ? c.path + '?month=' + period : c.path;
  const links = [];
  let rating = '';
  if (!country && Number.isFinite(c.score)) {
    const value = c.score.toFixed(1).replace('.', ',');
    rating = `<span class="destination-score" data-score="${Math.floor(c.score * 2)}"><span class="sr-only">Рейтинг города </span>${value}<span class="sr-only"> из 10</span></span>`;
    const [year,month] = period.split('-');
    links.push(`<a href="/weekend/${c.code}?year=${year}&amp;month=${+month}">Как рассчитан рейтинг</a>`);
  }
  if (!country && c.score == null && Number.isFinite(c.outdoor)) {
    const value = c.outdoor.toFixed(1).replace('.', ',');
    const [year,month] = period.split('-');
    rating = `<span class="destination-score outdoor-score">Климат и природа ${value}<span class="sr-only"> из 10</span></span>`;
    links.push(`<a href="/weekend/${c.code}?year=${year}&amp;month=${+month}#outdoor">Как рассчитана оценка</a>`);
  }
  if (!country && c.fare && airports.get(c.code)) {
    const args = new URLSearchParams({from:origin.iata,to:airports.get(c.code),tc:c.code,month:period,weekend:'0'});
    if (origin.all) args.set('fc',origin.code);
    if (form.elements.direct.checked) args.set('direct','1');
    if (form.elements.budget.value) args.set('budget',form.elements.budget.value);
    links.push(`<a href="/?${esc(args.toString())}">Найти билеты</a>`);
  }
  if (!country && c.nature != null) {
    const [year,month] = period.split('-');
    const value = c.nature.toFixed(1).replace('.', ',');
    links.unshift(`<a href="/weekend/${c.code}?year=${year}&amp;month=${+month}#nature">Природа ${value}/10</a>`);
    if (c.score != null && c.coverage < 60) {
      links.push('Предварительная оценка города');
    }
  }
  const meta = country ? count(country.length) : [data.countries[c.cc].name, c.temp != null && Math.round(c.temp) + ' °C', c.guide && 'Путеводитель'].filter(Boolean).join(', ');
  const details = [
    c.rub && 'Около ' + amount(c.rub) + ' ₽ за 2 ночи',
    c.rangeUsd && c.rangeUsd[0] !== c.rangeUsd[1]
      ? c.rangeUsd.map(amount).join('–') + ' $ за 2 дня'
      : c.usd && 'Около ' + amount(c.usd) + ' $ за 2 дня',
    c.estimateSource === 'Hostelz' ? 'С ночёвкой в хостеле' : c.estimateSource,
    c.pop != null && params.get('sort') === 'pop' && 'Популярность ' + c.pop + '/10',
    c.fit && 'Вам подходит на ' + c.fit + '%',
    c.hits?.map(id => labels[id]).join(', '),
  ].filter(Boolean);
  return `<li><a class="destination-cover" ${country ? 'data-nav data-country' : 'data-city'}="${c.code}" href="${esc(href)}">
    ${c.photo ? `<img src="/photos/${c.photo}.jpg" loading="lazy" alt="">` : `<b aria-hidden="true">${c.code}</b>`}
    ${c.fare ? `<em>от ${amount(c.fare)} ₽</em>` : ''}
    ${rating}<strong>${esc(title)}</strong><span>${esc(meta)}</span></a>
    ${!country && (details.length || links.length) ? `<small>${[...details.map(esc), ...links].join('<br>')}</small>` : ''}</li>`;
}

const introductions = {
  RU: 'От музеев Петербурга и прогулок по Казани до морского побережья Сочи и гор Алтая.',
  TR: 'В Стамбул едут за архитектурой и прогулками по Босфору, в Анталью и Бодрум — к морю.',
  TH: 'Храмы и уличная еда Бангкока, пляжи Пхукета и горные тропы вокруг Чиангмая.',
  AE: 'В Дубае можно совместить пляж и шопинг, в Абу-Даби — музеи и прогулки по набережной.',
  GE: 'Старый Тбилиси, виноградники Кахетии и черноморские пляжи Батуми.',
  AM: 'Из Еревана удобно съездить к озеру Севан и древним монастырям в горах.',
  IT: 'Искусство Флоренции, каналы Венеции и античные улицы Рима.',
  FR: 'Музеи Парижа, гастрономические маршруты Лиона и прогулки вдоль Лазурного Берега.',
};
let openMap;
function countryInfo(cc, cities) {
  const country = data.countries[cc];
  const points = cities.filter(c => c.point).slice(0,30).map(c => c.point.join(','));
  const map = new URLSearchParams({pt:points.join('~'),l:'map',lang:'ru_RU'});
  if (points.length === 1) { map.set('ll',points[0]); map.set('z','9'); }
  const costs = cities.map(c => c.rub || c.usd).filter(Boolean);
  const best = Array.from({length:12}, (_,m) => cities.filter(c => c.best === m).length);
  const visa = cc === 'RU' ? 'Внутренняя поездка' :
    `${country.free ? 'Есть безвизовый въезд для граждан РФ. ' : ''}<a href="${data.mfa}">Условия въезда по данным МИД от 13.11.2026</a>`;
  return `<section class="dest-info"><div><a data-nav href="${esc(url({country:'',all:'',region:''}))}">← Все страны</a>
    <h2>${esc(country.name)}</h2><p>${introductions[cc] || areas[country.area] + '. ' + count(cities.length) + ' в каталоге. Среди них — ' + cities.slice(0,3).map(c=>esc(c.name)).join(', ') + '.'}</p>
    <p>${visa}</p><p>Валюта — ${esc(country.currency || 'нет данных')}. Лучший месяц для прогулок — ${months[best.indexOf(Math.max(...best))]}.</p>
    <p>${costs.length ? 'В среднем ' + amount(costs.reduce((a,b)=>a+b)/costs.length) + (cc==='RU'?' ₽ за 2 ночи':' $ за 2 дня') + ' на человека. В расчёте ' + count(costs.length) + '.' : 'Нет данных о средней стоимости отдыха.'}</p></div>
    ${points.length ? `<div class="dest-map">
      <button type="button" id="showMap">Показать на карте (${points.length})</button>
      <small>Откроются Яндекс Карты. Покажем до 30 городов страны.</small>
      <template><iframe title="Города на карте" referrerpolicy="no-referrer" credentialless allow="geolocation 'none'; camera 'none'; microphone 'none'" src="https://yandex.ru/map-widget/v1/?${esc(map.toString())}"></iframe></template>
    </div>` : ''}</section>`;
}

// Compare the two surveys relative to Moscow, the common observation.
function cityRows() {
  const moscow = data.cities.find(c => c.code === 'MOW')?.rub;
  const term = normalize(query.value);
  return data.cities.concat(data.towns || []).map(city => {
    const {percent,hits} = match(interests,city.tags);
    const rank = !term || city.terms.includes(term) ? 0 : city.terms.some(t=>t.startsWith(term)) ? 1 :
      city.terms.some(t=>t.includes(term)) ? 2 : 3;
    return {...city, photo:city.photo && city.code, fit:percent, hits, rank,
      cost:city.rub ? city.rub / (city.referenceRub || moscow) : city.usd ? city.usd / (city.referenceUsd || data.moscowUsd) : null,
      fare:prices.get(city.code), tourist:city.main || city.photo || city.tags.length || city.score != null};
  });
}

function accept(c, pick) {
  const field = form.elements;
  const country = data.countries[c.cc] || {};
  const region = params.get('region');
  if (!normalize(query.value) && (c.searchOnly || !recommendable(c.code))) return false;
  if (c.local && region && region !== 'all') return false;
  if (c.rank === 3 || (field.country.value && c.cc !== field.country.value)) return false;
  if (region && region !== 'all' && (region === 'abroad' ? c.cc === 'RU' : country.area !== region.toUpperCase())) return false;
  if (field.guide.checked && !c.guide || field.free.checked && !country.free) return false;
  if (field.direct.checked && !c.fare || field.budget.value && !(c.fare <= +field.budget.value)) return false;
  if (interests.length && !c.fit) return false;
  const temp = Math.round(c.temp);
  if (field.temp.value && (!Number.isFinite(temp) || field.temp.value !==
    (temp < 10 ? 'cold' : temp < 20 ? 'mild' : temp < 28 ? 'warm' : 'hot'))) return false;
  switch (pick) {
    case 'warm': return temp >= 20;
    case 'best': return c.climate >= 8;
    case 'hidden': return c.score >= 7 && c.pop != null && c.pop < 6;
    case 'cheap': return c.cost > 0 && c.cost < .65;
    case 'beach': case 'mountains': case 'romance': return c.tags.includes(pick);
    case 'europe': return country.area === 'EU' && 'PAR PRG BCN VIE ROM LIS BUD FLR MAD VCE TLL AMS BEG RIX WAW'.split(' ').includes(c.code);
    default: return true;
  }
}
function recommend(a,b) {
  return a.rank-b.rank || (b.score || 0)-(a.score || 0) || b.guide-a.guide || b.main-a.main ||
    Number(Boolean(b.photo))-Number(Boolean(a.photo)) || (b.pop || 0)-(a.pop || 0) || b.climate-a.climate;
}
function countries(cities) {
  const groups = new Map();
  for (const c of cities) {
    if (!data.countries[c.cc]?.name) continue;
    if (!groups.has(c.cc)) groups.set(c.cc,[]);
    groups.get(c.cc).push(c);
  }
  return Array.from(groups, ([cc,group]) => {
    const fares = group.map(c => c.fare).filter(Boolean);
    return {code:cc,cc, group, photo:group.find(c=>c.photo)?.photo, fare:fares.length && Math.min(...fares),
      order:featured.includes(cc) ? featured.indexOf(cc) : 100};
  }).sort((a,b) => a.order-b.order || Number(!!b.photo)-Number(!!a.photo) || b.group.length-a.group.length).concat(cities.filter(c => !data.countries[c.cc]?.name));
}
function append(n) {
  const next = rows.slice(shown,shown+n);
  results.querySelector('ul').insertAdjacentHTML('beforeend',next.map(card).join(''));
  shown += next.length;
  $('more').hidden = shown >= rows.length;
  if ($('more').hidden) observer?.disconnect();
}
function render(limit = 24) {
  observer?.disconnect();
  const field = form.elements, cc = field.country.value;
  if (openMap !== cc) openMap = null;
  const pick = Object.hasOwn(picks,params.get('pick')) ? params.get('pick') : '';
  const sort = field.sort.value || (pick === 'cheap' ? 'cost' : pick === 'best' ? 'climate' : '');
  const all = cityRows();
  const matches = all.filter(c => accept(c,pick));
  const direction = ['fare','cost'].includes(sort) ? 1 : -1;
  matches.sort((a,b) => {
    const key = sort === 'score' && a.score == null && b.score == null ? 'outdoor' : sort;
    if (!key || a[key] == null && b[key] == null) return recommend(a,b);
    if (a[key] == null) return 1;
    if (b[key] == null) return -1;
    return direction * (a[key] - b[key]) || recommend(a,b);
  });
  const browsing = !cc && !query.value && !pick && !sort && !interests.length && !field.guide.checked && params.get('region') !== 'ru';
  const tourist = matches.filter(c => c.tourist);
  const limited = !query.value && !params.has('all') && !field.sort.value && !field.direct.checked && !field.budget.value && tourist.length;
  rows = browsing ? countries(matches) : limited ? tourist : matches;
  const title = browsing ? 'Страны и территории' : (pick === 'warm' && period !== data.months[0] ? 'Где будет тепло' : picks[pick]) || (query.value ? 'Результаты поиска' : limited ? 'Популярные города' : 'Города');
  const info = cc ? countryInfo(cc,all.filter(c=>c.cc===cc && !c.searchOnly && recommendable(c.code)).sort(recommend)) : '';
  const more = !browsing && matches.length > rows.length ?
    `<a data-nav href="${esc(url({all:1}))}">${cc ? 'Все города страны' : 'Все подходящие города'} (${matches.length})</a>` : '';
  const notes = {
    best:'Комфорт для прогулок от 8 из 10 по климатическим нормам.',
    hidden:'Рейтинг от 7 из 10, популярность ниже 6 из 10.',
    cheap:'Расходы ниже 65% московского ориентира.',
    warm:'Средняя температура месяца от +20 °C по климатическим нормам.',
    europe:'Выбор редакции.',
  };
  $('fareNote').textContent = offers.length && !prices.size ? 'Подходящих билетов не найдено.' : message;
  results.innerHTML = `${info}<div class="directory-heading"><h2 id="resultsHeading" tabindex="-1">${title}</h2>
    <span data-count>${rows.length}</span>${more}</div>
    ${notes[pick] ? `<p>${notes[pick]}</p>` : ''}
    ${sort === 'fit' && !interests.length ? '<p>Выберите интересы в фильтрах, чтобы увидеть совпадения.</p>' : ''}
    ${!browsing ? `<details class="dest-help"><summary>Как сравниваем направления</summary>
    Цены ориентировочные, на человека без перелёта. По России берём 2 ночи, 4 обеда и 4 поездки на автобусе по данным Росстата за ${esc(data.observed)}.
    За рубежом — расходы за 2 дня с жильём по <a href="https://www.budgetyourtrip.com/">Budget Your Trip</a> или оценка среднего бюджета по <a href="https://opentravelguide.com/">Open Travel Guide</a>. Также используем оценки HikersBay, Hostelz (с хостелом) и Things to Do in Asmara. Для двух городов России берём недорогой номер по Яндекс Путешествиям и дневные расходы по Voykit. Данные за декабрь 2026 и январь 2027.
    Сравниваем доли от расходов в Москве в каждом источнике. Для Hostelz ориентир рассчитан по шести общим городам с HikersBay. Популярность учитывает сезонный турпоток и интерес к путеводителям.
    Общий балл требует актуальных цен, достаточного объёма данных и проверки предупреждений о поездках.
    Если данных мало, оценку помечаем как предварительную. Природу оцениваем отдельно в радиусе 40 км.
    Города без значения идут в конце. Температура — климатическая норма месяца.</details>` : ''}
    <ul class="directory-list destination-grid"></ul>
    <button type="button" id="more">Показать ещё</button>
    ${!rows.length ? '<div class="directory-empty">Нет подходящих городов. <a data-nav href="/city/">Сбросить фильтры</a></div>' : ''}`;
  if ($('showMap')) {
    const box = $('showMap').parentElement;
    $('showMap').onclick = () => {
      openMap = cc;
      box.replaceChildren(box.querySelector('template').content.cloneNode(true));
    };
    if (openMap === cc) $('showMap').click();
  }
  $('cityStatus').textContent = title + ', ' + rows.length;
  shown = 0;
  append(Math.max(24,limit));
  $('more').onclick = () => append(24);
  if (shown < rows.length && 'IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(e=>e.isIntersecting && e.target.isConnected)) append(24);
    },{rootMargin:'350px'});
    observer.observe($('more'));
  }
}

let currentMonth, flightKey, offers = [];
function fares() {
  airports.clear();
  prices = new Map();
  for (const o of offers) {
    if (o.source !== 'LIVE' || o.currency !== 'RUB' || !(o.price_minor > 0) || o.availability === 'unavailable' ||
        !(Date.parse(o.departure_at) > Date.now()) || o.expires_at && Date.parse(o.expires_at) <= Date.now()) continue;
    if (form.elements.direct.checked && (o.transfers !== 0 || o.return_transfers !== 0)) continue;
    const price = Math.ceil(o.price_minor / 100);
    if (!prices.has(o.city_code) || price < prices.get(o.city_code)) {
      prices.set(o.city_code,price);
      airports.set(o.city_code,o.destination_airport);
    }
  }
}
async function flights() {
  const id = ++flightId;
  const args = new URLSearchParams({from:origin.iata,month:period,weekend:'0'});
  if (origin.all) args.set('fc',origin.code);
  offers = [];
  message = 'Ищем билеты туда и обратно…';
  try {
    const response = await get('/api/v1/search/web?' + args);
    if (id !== flightId) return;
    offers = response.offers;
    fares();
    message = offers.length ? 'Показаны минимальные цены за перелёт туда и обратно на человека.' : 'Билеты на этот месяц не найдены.';
  } catch {
    if (id !== flightId) return;
    message = 'Цены на билеты сейчас недоступны.';
  }
  if (id === flightId && data.period === period) render(shown);
}
async function ratings(id) {
  try {
    const updates = await get('/api/v1/destinations/ratings?month=' + period);
    if (id !== loadId || !Object.keys(updates).length) return;
    for (const c of data.cities) if (updates[c.code]) Object.assign(c,updates[c.code]);
    render(shown);
  } catch { /* Недоступная проверка безопасности не даёт зарубежного балла. */ }
}
async function refresh(restore) {
  sync();
  if (currentMonth !== period) {
    flightId++;
    flightKey = null;
    const id = ++loadId;
    currentMonth = period;
    // A quick return to the already rendered month supersedes a pending request.
    results.removeAttribute('aria-busy');
    if (data.period !== period) {
      results.setAttribute('aria-busy','true');
      try {
        const loaded = await get('/api/v1/destinations?month=' + period);
        if (id !== loadId) return;
        data = visibleDirectory(loaded);
      } catch {
        if (id === loadId) {
          currentMonth = data.period;
          history.replaceState({},'',url({month:data.period}));
          sync();
          $('fareNote').textContent = 'Не удалось загрузить выбранный месяц. Оставили предыдущий.';
        }
        return;
      } finally { if (id === loadId) results.removeAttribute('aria-busy'); }
    }
    ratings(id);
  }
  if (data.period !== period) return;
  const key = (origin.all ? 'city-' + origin.code : 'airport-' + origin.iata) + period;
  if (flightKey !== key) {
    flightKey = key;
    flights();
  }
  fares();
  render(restore?.shown);
  if (restore) scrollTo(0,restore.y || 0);
}
function save() {
  history.replaceState({shown,y:scrollY},'',location.href);
}
function navigate(path, replace = false) {
  save();
  history[replace ? 'replaceState' : 'pushState']({},'',path);
  refresh();
}
function visibleDirectory(directory) {
  const cities = directory.cities.filter(c => listed(c.code));
  for (const c of cities) if (cityOnly(c.code)) directory.countries[c.cc].name = '';
  return { ...directory, cities };
}
async function init() {
  const requested = new URLSearchParams(location.search).get('month') || '';
  const [directory, defaults, airportsList] = await Promise.all([
    get('/api/v1/destinations?month=' + encodeURIComponent(requested)),
    get('/data/origins.json'),
    get('/api/v1/airports').catch(() => []),
  ]);
  data = visibleDirectory(directory);
  origins = defaults.cities;
  const preferred = storedOrigin();
  defaultOrigin = preferred || origins[0];
  const choices = originChoices(airportsList.filter(a => listed(a.iata) && listed(a.city_code)), origins, data.cities);
  origins = choices.length ? choices : origins.map(o=>({...o,keys:[o.name,o.code,o.iata].map(normalize),short:o.code}));
  controls();
  setDeparture = originPicker(form.querySelector('.directory-controls'), origins, o => {
    navigate(url({origin:o.code,airport:o.all ? '' : o.iata,page:''}));
  });
  history.scrollRestoration = 'manual';
  let editing = false;
  query.oninput = () => {
    navigate(url({q:query.value, country:'',all:'',page:''}),editing);
    editing = true;
  };
  query.onblur = () => { editing = false; };
  form.onsubmit = event => {
    event.preventDefault();
    results.querySelector('[data-city], [data-country]')?.focus();
  };
  form.onchange = ({target}) => {
    if (target === query || !target.name) return;
    const changes = {[target.name]:target.type === 'checkbox' ? target.checked ? 1 : '' : target.value, all:'',page:''};
    if (target.name === 'country') Object.assign(changes,{q:'',region:''});
    if (target.name === 'sort' && target.value === 'fit' && !interests.length) {
      let saved;
      try { saved = JSON.parse(localStorage.getItem('aviator.interests.v1')); } catch {}
      if (Array.isArray(saved)) for (const id of Object.keys(labels)) if (saved.includes(id)) changes['tag_' + id] = 1;
      if ($('extra').hidden) $('filters').click();
    }
    navigate(url(changes));
  };
  $('main').addEventListener('click',event => {
    const link = event.target.closest('a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
    save();
    if (!link.hasAttribute('data-nav')) return;
    event.preventDefault();
    const resetScroll = results.contains(link) || link.id === 'reset';
    navigate(link.href);
    if (resetScroll) scrollTo(0,0);
  });
  window.onpopstate = () => refresh(history.state || {});
  if (query.value !== query.defaultValue) {
    params = new URLSearchParams(location.search);
    history.replaceState({},'',url({q:query.value,country:''}));
  }
  await refresh(history.state);
}
init().catch(() => { $('cityStatus').textContent = 'Доступен базовый каталог.'; });
