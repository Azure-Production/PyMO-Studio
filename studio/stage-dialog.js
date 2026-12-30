// Layout stays in the project's pixel grid, even in the small scene preview.
(function (global) {
  'use strict';
  const family = '"Microsoft YaHei", "Microsoft YaHei UI", sans-serif';
  const pen = document.createElement('canvas').getContext('2d');
  let currentFont;
  function measure(text, size, face = family) {
    const font = size + 'px ' + face;
    if (currentFont !== font) {
      currentFont = font;
      pen.font = font;
      pen.fontKerning = 'none';
    }
    return pen.measureText(text).width;
  }

  // PyMO wraps by character rather than by word or punctuation rules.
  function wrap(text, width, size, chinese = false, face = family) {
    const rows = [],
      widths = new Map();
    let line = '',
      x = 0;
    for (const ch of text) {
      if (ch === '\n') {
        rows.push(line);
        line = '';
        x = 0;
        continue;
      }
      if (!widths.has(ch)) widths.set(ch, measure(ch, size, face));
      const step = widths.get(ch);
      if (line && x + step > width) {
        // Optionally move a short run to the next line to keep Chinese
        // punctuation with its text. Never drop or substitute characters.
        let carry = '';
        if (chinese) {
          const chars = Array.from(line);
          let end = chars.length;
          while (
            end > 1 &&
            (/[，。！？、：；」』）》】”’…～]/.test(chars[end] ?? ch) ||
              /[「『（《【“‘]/.test(chars[end - 1]))
          )
            end--;
          const moved = chars.slice(end).join('');
          if (moved && measure(moved, size, face) + step <= width) carry = moved;
        }
        rows.push(line.slice(0, line.length - carry.length));
        line = carry;
        x = carry ? measure(carry, size, face) : 0;
      }
      x += step;
      line += ch;
    }
    rows.push(line);
    return rows;
  }

  function paginate(s, width, height, font, instant, lineHeight, chinese, face) {
    const capacity = Math.max(
      1,
      1 + Math.floor((height - font * (instant ? 0.2 : 0.8)) / lineHeight),
    );
    const text = s.text || '';
    const paragraphs = text.split('\n');
    const breaks =
      !instant && typeof s.sayRaw === 'string' && s.sayRaw.replace(/\\[nr]/g, '\n') === text
        ? s.sayRaw.match(/\\[nr]/g) || []
        : [];
    const pages = [];
    let rows = [];
    for (const [i, para] of paragraphs.entries()) {
      for (const [j, value] of wrap(para, width, font, chinese, face).entries()) {
        if (rows.length === capacity) {
          if (pages.at(-1)?.at(-1) !== rows.at(-1)) pages.push(rows);
          rows = [];
        }
        rows.push({ value, newline: j === 0 && rows.length > 0 });
      }
      // A PyMO \n pauses in place; \r just starts another line.
      if (breaks[i] === '\\n') pages.push(rows.slice());
    }
    pages.push(rows);
    return pages;
  }

  function render({
    parent,
    s,
    config = {},
    width,
    height,
    resource,
    notify,
    onPages,
    face = family,
  }) {
    const m = global.StageMetrics(config, width, height);
    const { font, classic } = m;
    const instant = +config.textspeed === 5;
    const color = String(config.textcolor || '').trim();
    const add = (parent, cls, tag = 'div') => {
      const el = document.createElement(tag);
      el.className = 'pms-' + cls;
      parent.append(el);
      return el;
    };
    const dialog = add(parent, 'dialog');
    const name = s.textbox?.[0] || 'message';
    const defaults = !!resource.isDefault?.(name);
    const fallbackHeight = defaults ? Math.floor((174 * height) / 720) : Math.floor(height * 0.4);
    const lineHeight = Math.max(font + 1, Math.min(height, Math.trunc(+config.msglineheight) || 0));
    const usableWidth = Math.max(1, width - m.left - m.right);
    Object.assign(dialog.style, {
      fontFamily: face,
      fontSize: font + 'px',
      lineHeight: lineHeight + 'px',
      color: /^#[a-f\d]{6}$/i.test(color)
        ? color
        : /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(color)
          ? 'rgb(' + color + ')'
          : '#fff',
    });
    if (!classic && Number(config.font)) {
      const rgb = dialog.style.color.match(/\d+/g) || [];
      const shadow = rgb.reduce((sum, n) => sum + Number(n), 0) < 256 ? 'white' : 'black';
      const offset = Math.max(1, Math.floor(font / 16)) + 'px ';
      dialog.style.textShadow = offset + offset + shadow;
    }
    const loads = [];
    function skin(target, key, update) {
      const url = resource('system', key);
      if (!url) {
        if (!['message', 'name', 'message_cursor'].includes(key))
          notify?.('缺少素材：system/' + key);
        return;
      }
      const img = add(target, 'skin', 'img');
      img.alt = '';
      img.draggable = false;
      img.hidden = true;
      const mask = resource('system', key + '_mask');
      if (mask) img.style.maskImage = 'url(' + JSON.stringify(mask) + ')';
      loads.push(
        new Promise((resolve) => {
          const done = () => {
            img.onload = img.onerror = null;
            if (parent.contains(dialog)) {
              if (img.naturalWidth) {
                update(img.naturalWidth, img.naturalHeight);
                img.hidden = false;
                target.classList.add('pms-custom');
              } else notify?.('图片读取失败：system/' + key);
            }
            resolve();
          };
          img.onload = img.onerror = done;
          img.src = url;
          if (img.complete) done();
        }),
      );
    }
    if (s.speaker) {
      dialog.classList.add('pms-has-name');
      const speaker = add(dialog, 'speaker');
      const h = classic ? font + 12 : Math.floor(font * 1.7);
      const label = add(speaker, 'name-text', 'span');
      label.textContent = s.speaker;
      if (/^#[0-9a-f]{6}$/i.test(config.pymostudio_namecolor))
        label.style.color = config.pymostudio_namecolor;
      Object.assign(speaker.style, {
        left: m.nameX + 'px',
        bottom: 'calc(100% + ' + m.nameY + 'px)',
        height: h + 'px',
      });
      const labelWidth = Math.round(measure(s.speaker, font, face));
      function setWidth(w) {
        speaker.style.width = w + 'px';
        const half = Math.floor(font / 2);
        const x =
          config.namealign === 'left'
            ? half
            : config.namealign === 'right'
              ? w - labelWidth - half
              : Math.floor((w - labelWidth) / 2) - 1;
        label.style.left = x + 'px';
      }
      setWidth(Math.max(font * 5, labelWidth + font));
      skin(speaker, s.textbox?.[1] || 'name', (w0, h0) => setWidth(Math.floor((w0 * h) / h0)));
    }

    const line = add(dialog, 'line');
    line.setAttribute('aria-live', 'polite');
    Object.assign(line.style, {
      left: m.left + 'px',
      top: m.top + 'px',
      width: usableWidth + 'px',
    });
    const tip = add(dialog, 'tip');
    tip.setAttribute('aria-hidden', 'true');
    tip.style.width = tip.style.height = font + 'px';
    skin(tip, 'message_cursor', (w, h) => {
      tip.style.width = Math.floor((font * w) / h) + 'px';
    });
    let pages,
      page = 0,
      pageText,
      visibleText,
      rowNodes;
    function setText(value) {
      visibleText = value;
      const full = value === s.text || value === pageText;
      let remaining = full ? pageText.length : value.length;
      for (const { node, text, separator } of rowNodes) {
        if (separator) {
          separator.data = remaining > 0 ? '\n' : '';
          --remaining;
        }
        const part = remaining >= text.length ? text : text.slice(0, Math.max(0, remaining));
        if (node.textContent !== part) node.textContent = part;
        remaining -= text.length;
      }
      tip.hidden = !full;
    }
    function display(value) {
      const rows = pages[page];
      line.replaceChildren();
      rowNodes = rows.map(({ value, newline }, i) => {
        const node = add(line, 'dialog-row', 'span');
        node.style.top = i * lineHeight + 'px';
        const separator = newline && line.insertBefore(document.createTextNode(''), node);
        return { node, text: value, separator };
      });
      pageText = rowNodes.map((row) => (row.separator ? '\n' : '') + row.text).join('');
      const end = Math.round(measure(rows.at(-1).value, font, face));
      const wrapTip = instant ? end > usableWidth - font : end >= usableWidth - font;
      const x = wrapTip ? 0 : end + (instant ? 0 : 3);
      const y =
        (rows.length - 1 + Number(wrapTip)) * lineHeight + (classic ? 0 : Math.floor(font / 4));
      tip.style.left = m.left + x + 'px';
      tip.style.top = m.top + y + 'px';
      setText(value ?? pageText);
      dialog.dataset.page = String(page + 1);
      dialog.dataset.pages = String(pages.length);
      onPages?.(page, pages.length);
    }
    function layout(h) {
      h = Math.max(1, h);
      dialog.style.height = h + 'px';
      line.style.height = Math.max(1, h - m.top - m.bottom) + 'px';
      pages = paginate(
        s,
        usableWidth,
        h - m.top - m.bottom,
        font,
        instant,
        lineHeight,
        config.msgwrap === 'zh',
        face,
      );
      page = Math.min(page, pages.length - 1);
      display(visibleText === pageText ? undefined : visibleText);
    }
    function gotoPage(index) {
      if (!Number.isInteger(index) || index === page || index < 0 || index >= pages.length)
        return false;
      page = index;
      display();
      return true;
    }
    layout(fallbackHeight);
    skin(dialog, name, (w, h) => {
      const target = Math.floor(defaults ? (h * height) / 720 : (h * width) / w);
      if (target !== fallbackHeight) layout(classic ? target : Math.min(target, height));
    });
    return {
      setText,
      gotoPage,
      advancePage: () => gotoPage(page + 1),
      ready: Promise.all(loads),
      get page() {
        return page;
      },
      get pageCount() {
        return pages.length;
      },
      get pageText() {
        return pageText;
      },
    };
  }
  global.StageDialog = { render, wrap, measure, family };
})(window);
