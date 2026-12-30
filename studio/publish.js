'use strict';

// Electron's patched fs treats *.asar as directories. Publishing needs the
// original archive bytes, while project files and build-time tests use Node fs.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { Zip, ZipPassThrough, ZipDeflate } = require('fflate');
const { setImmediate: yieldIO } = require('node:timers/promises');
const { assetExtensions, folders, packs, validateConfig, configText, stem } = require('./project');
const { listPak, pack, extensionFor } = require('./pak');

const runtimeFiles = [
  'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll',
  'dxcompiler.dll', 'dxil.dll', 'ffmpeg.dll', 'icudtl.dat', 'libEGL.dll',
  'libGLESv2.dll', 'LICENSE', 'LICENSES.chromium.html', 'resources.pak',
  'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader_icd.json',
  'vk_swiftshader.dll', 'vulkan-1.dll', 'resources/app.asar', 'locales/en-US.pak'
];
const languages = ['en-GB', 'zh-CN', 'zh-TW', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'pt-BR', 'it'];
const isMedia = file => assetExtensions.has((path.extname(file)||file).toLowerCase()) || ['.mod','.xm','.it','.s3m'].includes(path.extname(file).toLowerCase());
const fonts = /\.(?:ttf|otf|ttc|woff2?)$/i;
const ProjectFont = require('./project-font');
const components = ['script', ...folders];
const labels = { copy: '工程副本', pak: 'PAK', android: '安卓工程', win: 'Windows', zip: '工程' };
const maxZip = 0xffffffff;
const blockSize = 256 * 1024;

