// PyMO SelectText / SelectImg. Coordinates here are game pixels; the stage
// scales the completed scene once, including the selectable rectangles.
(function (root) {
  'use strict';
  const half = value => Math.floor(value / 2);
  const percent = (v, size) => Math.trunc(v * size / 100);

  function textLayout(rect, count, font, width, height, option) {
    const x = half(width - option.width);
    const [left, top, right, bottom] = rect
      ? rect.map((v, i) => percent(v, i % 2 ? height : width))
      : [x, 40, x + option.width, 40 + option.height];
    const step = font + 3;
    const first = half(top + bottom - count * step);
    return Array.from({ length: count }, (_, i) => ({
      left, top: first + i * step, width: right - left, height: step,
    }));
  }

  function imageLayout(item, slot, rows, width, height, sheet) {
    const w = half(sheet.width), h = Math.floor(sheet.height / rows);
    return {
      left: percent(item.x, width) - half(w), top: percent(item.y, height) - half(h),
      width: w, height: h, sourceY: Math.floor(slot * sheet.height / rows),
    };
  }

  function position(el, { left, top, width, height }) {
    Object.assign(el.style, { left: left + 'px', top: top + 'px',
      width: Math.max(0, width) + 'px', height: Math.max(0, height) + 'px' });
  }

  function render({ parent, s, config = {}, width, height, resource, playing, next, select, notify, face }) {
    const menu = s.menu || { cmd: 'sel', initial: -1 }; // Pre-1.9 save
    const { font, classic } = root.StageMetrics(config, width, height);
    const count = s.choices.length;
    let initial = menu.initial;
    if (!playing && menu.cmd === 'sel' && s.line > menu.line && s.line <= menu.line + count) {
      initial = s.line - menu.line - 1;
    }
    let active = -1, highlight, highlightSize, hints, rects;
    const add = (tag, cls, container) => {
      const el = document.createElement(tag);
      el.className = 'pms-' + cls;
      container.append(el);
      return el;
    };
    const list = add('div', 'choices', parent);
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', '剧情选项');
    list.dataset.command = menu.cmd;
    list.style.fontSize = font + 'px';
    if (face) list.style.fontFamily = face;
    const color = String(menu.color || config.textcolor || '#ffffff');
    list.style.color = color;
    if (!classic && Number(config.font)) {
      const offset = Math.max(1, Math.floor(font / 16)) + 'px ';
      const light = (color.match(/[a-f\d]{2}/ig) || []).reduce((sum, hex) => sum + parseInt(hex, 16), 0);
      list.style.textShadow = offset + offset + (light < 256 ? 'white' : 'black');
    }

    // Paired masks are grayscale luminance images on Symbian. Pygame projects
    // usually carry the alpha channel directly in the color PNG.
    function load(container, cls, name, ready, missing) {
      const url = resource('system', name);
      if (!url) { missing?.(); return null; }
      const img = add('img', cls, container);
      img.alt = ''; img.draggable = false;
      const mask = resource('system', name + '_mask');
      if (mask) img.style.maskImage = 'url(' + JSON.stringify(mask) + ')';
      img.onload = () => {
        if (!parent.contains(img)) return;
        const scaled = resource.isDefault?.(name);
        const w = scaled ? Math.round(img.naturalWidth * width / 1280) : img.naturalWidth;
        const h = scaled ? Math.round(img.naturalHeight * height / 720) : img.naturalHeight;
        img.width = w; img.height = h;
        ready?.(img, { width: w, height: h });
      };
      img.onerror = () => {
        if (!parent.contains(img)) return;
        img.remove();
        if (missing) missing(); else notify?.('图片读取失败：system/' + name);
      };
      img.src = url;
      return img;
    }

    const nodes = s.choices.map((label, i) => {
      const el = add(playing ? 'button' : 'div', 'choice', list);
      el.dataset.index = i;
      el.dataset.slot = s.choiceMap[i];
      el.setAttribute('aria-label', label);
      if (playing) {
        el.type = 'button';
        el.addEventListener('pointermove', () => { if (active !== i) select(i); });
        el.addEventListener('focus', () => select(i));
        el.addEventListener('click', e => { e.stopPropagation(); next(i); });
      }
      return el;
    });

    function drawHighlight() {
      if (!highlight) return;
      const row = rects?.[active];
      highlight.hidden = !row;
      if (!row) return;
      const size = highlightSize || { width: row.width, height: font };
      position(highlight, { left: row.left + half(row.width - size.width),
        top: row.top + half(font - size.height), ...size });
    }

    if (menu.images) {
      const atlas = menu.cmd === 'select_img';
      nodes.forEach((el, i) => {
        const item = menu.images[i], slot = atlas ? s.choiceMap[i] : 0, rows = atlas ? menu.count : 1;
        el.classList.add('pms-menu-sprite');
        const missing = () => {
          const w = Math.max(3, Array.from(s.choices[i]).length + 1) * font;
          const rect = imageLayout(item, 0, 1, width, height, { width: 2 * w, height: font + 4 });
          position(el, rect);
          el.classList.add('pms-menu-missing');
          el.textContent = s.choices[i];
          notify?.('按钮图片缺失或尺寸无效：system/' + item.name);
        };
        load(el, 'menu-sheet', item.name, (img, size) => {
          const rect = imageLayout(item, slot, rows, width, height, size);
          if (!rect.width || !rect.height) return missing();
          position(el, rect);
          img.style.top = -rect.sourceY + 'px';
          img.style.visibility = 'visible';
        }, missing);
      });
    } else {
      list.style.visibility = 'hidden';
      nodes.forEach((el, i) => {
        const label = add('span', 'menu-label', el);
        label.textContent = s.choices[i];
        label.style.lineHeight = font + 'px';
      });
      const layout = size => {
        list.style.visibility = '';
        rects = textLayout(menu.rect, count, font, width, height, size);
        nodes.forEach((el, i) => position(el, rects[i]));
        drawHighlight();
      };
      // A missing default skin should still leave an operable choice list.
      const fallback = { width: Math.round(width * 0.8), height: Math.max(0, height - 80) };
      if (!menu.rect) {
        load(list, 'menu-option', 'option', (img, size) => {
          position(img, { left: half(width - size.width), top: 40, ...size });
          layout(size);
        }, () => {
          const panel = add('div', 'menu-option pms-menu-fallback', list);
          position(panel, { left: half(width - fallback.width), top: 40, ...fallback });
          layout(fallback);
        });
      } else layout(fallback);
      load(list, 'menu-highlight', 'sel_highlight', (img, size) => {
        highlight = img; highlightSize = size;
        drawHighlight();
      }, () => {
        highlight = add('div', 'menu-highlight pms-menu-fallback', list);
        drawHighlight();
      });
      if (menu.hint && String(config.hint) !== '0') {
        hints = Array.from({ length: 4 }, (_, i) => {
          const img = load(list, 'menu-hint', menu.hint + i);
          if (img) img.classList.add(i % 2 ? 'pms-hint-second' : 'pms-hint-first');
          return img;
        });
      }
    }
    function activate(index) {
      nodes[active]?.classList.remove('pms-active');
      active = nodes[index] ? index : -1;
      nodes[active]?.classList.add('pms-active');
      drawHighlight();
      hints?.forEach((img, i) => {
        if (img) img.hidden = active < 0 || (i < 2) !== menu.circles[active];
      });
    }
    function move(index, direction) {
      const backwards = direction === 'up' || direction === 'left';
      if (index < 0) return backwards ? count - 1 : 0;
      return (index + (backwards ? -1 : 1) + count) % count;
    }
    activate(initial);
    return { initial, activate, move };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { textLayout, imageLayout };
  else root.StageMenu = { render };
})(globalThis);
