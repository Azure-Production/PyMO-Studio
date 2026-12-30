// Layout coordinates are game pixels. Do not measure them in the editor pane.
(function (root) {
  'use strict';
  function StageMetrics(config = {}, width, height) {
    const classic =
      /^(s60|symbian)/i.test(config.platform || '') || (width <= 540 && height <= 360);
    const x = (n) => (classic ? n : Math.floor((n * width) / 540));
    const y = (n) => (classic ? n : Math.floor((n * height) / 360));
    function pair(key, a, b) {
      const v = String(config[key] || '')
        .split(',')
        .map(Number);
      return v.length === 2 && v.every(Number.isSafeInteger) ? v : [a, b];
    }
    const [l, r] = pair('msglr', 10, 7),
      [t, b] = pair('msgtb', 6, 0),
      [nx, ny] = pair('nameboxorig', 16, 2);
    const font = Math.max(1, y(Math.max(1, Math.min(1024, Math.floor(+config.fontsize || 16)))));
    return {
      classic,
      font,
      left: x(l),
      right: x(r),
      top: y(t),
      bottom: y(b),
      nameX: x(nx),
      nameY: y(ny),
    };
  }
  root.StageMetrics = StageMetrics;
  if (typeof module !== 'undefined' && module.exports) module.exports = StageMetrics;
})(globalThis);
