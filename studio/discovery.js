'use strict';
const fs = require('node:fs'),
  p = require('node:path'),
  os = require('node:os'),
  fsp = fs.promises;
const Project = require('./project'),
  media = require('./media');
const archives = /\.(xp3|nsa|sar|ns2|rpa)$/i,
  kag = /\.(ks|kag|scn)$/i,
  metadata = /\.(?:sinfo|stand|pbd)$/i;
const renpy = /\.(?:rpyc?|rpa)$/i;
const { ons } = require('./ons-zip');
const key = (v) =>
  v
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .normalize('NFC')
    .toLowerCase();
const byName = new Intl.Collator('en', { numeric: true });
const order = (a, b) => byName.compare(a.rel, b.rel);
const dirs = {
  bg: 'bg bgimage bgimages bgi back background backgrounds ev event cg scene scenery 背景',
  chara:
    'chara char character fg fgimage fgimages sprite sprites stand standing face tachie 立绘 立ち絵',
  system: 'system sys ui gui menu button buttons window rule image interface',
  bgm: 'bgm music mus track soundtrack 音乐 音楽',
  se: 'se sfx sound sounds soundeffect effect effects wave wav 音效 効果音',
  voice: 'voice voices vo voc koe cv v 语音 音声',
  video: 'movie movies video videos mov mpeg avi op ed',
};
const aliases = new Map(Object.entries(dirs).flatMap(([f, s]) => s.split(' ').map((x) => [x, f])));
const known = (n) =>
  /^(?:scenarios?|scripts?|data|resources?|audio|graphics|images?|pics?|pictures?|assets|gamedata|arc|archives?|patch)\d*$/i.test(
    n,
  ) || category(n + '/x');
