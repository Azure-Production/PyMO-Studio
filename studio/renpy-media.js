'use strict';

// Ren'Py displayables and audio expressions are data here, never Python code.
const { extensions } = require('./media');
const pictures = new Set(extensions('bg'));
const sounds = new Set(extensions('bgm'));
const normal = (s) => s.trim().replace(/\s+/g, ' ').normalize('NFC');
const ident = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const seconds = (s) =>
  /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) && +s <= 2147483 ? Math.round(+s * 1000) : null;

function literal(s) {
  if (!s || !/^(["'])(?:\\.|(?!\1)[^\\])*\1$/u.test(s)) return null;
  return s
    .slice(1, -1)
    .replace(/\\(["'\\])/g, '$1')
    .replace(/\\/g, '/');
}

// Keep strings and parenthesized expressions together, including spaces in filenames.
function words(s) {
  let quote = '',
    depth = 0,
    start = 0;
  const result = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (!depth && /\s/.test(c)) {
      if (start < i) result.push(s.slice(start, i));
      start = i + 1;
    }
  }
  if (start < s.length) result.push(s.slice(start));
  return result;
}

function imageValue(s) {
  const solid = /^Solid\(\s*(["'])(#[\da-f]{3}(?:[\da-f]{3})?)\1\s*\)$/i.exec(s);
  const path = solid?.[2] ?? literal(s);
  if (!path) return null;
  if (/^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(path)) {
    return {
      color: (path.length === 4 ? '#' + path.slice(1).replace(/./g, '$&$&') : path).toLowerCase(),
    };
  }
  return { path };
}

// PyMO right and bottom anchors measure the distance from the corresponding edge.
const positions = new Map(
  Object.entries({
    left: [4, 0, 0],
    center: [5, 50, 0],
    default: [5, 50, 0],
    right: [6, 0, 0],
    truecenter: [3, 50, 50],
    reset: [0, 0, 0],
    topleft: [0, 0, 0],
    top: [1, 50, 0],
    topright: [2, 0, 0],
    offscreenleft: [6, 100, 0],
    offscreenright: [4, 100, 0],
  }),
);

function createMedia({ files = [], asset, emit, report, expanded, width = 1280, height = 720 }) {
  const images = new Map(),
    audio = new Map(),
    slots = new Map(),
    stage = new Map();
  const paths = new Set(),
    transitions = new Map();
  const tags = new Map();
  function register(name, value) {
    if (!images.has(name)) {
      const [tag, ...attrs] = name.split(' ');
      if (!tags.has(tag)) tags.set(tag, []);
      tags.get(tag).push({ name, attrs: new Set(attrs) });
    }
    images.set(name, value);
  }
  let paired = '';
  for (const { rel, ext, base } of files) {
    paths.add(rel);
    if (/^(?:game\/)?images\//.test(rel) && pictures.has(ext)) {
      const key = normal(base).toLowerCase();
      register(key, images.has(key) ? false : { path: rel });
    } else if (/^(?:game\/)?audio\//.test(rel) && sounds.has(ext) && ident.test(base)) {
      const key = base.toLowerCase();
      if (!audio.has(key) || rel < audio.get(key)) audio.set(key, rel);
    }
  }
  // Explicit definitions override automatic names, even if the expression is unsupported.
  function define(s) {
    const m = /^image\s+([^=:]+)(?:=\s*(.+)|:)$/.exec(s);
    if (m) {
      register(normal(m[1]), imageValue(m[2] || ''));
      return true;
    }
    const a = /^define\s+audio\.([\p{L}\p{N}_]+)\s*=\s*(.+)$/u.exec(s);
    if (a) {
      audio.set(a[1], literal(a[2]));
      return true;
    }
    const t = /^define\s+(\w+)\s*=\s*((?:Dissolve|Fade)\(.*\))$/.exec(s);
    if (t) {
      transitions.set(t[1], t[2]);
      return true;
    }
    return false;
  }

  function source(path, dir) {
    if (!path || /[\[\]]/.test(path)) {
      report('动态素材路径需要手动指定');
      return '';
    }
    const key = path.toLowerCase().normalize('NFC');
    for (const candidate of [key, dir + '/' + key]) {
      if (paths.has(candidate)) return candidate;
      if (paths.has('game/' + candidate)) return 'game/' + candidate;
    }
    return path;
  }

  // Ren'Py prefers an exact name, then a unique superset sharing the most
  // attributes with the image currently on that tag.
  function resolve(raw, previous = '') {
    if (images.has(raw) || raw.startsWith('expression ')) return raw;
    const [tag, ...required] = raw.split(' '),
      old = previous.split(' ').slice(1);
    let score = -1,
      best = raw;
    for (const { name, attrs } of tags.get(tag) || []) {
      if (!required.every((a) => attrs.has(a))) continue;
      const n = old.reduce((sum, a) => sum + Number(attrs.has(a)), 0);
      if (n === score) best = '';
      if (n > score) {
        score = n;
        best = name;
      }
    }
    if (!best) report('图像属性对应多个候选，请补全名称：' + raw);
    return best;
  }

  function image(raw, folder) {
    if (!raw) return '';
    let entry;
    if (raw.startsWith('expression ')) entry = imageValue(raw.slice(11));
    else if (/^["']/.test(raw)) entry = imageValue(raw);
    else if (images.has(raw)) entry = images.get(raw);
    else if (raw === 'black' || raw === 'white')
      entry = { color: raw === 'black' ? '#000000' : '#ffffff' };
    else if (/^[\p{L}\p{N}_ -]+$/u.test(raw)) entry = { path: 'images/' + raw };
    if (entry === false) {
      report('images 中存在多个同名图像，请指定文件：' + raw);
      return '';
    }
    if (!entry) {
      report('动态图像或 ATL 需手动指定静态素材：' + raw);
      return '';
    }
    if (entry.color) {
      if (folder !== 'bg') {
        report('纯色图层需手动重建');
        return '';
      }
      return asset('color_' + entry.color.slice(1), folder, entry);
    }
    const path = source(entry.path, 'images');
    if (path) return asset(path, folder);
  }

  function transition(raw) {
    const s = transitions.get(raw) || raw;
    if (!s || s === 'None') return ['BG_NOFADE', 0];
    if (s === 'fade') return ['BG_FADE', 1000];
    if (s === 'dissolve') return ['BG_ALPHA', 500];
    const m = /^(Dissolve|Fade)\(([^()]*)\)$/.exec(s);
    if (m) {
      const parts = m[2].split(',').map((v) => seconds(v.trim()));
      const fade = m[1] === 'Fade';
      if (parts.length === (fade ? 3 : 1) && !parts.includes(null)) {
        return [fade ? 'BG_FADE' : 'BG_ALPHA', parts.reduce((a, b) => a + b, 0)];
      }
    }
    report('自定义转场已近似为 300 毫秒淡变：' + s);
    return ['BG_ALPHA', 300];
  }

  function position(raw) {
    if (positions.has(raw)) return positions.get(raw);
    const m = /^Position\((.*)\)$/.exec(raw);
    if (m) {
      const args = new Map(m[1].split(',').map((a) => a.split('=').map((t) => t.trim())));
      const coord = (s, dim) =>
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) ? (+s * 100) / (s.includes('.') ? 1 : dim) : NaN;
      const x = coord(args.get('xpos') ?? '0.5', width),
        y = coord(args.get('ypos') ?? '1.0', height);
      const mode = [
        [0, 0],
        [0.5, 0],
        [1, 0],
        [0.5, 0.5],
        [0, 1],
        [0.5, 1],
        [1, 1],
      ].findIndex(
        ([a, b]) => a === +(args.get('xanchor') ?? 0.5) && b === +(args.get('yanchor') ?? 1),
      );
      if (
        mode !== -1 &&
        [x, y].every((n) => Number.isFinite(n) && Math.abs(n) < 100000) &&
        [...args.keys()].every((k) => /^[xy](pos|anchor)$/.test(k))
      ) {
        return [
          mode,
          +([2, 6].includes(mode) ? 100 - x : x).toFixed(4),
          +(mode >= 4 ? 100 - y : y).toFixed(4),
        ];
      }
    }
    report('自定义定位或动画按底部居中处理：' + raw);
    return positions.get('center');
  }

  function display(cmd, tail, next) {
    const tokens = words(tail),
      clauses = new Map();
    let key = '';
    for (const t of tokens) {
      if (/^(?:at|as|onlayer|zorder|behind|with)$/.test(t)) key = t;
      else clauses.set(key, clauses.has(key) ? clauses.get(key) + ' ' + t : t);
    }
    const raw = clauses.get('') || '';
    if (
      /^(?:screen|layer|text)(?:\s|$)/.test(raw) ||
      (clauses.has('onlayer') && clauses.get('onlayer') !== 'master')
    )
      return report('自定义界面、文字图层或非主图层需手动重建');
    let effect = clauses.get('with');
    if (!effect && /^with\s+/.test(next)) {
      paired = next;
      effect = next.slice(4).trim();
    }
    const [style, ms] = transition(effect);
    if (cmd === 'scene') {
      stage.clear();
      if (clauses.has('at')) report('场景定位按原作画布铺满处理');
      const name = image(resolve(raw || 'black'), 'bg');
      if (name) emit('#bg ' + [name, style, ms].join(','));
      else emit('#chara_cls a,0');
      return;
    }
    let tag = clauses.get('as') || raw.split(' ')[0];
    if (expanded && tag === 'expression' && cmd === 'show' && imageValue(raw.slice(11))?.path) {
      tag = 'pymo-expression:' + raw;
      report('无 as 标签，暂按图片路径分配图层，请检查替换与隐藏');
    }
    if (!tag || tag === 'expression') return report('图层缺少固定标签，请手动指定 as 标签');
    if (!slots.has(tag)) slots.set(tag, slots.size);
    const slot = slots.get(tag);
    if (cmd === 'hide') {
      stage.delete(tag);
      emit('#chara_cls ' + slot + ',' + ms);
      return;
    }
    const old = stage.get(tag);
    const current = resolve(raw, old?.raw);
    const name = image(current, 'chara');
    if (!name) return;
    const pos = clauses.has('at')
      ? position(clauses.get('at'))
      : old?.pos || positions.get('center');
    let layer = old?.layer ?? 0;
    if (clauses.has('zorder') && /^-?\d{1,9}$/.test(clauses.get('zorder')))
      layer = Number(clauses.get('zorder'));
    else if (clauses.has('zorder')) report('动态图层顺序已忽略');
    if (clauses.has('behind')) report('behind 遮挡顺序需手动核对');
    stage.set(tag, { raw: current, pos, layer });
    const [mode, x, y] = pos;
    if (mode === 5 && y === 0) emit('#chara ' + [slot, name, x, layer, ms].join(','));
    else emit('#chara_y ' + [mode, slot, name, x, y, layer, ms].join(','));
  }

  function sound(cmd, tail) {
    const args = words(tail),
      channel = cmd === 'voice' ? 'voice' : args.shift();
    const folder = new Map([
      ['music', 'bgm'],
      ['sound', 'se'],
      ['audio', 'se'],
      ['voice', 'voice'],
    ]).get(channel);
    if (!folder || cmd === 'queue') return report('自定义通道或排队播放需手动处理');
    if (cmd === 'stop') {
      if (folder === 'voice') return report('PyMO 不支持主动停止语音');
      if (args.length) report('淡出已替换为立即停止');
      emit('#' + folder + '_stop');
      return;
    }
    const ref = args.shift() || '';
    const path = literal(ref) ?? audio.get(ref.replace(/^audio\./, ''));
    if (!path || args.some((t) => /^([+%*]|if|else)$/.test(t)))
      return report('音频需使用静态文件名或已定义的 audio 别名');
    if (args.some((t) => t !== 'loop' && t !== 'noloop') || (folder === 'voice' && args.length))
      report('音量、淡入淡出及其他播放选项需手动核对');
    if (path.startsWith('<')) report('音频裁剪或循环区间已忽略，将播放完整文件');
    const file = source(path.replace(/^(?:<[^>]*>\s*)+/, ''), 'audio');
    if (!file) return;
    const name = asset(file, folder);
    if (!name) return;
    const loop = args.includes('loop') || (!args.includes('noloop') && folder === 'bgm');
    emit(folder === 'voice' ? '#vo ' + name : '#' + folder + ' ' + name + ',' + Number(loop));
  }

  function run(s, next = '') {
    const consumed = paired === s;
    paired = '';
    const m = /^(scene|show|hide|with|play|stop|voice|queue|pause)(?:\s+(.+))?$/.exec(s);
    if (m) {
      const [, cmd, tail = ''] = m;
      if (cmd === 'with') {
        if (!consumed && tail !== 'None') report('独立转场未紧跟图像指令，请手动核对');
      } else if (cmd === 'pause') {
        const ms = seconds(tail);
        if (!tail) emit('#waitkey');
        else if (ms === null) report('等待时间需为非负秒数');
        else emit('#wait ' + ms);
      } else if (['show', 'hide', 'scene'].includes(cmd)) display(cmd, tail, next);
      else sound(cmd, tail);
      return true;
    }
    const call = /^\$\s*renpy\.(movie_cutscene|pause)\(\s*(.*?)\s*\)$/.exec(s);
    if (!call) return false;
    if (call[1] === 'pause') return run(('pause ' + call[2]).trim());
    const file = source(literal(call[2]), 'movies');
    const name = file && asset(file, 'video');
    if (name) emit('#movie ' + name);
    return true;
  }
  return { define, run };
}

module.exports = { createMedia };
