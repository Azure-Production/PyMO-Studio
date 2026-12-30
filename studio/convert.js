'use strict';

// Convert decoded, plain-text scenarios only. No source expressions are executed.
// Asset names refer to PyMO resources without their file extension.
function split(s, sep) {
  const parts = [];
  let start = 0, quote = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') quote = !quote;
    if (!quote && s[i] === sep) { parts.push(s.slice(start, i).trim()); start = i + 1; }
  }
  parts.push(s.slice(start).trim());
  return parts;
}
const unquote = s => (s || '').trim().replace(/^"(.*)"$/, '$1');
const clean = s => String(s).replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').trim();
// PyMO's split_parameter has no quoting or comma escape.
const field = s => clean(s).replace(/,/g, '，');
const uint = s => /^\d+$/.test(s) && Number.isSafeInteger(+s) && +s <= 2147483647;
const integer = s => /^-?\d+$/.test(s) && uint(String(Math.abs(+s)));
const id = s => /^[\p{L}\p{N}_\-.]+$/u.test(s || '') && !/^\.+$/.test(s);
const opposite = { '=': '!=', '!=': '=', '>=': '<', '<=': '>', '<': '>=', '>': '<=' };

function convert(text, format, options = {}) {
  const kind = String(format).toLowerCase();
  if (!options.hybrid || typeof text !== 'string' || !['ons','kag','renpy'].includes(kind))
    return compile(text, kind, options);
  const original = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  if (kind === 'ons' && require('./pons').chapters(original, options.language || 'cn'))
    return compile(text, kind, options);
  const stage = require('./hybrid-' + kind).expand(text, options);
  const { lineMap, stats } = stage;
  const params = { ...options, expanded: true };
  if (kind === 'renpy' && options.sources) {
    let cursor = 0;
    params.sources = options.sources.map(src => {
      while (cursor < lineMap.length && lineMap[cursor] < src.line) cursor++;
      return { ...src, line: cursor + 1, originalLine: src.line };
    });
    if (options.trace) require('./trace').apply(stage, original, options);
  }
  params.sourceLine = n => lineMap[n-1] || n;
  const result = compile(stage.text, kind, params);
  for (const issue of result.issues) {
    issue.line = params.sourceLine(issue.line);
    issue.source = original[issue.line-1] || '';
  }
  result.issues.sort((a,b) => a.line-b.line);
  result.hybrid = stats;
  return result;
}

