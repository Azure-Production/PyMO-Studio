// Window controls shared by the stage, standalone player and fullscreen asset viewer.
window.PreviewWindow = (() => {
  'use strict';
  const paths = {
    min: 'M3 8h10',
    max: 'M3 3h10v10H3z',
    restore: 'M5 5V2.5h8.5V11H11 M2.5 5H11v8.5H2.5z',
    close: 'M3 3l10 10 M13 3L3 13',
    full: 'M2 6V2h4 M10 2h4v4 M14 10v4h-4 M6 14H2v-4',
    leave: 'M6 2v4H2 M14 6h-4V2 M10 14v-4h4 M2 10h4v4',
  };
  function label(button, icon, text) {
    button.title = text;
    button.setAttribute('aria-label', text);
    button.querySelector('path').setAttribute('d', paths[icon]);
  }
  function add(parent, action, description, callback) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pms-win-' + action;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.append(document.createElementNS(svg.namespaceURI, 'path'));
    b.append(svg);
    label(b, action, description);
    b.onclick = async (e) => {
      e.stopPropagation();
      try {
        await callback();
      } catch (error) {
        console.error(error.message);
      }
    };
    parent.append(b);
    return b;
  }
  function controls(group, close, full, host) {
    group.classList.add('pms-window');
    const player = !!host?.closest('#play');
    add(group, 'min', '最小化', () => studio.invoke('min'));
    const max = add(group, 'max', '最大化', async () => {
      if (document.fullscreenElement) await document.exitFullscreen();
      await studio.invoke('max');
    });
    add(group, 'close', player ? '关闭游戏' : '关闭预览', close);
    function update(state) {
      if (state.maximized) label(max, 'restore', '还原窗口');
      else label(max, 'max', '最大化');
      if (full) {
        label(full, state.full ? 'leave' : 'full', state.full ? '退出全屏 (F11)' : '全屏 (F11)');
        if (player) group.hidden = !state.full;
      }
    }
    const unsubscribe = studio.onWindow(update);
    studio
      .invoke('windowState')
      .then(update)
      .catch((e) => console.error(e.message));
    return unsubscribe;
  }
  function attach(toolbar, host, close) {
    const full = add(toolbar, 'full', '全屏 (F11)', () => studio.invoke('full'));
    const group = document.createElement('div');
    toolbar.append(group);
    const dispose = controls(group, close, full, host);
    function toggle(e) {
      if (e.key !== 'F11' || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (!e.repeat) full.click();
    }
    window.addEventListener('keydown', toggle);
    return () => {
      dispose();
      window.removeEventListener('keydown', toggle);
    };
  }
  function cleanTitle(value) {
    return String(value || '')
      .replace(/(?:\\r\\n|\\[rn]|[\r\n\u2028\u2029])+/g, ' · ')
      .trim();
  }
  return { cleanTitle, attach, attachViewer: (group, close) => controls(group, close) };
})();
