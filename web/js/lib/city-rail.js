export function setupCityRail(board) {
  // Для мыши добавляем перетаскивание. Касания и трекпад прокручивают ленту нативно.
  let railDrag = null,
    ignoreRailClick = false;
  board.addEventListener('pointerdown', (e) => {
    ignoreRailClick = false;
    const rail = e.target.closest('.city-rail');
    if (rail && e.pointerType === 'mouse' && e.button === 0)
      railDrag = { rail, x: e.clientX, offset: rail.scrollLeft, id: e.pointerId };
  });
  board.addEventListener('pointermove', (e) => {
    const d = railDrag;
    if (!d || e.pointerId !== d.id) return;
    const delta = d.x - e.clientX;
    if (!ignoreRailClick && Math.abs(delta) < 5) return;
    if (!ignoreRailClick) {
      d.rail.setPointerCapture(e.pointerId);
      d.rail.classList.add('scrubbing');
      ignoreRailClick = true;
    }
    d.rail.scrollLeft = d.offset + delta;
  });
  function releaseRail() {
    if (railDrag) railDrag.rail.classList.remove('scrubbing');
    railDrag = null;
  }
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, releaseRail);
  board.addEventListener('keydown', (e) => {
    const b = e.target.closest('.city-rail button');
    if (!b) return;
    const to = {
      ArrowRight: b.nextElementSibling,
      ArrowLeft: b.previousElementSibling,
      Home: b.parentNode.firstElementChild,
      End: b.parentNode.lastElementChild,
    }[e.key];
    if (to) {
      e.preventDefault();
      to.focus({ preventScroll: true });
      to.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
  });
  board.addEventListener('click', event => {
    if (ignoreRailClick && event.detail && event.target.closest('.city-rail')) event.stopImmediatePropagation();
  }, true);
}
