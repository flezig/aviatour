import { initInterests } from './preferences.js';
import { esc, icon } from './ui.js';

const badgeSelector = 'a.city-rating[data-rating-city][data-rating-month]';
const cityCode = /^[A-ZА-ЯЁ0-9]{3}$/u;
const airportCode = /^[A-Z]{3}$/;
const scoreFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const months = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ');

// Without JavaScript each badge links directly to the server-rendered breakdown.
export function cityRating(code, { month, year }, from, name, all, { onPhoto = false } = {}) {
  if (!cityCode.test(code) || !Number.isInteger(month) || month < 1 || month > 12) return '';
  const query = new URLSearchParams({ month });
  if (Number.isInteger(year)) query.set('year', year);
  if (airportCode.test(from)) {
    query.set('from', from);
    if (airportCode.test(all)) query.set('fc', all);
  }
  const label = onPhoto ? '' : '<span class="city-rating-label">Рейтинг города</span>';
  return `<a hidden class="city-rating${onPhoto ? ' city-rating--photo' : ''}" data-rating-city="${esc(code)}" data-rating-month="${month}"
    ${query.has('year') ? `data-rating-year="${year}"` : ''} data-rating-name="${esc(name)}"
    href="/season/${encodeURIComponent(code)}?${esc(query)}#city-rating">${label}<span class="city-rating-value"></span></a>`;
}

const requests = new Map();
function read(url) {
  if (!requests.has(url)) {
    const request = fetch(url).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).catch(error => {
      requests.delete(url);
      throw error;
    });
    requests.set(url, request);
  }
  return requests.get(url);
}
export function reportFor(badge) {
  const { ratingCity, ratingMonth, ratingYear } = badge.dataset;
  const query = new URLSearchParams({ month: ratingMonth });
  if (ratingYear) query.set('year', ratingYear);
  return read('/api/v1/city-rating/' + encodeURIComponent(ratingCity) + '?' + query);
}
const hasScore = report => report.available === 4 && Number.isFinite(report.score);
const total = report => Number.isFinite(report.weekend?.score) ? scoreFormat.format(report.weekend.score) : null;
const scoreValue = report => total(report) ? total(report) + '<small>/10</small>' : !report.weekend && hasScore(report)
  ? `${scoreFormat.format(report.score)}<small>/10</small>` : `${esc(report.available)} из 4`;

function setValue(badge, report) {
  badge.hidden = report.weekend ? !total(report) : !hasScore(report);
  if (badge.hidden) return;
  badge.dataset.score = Math.floor((report.weekend?.score ?? report.score) * 2);
  badge.querySelector('.city-rating-value').innerHTML = scoreValue(report);
  badge.setAttribute('aria-label', 'Рейтинг города ' + badge.dataset.ratingName + ', ' + (total(report) || scoreFormat.format(report.score)) + ' из 10');
}

async function enhance(badge) {
  if ('showPopover' in HTMLElement.prototype) {
    badge.setAttribute('role', 'button');
    badge.setAttribute('aria-expanded', String(active === badge));
  }
  if (!badge.hidden) return;

  const { ratingCity, ratingMonth, ratingYear } = badge.dataset;
  try {
    const index = await read('/api/v1/city-rating-index?badges=true' + (ratingYear ? '&year=' + encodeURIComponent(ratingYear) : ''));
    const count = index[ratingCity]?.[Number(ratingMonth) - 1];
    if (!/^[0-4]$/.test(count)) throw new Error();
    if (!badge.isConnected) return;
    if (Number(count) >= 2) {
      // A complete set can still have its score withheld by the travel advisory.
      const report = await reportFor(badge);
      if (badge.isConnected) setValue(badge, report);
    }
  } catch {
    badge.hidden = true;
  }
}

