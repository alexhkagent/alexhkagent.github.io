const slides = [...document.querySelectorAll('.slide')];
const previous = document.querySelector('#previous');
const next = document.querySelector('#next');
const picker = document.querySelector('#slide-picker');
const progress = document.querySelector('#slide-progress');
const fullscreen = document.querySelector('#fullscreen');
const stage = document.querySelector('.stage');
const interactive = 'a, button, select, input, textarea, summary, audio, video, [contenteditable]';
let current = 0;
let touchStart;

slides.forEach((slide, index) => {
  const heading = slide.querySelector('h1, h2').textContent.trim();
  picker.add(new Option(`${index + 1}. ${heading}`, slide.id));
});

function show(index, { focus = false } = {}) {
  current = index;
  slides.forEach((slide, position) => {
    slide.hidden = position !== current;
    if (slide.hidden) slide.querySelectorAll('audio').forEach(audio => audio.pause());
  });
  progress.textContent = `${current + 1} / ${slides.length}`;
  picker.selectedIndex = current;
  previous.disabled = current === 0;
  next.disabled = current === slides.length - 1;
  stage.dispatchEvent(new Event('slidechange'));
  if (focus) slides[current].focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function fromHash() {
  const index = slides.findIndex(slide => `#${slide.id}` === location.hash);
  return index < 0 ? 0 : index;
}

function goTo(index) {
  if (index < 0 || index >= slides.length || index === current) return;
  history.pushState(null, '', `#${slides[index].id}`);
  show(index, { focus: true });
}

previous.addEventListener('click', () => goTo(current - 1));
next.addEventListener('click', () => goTo(current + 1));
picker.addEventListener('change', () => goTo(picker.selectedIndex));
window.addEventListener('hashchange', () => show(fromHash(), { focus: true }));
stage.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const index = slides.findIndex(slide => link.hash === `#${slide.id}`);
  if (index < 0) return;
  event.preventDefault();
  goTo(index);
});

stage.addEventListener('play', event => {
  if (event.target.tagName !== 'AUDIO') return;
  stage.querySelectorAll('audio').forEach(audio => {
    if (audio !== event.target) audio.pause();
  });
}, true);

stage.addEventListener('touchstart', event => {
  touchStart = undefined;
  if (event.touches.length !== 1 || event.target.closest(interactive)) return;
  touchStart = event.touches[0];
}, { passive: true });

stage.addEventListener('touchend', event => {
  if (!touchStart) return;
  const deltaX = event.changedTouches[0].clientX - touchStart.clientX;
  const deltaY = event.changedTouches[0].clientY - touchStart.clientY;
  touchStart = undefined;
  if (Math.abs(deltaX) > 60 && Math.abs(deltaX) > 2 * Math.abs(deltaY)) {
    goTo(current + (deltaX < 0 ? 1 : -1));
  }
}, { passive: true });

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
      event.target.closest(interactive)) return;
  const targets = {
    ArrowLeft: current - 1,
    ArrowRight: current + 1,
    PageUp: current - 1,
    PageDown: current + 1,
    Home: 0,
    End: slides.length - 1,
    ' ': current + (event.shiftKey ? -1 : 1)
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  goTo(targets[event.key]);
});

if (document.fullscreenEnabled) {
  fullscreen.hidden = false;
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      fullscreen.hidden = true;
    }
  });
  document.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
  });
}

document.querySelector('.deck-controls').hidden = false;
show(fromHash());