function category(rel) {
  for (const x of key(rel).split('/').slice(0, -1).reverse()) {
    const kind = aliases.get(x) || aliases.get(x.replace(/[_-]?\d+$/, ''));
    if (kind) return kind;
  }
}
function rootFrom(file) {
  let dir = p.dirname(file);
  if (renpy.test(file)) {
    for (let a = dir; a !== p.dirname(a); a = p.dirname(a))
      if (/^game$/i.test(p.basename(a))) return a;
  }
  for (let i = 0; i < 4; i++) {
    if (
      !/^(?:scenarios?|scripts?|data|gamedata|arc|archives?|patch)$/i.test(p.basename(dir)) &&
      !/^(?:scenarios?|scripts?)$/i.test(p.basename(p.dirname(dir)))
    )
      break;
    dir = p.dirname(dir);
  }
  return dir;
}
function record(path, rel, pack, selected = false) {
  const info = p.parse(path),
    ext = info.ext.slice(1).toLowerCase();
  let folder = category(rel) || (pack && category(pack.base + '/x'));
  if (
    !folder &&
    /^(?:bg|ev|cg)(?:\d|_)/i.test(info.name) &&
    /^(png|jpg|jpeg|tlg|bmp|webp)$/.test(ext)
  )
    folder = 'bg';
  if (!folder && /^(?:[^_]+\d+_\d+_\d+)$/.test(info.name) && ext === 'tlg') folder = 'chara';
  if (
    !folder &&
    /^[\w-]+_[a-z]{2,6}\d{3,5}$/i.test(info.name) &&
    /^(ogg|opus|wav|mp3)$/.test(ext) &&
    !/^bgm|^se/i.test(info.name)
  )
    folder = 'voice';
  return {
    path,
    rel: key(rel),
    display: (pack ? pack.filename + ': ' : '') + p.normalize(rel),
    pack,
    selected,
    base: info.name,
    filename: info.base,
    ext,
    folder,
  };
}
async function discover({
  paths,
  directory,
  signal,
  progress,
  stage,
  issues,
  encoding,
  format,
  protectedRoots = [],
}) {
  const onsZip = !directory && paths.some((x) => /\.zip$/i.test(x));
  if (onsZip && (paths.length !== 1 || (format && !['ons', 'auto'].includes(format))))
    throw Error('请单独选择一个 ONS 游戏 ZIP，脚本类型请选择“自动识别”或 ONScripter。');
  const selected = new Set(paths.map(key));
  let root =
    directory || onsZip
      ? paths[0]
      : /\.(?:exe|dat|tjs)$/i.test(paths[0])
        ? p.dirname(paths[0])
        : rootFrom(paths[0]);
  if (!p.isAbsolute(root) || /^\\\\/.test(root) || root === p.parse(root).root)
    throw Error('请选择本地游戏文件夹或其中的文件。');
  const restricted = [os.homedir(), ...protectedRoots].some(
    (x) => x && key(p.resolve(x)) === key(root),
  );
  if (directory && restricted) throw Error('请直接选择游戏所在的子文件夹。');
  // Resolve Ren'Py paths against game/ and leave the SDK runtime out of the catalog.
  let launcher = false;
  if (
    !restricted &&
    (directory || /\.exe$/i.test(paths[0])) &&
    (!format || format === 'auto' || format === 'renpy')
  ) {
    const game = p.join(root, 'game');
    if (
      fs.lstatSync(game, { throwIfNoEntry: false })?.isDirectory() &&
      (format === 'renpy' ||
        fs.readdirSync(game).some((n) => renpy.test(n)) ||
        fs.existsSync(p.join(root, 'renpy')))
    ) {
      root = game;
      launcher = !directory && fs.lstatSync(paths[0]).isFile();
    }
  }
  const specs = Object.fromEntries(Project.folders.map((f) => [f, new Set(media.extensions(f))]));
  const extensions = new Set(Object.values(specs).flatMap((set) => [...set]));
  const loose = [],
    packs = [],
    seen = new Set();
  let count = 0;
  async function walk(dir, depth) {
    signal.throwIfAborted();
    if (depth > 18) {
      issues.push('子目录层级过深：' + p.relative(root, dir));
      return;
    }
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (!depth) throw e;
      issues.push('无法读取目录：' + p.relative(root, dir));
      return;
    }
    for (const ent of entries) {
      if (++count > 180000) throw Error('扫描范围超过 18 万项，请缩小到游戏目录。');
      if (count % 500 === 0) {
        progress('检索脚本与素材', count, 0, ent.name);
        await new Promise((r) => setImmediate(r));
        signal.throwIfAborted();
      }
      const file = p.join(dir, ent.name),
        chosen = selected.has(key(file));
      if (
        ent.isSymbolicLink() ||
        (!chosen && ent.name.startsWith('.')) ||
        /\.asar$/i.test(ent.name)
      )
        continue;
      if (ent.isDirectory()) {
        if (
          /^(?:node_modules|saves?|savedata|cache|__macosx|appdata|userdata|logs?|backup|system volume information|\$recycle.bin|(?:全cg)?存档)$/i.test(
            ent.name,
          )
        )
          continue;
        if (
          !depth &&
          !directory &&
          restricted &&
          !paths.some((x) => key(x).startsWith(key(file) + '/'))
        )
          continue;
        if (fs.existsSync(p.join(file, 'gameconfig.txt')) || key(stage) === key(file)) continue;
        await walk(file, depth + 1);
        continue;
      }
      if (!ent.isFile() || (restricted && !chosen)) continue;
      const item = record(file, p.relative(root, file), null, chosen);
      // Unfamiliar top-level folders are indexed only for explicitly referenced media.
      if (
        !directory &&
        !chosen &&
        depth &&
        !known(item.rel.split('/')[0]) &&
        !extensions.has(item.ext) &&
        !renpy.test(ent.name)
      )
        continue;
      if (archives.test(ent.name)) {
        if (
          chosen ||
          directory ||
          item.ext === 'rpa' ||
          /^(?:arc\d*|\d+)\.(?:nsa|sar|ns2)$/i.test(ent.name) ||
          (/\.xp3$/i.test(ent.name) && (!depth || known(p.basename(dir))))
        )
          packs.push(item);
      } else if (
        chosen ||
        extensions.has(item.ext) ||
        renpy.test(ent.name) ||
        ons.test(ent.name) ||
        kag.test(ent.name) ||
        metadata.test(ent.name) ||
        /^nscript\.dat$/i.test(ent.name)
      )
        loose.push(item);
      if (chosen) seen.add(key(file));
    }
  }
  let reused = 0;
  if (onsZip) {
    const journal = require('./import-resume').archive(stage, root, encoding);
    try {
      const caption = journal.cursor ? '续传解包 ONS ZIP' : '解包 ONS ZIP';
      progress(caption, journal.cursor, 0, p.basename(root));
      const result = await require('./archives').extractArchive({
        file: root,
        dest: journal.dest,
        journal,
        encoding,
        signal,
        onProgress: (n, t, f) => progress(caption, n, t, f),
      });
      reused += result.reused;
      // Only index entries validated for this run. Never scan the staging tree.
      for (const rel of result.added) {
        const item = record(p.join(journal.dest, rel), rel, null);
        (archives.test(rel) ? packs : loose).push(item);
      }
    } finally {
      journal.close();
    }
  } else {
    progress('检索脚本与素材', 0, 0, p.basename(root));
    await walk(root, 0);
  }
  if (
    !onsZip &&
    !directory &&
    paths.some((f) => !seen.has(key(f)) && !(launcher && f === paths[0]))
  )
    throw Error('无法访问所选文件，请选择同一游戏目录内的普通文件。');
  const choice = packs.find((x) => x.selected) || loose.find((x) => x.selected);
  let kind =
    choice &&
    (/\.(xp3|tjs)$/i.test(choice.filename) || kag.test(choice.filename)
      ? 'kag'
      : /\.(nsa|sar|ns2|ons|nt|utf)$/i.test(choice.filename) || /^0+\.txt$/i.test(choice.filename)
        ? 'ons'
        : null);
  const files = new Map();
  if (format && format !== 'auto') kind = format;
  else if (
    choice
      ? renpy.test(choice.filename)
      : loose.some((x) => renpy.test(x.filename)) || packs.some((x) => x.ext === 'rpa')
  )
    kind = 'renpy';
  // Numbered patches override earlier packs, editable loose files override both.
  const isPatch = (x) => /^(?:patch|update)|(?:patch|update)[-_]?\d*$/i.test(x.base);
  const packList = packs
    .filter(
      (x) =>
        x.selected ||
        !kind ||
        kind === (x.ext === 'rpa' ? 'renpy' : x.ext === 'xp3' ? 'kag' : 'ons'),
    )
    .sort((a, b) =>
      kind === 'renpy'
        ? a.rel < b.rel
          ? -1
          : a.rel > b.rel
            ? 1
            : 0
        : Number(isPatch(a)) - Number(isPatch(b)) || order(a, b),
    );
  if (packList.length > 128) throw Error('资源包数量超过 128，请缩小选择范围。');
  for (const [i, pack] of packList.entries()) {
    signal.throwIfAborted();
    const journal = require('./import-resume').archive(stage, pack.path, encoding);
    const dest = journal.dest;
    const caption =
      (journal.cursor ? '续传解包 ' : '解包 ') +
      (i + 1) +
      '/' +
      packList.length +
      ' · ' +
      pack.filename;
    try {
      progress(caption, journal.cursor, 0, journal.cursor ? '读取断点…' : '');
      const result = await require('./archives').extractArchive({
        file: pack.path,
        dest,
        signal,
        encoding,
        journal,
        onIndex: (info) => (pack.index = info),
        onProgress: (n, t, f) => progress(caption, n, t, f),
      });
      reused += result.reused;
      for (const msg of result.issues)
        if (!msg.startsWith('已略过 ')) issues.push(pack.filename + '：' + msg);
      for (const rel of result.added) {
        const item = record(p.join(dest, rel), rel, pack);
        if (
          extensions.has(item.ext) ||
          renpy.test(rel) ||
          kag.test(rel) ||
          metadata.test(rel) ||
          ons.test(item.filename)
        )
          files.set(item.rel, item);
        else if (!/\.txt$/i.test(rel)) issues.push(item.display + '：暂不支持这种格式。');
      }
    } catch (e) {
      signal.throwIfAborted();
      if (e.checkpoint || e.code === 'ENOSPC') throw e;
      issues.push(pack.filename + '：' + e.message);
    } finally {
      journal.close();
    }
  }
  for (const item of loose) files.set(item.rel, item);
  let all = [...files.values()].sort(order);
  if (kind === 'renpy') {
    // Some source trees keep every script under game/chapters, with no launcher.
    if (
      directory &&
      all.some((x) => x.rel.startsWith('game/') && renpy.test(x.rel)) &&
      !all.some(
        (x) => !x.rel.startsWith('game/') && renpy.test(x.rel) && !x.rel.startsWith('renpy/'),
      )
    ) {
      root = p.join(root, 'game');
      all = all
        .filter((x) => x.rel.startsWith('game/') || x.pack?.rel.startsWith('game/'))
        .map((x) => ({ ...x, rel: x.rel.replace(/^game\//, '') }));
    }
    all = all.filter((x) => !/^(?:tl|cache|saves|renpy|lib)\//.test(x.rel));
    const compiled =
      all.filter((x) => x.ext === 'rpyc' && !files.has(x.rel.slice(0, -1))).length +
      packList.reduce((n, x) => n + (x.index?.counts['.rpyc'] || 0), 0);
    if (compiled)
      issues.push(
        '发现 ' + compiled + ' 个编译脚本（.rpyc），仅转译明文 .rpy。请使用原始源码工程。',
      );
    all = all.filter((x) => x.ext !== 'rpyc');
  }
  if (!kind)
    kind =
      (all.some((x) => kag.test(x.filename)) || packList.some((x) => x.ext === 'xp3')) &&
      !all.some((x) => /^0+\.(?:txt|utf)$/i.test(x.filename))
        ? 'kag'
        : 'ons';
  if (kind === 'ons') {
    // Short resource directories are meaningful only in an ONS game.
    for (const x of all) {
      if (x.folder) continue;
      if (specs.voice.has(x.ext) && /(?:^|\/)w(?:n|\d*)\//.test(x.rel)) x.folder = 'voice';
      else if (specs.bg.has(x.ext) && /(?:^|\/)(?:e|en|tr)\//.test(x.rel)) x.folder = 'bg';
    }
  }
  return { root, all, kind, specs, extensions, packList, restricted, reused, onsZip };
}
function indexFiles(items) {
  const byStem = new Map();
  for (const item of items) {
    const n = key(item.base);
    if (!byStem.has(n)) byStem.set(n, []);
    byStem.get(n).push(item);
  }
  return (source, folder, allowed, relative = '') => {
    const ref = key(source),
      parsed = p.posix.parse(ref),
      ext = parsed.ext.slice(1);
    if (/(^|\/)\.\.(\/|$)|^\/|:/.test(ref)) return {};
    // Archive extraction expands ONS compression suffixes to ordinary file types.
    const decodedExt = ext === 'spb' ? 'bmp' : ext === 'nbz' ? 'wav' : ext;
    const hasExt = ext && allowed.has(decodedExt),
      stem = hasExt ? parsed.name : parsed.base;
    const full = hasExt ? ref.slice(0, -ext.length - 1) : ref;
    let best = -1,
      match,
      tied = false;
    for (const it of byStem.get(stem) || []) {
      if (!allowed.has(it.ext)) continue;
      const path = it.rel.slice(0, -it.ext.length - 1);
      const score =
        (path === full
          ? 100
          : path === relative + '/' + full
            ? 90
            : path.endsWith('/' + full)
              ? 70
              : 0) +
        (hasExt && it.ext === decodedExt ? 35 : 0) +
        (folder && it.folder === folder ? 20 : 0);
      if (score === best) tied = true;
      else if (score > best) {
        match = it;
        best = score;
        tied = false;
      }
    }
    return tied ? { ambiguous: true } : { match };
  };
}
module.exports = { discover, indexFiles, key, kag, ons, archives, category };
