import { $, esc, icon } from './ui.js';

const path = (id, index) => '/photos/stays/' + encodeURIComponent(id) + (index ? '-' + (index + 1) : '') + '.jpg';

function controls(count) {
  if (count < 2) return '';
  return `<span class="stay-counter" aria-live="polite" aria-atomic="true">1/${count}</span>
    <button class="stay-step" data-step="-1" type="button" aria-label="Предыдущее фото" disabled>${icon('arrow-left')}</button>
    <button class="stay-step" data-step="1" type="button" aria-label="Следующее фото">${icon('arrow-right')}</button>`;
}

export function galleryCover(hotel, rating) {
  const count = 1 + (hotel.photo.more?.length || 0);
  // Полоса должна прокручиваться ещё до первого касания. Снимки подставим по запросу.
  const slots = '<span aria-hidden="true"></span>'.repeat(count - 1);
  return `<div class="stay-gallery">
    <button type="button" class="stay-photo" aria-label="Фото отеля, ${esc(hotel.name)}" aria-haspopup="dialog" aria-controls="stayPhoto">
      <span class="stay-track"><img src="${path(hotel.id, 0)}" alt="" loading="lazy" decoding="async" draggable="false">${slots}</span>
    </button>
    ${rating}${controls(count)}
  </div>`;
}

function credit(photo) {
  const link = (url, label) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  return `${link(photo.source, 'Фото')} — ${esc(photo.author)}${photo.year ? ', ' + photo.year + ' г.' : ''}, ${link(photo.licenseUrl, photo.license)}`;
}

// Лента и увеличенное фото используют одну и ту же нативную прокрутку.
function carousel(box, frames, initial, onChange, onEmpty) {
  const track = box.querySelector('.stay-track');
  const counter = box.querySelector('.stay-counter');
  const steps = box.querySelectorAll('.stay-step');
  const thumbs = box.querySelector('.stay-thumbs');
  let current = initial;
  let loaded = false;

  function update() {
    const index = frames.indexOf(current);
    if (counter) {
      counter.hidden = frames.length < 2;
      counter.textContent = (index + 1) + '/' + frames.length;
    }
    for (const step of steps) step.disabled = !frames[index + Number(step.dataset.step)];
    if (thumbs) {
      thumbs.hidden = frames.length < 2;
      for (const [i, button] of [...thumbs.children].entries()) {
        button.setAttribute('aria-current', String(i === index));
        button.setAttribute('aria-label', 'Фото ' + (i + 1) + ' из ' + frames.length);
      }
      const active = thumbs.children[index];
      thumbs.scrollLeft = active.offsetLeft - (thumbs.clientWidth - active.clientWidth) / 2;
    }
    onChange(current);
  }

  function loadRest() {
    if (loaded) return;
    loaded = true;
    for (const [index, frame] of frames.entries()) {
      const slot = track.children[index];
      if (slot instanceof HTMLImageElement) continue;
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.decoding = 'async';
      if (slot) slot.replaceWith(image);
      else track.append(image);
      image.src = frame.src;
    }
  }

  function select(index, instant = false) {
    if (!frames[index]) return;
    loadRest();
    const behavior = instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    track.scrollTo({ left: index * track.clientWidth, behavior });
    if (behavior === 'instant') {
      current = frames[index];
      update();
    }
  }

  track.addEventListener('error', event => {
    const index = [...track.children].indexOf(event.target);
    if (index < 0) return;
    const [failed] = frames.splice(index, 1);
    failed.failed = true;
    event.target.remove();
    thumbs?.children[index]?.remove();
    if (!frames.length) return onEmpty();
    if (current === failed) current = frames[Math.min(index, frames.length - 1)];
    select(frames.indexOf(current), true);
  }, true);

  const step = delta => select(frames.indexOf(current) + delta);
  for (const button of steps) button.onclick = () => {
    if (!thumbs) box.querySelector('.stay-photo').focus({ preventScroll: true });
    step(Number(button.dataset.step));
  };
  const keys = thumbs ? $('stayPhoto') : box;
  keys.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  };
  track.onscroll = () => {
    loadRest();
    const frame = frames[Math.round(track.scrollLeft / track.clientWidth)];
    if (!frame || frame === current) return;
    current = frame;
    update();
  };
  if (thumbs) {
    for (const button of thumbs.children) button.onclick = () => select([...thumbs.children].indexOf(button));
    select(frames.indexOf(current), true);
  } else {
    // Не загружаем галереи всех отелей при прокрутке списка.
    track.addEventListener('touchstart', loadRest, { once: true, passive: true });
    track.addEventListener('wheel', event => {
      if (event.deltaX || event.shiftKey) loadRest();
    }, { passive: true });
    update();
  }
  return frame => select(frames.indexOf(frame), true);
}

function showPhotos(hotel, frames, initial, restore) {
  const dialog = $('stayPhoto');
  const body = dialog.querySelector('.sheet-body');
  $('stayPhotoName').textContent = hotel.name;
  body.innerHTML = `<div class="stay-stage">
      <div class="stay-track" role="group" aria-label="Фотографии отеля"></div>
      ${controls(frames.length)}
    </div>
    <div class="stay-thumbs">${frames.map(frame => `<button type="button"><img alt="" src="${frame.src}"></button>`).join('')}</div>
    <p class="caption"></p>`;
  dialog.showModal();
  body.scrollTop = 0;
  let selected = initial;
  carousel(body, frames.slice(), initial, frame => {
    selected = frame;
    body.querySelector('p').innerHTML = credit(frame.photo);
  }, () => dialog.close());
  dialog.onclose = () => {
    dialog.onkeydown = dialog.onclose = null;
    body.replaceChildren();
    restore(selected);
  };
}

export function setupGallery(card, hotel) {
  const box = card.querySelector('.stay-gallery');
  const button = box.querySelector('.stay-photo');
  const frames = [hotel.photo, ...(hotel.photo.more || [])].map((photo, i) => ({ photo, src: path(hotel.id, i) }));
  let selected = frames[0];
  const restore = carousel(box, frames, selected, frame => { selected = frame; }, () => {
    box.hidden = true;
    card.querySelector('.stay-map')?.removeAttribute('hidden');
    const rating = box.querySelector('.stay-score, .caption');
    (card.querySelector('h3') ?? box).after(rating);
  });
  button.onclick = () => {
    // WebKit не фокусирует кнопку при касании. Возвращаем фокус при закрытии окна.
    button.focus({ preventScroll: true });
    showPhotos(hotel, frames.filter(frame => !frame.failed), selected, restore);
  };
}
