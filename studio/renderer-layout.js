'use strict';
// Inspector-only overlays. Never written to the project or mounted by the player.
const SceneLayout = (() => {
  let enabled = false,
    drag,
    toggle,
    readout,
    pages,
    host,
    dialog;
  const current = () => host.querySelector('.pms-view');
  const dimensions = () => project.config.imagesize.split(',').map(Number);
  const fmt = (n) => Math.round(n * 100) / 100;
  function reset() {
    const [w, h] = dimensions();
    readout.textContent =
      w +
      ' × ' +
      h +
      '　' +
      (frame?.menu?.cmd === 'sel'
        ? '固定选项 · 顶边 40 px'
        : frame?.menu && !isYukimi()
          ? '拖动选项调整位置'
          : '移动鼠标查看坐标');
    for (const line of host.querySelectorAll('.sceneCross')) line.hidden = true;
  }
  function switchGuides(value) {
    cancel();
    enabled = value;
    toggle.setAttribute('aria-pressed', String(value));
    dialog?.querySelector('.guideSwitch')?.setAttribute('aria-pressed', String(value));
    host.classList.toggle('showGuides', value);
    readout.hidden = !value;
    if (enabled) reset();
  }
  function onPages(page, count) {
    pages.hidden = count <= 1;
    if (count <= 1) return;
    const prev = ib('ChevronLeft', '上一页对白', () => preview.page(-1)),
      next = ib('ChevronRight', '下一页对白', () => preview.page(1));
    prev.disabled = page === 0;
    next.disabled = page + 1 === count;
    put(pages, prev, span('', page + 1 + ' / ' + count), next);
  }
  function paint(s) {
    cancel();
    if (!enabled) return;
    reset();
    const view = current();
    const region = view.querySelector('.sceneRegion');
    region.hidden = !s?.menu?.rect;
    if (s?.menu?.rect) {
      const [w, h] = dimensions(),
        [l, t, r, b] = s.menu.rect.map((n, i) => Math.trunc((n * (i % 2 ? h : w)) / 100));
      Object.assign(region.style, {
        left: l + 'px',
        top: t + 'px',
        width: r - l + 'px',
        height: b - t + 'px',
      });
    }
  }
  function mount(pr) {
    const stage = Stage.mount($('canvas'), pr, {
      onMove: pr.readOnly || isYukimi() ? null : moveActor,
      onPages,
    });
    host.classList.toggle('sourceStage', isYukimi());
    pages.hidden = true;
    const view = current();
    view.append(
      div('sceneGrid'),
      div('sceneRegion'),
      div('sceneCross vertical'),
      div('sceneCross horizontal'),
    );
    const paintStage = stage.paint;
    stage.paint = (s) => {
      paintStage(s);
      paint(s);
    };
    return stage;
  }
  function point(e) {
    const r = current().getBoundingClientRect(),
      [w, h] = dimensions();
    return {
      x: ((e.clientX - r.left) * w) / r.width,
      y: ((e.clientY - r.top) * h) / r.height,
      w,
      h,
    };
  }
  function move(e) {
    if (!enabled) return;
    const { x, y, w, h } = point(e);
    if (!drag && (x < 0 || y < 0 || x >= w || y >= h)) {
      reset();
      return;
    }
    const view = current(),
      v = view.querySelector('.vertical'),
      u = view.querySelector('.horizontal');
    v.hidden = u.hidden = false;
    v.style.left = Math.floor(x) + 'px';
    u.style.top = Math.floor(y) + 'px';
    if (!drag) {
      readout.textContent =
        'X ' +
        Math.floor(x) +
        '　Y ' +
        Math.floor(y) +
        ' px　·　' +
        fmt((100 * x) / w) +
        '%, ' +
        fmt((100 * y) / h) +
        '%';
      return;
    }
    if (e.pointerId !== drag.id) return;
    const { node, base, rect } = drag;
    const dx = Math.round(x - base.x),
      dy = Math.round(y - base.y);
    node.style.translate = dx + 'px ' + dy + 'px';
    // PyMO truncates at the destination pixel. Rounding down the percentage can lose a pixel.
    drag.values = rect.map((n, i) => {
      const span = i % 2 ? h : w,
        delta = i % 2 ? dy : dx;
      if (!delta) return n;
      const pixel = Math.trunc((n * span) / 100) + delta;
      const approximate = fmt(n + (100 * delta) / span);
      if (Math.trunc((approximate * span) / 100) === pixel) return approximate;
      return +(((pixel + Math.sign(pixel) * 0.001) * 100) / span).toFixed(7);
    });
    if (rect.length === 4)
      view.querySelector('.sceneRegion').style.translate = node.style.translate;
    readout.textContent = (rect.length === 4 ? '区域 ' : '中心 ') + drag.values.join(', ') + ' %';
  }
  function start(e) {
    const item = e.target.closest('.pms-choice'),
      menu = frame?.menu;
    if (!enabled || !item || !menu || drag || e.button !== 0 || project.readOnly || isYukimi())
      return;
    if (menu.cmd === 'sel') return;
    const slot = +item.dataset.slot,
      index = +item.dataset.index;
    const { key, args } = parseLine(lines()[menu.line - 1]);
    if (key !== menu.cmd || menu.line !== rowNo()) return;
    const offset = menu.rect ? args.length - 6 : 2 + slot * (key === 'select_img' ? 3 : 4);
    const rect = menu.rect || [menu.images[index].x, menu.images[index].y];
    drag = {
      id: e.pointerId,
      node: menu.rect ? item.parentElement : item,
      base: point(e),
      rect,
      offset,
      args,
      key,
      file,
      line: menu.line,
      source: lines()[menu.line - 1],
    };
    host.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function cancel() {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.node.style.translate = '';
    current()?.querySelector('.sceneRegion')?.style.removeProperty('translate');
    if (host.hasPointerCapture(d.id)) host.releasePointerCapture(d.id);
  }
  function end(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    cancel();
    if (
      !d.values ||
      d.values.every((v, i) => v === d.rect[i]) ||
      file !== d.file ||
      lines()[d.line - 1] !== d.source ||
      rowNo() !== d.line
    )
      return;
    d.args.splice(d.offset, d.values.length, ...d.values);
    replace(d.line, d.line, '#' + d.key + ' ' + d.args.join(','), {
      kind: 'structure',
      label: '移动选项位置',
    });
  }
  function guideButton() {
    return btn(
      '定位',
      'ScanLine',
      () => {
        switchGuides(!enabled);
        paint(frame);
      },
      'guideSwitch',
      '显示坐标、命中区域和辅助线',
    );
  }
  function expand() {
    const m = panel(
      '场景预览　' + project.config.imagesize.replace(',', ' × '),
      'MonitorPlay',
      1600,
    );
    dialog = m.d;
    dialog.classList.add('sceneLarge');
    const one = btn(
      '原始大小',
      null,
      () => {
        const active = host.classList.toggle('oneToOne');
        one.textContent = active ? '适应窗口' : '原始大小';
        const [w, h] = dimensions();
        $('canvas').style.width = active ? w + 'px' : '';
        $('canvas').style.height = active ? h + 'px' : '';
      },
      'borderBtn',
    );
    const guide = guideButton();
    guide.setAttribute('aria-pressed', String(enabled));
    m.h.insertBefore(guide, m.h.lastElementChild);
    m.h.insertBefore(one, m.h.lastElementChild);
    m.body.append(host);
    dialog.addEventListener(
      'close',
      () => {
        $('right').insertBefore(host, $('transport'));
        dialog = null;
        if (host.classList.contains('oneToOne')) one.click();
      },
      { once: true },
    );
    m.show();
  }
  function init() {
    host = $('canvasBox');
    readout = div('sceneCoords');
    pages = div('scenePages');
    readout.hidden = pages.hidden = true;
    host.append(put(div('sceneInfo'), readout, pages));
    toggle = guideButton();
    ObjectMenus.bind(host, (event) => {
      const { item, copyItem, action } = ObjectMenus;
      const p = point(event);
      const items = [item(enabled ? '隐藏定位辅助线' : '显示定位辅助线', () => toggle.click())];
      if (p.x >= 0 && p.y >= 0 && p.x < p.w && p.y < p.h) {
        items.push(
          copyItem('复制像素坐标', Math.floor(p.x) + ',' + Math.floor(p.y)),
          copyItem('复制百分比坐标', fmt((100 * p.x) / p.w) + ',' + fmt((100 * p.y) / p.h)),
        );
      }
      if (dialog) items.push(item('关闭放大预览', () => dialog.close()));
      else
        items.push(
          item('放大场景预览', expand),
          null,
          action(isYukimi() ? 'check' : 'here'),
          action('run'),
        );
      return items;
    });
    toggle.setAttribute('aria-pressed', 'false');
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerdown', start);
    host.addEventListener('pointerleave', () => {
      if (enabled && !drag) reset();
    });
    host.addEventListener('pointerup', safe(end));
    host.addEventListener('pointercancel', cancel);
    host.addEventListener('lostpointercapture', (e) => {
      if (drag?.id === e.pointerId) cancel();
    });
    put($('previewKeys'), toggle, ib('Maximize2', '放大场景预览，可切换原始大小', expand));
  }
  return { init, mount };
})();