function fail(message) { throw new Error(message); }
function component(name) {
  if (!name || name.length > 255 || /[\x00-\x1f<>:"/\\|?*]|[. ]$/.test(name) ||
      /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)) {
    fail('无效的文件名：' + name);
  }
  return name;
}
function cleanName(title) {
  let name = title.replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '');
  name = Array.from(name).slice(0, 64).join('').replace(/[. ]+$/, '') || 'PyMO Game';
  try { return component(name); } catch { return 'PyMO ' + name; }
}
function ordinary(file, directory = false) {
  const info = fs.lstatSync(file);
  if (info.isSymbolicLink()) fail('发布不允许链接或目录联接：' + file);
  if (directory ? !info.isDirectory() : !info.isFile()) fail('无效的文件或目录：' + file);
  if (!directory && info.nlink > 1) fail('发布不允许硬链接：' + file);
  return info;
}
function location(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) fail('请选择绝对路径的发布目录。');
  let cur = path.parse(dir).root;
  for (const part of dir.slice(cur.length).split(/[\\/]/).filter(Boolean)) {
    cur = path.join(cur, component(part));
    ordinary(cur, true);
  }
  return fs.realpathSync(cur);
}
function exists(file) {
  try { fs.lstatSync(file); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
function within(base, dir) {
  const rel = path.relative(base, dir);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
function regular(file, rel) {
  const info = ordinary(file);
  return { file, rel, info, start: 0, size: info.size };
}
function unchanged(a, b) {
  return a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeMs === b.mtimeMs && b.nlink === 1;
}
function utf8(text, bom = true) {
  return Buffer.from((bom ? '\uFEFF' : '') + text.replace(/^\uFEFF/, '').replace(/\r\n?|\n/g, '\r\n'));
}

// Build the input list before opening the output. Current editor text wins;
// saves, version history, backups, hidden directories and unrelated root files
// are never inspected as sources. PAK entries are slices of the original file.
function manifest(project, doc, kind, omitFonts = false, preservePaks = false) {
  const root = location(project.root);
  const source = project.projectType === 'cpymo';
  if (source && kind !== 'copy') fail('发布前请先编译 YukimiScript 源文件。');
  const config = { ...doc.config };
  validateConfig(config);
  const studioSettings = !omitFonts && ['copy', 'zip', 'win'].includes(kind);
  if (!studioSettings) {
    delete config.pymostudio_font;
    delete config.pymostudio_namecolor;
  }
  const entries = [], names = new Set();
  function add(entry) {
    const key = entry.rel.toUpperCase();
    if (names.has(key)) fail('同名素材或脚本发生冲突：' + entry.rel + '。请检查资源包和同目录中的散文件。');
    names.add(key);
    entries.push(entry);
  }
  const configBase = studioSettings ? project.raw?.text : project.raw?.text?.replace(/^[ \t]*pymostudio_(?:font|namecolor)[ \t]*,.*$/gmi, '');
  add({ rel: 'gameconfig.txt', text: configText(config, configBase), noBom: kind === 'android' });
  for (const [name, text] of Object.entries(doc.scripts)) {
    stem(name);
    if (typeof text !== 'string' || text.includes('\0')) fail('无效的脚本内容：' + name);
    add(source ? { rel: 'src/' + name + '.ykm', text, noBom: true } : { rel: 'script/' + name + '.txt', text });
  }
  if (entries.length < 2) fail('请保留至少一个脚本。');
  if (source) {
    // Supplemental classic scripts (lists, etc.) are part of a mixed template.
    // Copy the originals, never run or ship the template's .pipe build logic.
    const supplemental = path.join(root, 'script');
    if (exists(supplemental)) {
      ordinary(supplemental, true);
      for (const item of fs.readdirSync(supplemental, { withFileTypes: true })) {
        if (/\.txt$/i.test(item.name)) add(regular(path.join(supplemental, item.name), 'script/' + component(item.name)));
      }
    }
  } else if (!names.has(('script/' + config.startscript + '.txt').toUpperCase())) fail('入口脚本不存在：' + config.startscript);
  const eden = require('./eden-credits');
  if (eden.matches(doc)) add({ rel: 'CREDITS.txt', text: eden.lines.join('\n') + '\n' });
  const format=require('./project-format');
  if(kind==='copy'||kind==='zip')add({rel:format.name,text:JSON.stringify({formatVersion:format.CURRENT,projectType:source?'cpymo':'pymo'})+'\n'});
  const icon = path.join(root, 'icon.png');
  if (doc.cover !== undefined && doc.cover !== project.cover) {
    if (doc.cover !== null) {
      const data = require('./cover').bytes(doc.cover);
      add({ rel: 'icon.png', data, size: data.length });
    }
  } else if (exists(icon)) add(regular(icon, 'icon.png'));

  const replaceFont = doc.font !== undefined && doc.font !== project.font;
  if (!omitFonts && replaceFont && doc.font !== null) {
    const data = ProjectFont.bytes(doc.font);
    add({ rel: 'system/' + ProjectFont.filename, data, size: data.length });
  }

  for (const folder of folders) {
    const dir = path.join(root, folder);
    if (!exists(dir)) continue;
    ordinary(dir, true);
    const suffix = String(config[folder + 'format'] || (folder==='video'?'.mp4':'')).toLowerCase();
    const packable = packs.includes(folder);
    const addResource = entry => {
      const expected = extensionFor(folder, path.parse(entry.rel).name, config).toLowerCase();
      if (packable && ['pak', 'android'].includes(kind) && path.extname(entry.rel).toLowerCase() !== expected) {
        fail('无法打包 ' + entry.rel + '。原版 ' + folder + '.pak 只能使用 ' + expected + '，请先统一素材格式。');
      }
      add(entry);
    };
    const archive = path.join(dir, folder + '.pak');
    if ((packable || folder==='video') && exists(archive) && !(kind === 'copy' && preservePaks)) {
      const info = ordinary(archive);
      const original = String(project.config[folder + 'format']||'.mp4').toLowerCase();
      if (!isMedia(original) || suffix !== original) fail('已打包的 ' + folder + ' 类型不能直接更换格式，请先导出可编辑工程再转换素材。');
      for (const entry of listPak(archive)) {
        const ext = extensionFor(folder, entry.name, config).toLowerCase();
        if (!isMedia(ext) || ext !== extensionFor(folder, entry.name, project.config).toLowerCase())
          fail('已打包的遮罩不能直接更换格式，请先导出可编辑工程再转换素材。');
        const rel = folder + '/' + component(entry.name + ext);
        addResource({ file: archive, rel, info, start: entry.offset, size: entry.size });
      }
      if (!unchanged(info, ordinary(archive))) fail('读取目录时资源包发生变化：' + archive);
    }
    // A compression copy preserves existing archives byte-for-byte. Their
    // entries are not safe to recompress without rebuilding every script's
    // resource-name contract, so retain the original archive as one file.
    if (kind === 'copy' && preservePaks && exists(archive))
      add(regular(archive, folder + '/' + folder + '.pak'));
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) fail('资源目录包含链接或目录联接：' + folder + '/' + item.name);
      if (!item.isFile() || item.name.startsWith('.')) continue;
      if (folder === 'system' && ((omitFonts && fonts.test(item.name)) ||
          (replaceFont && item.name.toLowerCase() === ProjectFont.filename))) continue;
      if (!isMedia(item.name) && !(folder === 'system' && fonts.test(item.name))) continue;
      addResource(regular(path.join(dir, item.name), folder + '/' + component(item.name)));
    }
    if (folder === 'bg' && kind === 'android') {
      if (String(config.bgformat || '.png').toLowerCase() !== '.png')
        fail('安卓工程需要 PNG 背景格式，请先统一背景格式再导出。');
      const fallback = path.join(__dirname, 'defaults', 'splash.png');
      for (const name of ['LOGO1', 'LOGO2']) {
        if (!names.has(('bg/' + name + '.png').toUpperCase())) add(regular(fallback, 'bg/' + name + '.png'));
      }
    }
  }
  return { root, entries, config };
}

function runtimeManifest(runtime, title) {
  if (typeof runtime !== 'string' || path.extname(runtime).toLowerCase() !== '.exe' || !path.isAbsolute(runtime)) {
    fail('请在已打包的 Windows 版 PyMO Studio 中发布游戏。');
  }
  const dir = location(path.dirname(runtime));
  const exe = regular(path.join(dir, component(path.basename(runtime))), title + '.exe');
  const files = [exe];
  for (const sub of ['locales', 'resources']) ordinary(path.join(dir, sub), true);
  for (const rel of runtimeFiles) {
    const file = path.join(dir, rel);
    if (!exists(file)) fail('运行库缺少 ' + rel + '。请使用完整的 PyMO Studio 安装目录。');
    files.push(regular(file, rel));
  }
  for (const lang of languages) {
    const rel = 'locales/' + lang + '.pak';
    const file = path.join(dir, rel);
    if (exists(file)) files.push(regular(file, rel));
  }
  return files;
}

// Each destination is consumed synchronously, so one fixed-size read buffer is
// enough even when a single entry occupies most of a multigigabyte PAK.
async function blocks(entry, scratch, consume, signal) {
  signal?.throwIfAborted();
  if (entry.data) { consume(entry.data); return; }
  if (entry.text != null) { consume(utf8(entry.text, entry.noBom !== true)); return; }
  const { file, info, start, size } = entry;
  const changed = () => fail('发布过程中素材发生更改，请重新打开工程：' + entry.rel);
  if (!unchanged(info, ordinary(file))) changed();
  const fd = fs.openSync(file, 'r');
  try {
    if (!unchanged(info, fs.fstatSync(fd))) changed();
    for (let n = 0, i = 0; n < size; i++) {
      const length = fs.readSync(fd, scratch, 0, Math.min(size - n, scratch.length), start + n);
      if (!length) changed();
      consume(scratch.subarray(0, length));
      n += length;
      if (i % 32 === 31) {
        await yieldIO();
        signal?.throwIfAborted();
      }
    }
    if (!unchanged(info, fs.fstatSync(fd))) changed();
  } finally { fs.closeSync(fd); }
}
function write(fd, bytes) {
  for (let n = 0; n < bytes.length;) {
    const wrote = fs.writeSync(fd, bytes, n, bytes.length - n);
    if (!wrote) fail('无法继续写入发布文件，请检查磁盘空间。');
    n += wrote;
  }
}
async function writeFiles(root, entries, signal) {
  const scratch = Buffer.allocUnsafe(blockSize);
  let count = 0;
  for (const entry of entries) {
    signal?.throwIfAborted();
    const dst = path.join(root, entry.rel);
    if (!within(root, dst)) fail('目标路径无效。');
    const fd = fs.openSync(dst, 'wx');
    try { await blocks(entry, scratch, bytes => write(fd, bytes), signal); }
    finally { fs.closeSync(fd); }
    if (++count % 64 === 0) await yieldIO();
  }
}
function packFolders(root, config) {
  for (const folder of packs) {
    const dir = path.join(root, folder);
    const loose = fs.readdirSync(dir);
    if (!loose.length) continue;
    const archive = path.join(dir, folder + '.pak');
    const count = pack(dir, archive, config[folder + 'format'], folder === 'chara' ? config.charamaskformat : undefined);
    const index = new Map(listPak(archive, 'gbk').map(entry => [entry.name, entry.size]));
    if (count !== loose.length || index.size !== count || loose.some(name =>
      index.get(path.parse(name).name.toUpperCase()) !== ordinary(path.join(dir, name)).size)) {
      fail('资源包校验未通过：' + folder);
    }
    for (const filename of loose) fs.unlinkSync(path.join(dir, filename));
  }
}

async function writeZip(file, entries) {
  // fflate's Zip writer emits classic ZIP records, not Zip64. Refuse overflow
  // instead of silently wrapping the directory count or an absolute offset.
  if (entries.length + components.length >= 65535 || entries.some(e => e.size >= maxZip)) {
    fail('工程超过标准 ZIP 的大小或文件数限制，请改用可编辑工程。');
  }
  const scratch = Buffer.allocUnsafe(blockSize);
  const fd = fs.openSync(file, 'wx');
  let written = 0, finished = false, count = 0;
  const zip = new Zip((err, data, final) => {
    if (err) throw err;
    written += data.length;
    if (written >= maxZip) fail('标准 ZIP 不能超过 4 GiB，请改用可编辑工程。');
    write(fd, data);
    if (final) finished = true;
  });
  try {
    for (const folder of components) {
      const dir = new ZipPassThrough(folder + '/');
      dir.attrs = 16;
      zip.add(dir);
      dir.push(new Uint8Array(0), true);
    }
    for (const entry of entries) {
      const member = entry.text == null ? new ZipPassThrough(entry.rel) : new ZipDeflate(entry.rel, { level: 5 });
      zip.add(member);
      await blocks(entry, scratch, bytes => member.push(bytes, false));
      member.push(new Uint8Array(0), true);
      if (++count % 32 === 0) await yieldIO();
    }
    zip.end();
    if (!finished) fail('ZIP 文件尚未完成写入。');
    fs.fsyncSync(fd);
  } finally {
    if (!finished) zip.terminate();
    fs.closeSync(fd);
  }
}

async function publish({ project, doc, parent, kind, runtime, beforeCommit, omitFonts, preservePaks = false, prepareCopy, copyLabel, signal }) {
  if (!Object.hasOwn(labels, kind)) fail('未知的发布格式。');
  signal?.throwIfAborted();
  const target = location(parent);
  const { root, entries, config } = manifest(project, doc, kind, omitFonts, preservePaks);
  if ([...components, 'src', 'save', '.pymo-history'].some(folder => within(path.join(root, folder), target))) {
    fail('请勿将发布目录放在工程的脚本、资源、存档或历史目录中。');
  }
  const title = cleanName(config.gametitle);
  const libraries = kind === 'win' ? runtimeManifest(runtime, title) : null;
  const staging = fs.mkdtempSync(path.join(target, '.pymo-publish-'));
  const archive = kind === 'zip';
  const zip = path.join(staging, 'project.zip');
  try {
    if (archive) await writeZip(zip, entries);
    else {
      let game = staging;
      if (libraries) {
        fs.mkdirSync(path.join(staging, 'resources'));
        fs.mkdirSync(path.join(staging, 'locales'));
        await writeFiles(staging, libraries, signal);
        game = path.join(staging, 'resources', 'game');
        fs.mkdirSync(game);
      }
      for (const folder of components) fs.mkdirSync(path.join(game, folder));
      if (project.projectType === 'cpymo') fs.mkdirSync(path.join(game, 'src'));
      await writeFiles(game, entries, signal);
      if (libraries && process.versions.electron)
        await require('./game-exe')(path.join(staging, title + '.exe'), config, game);
      if (kind === 'pak' || kind === 'android') packFolders(game, config);
    }
    if (kind === 'copy') await prepareCopy?.(staging);
    const base = title + ' - ' + (prepareCopy && kind === 'copy' ? copyLabel || '压缩副本' : labels[kind]);
    for (let index = 1; ; index++) {
      signal?.throwIfAborted();
      const name = base + (index === 1 ? '' : ' (' + index + ')') + (archive ? '.zip' : '');
      const dst = path.join(target, component(name));
      if (exists(dst)) continue;
      const output = libraries ? { path: dst, exe: path.join(dst, title + '.exe') } : { path: dst };
      const rollback = beforeCommit?.(archive ? zip : staging, output);
      try {
        if (archive) fs.copyFileSync(zip, dst, fs.constants.COPYFILE_EXCL);
        else fs.renameSync(staging, dst);
        return output;
      } catch (error) {
        rollback?.();
        if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY') throw error;
      }
    }
  } finally {
    // Never remove a pre-existing destination. Only this invocation's immediate,
    // canonical scratch directory may be cleaned up following a failed export.
    if (exists(staging) && !fs.lstatSync(staging).isSymbolicLink() &&
        path.dirname(fs.realpathSync(staging)) === target && /^\.pymo-publish-[\w-]{6}$/.test(path.basename(staging))) {
      fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

module.exports = publish;
module.exports.publish = publish;