function sources(items) {
  const links = items.filter(item => /^https?:\/\//i.test(item.url) || /^\/(?!\/)/.test(item.url));
  if (!links.length) return '';
  return '<ul>' + links.map(item => `<li><a href="${esc(item.url)}">${esc(item.label)}</a>${item.note ? ' — ' + esc(item.note) : ''}</li>`).join('') + '</ul>';
}

function verdict(report) {
  return report.weekend?.note || report.notice || report.verdict || (hasScore(report)
    ? 'Все четыре показателя вошли в оценку.' : 'Для общей оценки нужны все четыре показателя.');
}
function summary(report) {
  const icons = { activities: 'ticket', cost: 'wallet', climate: 'sun', mobility: 'pin' };
  const rows = (report.weekend || report).components.map(item => {
    const known = Number.isFinite(item.score);
    const scale = known
      ? `<svg class="rating-scale" aria-hidden="true"><rect width="${Math.round(item.score * 10)}%" height="100%"/></svg>`
      : '<span class="rating-scale is-missing" aria-hidden="true"></span>';
    return `<tr><th scope="row">${icon(icons[item.key] || "pin")}${esc(item.label)} (${item.weight}%)</th><td>${known ? scoreFormat.format(item.score) : '—'}</td>
      <td>${scale}${esc(item.fact || item.budget_label || item.gap || item.missing[0] || item.detail)}</td></tr>`;
  }).join('');
  const scores = report.weekend?.months || [];
  const best = scores.indexOf(Math.max(...scores));
  return `<div class="rating-lead"><strong${total(report) ? ` data-score="${Math.floor(report.weekend.score * 2)}"` : ''}>${scoreValue(report)}</strong><p>${esc(verdict(report))}</p></div>
    ${best >= 0 ? `<p class="caption">Лучший месяц ${report.weekend.weatherMode === 'beach' ? 'для пляжа' : 'для прогулок'} — ${months[best]}, ${scoreFormat.format(scores[best])}/10</p>` : ''}
    ${report.weekend ? `<div data-interests="${esc(report.weekend.themes?.join(' '))}"></div>` : ''}
    ${report.weekend ? `<a class="btn-inline" href="${esc(report.weekend.url)}">Настроить и проверить безопасность</a>` : ''}
    <div class="city-rating-criteria"><table><thead class="sr-only"><tr><th scope="col">Показатель</th><th scope="col">Балл из 10</th>
    <th scope="col">Основание</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function evidence(report, pageUrl) {
  const comparisonUrl = new URL(pageUrl);
  comparisonUrl.hash = 'rating-comparison';
  const formula = hasScore(report) ? report.components.map(item => scoreFormat.format(item.score) + ' × ' + item.weight + '%').join(' + ')
    + '. После округления до десятых — ' + scoreFormat.format(report.score) + '.' : '';
  return `<div class="rating-document" tabindex="0" aria-label="Расчёт и список источников">${report.weekend?.explanation ? `<p>${esc(report.weekend.explanation)}</p>` : ''}
    ${(report.weekend?.recognition?.items || []).map(item =>
      `<p><a href="${esc(item.url)}">${esc(item.name)} — ${esc(item.label)}</a></p>`).join('')}
    ${report.weekend?.visitors ? `<p>Расчёт по оценкам посетителей за ${esc(report.weekend.visitors.year)} год.
      <a href="${esc(report.weekend.visitors.url)}">${esc(report.weekend.visitors.source)}</a>,
      <a href="${esc(report.weekend.visitors.license)}">${esc(report.weekend.visitors.licenseLabel || 'CC BY 4.0')}</a>.
      <a href="${esc(report.weekend.url)}">Оценки по местам</a></p>` : ''}
    ${report.weekend?.price_url ? `<p><a href="${esc(report.weekend.price_url)}">Расходы по данным ${esc(report.weekend.price_source || "Budget Your Trip")}</a></p>` : ''}
    ${report.weekend?.price_sources?.length ? sources(report.weekend.price_sources) + '<a href="/credits.html#trip-prices">Как рассчитан пример бюджета</a>' : ''}
    <h3>Исходные данные по четырём показателям</h3>
    <p>${hasScore(report) ? 'Прежний расчёт без безопасности. ' + formula : esc(verdict(report))}</p>`
    + report.components.map(item => `<section><h3>${esc(item.label)} (${esc(item.weight)}%)</h3><p>${esc(item.detail)}</p>
      ${item.missing.length ? `<p><b>Чего не хватает.</b> ${esc(item.missing.join(' '))}</p>` : ''}
      ${item.trip_detail ? `<p><b>Цены на конкретные выходные.</b> ${esc(item.trip_detail)}</p>` : ''}
      ${item.comparison ? `<p><a href="${esc(comparisonUrl.href)}">Сравнить расходы в ${item.comparison.length} городах</a></p>` : ''}
      ${sources(item.sources)}</section>`).join('') + '</div>';
}

const panel = document.createElement('section');
panel.id = 'city-rating-popover';
panel.className = 'city-rating-popover';
panel.setAttribute('aria-labelledby', 'city-rating-heading');
const sheet = document.createElement('dialog');
sheet.className = 'rating-sheet';
sheet.setAttribute('aria-labelledby', 'city-rating-heading');
const narrow = matchMedia('(max-width: 820px)');
const closeButton = '<button type="button" class="rating-close" aria-label="Закрыть рейтинг">' + icon('close') + '</button>';
let active, pinned, timer, report, view, surface, restoring = false;

function contains(target) {
  return target instanceof Node && (active?.contains(target) || panel.contains(target));
}
function dismiss(refocus = false) {
  clearTimeout(timer);
  if (!active) return;
  const trigger = active;
  active = null;
  pinned = false;
  if (surface === 'popover') panel.hidePopover();
  if (sheet.open) sheet.close();
  panel.remove();
  sheet.remove();
  trigger.setAttribute('aria-expanded', 'false');
  trigger.removeAttribute('aria-controls');
  if (refocus && trigger.isConnected) {
    restoring = true;
    trigger.focus({ preventScroll: true });
    restoring = false;
  }
}
function position() {
  if (!active || surface !== 'popover') return;
  const box = active.getBoundingClientRect();
  const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
  if (!box.width || box.bottom <= 0 || box.top >= height || box.right <= 0 || box.left >= width) {
    dismiss();
    return;
  }
  const margin = 8, gap = 4;
  const below = height - box.bottom - gap - margin, above = box.top - gap - margin;
  const up = below < 420 && above > below;
  panel.style.maxHeight = Math.max(80, up ? above : below) + 'px';
  panel.style.left = Math.max(margin, Math.min(box.left, width - panel.offsetWidth - margin)) + 'px';
  panel.style.top = (up ? Math.max(margin, box.top - gap - panel.offsetHeight) : box.bottom + gap) + 'px';
}

function mount(badge) {
  const slot = badge.closest('.rating-directory')?.querySelector('.rating-slot');
  surface = slot ? (narrow.matches ? 'sheet' : 'slot') : 'popover';
  panel.removeAttribute('style');
  panel.toggleAttribute('popover', surface === 'popover');
  if (surface === 'sheet') {
    sheet.append(panel);
    document.body.append(sheet);
    sheet.showModal();
  } else if (surface === 'slot') {
    slot.append(panel);
  } else {
    panel.setAttribute('popover', 'manual');
    badge.after(panel);
    panel.showPopover();
  }
  position();
}

function fillBody() {
  const body = panel.querySelector('.rating-body');
  body.innerHTML = view === 'sources' ? evidence(report, active.href) : summary(report);
  initInterests(body);
  panel.querySelector('.rating-open-sources').hidden = view === 'sources';
  const period = months[report.month - 1] + ' ' + report.year;
  const back = view === 'sources';
  panel.querySelector('.rating-back').hidden = !back;
  panel.querySelector('.rating-type').hidden = back;
  panel.querySelector('h2').textContent = back ? 'Источники и расчёт' : report.city;
  const caption = panel.querySelector('.rating-caption');
  caption.textContent = back ? report.city + ', ' + period : period;
  panel.scrollTop = 0;
  position();
}

async function open(badge) {
  clearTimeout(timer);
  if (badge === active) return;
  dismiss();
  active = badge;
  view = 'summary';
  report = null;
  panel.innerHTML = `<div class="rating-topline"><span class="rating-type">Рейтинг города</span>
    <button class="rating-back" type="button" hidden>← К рейтингу</button>${closeButton}</div>
    <header class="rating-panel-head"><h2 id="city-rating-heading">${esc(badge.dataset.ratingName)}</h2><p class="rating-caption"></p></header>
    <div class="rating-body" aria-live="polite">Загружаем показатели…</div><footer class="rating-panel-foot">
    <button class="rating-open-sources" type="button" hidden>Источники и расчёт</button><a href="${esc(badge.href)}">Подробнее о сезоне</a></footer>`;
  badge.setAttribute('aria-expanded', 'true');
  badge.setAttribute('aria-controls', panel.id);
  mount(badge);
  try {
    const data = await reportFor(badge);
    if (active !== badge) return;
    report = data;
    fillBody();
    setValue(badge, data);
  } catch {
    if (active !== badge) return;
    panel.querySelector('.rating-body').textContent = 'Не удалось загрузить показатели. Подробности доступны на странице сезона.';
    position();
  }
}

function scan(root) {
  if (root.matches(badgeSelector)) enhance(root);
  for (const badge of root.querySelectorAll(badgeSelector)) enhance(badge);
}
export function previewFirstRating() {
  if (active && !active.isConnected) dismiss();
  if (active || narrow.matches || !('showPopover' in HTMLElement.prototype)) return;
  const first = document.querySelector('.rating-tiles .city-rating:not([hidden])');
  if (first) open(first);
}
scan(document.documentElement);
new MutationObserver(records => {
  for (const record of records) {
    for (const node of record.addedNodes) if (node instanceof Element) scan(node);
  }
  if (active && !active.isConnected) dismiss();
}).observe(document.body, { childList: true, subtree: true });

panel.addEventListener('click', event => {
  if (event.target.closest('a')) setTimeout(() => dismiss(), 0);
  else if (event.target.closest('.rating-close')) dismiss(true);
  else if (event.target.closest('.rating-open-sources, .rating-back') && report) {
    pinned = true;
    view = view === 'summary' ? 'sources' : 'summary';
    fillBody();
    panel.querySelector(view === 'sources' ? '.rating-back' : '.rating-open-sources').focus({ preventScroll: true });
  }
});
sheet.addEventListener('cancel', event => { event.preventDefault(); dismiss(true); });
sheet.addEventListener('click', event => { if (event.target === sheet) dismiss(true); });

if ('showPopover' in HTMLElement.prototype) {
  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse' || narrow.matches) return;
    if (contains(event.target)) clearTimeout(timer);
    const badge = event.target.closest(badgeSelector);
    if (!pinned && badge && !badge.contains(event.relatedTarget)) open(badge);
  });
  document.addEventListener('pointerout', event => {
    if (surface === 'slot' || event.pointerType !== 'mouse' || pinned || !contains(event.target) || contains(event.relatedTarget)) return;
    timer = setTimeout(() => { if (!pinned && !contains(document.activeElement)) dismiss(); }, 300);
  });
  document.addEventListener('focusin', event => {
    if (restoring) return;
    const badge = event.target.closest(badgeSelector);
    if (!narrow.matches && badge?.matches(':focus-visible')) open(badge);
    else if (active && !contains(event.target) && surface === 'popover') {
      // WebKit can focus the enclosing dialog between a tap on a link and its click.
      // Let the click handler distinguish the link from a tap outside the panel.
      if (event.target !== panel.closest('dialog[open]')) dismiss();
    }
  });
  document.addEventListener('click', event => {
    const badge = event.target.closest(badgeSelector);
    if (!badge) {
      if (!contains(event.target) && active && surface === 'popover') dismiss();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (pinned && active === badge) dismiss(true);
    else {
      open(badge);
      pinned = true;
      if (active) panel.querySelector('.rating-close').focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss(panel.contains(document.activeElement) || surface === 'sheet');
    } else if (event.key === ' ' && event.target.matches(badgeSelector)) {
      event.preventDefault();
      if (!event.repeat) event.target.click();
    }
  }, true);
  document.addEventListener('close', event => {
    if (active && event.target.contains(active)) dismiss();
  }, true);
  document.addEventListener('scroll', event => { if (!panel.contains(event.target)) position(); }, true);
  narrow.addEventListener('change', () => {
    const trigger = active, selected = pinned;
    dismiss();
    if (trigger && selected) { open(trigger); pinned = true; }
    else previewFirstRating();
  });
  window.addEventListener('resize', position);
}
