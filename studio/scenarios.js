'use strict';
const p = require('node:path'),
  fs = require('node:fs');
const Project = require('./project');
const { key, kag, ons, archives } = require('./discovery');
function allocate() {
  const names = new Set(),
    next = new Map();
  return (folder, raw) => {
    let base =
      String(raw)
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}_-]/gu, '_')
        .slice(0, 90) || 'asset';
    try {
      Project.stem(base);
    } catch {
      base = '_' + base;
    }
    if (folder === 'chara' && /^null$/i.test(base)) base = '_NULL';
    let name = base,
      n = next.get(folder + '/' + key(base)) || 1;
    while (names.has(folder + '/' + key(name))) name = base + '_' + ++n;
    names.add(folder + '/' + key(name));
    next.set(folder + '/' + key(base), n);
    return name;
  };
}
function read(file, encoding) {
  const info = Project.readText(file, encoding);
  if (encoding === 'auto' && info.codec === 'gb18030') {
    const jp = Project.readText(file, 'shift_jis');
    const score = (s) => {
      let n = 0;
      for (const ch of s.slice(0, 32768)) {
        if (/[ぁ-んァ-ヿ]/u.test(ch)) n += 2;
        else if (ch === '�') n -= 8;
        else if (/[｡-ﾟ]/u.test(ch)) n -= 1;
        else if (/[的了是在我有和不这就说她他你]/u.test(ch)) n += 1;
      }
      return n;
    };
    if (score(jp.text) > score(info.text) + 1) return jp;
  }
  return info;
}
function canvas(text, size) {
  if (!size || size === 'auto') {
    const explicit =
      /^\s*;\s*(?:mode|resolution|size)\s*[:= ]?\s*(\d{3,4})\s*[,x*×]\s*(\d{3,4})/im.exec(text);
    const mode = /^\s*;\s*mode(320|400|640|800|1024|1280|1920)\b/im.exec(text);
    const h = { 320: 240, 400: 300, 640: 480, 800: 600, 1024: 768, 1280: 720, 1920: 1080 };
    size = explicit
      ? explicit[1] + ',' + explicit[2]
      : mode
        ? mode[1] + ',' + h[mode[1]]
        : '800,600';
  }
  const [width, height] = size.split(',').map(Number);
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 100 && n <= 8192) ||
    width * height > 40000000
  )
    throw Error('画布尺寸超出范围。');
  return { width, height, size: width + ',' + height };
}
// Read only the header. Tall scrolling images and thumbnails are poor indicators.
function inferSize(catalog) {
  const counts = new Map();
  for (const item of catalog.all
    .filter((x) => x.folder === 'bg' && catalog.specs.bg.has(x.ext))
    .slice(0, 16)) {
    let fd;
    try {
      fd = fs.openSync(item.path, 'r');
      const b = Buffer.alloc(65536);
      const end = fs.readSync(fd, b);
      let w, h;
      if (b.toString('ascii', 1, 4) === 'PNG') {
        w = b.readUInt32BE(16);
        h = b.readUInt32BE(20);
      } else if (b.toString('ascii', 0, 2) === 'BM') {
        w = b.readInt32LE(18);
        h = Math.abs(b.readInt32LE(22));
      } else if (b.toString('ascii', 0, 3) === 'TLG') {
        const start = b[3] === 48 ? 15 : 0,
          off = start + (b[start + 3] === 54 ? 15 : 12);
        w = b.readUInt32LE(off);
        h = b.readUInt32LE(off + 4);
      } else if (b.readUInt16BE(0) === 0xffd8) {
        for (let i = 2; i + 9 < end && b[i] === 255; ) {
          const m = b[i + 1];
          if ([192, 193, 194, 195].includes(m)) {
            h = b.readUInt16BE(i + 5);
            w = b.readUInt16BE(i + 7);
            break;
          }
          i += 2 + b.readUInt16BE(i + 2);
        }
      }
      if (w >= 320 && h >= 200 && w <= 4096 && h <= 3072 && w / h >= 1.2 && w / h <= 2.1) {
        const k = w + ',' + h;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    } catch {
    } finally {
      if (fd != null) fs.closeSync(fd);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}
async function readScenarios(catalog, opts, issues, notes) {
  const { all } = catalog,
    { signal, progress, encoding = 'auto', format = 'auto' } = opts;
  const explicit = all.filter(
    (x) =>
      x.selected &&
      !archives.test(x.filename) &&
      !catalog.extensions.has(x.ext) &&
      !['dat', 'exe', 'tjs'].includes(x.ext),
  );
  const numbered = (x) => /^\d{1,3}\.(?:txt|utf)$/i.test(x.filename);
  let kind = format === 'auto' ? catalog.kind : format;
  if (format === 'auto' && explicit.length && explicit[0].ext === 'txt' && !numbered(explicit[0])) {
    const sample = read(explicit[0].path, encoding).text.slice(0, 65536);
    kind =
      /^\s*@[a-z]+(?:\s|$)|\[(?:image|jump|call|playbgm|playse|p|l|r|cm|s|bg|eval)(?:\s|\])/im.test(
        sample,
      )
        ? 'kag'
        : 'ons';
  }
  if (!['ons', 'kag', 'renpy'].includes(kind)) throw Error('脚本格式无效');
  const preferred = (x) =>
    (x.selected ? 0 : 4) +
    (/^first\.ks$/i.test(x.filename)
      ? 1
      : /^(?:start|main|00?)(?:\.ks|\.txt)$/i.test(x.filename)
        ? 2
        : 3);
  let candidates;
  if (kind === 'renpy')
    candidates = all
      .filter((x) => x.ext === 'rpy')
      .sort(
        (a, b) =>
          Number(b.selected) - Number(a.selected) ||
          Number(b.rel === 'script.rpy') - Number(a.rel === 'script.rpy'),
      );
  else if (kind === 'kag')
    candidates = all
      .filter((x) => kag.test(x.filename) || explicit.includes(x))
      .sort((a, b) => preferred(a) - preferred(b));
  else {
    const found = explicit.length ? explicit : all.filter((x) => ons.test(x.filename));
    // Some distributions bundle independent .utf and .txt editions. Select
    // one sequence, keeping an explicitly selected extension and directory.
    const sequence = found
      .filter(numbered)
      .sort(
        (a, b) =>
          a.rel.split('/').length - b.rel.split('/').length ||
          +a.base - +b.base ||
          Number(b.ext === 'utf') - Number(a.ext === 'utf') ||
          a.base.length - b.base.length,
      );
    const num = sequence[0];
    if (num) {
      const chapters = new Map();
      for (const x of all) {
        if (!numbered(x) || p.posix.dirname(x.rel) !== p.posix.dirname(num.rel)) continue;
        const prev = chapters.get(+x.base);
        if (x.ext !== num.ext) {
          notes.push(x.display + ' → 已跳过另一版本的编号脚本');
          continue;
        }
        if (
          !prev ||
          (x.selected !== prev.selected ? x.selected : x.base.length < prev.base.length)
        ) {
          if (prev) notes.push(prev.display + ' → 已跳过重复编号');
          chapters.set(+x.base, x);
        } else notes.push(x.display + ' → 已跳过重复编号');
      }
      candidates = [...chapters.values()].sort((a, b) => +a.base - +b.base);
    } else candidates = found;
  }
  if (candidates.length > 3000) throw Error('脚本数量超过 3000，请缩小选择范围。');
  if (kind === 'ons' && !candidates.length && all.some((x) => x.ext === 'dat'))
    issues.push('未发现明文脚本。DAT 仅用于定位目录，请提供 0.utf、0.txt 或 00.txt。');
  let bytes = 0,
    sceneBytes = 0;
  const rows = [],
    newName = allocate();
  if (kind === 'renpy')
    for (const name of ['start', 'album_list', 'music_list', 'title_list']) newName('script', name);
  const compiled = kind === 'kag' && candidates.some((x) => x.ext === 'scn');
  let start = '';
  if (compiled) {
    const startFile = candidates.find((x) => /^start\.ks$/i.test(x.filename));
    if (startFile)
      try {
        const ks = read(startFile.path, encoding).text;
        const refs = Array.from(
          ks.matchAll(/(?:^\s*@|\[)(?:ゲーム開始|jump|next|game_start)\s+([^\]\n]+)/gim),
        );
        for (const [, attrs] of refs) {
          if (/\bcond\s*=/i.test(attrs)) continue;
          const storage = /\bstorage\s*=\s*["']?([^'"\s\]]+)/i.exec(attrs)?.[1];
          if (storage && candidates.some((x) => key(x.filename) === key(storage) + '.scn')) {
            start = key(storage);
            break;
          }
        }
      } catch {
        /* A binary launcher is not a story chapter. */
      }
    // Executable menu macros in a compiled game are not story chapters.
    const system =
      /^(?:backlog|cgmode|custom|end|first|load|loadinit|macro|option|parsermacro|save|scenemode|soundmode|start|title|version|worddetail_\w+)\.ks$/i;
    if (start) candidates = candidates.filter((x) => x.selected || !system.test(x.filename));
    const score = (x) =>
      x.selected ? 0 : key(x.filename) === start + '.scn' ? 1 : x.ext === 'scn' ? 2 : 3;
    candidates.sort((a, b) => score(a) - score(b));
  }
  for (const [i, x] of candidates.entries()) {
    signal.throwIfAborted();
    progress('读取剧本', i + 1, candidates.length, x.filename);
    if (!(i % 12)) await new Promise((r) => setImmediate(r));
    const fileSize = Project.plain(x.path).size;
    if (x.ext === 'scn') {
      if ((sceneBytes += fileSize) > 1024 * 1024 * 1024)
        throw Error('SCN 脚本总量超过 1 GiB，请分批导入。');
      if (fileSize > 32 * 1024 * 1024) {
        issues.push(x.display + '：SCN 文件超过 32 MiB。');
        continue;
      }
      const filename = x.base.match(/\.(?:ks|kag)$/i) ? x.base : x.base + '.ks';
      const base = p.parse(filename).name,
        ext = p.extname(filename).slice(1).toLowerCase();
      const name = newName('script', base);
      rows.push({
        ...x,
        base,
        filename,
        ext,
        rel: key(p.posix.join(p.posix.dirname(x.rel), filename)),
        name,
        compiled: true,
      });
      notes.push(x.display + ' [PSB / SCN] → script/' + name + '.txt');
      continue;
    }
    bytes += fileSize;
    if (bytes > 64 * 1024 * 1024) throw Error('脚本总量超过 64 MB，请分批导入。');
    try {
      const { text, codec } = read(x.path, encoding);
      if (kind === 'renpy' && x.rel === 'pymo_trace.rpy' && text.startsWith('# PyMO Studio trace v1.')) continue;
      if (!text.trim()) throw Error('脚本为空');
      if (text.includes('�')) issues.push(x.display + '：存在无法解码的字符，请检查编码。');
      const name = kind === 'ons' ? 'start' : newName('script', x.base);
      rows.push({ ...x, text, name });
      if (kind !== 'renpy') notes.push(x.display + ' [' + codec + '] → script/' + name + '.txt');
    } catch (e) {
      if (x.selected) throw e;
      issues.push(x.display + '：' + e.message);
    }
  }
  if (kind === 'renpy') {
    if (!rows.length) {
      const msg = '未找到 Ren’Py 明文 .rpy；.rpyc 无法转译，请选择含源码的 game 文件夹。';
      if (!all.some((x) => catalog.extensions.has(x.ext)))
        throw Error([msg, ...issues.slice(0, 4)].join('\n'));
      issues.unshift(msg);
    }
    let line = 1,
      title = '',
      w,
      h;
    const sources = [];
    const text = rows
      .map((r) => {
        sources.push({ line, file: r.display, name: r.name });
        line += r.text.split(/\r\n?|\n/).length;
        const size = /^\s*(?:\$\s*)?gui\.init\(\s*(\d+)\s*,\s*(\d+)\s*\)/m.exec(r.text);
        if (size) {
          w = size[1];
          h = size[2];
        }
        w = /^\s*(?:define\s+)?config\.screen_width\s*=\s*(\d+)\b/m.exec(r.text)?.[1] || w;
        h = /^\s*(?:define\s+)?config\.screen_height\s*=\s*(\d+)\b/m.exec(r.text)?.[1] || h;
        title =
          /^\s*define\s+config\.name\s*=\s*(?:_\(\s*)?(["'])([^"'\r\n]+)\1/m.exec(r.text)?.[2] ||
          title;
        return r.text;
      })
      .join('\n');
    if (rows.length) rows.splice(0, rows.length, { ...rows[0], text, sources, name: 'start' });
    const size =
      opts.size && opts.size !== 'auto'
        ? opts.size
        : w && h
          ? w + ',' + h
          : inferSize(catalog) || '1280,720';
    return { kind, rows, title, ...canvas('', size) };
  }
  if (kind === 'ons' && rows.length > 1) {
    let line = 1;
    const sources = [];
    const text = rows
      .map((r) => {
        sources.push({ line, file: r.display });
        line += r.text.split('\n').length;
        return r.text;
      })
      .join('\n');
    rows.splice(0, rows.length, { ...rows[0], text, sources });
  }
  if (explicit.length && !rows.length) throw Error('未读取到可用的脚本。');
  const first = rows[0]?.text || '';
  const infer =
    (!opts.size || opts.size === 'auto') &&
    !/^\s*;\s*(?:mode\d|(?:mode|resolution|size)\s*[:= ]?\s*\d)/im.test(first);
  return { kind, rows, ...canvas(first, infer ? inferSize(catalog) : opts.size) };
}
module.exports = { readScenarios, allocate, canvas };