function compile(text, format, options) {
  const kind = String(format).toLowerCase();
  if (kind !== 'ons' && kind !== 'kag' && kind !== 'renpy') throw new RangeError('请选择 ons、kag 或 renpy 格式');
  if (typeof text !== 'string') throw new TypeError('请传入已解码的明文脚本');
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const pons = kind === 'ons' && require('./pons');
  const profile = pons && pons.chapters(lines, options.language || 'cn');
  const sections = [['start', 0]];
  let ponsStats;
  const out = [], issues = [], assets = [], references = [];
  const labels = new Map(), used = new Set(), paths = new Map(), names = new Set();
  const numAliases = new Map(), stringAliases = new Map(), effects = new Map();
  const sprites = new Map(), waves = new Map();
  const resolveAsset = typeof options.resolveAsset === 'function' ? options.resolveAsset : null;
  const resolveScript = typeof options.resolveScript === 'function' ? options.resolveScript : null;
  const routes = options.routes instanceof Map ? options.routes : null;
  // PyMO switches files by name only. The caller and all converted destinations
  // share a map of KAG label numbers; use a reserved global across #change.
  function routeId(to) {
    if (!routes.has(to)) routes.set(to, routes.size + 1);
    return routes.get(to);
  }
  function transfer(file, to, call = false) {
    if (to) emit('#set SPYMO_KAG_TARGET,' + routeId(to));
    emit((call ? '#call ' : '#change ') + file);
  }
  const key = label => kind === 'ons' ? label.toLowerCase() : label;
  let line = 1, serial = 0, speaker = '', endLabel = '';
  const width = +options.width > 0 ? +options.width : 800;
  const height = +options.height > 0 ? +options.height : 600;
  const pct = (n, size) => +(100 * n / size).toFixed(4);
  const emit = s => out.push(s);
  function report(message, at = line) {
    const source = lines[at - 1] || '';
    issues.push({ line: at, source, message });
    emit('; [第 ' + (options.sourceLine?.(at) ?? at) + ' 行] ' + message + '：' + clean(source));
  }
  function labelName(raw) {
    const v = raw.trim().replace(/^\*/, '').split(kind === 'ons' ? /[;:\s]/ : /[|\s]/)[0];
    return id(v) ? v : '';
  }
  if(kind!=='renpy')for (const s of lines) if (s.trim().startsWith('*')) used.add(key(labelName(s)));
  function fresh() {
    let n;
    do { n = '__pymo_' + ++serial; } while (used.has(key(n)));
    used.add(key(n));
    return n;
  }
  function stop() { emit('#goto ' + (endLabel ||= fresh())); }
  function label(raw) {
    const n = labelName(raw);
    if (!n) return report('标签格式无效');
    if (labels.has(key(n))) return report('标签重复，保留首次定义');
    labels.set(key(n), n);
    emit('#label ' + n);
    if (kind === 'kag' && raw.includes('|')) {
      const title = raw.slice(raw.indexOf('|') + 1).trim();
      if (title) emit('#title ' + clean(title));
    }
  }
  function jump(to, cond = '', at = line) {
    if (!id(to)) return report('需要静态标签', at);
    references.push({ index: out.length, to, cond, at });
    emit('');
  }
  function say(raw, actor = speaker) {
    let s = clean(raw);
    const tag = /^(?:【([^】]{1,48})】|\[([^\]]{1,48})\]|([^「『]{1,16})(?=[「『]))\s*(.*)$/.exec(s);
    if (tag && (!profile || !tag[3] || /^[\p{L}]{1,5}[「『].*[」』]$/u.test(s)) && (!actor || tag[1] || tag[2])) {
      actor = tag[1] || tag[2] || tag[3];
      s = tag[4];
      if (!s) { speaker = actor; return; }
    }
    if (!s) return;
    if (!profile && /[,]/.test(s + actor)) report('PyMO 不支持参数转义，半角逗号已换成全角');
    if (kind === 'ons' && /(?:\$|%)\w/.test(s)) report('台词中的变量已保留为文字，请手动替换');
    emit('#say ' + (field(actor) ? field(actor) + ',' : '') + field(s));
    speaker = '';
  }
  function staticString(raw) {
    const parts = split(raw || '', '+');
    const values = parts.map(part => /^"[^"]*"$/.test(part) ? unquote(part) : options.expanded && part.startsWith('$') ? undefined : stringAliases.get(part.toLowerCase()));
    return values.includes(undefined) || values.reduce((n,s)=>n+s.length,0)>4096 ? null : values.join('');
  }
  function asset(raw, folder, meta = {}) {
    let source = kind === 'ons' ? staticString(raw) ?? unquote(raw) : unquote(raw);
    if (kind === 'ons' && /^:[^;]+;/.test(source)) {
      const mode = /^:([alrc]|#[a-f\d]{6})?(?:\/(\d+)(?:,[^;]*)?)?;/i.exec(source);
      if (!mode) report('特殊透明或动画图层按静态图片转换，请检查素材');
      else if (folder === 'chara') {
        if (mode[1]) meta.transparency = mode[1].toLowerCase();
        if (+mode[2] > 1 && +mode[2] <= 1024) {
          meta.cells = +mode[2];
          report('多帧立绘按首帧导入，请核对动画');
        }
      }
      source = source.slice(source.indexOf(';') + 1);
    }
    source = source.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/{2,}/g, '/');
    if (!source || /^(?:\/|&|%|\$|#)/.test(source) || /[:<>"|?*\x00-\x1f]/.test(source) || /[$%][\w(]/.test(source) ||
        source.split('/').some(p => !p || /[. ]$/.test(p) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) {
      report('动态、绝对或不安全的素材路径，请手动指定'); return '';
    }
    const k = [folder,source.toLowerCase(),meta.transparency,meta.cells,meta.color].join('|');
    let base = source.split('/').pop().replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[^\p{L}\p{N}_-]/gu, '_') || 'asset';
    if(kind==='renpy'){
      base=base.slice(0,90);
      if(/^(?:null|__proto__|prototype|constructor|con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base))base='_'+base;
      if(paths.has(k))return paths.get(k);
    }
    if (profile && paths.has(k)) return paths.get(k);
    const resolved = resolveAsset?.({ source, folder, name:base, ...meta, ...(profile ? {pons:true} : {}) });
    if (profile && resolved === null) {
      report('缺少素材，已跳过本条媒体指令：' + source);
      return '';
    }
    if (paths.has(k)) return paths.get(k);
    let name = base, i = 1;
    if (typeof resolved === 'string' && resolved.trim() && !/[\x00-\x1f,\\/]/.test(resolved)) name = resolved;
    else {
      if (resolveAsset && !meta.color) report('未匹配素材：' + source);
      while (names.has(folder + '/' + name.toLowerCase())) name = base + '_' + ++i;
      if (name !== base) report('同名素材已重命名为 ' + name);
    }
    names.add(folder + '/' + name.toLowerCase());
    paths.set(k, name);
    assets.push({ source, folder, name, ...meta });
    return name;
  }
  function media(raw, folder, loop) {
    const n = asset(raw, folder);
    const cmd = { bgm: 'bgm', se: 'se', voice: 'vo', video: 'movie' }[folder];
    if (n) emit('#' + cmd + ' ' + n + (folder === 'bgm' || folder === 'se' ? ',' + Number(loop) : ''));
  }
  function background(raw, effect) {
    let n;
    if (kind === 'ons' && /^(black|white|#[0-9a-f]{6})$/i.test(raw)) {
      n = raw.toLowerCase().replace('#', 'color_');
      const color = n === 'black' ? '#000000' : n === 'white' ? '#ffffff' : raw.toLowerCase();
      n = asset(n,'bg',{color});
    } else n = asset(raw, 'bg');
    if (n) emit('#bg ' + n + ',' + effect);
  }
  function chara(slot, raw, x, y, layer, duration = 0, hidden = false) {
    const n = asset(raw, 'chara');
    if (!n) return;
    if (!uint(slot) || !integer(x) || !integer(y) || !integer(layer)) return report('图层编号或坐标需要整数');
    const command = '#chara_y 0,' + [slot, n, pct(x, width), pct(y, height), layer, duration].join(',');
    if (kind === 'ons') sprites.set(slot, command);
    if (!hidden) emit(command);
  }
  const voicePath = file => /(?:^|["\\/])(?:voices?|vo|cv|vocal|voc|koe|v|语音|語音|音声|ボイス)\d*[\\/]/i.test(file || '');
  const isVoiceChannel = channel => channel != null && (String(options.voiceChannel ?? '') === String(channel) || (profile && /^[0-4]$/.test(channel)));
  function variable(s) {
    s = (s || '').trim();
    if (kind === 'ons') {
      const m = /^%(\w+)$/.exec(s);
      if (m) {
        const num = numAliases.get(m[1].toLowerCase()) ?? m[1];
        if (uint(num)) return 'F' + Number(num);
      }
    } else {
      const m = /^(f|sf|tf)\.([\p{L}_][\p{L}\p{N}_]*)$/u.exec(s);
      if (m) return ({ f: 'F_', sf: 'S_', tf: 'T_' })[m[1]] + m[2];
    }
    return '';
  }
  function value(s) {
    s = (s || '').trim();
    if (integer(s)) return String(+s);
    if (kind === 'ons' && numAliases.has(s.toLowerCase())) return numAliases.get(s.toLowerCase());
    if (kind === 'kag' && /^(true|false)$/.test(s)) return s === 'true' ? '1' : '0';
    return variable(s);
  }
  function assign(op, target, rhs) {
    const v = variable(target), n = value(rhs);
    if (!v || !n) return report('该赋值需要静态整数或数值变量');
    if (n[0] === '-') {
      if (op === 'set') emit('#set ' + v + ',0');
      emit((op === 'sub' ? '#add ' : '#sub ') + v + ',' + n.slice(1));
    } else emit('#' + op + ' ' + v + ',' + n);
  }
  function condition(raw, invert = false) {
    const str = (raw || '').trim().replace(/^\((.*)\)$/, '$1').trim();
    const m = /^([^\s<>=!]+)\s*(===|!==|==|!=|<>|<=|>=|<|>|=)\s*([^\s<>=!]+)$/.exec(str);
    if (!m) {
      const v = variable(str.replace(/^!\s*/, ''));
      return v ? v + ((str.startsWith('!') !== invert) ? '=0' : '!=0') : '';
    }
    const v = variable(m[1]);
    let n = value(m[3]);
    if (!v || !n) return '';
    let op = ({ '===': '=', '==': '=', '!==': '!=', '<>': '!=' })[m[2]] || m[2];
    if (invert) op = opposite[op];
    if (n.startsWith('-')) {
      const tmp = fresh(); emit('#set ' + tmp + ',0'); emit('#sub ' + tmp + ',' + n.slice(1)); n = tmp;
    }
    return v + op + n;
  }
  function choices(items, storeIn) {
    if (!items.length || items.some(x => !x.text || (!storeIn && !x.file && !id(x.to)))) return report('选项缺少文字或目标标签');
    emit('#sel ' + items.length);
    for (const x of items) emit(clean(x.text));
    if (storeIn) emit('#set ' + storeIn + ',FSEL');
    else {
      const transfers = [];
      items.forEach((x, i) => {
        if (!x.file) return jump(x.to, 'FSEL=' + i, x.line);
        const label = fresh();
        emit('#if FSEL=' + i + ',goto ' + label);
        transfers.push({...x,label});
      });
      for (const x of transfers) { emit('#label ' + x.label); transfer(x.file, x.to); }
    }
  }
  const instant = 'BG_NOFADE,0';
  function onsTransition(args) {
    if (args.length === 0 || args[0] === '0' || args[0] === '1') return instant;
    if (args[0] === '10' && uint(args[1])) return 'BG_ALPHA,' + args[1];
    if (effects.has(args[0])) return effects.get(args[0]);
    report('未知转场按 300 毫秒淡变处理'); return 'BG_ALPHA,300';
  }
  function ons(raw) {
    let s = raw.trim();
    if (!s) return;
    if (s[0] === ';') { emit(s); return; }
    if (s[0] === '*') { label(s); return; }
    if (/^!s(?:d|\d+)$/i.test(s)) return;
    if (/^![wd]\d+$/i.test(s) && uint(s.slice(2))) return emit('#wait ' + s.slice(2));
    if (/^[^\x00-\x7f]|^\[|^\x60/.test(s) || (/[@\\]$/.test(s) && !/^[a-z]+\s+["%$*]/i.test(s))) {
      s = s.replace(/^\x60/, '').replace(/(?:[@\\]|\/)+$/, '');
      s.split(/[@\\]/).forEach(piece => say(piece)); return;
    }
    const m = /^_?([a-z][\w]*)\b\s*(.*)$/i.exec(s);
    if (!m) return report('未识别的 ONS 行');
    const cmd = m[1].toLowerCase(), rest = m[2];
    const a = split(rest, ',').map(arg => numAliases.get(arg.toLowerCase()) ?? arg);
    if (cmd === 'game') { if (used.has('start')) jump('start'); return; }
    if (cmd === 'end') return stop();
    if (cmd === 'reset') { report('重启已替换为跳转，需手动重置变量'); return jump('start'); }
    if (cmd === 'goto' && /^\*\S+$/.test(rest)) return jump(rest.slice(1));
    if (cmd === 'tablegoto' || cmd === 'tablegoto1') {
      const index = value(a.shift());
      if (!index || !a.length || a.some(t => !t.startsWith('*') || !id(t.slice(1)))) return report('跳转表需要静态标签和数值索引');
      const offset = Number(cmd === 'tablegoto1');
      if (integer(index)) {
        const target = a[Number(index) - offset];
        if (target) jump(target.slice(1));
      } else a.forEach((target, i) => jump(target.slice(1), index + '=' + (i+offset)));
      return;
    }
    if (cmd === 'if' || cmd === 'notif') {
      const match = /^(\S+?\s*(?:==|!=|<>|<=|>=|<|>|=)\s*[^\s]+)\s+(?:then\s+)?(.+)$/i.exec(rest);
      if (!match || /[&|]/.test(match[1])) return report('条件表达式无法转译');
      const go = /^goto\s+\*(\S+)$/i.exec(match[2]);
      const test = condition(match[1], (cmd === 'notif') !== !go);
      if (!test) return report('条件表达式无法转译');
      if (go) return jump(go[1], test);
      if (!/^(mov|add|sub|inc|dec|bg|bgm|bgmonce|mp3(?:loop)?|wave|dwave(?:loop)?|ld|cl|lsp|csp|voice|se|wait|delay|end)\b/i.test(match[2])) return report('条件后的动作无法转译');
      const skip = fresh(); emit('#if ' + test + ',goto ' + skip); ons(match[2]); emit('#label ' + skip); return;
    }
    if (cmd === 'numalias' && a.length === 2 && /^\w+$/.test(a[0]) && uint(a[1])) { numAliases.set(a[0].toLowerCase(), a[1]); return; }
    if ((cmd === 'stralias' && /^[\p{L}\w]+$/u.test(a[0]) || ['mov','add'].includes(cmd) && /^\$[\w\p{L}]+$/u.test(a[0])) && a.length === 2) {
      const k = a[0].toLowerCase(), literal = staticString(a[1]);
      if (literal === null || (cmd === 'add' && (!stringAliases.has(k) || stringAliases.get(k).length + literal.length > 4096))) {
        stringAliases.delete(k); return report('动态字符串表达式需要人工处理');
      }
      stringAliases.set(k, (cmd === 'add' ? stringAliases.get(k) : '') + literal);
      return;
    }
    if (cmd === 'effect' && uint(a[0]) && a[1] === '10' && uint(a[2])) { effects.set(a[0], 'BG_ALPHA,' + a[2]); return; }
    if (cmd === 'effect' && uint(a[0]) && /^(?:[2-9]|1[1-4])$/.test(a[1]) && uint(a[2])) {
      effects.set(a[0], 'BG_ALPHA,' + a[2]);
      if (!profile) report('特殊转场按原时长淡变处理');
      return;
    }
    if (cmd === 'effect' && /^(15|18)$/.test(a[1]) && a[3]) {
      asset(a[3], 'system');
      if (uint(a[2])) effects.set(a[0], 'BG_ALPHA,' + a[2]);
      return report('遮罩已保留，转场按淡变处理');
    }
    if (cmd === 'setwindow' || cmd === 'setwindow2' || cmd === 'setwindow3' || cmd === 'btndef' || cmd === 'setcursor') {
      const file = a[cmd === 'setcursor' ? 1 : cmd === 'setwindow' || cmd === 'setwindow3' ? 11 : 0];
      if (file && !/^#/.test(file) && file.toLowerCase()!=='clear') asset(file,'system');
      return report('系统界面布局、按钮与光标需要手动配置');
    }
    if (['mov','add','sub'].includes(cmd) && a.length === 2) return assign(cmd === 'mov' ? 'set' : cmd, a[0], a[1]);
    if (['inc','dec'].includes(cmd)) return assign(cmd === 'inc' ? 'add' : 'sub', rest, '1');
    if (cmd === 'rnd' || cmd === 'rnd2') {
      const v = variable(a[0]), lo = cmd === 'rnd' ? '0' : a[1], hi = cmd === 'rnd' ? String(+a[1] - 1) : a[2];
      if (!v || !uint(lo) || !uint(hi) || +hi < +lo) return report('随机数范围无效');
      return emit('#rand ' + [v,lo,hi].join(','));
    }
    if (cmd === 'select' || cmd === 'selnum') {
      if (cmd === 'selnum') {
        const v = variable(a.shift());
        if (!v || a.some(t => !/^".*"$/.test(t))) return report('需要数值变量和静态选项');
        return choices(a.map(t => ({ text: unquote(t) })), v);
      }
      if (a.length % 2 || a.some((v,i) => i % 2 ? !/^\*\S+$/.test(v) : !/^".*"$/.test(v))) return report('请检查 select 选项和标签配对');
      return choices(a.filter((_,i) => !(i%2)).map((t,i) => ({ text: unquote(t), to: a[2*i+1].slice(1), line })));
    }
    if (cmd === 'bg') return background(a[0], onsTransition(a.slice(1)));
    if (cmd === 'ld' && /^[lcr]$/i.test(a[0]) && a[1]) {
      const slot = 'lcr'.indexOf(a[0].toLowerCase()), n = asset(a[1], 'chara');
      if (n) emit('#chara ' + [slot,n,25 * (slot+1),slot,onsTransition(a.slice(2)).split(',')[1]].join(',')); return;
    }
    if (cmd === 'cl' && /^[lcra]$/i.test(a[0])) {
      const pos = a[0].toLowerCase(); return emit('#chara_cls ' + (pos === 'a' ? 'a' : 'lcr'.indexOf(pos)) + ',' + onsTransition(a.slice(1)).split(',')[1]);
    }
    if (/^lsph?2?$/.test(cmd)) {
      if (cmd.endsWith('2')) report('比例、旋转及中心点请手动校对');
      else if (a[4] && a[4] !== '255') report('图层透明度需要手动调整');
      return chara(a[0], a[1], a[2], a[3], 999 - Number(a[0]), 0, cmd.includes('h'));
    }
    if (/^vsp2?$/.test(cmd) && uint(a[0])) {
      if (a[1] === '0') return emit('#chara_cls ' + a[0] + ',0');
      if (a[1] === '1' && sprites.has(a[0])) return emit(sprites.get(a[0]));
      return report('无法确定要显示的立绘');
    }
    if (cmd === 'amsp' && uint(a[0]) && integer(a[1]) && integer(a[2])) {
      if (a[3] && a[3] !== '255') report('图层透明度需要手动调整');
      return emit('#chara_pos ' + [a[0], pct(a[1],width), pct(a[2],height), 0].join(','));
    }
    if (/^csp2?$/.test(cmd) && (a[0] === '-1' || uint(a[0]))) {
      if (a[0] === '-1') sprites.clear(); else sprites.delete(a[0]);
      return emit('#chara_cls ' + (a[0] === '-1' ? 'a' : a[0]) + ',0');
    }
    if (cmd === 'print' && /^(0|1)$/.test(rest)) return;
    if (['bgm','mp3loop','mp3save','play','mp3','bgmonce','playonce'].includes(cmd)) return media(a[0], 'bgm', ['bgm','mp3loop','play'].includes(cmd));
    if (cmd === 'loopbgm' && a.length === 2) {
      asset(a[0], 'bgm'); report('已保留序奏素材，播放时直接进入循环段');
      return media(a[1], 'bgm', true);
    }
    if (cmd === 'loopbgmstop') return emit('#bgm_stop');
    if (['bgmstop','mp3stop','playstop'].includes(cmd)) return emit('#bgm_stop');
    if (['dwaveplay','dwaveplayloop'].includes(cmd)) {
      const clip = waves.get(a[0]);
      if (!clip) return report('找不到 dwaveload 载入的音频');
      return emit(clip.vo ? '#vo ' + clip.name : '#se ' + clip.name + ',' + Number(cmd.endsWith('loop')));
    }
    if (['wave','waveloop','se','voice','dwave','dwaveloop','dwaveload'].includes(cmd)) {
      const channel = cmd.startsWith('dwave');
      const file = a[channel ? 1 : 0];
      const vo = cmd === 'voice' || (channel && isVoiceChannel(a[0])) || voicePath(staticString(file) ?? file) ||
        (!profile && channel && /^(?:w\d*|wn)[\\/]/i.test(staticString(file) || ''));
      if (cmd === 'dwaveload') {
        const name = asset(file, vo ? 'voice' : 'se');
        if (name) waves.set(a[0], {name, vo}); else waves.delete(a[0]);
        return;
      }
      return media(file, vo ? 'voice' : 'se', cmd.endsWith('loop'));
    }
    if (['wavestop','dwavestop','sestop'].includes(cmd)) { if (cmd === 'dwavestop') report('PyMO 会停止所有音效，请检查通道'); return emit('#se_stop'); }
    if (cmd === 'stop') { emit('#bgm_stop'); return emit('#se_stop'); }
    if (cmd === 'movie' || cmd === 'mpegplay' || cmd === 'avi') {
      if (a[0].toLowerCase() === 'stop') return report('视频中断需人工处理');
      if (a.slice(1).some(x=>/^(?:async|loop|pos)$/i.test(x))) report('视频已改为完整播放一次');
      return media(a[0], 'video');
    }
    if (['wait','delay'].includes(cmd) && uint(a[0])) return emit('#wait ' + a[0]);
    if (cmd === 'click' || cmd === 'lrclick') return emit('#waitkey');
    if (cmd === 'textoff') return emit('#text_off');
    if (cmd === 'caption') return emit('#title ' + clean(unquote(rest)));
    if (/^quake[xy]?$/.test(cmd)) { if (rest || cmd !== 'quake') report('震动已使用 PyMO 默认强度和方向'); return emit('#quake'); }
    if (cmd === 'return' || cmd === 'gosub' || cmd === 'selgosub') return report('PyMO 仅支持跨脚本调用，请将子程序另存为脚本后使用 #call / #ret');
    report('未支持的 ONS 指令或参数：' + cmd);
  }
  function runOns() {
    const dialog = pons.dialogue({
      say(s, i) { line = i + 1; say(s); },
      wait(ms, i) { line = i + 1; ons('!w'+ms); },
    });
    if (profile) {
      function command(s,i) { line=i+1; ons(split(s,';')[0]); }
      for (let i=0; i<profile.groups[0].chapters[0].begin; i++) {
        if (/^\s*(?:numalias|effect)\s/i.test(lines[i])) command(lines[i],i);
        if (/^\s*game\b/i.test(lines[i])) break;
      }
      ponsStats=pons.compile(profile,lines,{
        dialog,emit,command,report,voice:isVoiceChannel,setLine(i) {line=i+1;},
        section(name) {
          if (options.multiScript) sections.push([name,out.length]);
          else emit('#label ons_'+name);
        },
        go(name) { emit(options.multiScript ? '#change '+name : '#goto ons_'+name); },
      });
      return;
    }
    const wrapped=options.pons || lines.slice(0,32).some(s=>/^\s*;.*ponscripter/i.test(s));
    for (let i = 0; i < lines.length; i++) {
      let s = lines[i].trim();
      if (!s) continue;
      if (s.startsWith('^') || (wrapped && (/^[^\x00-\x7f]/.test(s) || /^[@\\]/.test(s))) || /^!(?:s(?:d|\d+)|[wd]\d+)(?!\d)(?!\s*:).+/i.test(s)) {
        dialog.feed(s,i);continue;
      }
      dialog.flush();
      line = i + 1;
      if (/^[^\x00-\x7f]|^[;\x60\[]/.test(s)) { ons(s); continue; }
      s = split(s,';')[0];
      if (/^(?:select|selnum)\b/i.test(s)) {
        while (i + 1 < lines.length && /,$/.test(s) && /^\s*(?:"|\*)/.test(lines[i+1])) s += split(lines[++i],';')[0];
      }
      const parts = split(s, ':');
      if (parts.length > 1 && /^(?:if|notif)\b/i.test(s)) {
        const m = /^(if|notif)\s+(\S+?\s*(?:==|!=|<>|<=|>=|<|>|=)\s*\S+)\s+(.+)$/i.exec(parts[0]);
        const c = m && condition(m[2], m[1].toLowerCase() === 'if');
        if (!c) { report('复合条件行无法转译'); continue; }
        const skip = fresh(); emit('#if ' + c + ',goto ' + skip); parts[0] = m[3]; parts.forEach(ons); emit('#label ' + skip);
      } else parts.forEach(ons);
    }
    dialog.flush();
  }
  function runKag() {
    let textBuffer = '', link = null, links = [], block = '', blockLine = 0;
    const branch = [];
    const videos = new Map();
    function destination(storage, target, call = false) {
      if (target && !id(target)) return null;
      if (!storage && !call) return target ? {to:target} : null;
      if (storage && /^(?:[&%$]|[\\/])|[:<>"|?*\x00-\x1f]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(storage)) return null;
      const file = !storage ? options.scriptName : resolveScript ? resolveScript(storage,target) : storage.replace(/\.(?:ks|kag)$/i, '');
      if (typeof file !== 'string' || !file.trim() || /[\x00-\x1f,\\/]/.test(file)) return null;
      if (!call && target && file === options.scriptName) return {to:target};
      if (target && !routes) return null;
      return {file, to:target};
    }
    function flush() { if (textBuffer.trim()) say(textBuffer); textBuffer = ''; }
    function flushLinks() { if (links.length) choices(links); links = []; }
    function addText(s) {
      if (!s) return;
      if (block) { emit('; ' + clean(s)); return; }
      if (link) { link.text += s; return; }
      if (!s.trim() && !textBuffer) return;
      flushLinks(); textBuffer += s;
    }
    function tag(raw) {
      const m = /^([\w/]+)(?:\s+([\s\S]*))?$/.exec(raw.trim());
      if (!m) { flush(); return report('标签格式无效'); }
      const cmd = m[1].toLowerCase(), rest = m[2] || '';
      if (block) { emit('; ' + clean(raw)); if (cmd === block) block = ''; return; }
      if (['iscript','macro','ignore','hact'].includes(cmd)) {
        flush(); flushLinks(); blockLine = line;
        block = ({iscript:'endscript',macro:'endmacro',ignore:'endignore',hact:'endhact'})[cmd];
        return report('已跳过需人工迁移的代码块：' + cmd);
      }
      const a = Object.create(null);
      const attr = /\s*([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gy;
      let pos = 0;
      while (pos < rest.length) {
        attr.lastIndex = pos;
        const pair = attr.exec(rest);
        if (!pair) { report('存在无法解析的标签参数'); if (!['if','elsif','else','endif'].includes(cmd)) return; a.exp = ''; break; }
        a[pair[1].toLowerCase()] = pair[2] ?? pair[3] ?? pair[4]; pos = attr.lastIndex;
      }
      if (a.cond !== undefined) return report('含 cond 条件的标签需要人工转译');
      if (cmd === 'r') { if (textBuffer || link) addText('　'); return; }
      if (['p','l','cm','ct','er','resetfont','resetstyle'].includes(cmd)) { if (!link) flush(); return; }
      if (cmd === 'endlink' || cmd === '/link') {
        if (!link) return report('找不到 link 开始标签');
        if ((link.to || link.file) && link.text.trim()) links.push(link); else report('选项不完整或找不到目标脚本', link.line);
        link = null; return;
      }
      if (link) { report('选项内嵌标签需人工处理'); return; }
      flush();
      const target = (a.target || '').replace(/^\*/, '');
      if (cmd === 'link' || cmd === 'glink' || cmd === 'button') {
        if (a.graphic) asset(a.graphic,'system');
        const x = { line, text: a.text || a.hint || '', ...destination(a.storage,target) };
        if (cmd === 'link') link = x;
        else if ((x.to || x.file) && x.text) links.push(x);
        else report('无文字按钮或未解析的选项需人工处理');
        return;
      }
      if (cmd === 's' && links.length) return flushLinks();
      flushLinks();
      if (cmd === 'if' || cmd === 'elsif' || cmd === 'else' || cmd === 'endif') {
        if (cmd === 'if') branch.push({ end: fresh(), next: '', line });
        const b = branch[branch.length-1];
        if (!b) return report('条件块缺少 if');
        if (cmd === 'endif') {
          if (b.next) emit('#label ' + b.next);
          emit('#label ' + b.end); branch.pop(); return;
        }
        if (cmd !== 'if') {
          if (!b.next) return report('else 之后不能再有其他分支');
          emit('#goto ' + b.end); emit('#label ' + b.next); b.next = '';
        }
        if (cmd !== 'else') {
          b.next = fresh();
          const test = condition(a.exp, true);
          if (test) emit('#if ' + test + ',goto ' + b.next);
          else { report('条件表达式无法转译，运行时将跳过整个条件块'); emit('#goto ' + b.end); }
        }
        return;
      }
      if (cmd === 'eval') {
        const exp = (a.exp || '').trim().replace(/;$/, '').trim();
        const z = /^(\S+?)\s*(\+\+|--|\+=|-=|=)\s*(.*)$/.exec(exp);
        if (z && (!['++','--'].includes(z[2]) || !z[3])) return assign(({ '=':'set','++':'add','--':'sub','+=':'add','-=':'sub' })[z[2]], z[1], z[2] === '++' || z[2] === '--' ? '1' : z[3]);
        return report('未支持的 TJS 表达式');
      }
      if (cmd === 'jump' || cmd === 'call') {
        const dest = destination(a.storage,target,cmd === 'call');
        if (!dest) return report('找不到目标脚本或标签，跨文件跳转请使用整组自动导入');
        if (!dest.file) return jump(dest.to);
        return transfer(dest.file, dest.to, cmd === 'call');
      }
      if (cmd === 'return' && !a.storage && !a.target) return emit('#ret');
      if (cmd === 's' || cmd === 'end' || cmd === 'close') { if (cmd === 's') report('独立停止指令已按脚本结束处理'); return stop(); }
      if (cmd === 'wait' && uint(a.time)) return emit('#wait ' + a.time);
      if (cmd === 'click' || cmd === 'waitclick') return emit('#waitkey');
      if (cmd === 'wse') return emit('#wait_se');
      if (cmd === 'title' && (a.name || a.text)) return emit('#title ' + clean(a.name || a.text));
      if (cmd === 'name' || cmd === 'ch' && a.name) { speaker = a.text || a.name || ''; return; }
      if (cmd === 'ch' && a.text) return addText(a.text);
      if (cmd === 'quake') { if (rest) report('震动参数已换成默认值'); return emit('#quake'); }
      if (cmd === 'position' && a.frame || cmd === 'graph' && a.storage || cmd === 'trans' && a.rule) {
        asset(cmd === 'position' ? a.frame : cmd === 'graph' ? a.storage : a.rule, 'system');
        return report('已记录界面、行内图片或遮罩素材，请手动配置');
      }
      if (cmd === 'openvideo' || cmd === 'preparevideo') {
        if (a.storage) videos.set(a.slot || '0', asset(a.storage,'video'));
        return;
      }
      if (cmd === 'playvideo' && !a.storage) {
        const n = videos.get(a.slot || '0');
        return n ? emit('#movie ' + n) : report('没有找到 openvideo 指定的视频');
      }
      if (cmd === 'closevideo') { videos.delete(a.slot || '0'); return; }
      if (['playbgm','fadeinbgm','bgm','playse','fadeinse','se','vo','voice','playvoice','playvideo','movie','video'].includes(cmd) && a.storage) {
        const se = cmd.endsWith('se');
        const folder = cmd.endsWith('bgm') ? 'bgm' : se && !voicePath(a.storage) && !isVoiceChannel(a.buf) ? 'se' : se || cmd.endsWith('voice') || cmd === 'vo' ? 'voice' : 'video';
        if (cmd.startsWith('fade') || a.volume || a.buf) report('淡入、音量及通道设置需要人工检查');
        const loop = a.loop === undefined ? folder === 'bgm' : /^(true|yes|1)$/i.test(a.loop);
        return media(a.storage, folder, loop);
      }
      if (/^(?:stop|fadeout)(?:bgm|se)$/.test(cmd)) { if (cmd.startsWith('fade')) report('淡出已替换为立即停止'); return emit(cmd.endsWith('bgm') ? '#bgm_stop' : '#se_stop'); }
      if (cmd === 'bg' || cmd === 'background' || cmd === 'image' && /^base$/i.test(a.layer)) {
        if (a.page === 'back') report('背页背景按直接显示处理，请核对转场');
        return background(a.storage, uint(a.time) && +a.time ? 'BG_ALPHA,' + a.time : instant);
      }
      if ((cmd === 'freeimage' || cmd === 'layopt' && a.visible === 'false') && uint(a.layer)) return emit('#chara_cls ' + a.layer + ',0');
      if (['image','fg','pimage','chara_show'].includes(cmd) && uint(a.layer ?? '0') && a.storage) {
        if (cmd === 'pimage' || a.width || a.height) report('裁切与缩放需要手动调整');
        if (a.page === 'back' || a.visible === 'false' || a.opacity && a.opacity !== '255' || a.mode && a.mode !== 'normal') report('背页、透明度与混合效果按可见静态图层处理');
        return chara(a.layer || '0', a.storage, a.left || a.x || '0', a.top || a.y || '0', a.layer || '0');
      }
      report('未支持的 KAG 指令或参数：' + cmd);
    }
    for (let i = 0; i < lines.length; i++) {
      line = i + 1;
      const s = lines[i].trim();
      if (!s) continue;
      if (block) {
        const end = new RegExp('(?:^@|\\[)' + block + '(?=\\s|\\]|$)', 'i');
        if (!end.test(s)) { emit('; ' + clean(s)); continue; }
      }
      if (s.startsWith(';')) { emit(s); continue; }
      if (s.startsWith('*')) { flush(); flushLinks(); label(s); continue; }
      if (s.startsWith('@')) { tag(s.slice(1)); continue; }
      if (s.startsWith('#') && !s.includes('[')) { speaker = s.slice(1).trim(); continue; }
      for (let p = 0; p < s.length;) {
        const open = s.indexOf('[',p);
        if (open < 0) { addText(s.slice(p)); break; }
        addText(s.slice(p,open));
        if (s[open+1] === '[') { addText('['); p = open + 2; continue; }
        let q = '', end = open+1;
        for (; end < s.length; end++) {
          const ch = s[end];
          if (q) { if (ch === q) q = ''; }
          else if (ch === '"' || ch === "'") q = ch;
          else if (ch === ']') break;
        }
        if (end === s.length) { flush(); report('标签缺少右括号'); break; }
        tag(s.slice(open+1,end)); p = end + 1;
      }
      flush();
    }
    flush(); flushLinks();
    if (link) report('选项缺少 endlink', link.line);
    if (block) report('代码块缺少 ' + block, blockLine);
    while (branch.length) {
      const b = branch.pop(); report('条件块缺少 endif，已在文末补齐', b.line);
      if (b.next) emit('#label ' + b.next); emit('#label ' + b.end);
    }
  }
  if(kind==='renpy'){
    const result=require('./renpy').compile(text,{...options,width,height,asset,onLine:n=>{line=n;}});
    result.issues.push(...issues);
    result.issues.sort((a,b)=>a.line-b.line);
    return {...result,assets};
  }
  if (kind === 'ons') runOns(); else runKag();
  if (endLabel) emit('#label ' + endLabel);
  for (const { index, to, cond, at } of references) {
    const target = labels.get(key(to));
    const cmd = (cond ? '#if ' + cond + ',goto ' : '#goto ') + (target || to);
    if (target) out[index] = cmd;
    else {
      const message = '未找到标签 ' + to;
      issues.push({ line: at, source: lines[at-1], message });
      out[index] = '; [第 ' + (options.sourceLine?.(at) ?? at) + ' 行] ' + message + '：' + cmd;
    }
  }
  issues.sort((a,b) => a.line - b.line);
  const header = [];
  if (kind === 'kag' && routes) {
    const top = fresh();
    header.push('#if SPYMO_KAG_TARGET=0,goto ' + top, '#set FPYMO_KAG_ROUTE,SPYMO_KAG_TARGET', '#set SPYMO_KAG_TARGET,0');
    for (const name of labels.values()) header.push('#if FPYMO_KAG_ROUTE=' + routeId(name) + ',goto ' + name);
    header.push('#label ' + top);
  }
  if (ponsStats) {
    const scripts = Object.fromEntries(sections.map(([name, start], i) =>
      [name, out.slice(start, sections[i+1]?.[1]).join('\n')+'\n']));
    const stats = { ...ponsStats, dialogue:out.filter(s=>s.startsWith('#say ')).length,
      voices:out.filter(s=>s.startsWith('#vo ')).length };
    return {script:scripts.start,scripts,issues,assets,stats};
  }
  return { script: out.length ? header.concat(out).join('\n') + '\n' : '', issues, assets };
}
module.exports = { convert };
