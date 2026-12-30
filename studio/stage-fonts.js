// Shared by the editor and the standalone Windows player.
(function (root) {
  'use strict';
  const fallback = '"Microsoft YaHei", "Microsoft YaHei UI", sans-serif';
  const presets = [
    ['auto', '工程字体 / 默认'],
    ['yahei', '微软雅黑 · Microsoft YaHei'],
    ['dengxian', '等线 · DengXian'],
    ['simsun', '宋体 · SimSun'],
    ['simhei', '黑体 · SimHei'],
    ['kaiti', '楷体 · KaiTi'],
    ['fangsong', '仿宋 · FangSong'],
    ['noto', '思源黑体 · Source Han Sans'],
    ['segoe', 'Segoe UI'],
    ['arial', 'Arial'],
    ['georgia', 'Georgia'],
    ['consolas', 'Consolas'],
  ];
  const families = new Map([
    ['yahei', 'Microsoft YaHei'],
    ['dengxian', 'DengXian'],
    ['simsun', 'SimSun'],
    ['simhei', 'SimHei'],
    ['kaiti', 'KaiTi'],
    ['fangsong', 'FangSong'],
    ['noto', 'Source Han Sans SC", "Source Han Sans CN", "Source Han Sans", "Noto Sans CJK SC'],
    ['segoe', 'Segoe UI'],
    ['arial', 'Arial'],
    ['georgia', 'Georgia'],
    ['consolas', 'Consolas'],
  ]);
  const cache = new Map();
  let id = 0;
  function hex(value) {
    const raw = String(value ?? '')
      .trim()
      .replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(raw))
      return (
        '#' +
        Array.from(raw, (c) => c + c)
          .join('')
          .toUpperCase()
      );
    if (/^[0-9a-f]{6}$/i.test(raw)) return '#' + raw.toUpperCase();
    return '';
  }
  function systemName(mode) {
    const name = typeof mode === 'string' && mode.startsWith('win:') ? mode.slice(4) : '';
    return name.length <= 256 && !/[\x00-\x1f"\\]/.test(name) ? name.trim() : '';
  }
  function acquire(mode, base64) {
    const family = families.get(mode) || systemName(mode);
    if (family || !base64)
      return { family: family ? '"' + family + '", ' + fallback : fallback, release() {} };
    let entry = cache.get(base64);
    if (!entry) {
      const name = 'PyMOFont' + ++id;
      entry = { name, refs: 0, loaded: false };
      entry.ready = Promise.resolve().then(async () => {
        try {
          const face = new FontFace(name, Uint8Array.fromBase64(base64));
          await face.load();
          if (!entry.refs) return false;
          document.fonts.add(face);
          entry.face = face;
          entry.loaded = true;
          return true;
        } catch {
          return false;
        }
      });
      cache.set(base64, entry);
    }
    entry.refs++;
    let released = false;
    return {
      family: entry.name + ', ' + fallback,
      get ready() {
        return entry.loaded ? undefined : entry.ready;
      },
      release() {
        if (released) return;
        released = true;
        if (!--entry.refs) {
          cache.delete(base64);
          if (entry.face) document.fonts.delete(entry.face);
        }
      },
    };
  }
  root.StageFonts = { acquire, fallback, presets, hex, systemName };
})(globalThis);
