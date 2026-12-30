// Position assets in PyMO game pixels, before the viewport is scaled. The
// Symbian engine truncates percentage coordinates but floors integer division.
(function (root) {
  'use strict';
  const pos = (value, span) => Math.trunc(((Number(value) || 0) * span) / 100);
  const half = (n) => Math.floor(n / 2);
  const px = (n) => n + 'px';
  const rightMode = (mode) => +mode === 2 || +mode === 6;

  function offset(img, x, y) {
    return { left: px(-pos(x, img.naturalWidth)), top: px(-pos(y, img.naturalHeight)) };
  }

  function backdrop(img, x, y, width, height, scroll = false) {
    // BGLoad centers a default background, even if smaller than the viewport.
    // SCROLL uses the top left as its origin, including when the end is 0,0.
    const origin =
      !scroll && !+x && !+y
        ? { left: px(half(width - img.naturalWidth)), top: px(half(height - img.naturalHeight)) }
        : offset(img, x, y);
    Object.assign(img.style, origin, { width: 'auto', height: 'auto' });
  }

  function scrollFrames(img, x0, y0, x1, y1) {
    return [offset(img, x0, y0), offset(img, x1, y1)];
  }

  function anchor(ch, width, height) {
    const x = pos(ch.x, width),
      y = pos(ch.y, height);
    return {
      left: px(rightMode(ch.mode) ? width - x : x),
      top: px(+ch.mode >= 4 ? height - y : y),
    };
  }

  function place(img, ch, width, height) {
    const mode = +ch.mode;
    // CHASetPos stores the center first and then subtracts half the sprite
    // width. For modes 2 and 6 both halves are rounded down independently.
    const dx = rightMode(mode) ? 2 : [1, 3, 5].includes(mode) ? 1 : 0;
    const dy = mode >= 4 ? img.naturalHeight : mode === 3 ? half(img.naturalHeight) : 0;
    Object.assign(img.style, anchor(ch, width, height), {
      translate: px(-dx * half(img.naturalWidth)) + ' ' + px(-dy),
      width: 'auto',
      height: 'auto',
    });
    img.dataset.id = ch.id;
    img.actor = { ...ch };
  }

  function mask(img, url) {
    if (!url) return;
    Object.assign(img.style, {
      maskImage: 'url(' + JSON.stringify(url) + ')',
      maskMode: 'luminance',
      maskRepeat: 'no-repeat',
      maskSize: '100% 100%',
    });
  }

  function overlay(el, t, width, height, face = root.StageDialog.family) {
    const x = pos(t.x, width),
      y = pos(t.y, height);
    const w = Math.max(0, pos(t.right ?? 100, width) - x);
    const h = Math.max(0, pos(t.bottom ?? 100, height) - y);
    // ShowText uses 320-wide reference units and draws the first page.
    const font = Math.max(1, Math.floor((t.size * width) / 320));
    const lines = Math.max(0, 1 + Math.floor((h - font * 0.2) / (font + 1)));
    const dialog = root.StageDialog;
    el.textContent = w && lines ? dialog.wrap(t.text, w, font, false, face).slice(0, lines).join('\n') : '';
    Object.assign(el.style, {
      left: px(x),
      top: px(y),
      width: px(w),
      maxHeight: px(lines * (font + 1)),
      color: t.color,
      fontFamily: face,
      fontSize: px(font),
      lineHeight: px(font + 1),
      whiteSpace: 'pre',
      textShadow: 'none',
    });
  }

  const api = { backdrop, scrollFrames, anchor, place, rightMode, mask, overlay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StageGeometry = api;
})(globalThis);
