'use strict';
const fs = require('node:fs'),
  p = require('node:path'),
  iconv = require('iconv-lite');
const { randomUUID, createHash } = require('node:crypto');
const pak = require('./pak'),
  Cover = require('./cover'),
  Font = require('./project-font'),
  Format = require('./project-format');
const folders = ['bg', 'chara', 'bgm', 'se', 'voice', 'video', 'system'];
const packs = ['bg', 'chara', 'se', 'voice'];
const defaults = {
  gametitle: '我的故事',
  gameauthor: '',
  engineversion: '1.2',
  platform: 'pygame',
  scripttype: 'pymo',
  startscript: 'start',
  imagesize: '1280,720',
  fontsize: '16',
  fontaa: '1',
  textcolor: '#FFFFFF',
  textspeed: '3',
  prefetching: '1',
  playvideo: '1',
  nameboxorig: '16,2',
  msglr: '18,18',
  msgtb: '8,6',
  bgformat: '.png',
  charaformat: '.png',
  charamaskformat: '.png',
  bgmformat: '.ogg',
  seformat: '.wav',
  voiceformat: '.ogg',
  bgmvolume: '5',
  vovolume: '5',
};
const { extensions } = require('./media');
const assetExtensions = new Set(
  ['mid', 'midi', ...['bg', 'bgm', 'video'].flatMap(extensions)].map((x) => '.' + x),
);
const digest = (b) => createHash('sha256').update(b).digest('hex');
const fail = (msg) => {
  throw new Error(msg);
};
function stem(s) {
  if (
    typeof s !== 'string' ||
    !s ||
    s.length > 180 ||
    s.trim() !== s ||
    /[\x00-\x1f<>:\"/\\|?*,]|[. ]$/.test(s) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|clock\$|conin\$|conout\$) *(?:\.|$)/i.test(s) ||
    ['__proto__', 'constructor', 'prototype'].includes(s.toLowerCase())
  )
    fail('请使用有效的名称，去掉路径、半角逗号、保留名称和末尾的点：' + s);
  return s;
}
function dir(root, part, create = false) {
  const d = p.join(root, part);
  if (!fs.existsSync(d) && create) fs.mkdirSync(d);
  if (fs.existsSync(d)) {
    const st = fs.lstatSync(d);
    if (!st.isDirectory() || st.isSymbolicLink()) fail('不能使用目录链接或无效文件夹：' + part);
  }
  return d;
}
function plain(path) {
  const st = fs.lstatSync(path);
  if (st.isSymbolicLink() || !st.isFile()) fail('需要普通文件：' + path);
  return st;
}
function decode(bytes, enc = 'auto') {
  let codec = enc;
  if (!['auto', 'utf8', 'gb18030', 'shift_jis', 'utf16-le', 'utf16-be', 'big5'].includes(codec))
    fail('不支持的字符编码');
  if (enc === 'auto') {
    if (bytes[0] === 255 && bytes[1] === 254) codec = 'utf16-le';
    else if (bytes[0] === 254 && bytes[1] === 255) codec = 'utf16-be';
    else {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        codec = 'utf8';
      } catch {
        codec = 'gb18030';
      }
    }
  }
  const text = iconv
    .decode(bytes, codec)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
  if (text.includes('\0')) fail('检测到二进制内容。请提供明文脚本或指定正确的字符编码。');
  return { text, codec };
}
function readText(file, enc) {
  if (plain(file).size > 32 * 1024 * 1024) fail('单个脚本超过 32 MB：' + p.basename(file));
  const bytes = fs.readFileSync(file);
  return { ...decode(bytes, enc), hash: digest(bytes) };
}
function parseConfig(raw) {
  const c = Object.create(null);
  for (const line of raw.split('\n')) {
    if (!line.trim() || /^(?:#|;|\/\/)/.test(line.trim())) continue;
    const n = line.indexOf(',');
    if (n < 1) fail('工程设置需要「键,值」：' + line.slice(0, 80));
    const k = line.slice(0, n).trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/.test(k)) continue;
    let value = line.slice(n + 1).trim();
    // CPyMO strips an optional leading dot. Its converter can also emit
    // charamaskformat,. when there is no separate S60 mask.
    if (k === 'charamaskformat' && (!value || value === '.')) value = defaults.charamaskformat;
    if (
      /^(?:bg|chara|charamask|bgm|se|voice|video)format$/.test(k) &&
      /^[a-z0-9]{1,8}$/i.test(value)
    )
      value = '.' + value;
    c[k] = value;
  }
  // Classic PyMO launchers display a literal \n as a second line in the game list.
  const lines = c.gametitle?.match(/^(.+?)(?:\\r\\n|\\[rn])(.+)$/);
  if (lines && (!c.gameauthor || c.gameauthor === lines[2].trim())) {
    c.gametitle = lines[1].trim();
    c.gameauthor = lines[2].trim();
  }
  return c;
}
function configText(c, base = '') {
  const values = new Map(Object.entries(c)),
    lines = [];
  if (c.gameauthor) values.set('gametitle', c.gametitle + '\\n' + c.gameauthor);
  if (!/^\s*gameauthor\s*,/im.test(base)) values.delete('gameauthor');
  for (const line of base.split('\n')) {
    if (!line.trim()) continue;
    const key = line.split(',')[0].trim().toLowerCase();
    if (!values.has(key)) {
      if (line.trim().startsWith('#') || !Object.hasOwn(c, key)) lines.push(line);
      continue;
    }
    lines.push(key + ',' + values.get(key));
    values.delete(key);
  }
  for (const [k, v] of values) lines.push(k + ',' + v);
  return lines.join('\n') + '\n';
}
function validateConfig(c) {
  for (const [k, v] of Object.entries(c))
    if (
      !/^[a-z][a-z0-9_]*$/.test(k) ||
      typeof v !== 'string' ||
      /[\0\r\n]/.test(v) ||
      (k.endsWith('format') && !/^\.[a-z0-9]{1,8}$/i.test(v))
    )
      fail('工程参数无效：' + k);
  stem(c.startscript);
  if (!c.gametitle.trim() || c.gametitle.includes(',')) fail('请填写游戏名称，避免使用半角逗号。');
  if (c.gameauthor?.includes(',')) fail('署名中请使用中文逗号「，」。');
  const size = c.imagesize.split(',').map(Number);
  if (
    size.length !== 2 ||
    !size.every((n) => Number.isInteger(n) && n > 0 && n <= 16384) ||
    size[0] * size[1] > 40000000
  )
    fail('请检查画布宽度与高度。');
}
const writeText = (file, s) =>
  fs.writeFileSync(file, Buffer.from('\uFEFF' + s.replace(/\r?\n/g, '\r\n')), { flag: 'wx' });
function unique(parent, name) {
  const base = p.join(parent, stem(name));
  let d = base;
  for (let i = 2; fs.existsSync(d); ++i) d = base + ' (' + i + ')';
  return d;
}
// The packaged template lives outside app.asar so unrelated Windows exports
// do not ship the sample game's script, illustrations and music.
function edenTemplate(name) {
  const src = p.join(__dirname, 'eden');
  const base = fs.existsSync(p.join(src, 'gameconfig.txt'))
    ? src
    : p.join(p.dirname(__dirname), 'eden.asar');
  if (!fs.existsSync(p.join(base, 'gameconfig.txt')))
    fail('找不到《Eden樂園》示例，请重新安装工作台或解压完整的便携版。');
  const raw = readText(p.join(base, 'gameconfig.txt')).text;
  const config = { ...defaults, ...parseConfig(raw), gametitle: name };
  return { base, raw, config };
}
function create(parent, name, kind = 'sample', size = '1280,720', startscript = 'start', projectType = 'pymo') {
  projectType = Format.sourceType(projectType);
  const yukimi = projectType === 'cpymo';
  if (yukimi && !['blank', 'sample'].includes(kind)) fail('请选择 CPyMO 入门示例或空白剧本。');
  const template = kind === 'eden' ? edenTemplate(name) : null;
  const c = template?.config ?? { ...defaults, gametitle: name, imagesize: size, startscript };
  if (c.imagesize === '320,240')
    Object.assign(c, { msglr: '8,8', msgtb: '5,3', nameboxorig: '8,1' });
  validateConfig(c);
  let root = unique(parent, name);
  fs.mkdirSync(root);
  Format.commit({ root, initialType: projectType });
  for (const folder of [...folders, yukimi ? 'src' : 'script', 'save']) dir(root, folder, true);
  if (template) {
    const write = (rel) =>
      fs.writeFileSync(p.join(root, rel), fs.readFileSync(p.join(template.base, rel)), {
        flag: 'wx',
      });
    write('icon.png');
    write('CREDITS.txt');
    for (const folder of ['script', ...folders]) {
      const from = p.join(template.base, folder);
      if (!fs.existsSync(from)) continue;
      for (const file of fs.readdirSync(from)) write(p.join(folder, file));
    }
    writeText(p.join(root, 'gameconfig.txt'), configText(c, template.raw));
    return open(root);
  }
  writeText(p.join(root, 'gameconfig.txt'), configText(c));
  const copy = (file, to) =>
    fs.copyFileSync(p.join(__dirname, file), p.join(root, to), fs.constants.COPYFILE_EXCL);
  copy('icon.png', 'icon.png');
  const skin = size === '320,240' ? 'defaults/s60' : 'defaults/system';
  for (const f of fs.readdirSync(p.join(__dirname, skin))) copy(skin + '/' + f, 'system/' + f);
  const [w, h] = c.imagesize.split(',').map(Number);
  function picture(asset, destinations, hero = false) {
    const file = 'defaults/' + asset + '.png';
    if (c.imagesize === '1280,720') {
      for (const into of destinations) copy(file, into);
      return;
    }
    const img = require('electron').nativeImage.createFromBuffer(
      fs.readFileSync(p.join(__dirname, file)),
    );
    // Crop the backdrop, keeping the logo and character proportions at 4:3 and 16:9.
    const { width, height } = img.getSize();
    const scale = Math.max(w / width, h / height);
    const cw = Math.max(1, Math.round(w / scale)),
      ch = Math.max(1, Math.round(h / scale));
    const result = hero
      ? img.resize({ height: Math.max(1, Math.floor(h * 0.975)) })
      : img
          .crop({
            x: Math.floor((width - cw) / 2),
            y: Math.floor((height - ch) / 2),
            width: cw,
            height: ch,
          })
          .resize({ width: w, height: h });
    const bytes = result.toPNG();
    for (const into of destinations) fs.writeFileSync(p.join(root, into), bytes, { flag: 'wx' });
  }
  if (kind !== 'import') picture('splash', ['bg/logo1.png', 'bg/logo2.png']);
  if (yukimi) {
    let source = '- scene "' + startscript + '"\n';
    if (kind === 'sample') {
      picture('canvas', ['bg/canvas.png']);
      picture('guide', ['chara/guide.png'], true);
      source += '@bg "canvas" BG_NOFADE 0\n@chara 1 "guide" 50 0 300\n欢迎来到你的第一幕。\n@change "ending"\n';
      fs.writeFileSync(p.join(root, 'src/ending.ykm'), '- scene "ending"\n下一幕，由你来写。\n', { flag: 'wx' });
    } else source += '@bg "logo2" BG_NOFADE 0\n故事从这里开始。\n';
    fs.writeFileSync(p.join(root, 'src', startscript + '.ykm'), source, { flag: 'wx' });
    return open(root);
  }
  let start = '#title ' + name + '\n#bg logo2,BG_NOFADE,0\n#say 故事从这里开始。\n';
  if (kind === 'sample' || kind === 'phone') {
    picture('canvas', ['bg/canvas.png']);
    picture('guide', ['chara/guide.png'], true);
    const lesson = (file) =>
      fs.readFileSync(p.join(__dirname, file), 'utf8').replaceAll('{{TITLE}}', () => name);
    start = lesson('demo.txt');
    if (kind === 'phone') start = lesson('phone-menu.txt').trimEnd() + '\n' + start;
    writeText(p.join(root, 'script/epilogue.txt'), lesson('epilogue.txt'));
  }
  if (kind === 'branch')
    start +=
      '#sel 2\n向左\n向右\n#if FSEL=0,goto LEFT\n#say 你选择了右边的路。\n#goto END\n#label LEFT\n#say 你选择了左边的路。\n#label END\n#say 旅程结束。\n';
  if (kind === 'import') return { root, config: c, assets: scan({ root, config: c }).assets };
  writeText(p.join(root, 'script/start.txt'), start);
  return open(root);
}
function open(root, { projectType } = {}) {
  root = fs.realpathSync(root);
  const configFile = p.join(root, 'gameconfig.txt');
  if (!fs.existsSync(configFile)) fail('请选择含有 gameconfig.txt 的 PyMO 工程目录。');
  const raw = readText(configFile);
  const keys = parseConfig(raw.text);
  const config = { ...defaults, gametitle: p.basename(root), ...keys };
  validateConfig(config);
  const scripts = Object.create(null),
    meta = new Map(),
    warnings = [];
  const type = Format.detect(root, projectType);
  const d = dir(root, type.scriptFolder);
  if (raw.codec !== 'utf8')
    warnings.push('工程配置读取为 ' + raw.codec + '，更改后将保存为 UTF-8。');
  if (fs.existsSync(d))
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(type.scriptExtension)) continue;
      const key = stem(entry.name.slice(0, -type.scriptExtension.length)),
        info = readText(p.join(d, entry.name));
      scripts[key] = info.text;
      meta.set(key, { ...info, file: entry.name });
      if (info.codec !== 'utf8')
        warnings.push(entry.name + ' 读取为 ' + info.codec + '。编辑后将保存为 UTF-8。');
    }
  if (!meta.size) fail(type.scriptFolder + ' 文件夹里没有 ' + type.scriptExtension + ' 脚本。');
  const project = { root, scripts, config, meta, raw, warnings, ...type };
  try {
    Object.assign(project, Cover.read(root));
    if (!project.cover && project.coverHash)
      warnings.push('icon.png 无法预览，可在「游戏信息」中更换封面。');
  } catch (e) {
    project.cover = null;
    warnings.push(e.message);
  }
  try {
    const { font, fontHash } = Font.read(root);
    Object.assign(project, { font, fontHash });
  } catch (e) {
    project.font = null;
    warnings.push(e.message);
  }
  Format.upgrade(project);
  scan(project);
  return project;
}
// Older Studio templates copied the same HD skin into every project. Only
// adapt byte-identical defaults; custom system artwork keeps its native size.
const skinFiles = new Map();
function defaultSkin(file, source) {
  const key = file.toLowerCase();
  if (!/^(message|message_cursor|name|sel_highlight|option|menu)\.png$/.test(key)) return false;
  if (!skinFiles.has(key))
    skinFiles.set(key, fs.readFileSync(p.join(__dirname, 'defaults', 'system', key)));
  const original = skinFiles.get(key);
  return original.length === source.size && original.equals(fs.readFileSync(source.path));
}
function scan(project) {
  const { root, config } = project,
    assets = [],
    sources = new Map(),
    packed = [],
    key = randomUUID();
  function record(folder, file, source) {
    let url = 'pymo://asset/' + key + '/' + assets.length;
    assets.push({
      folder,
      file,
      name: p.parse(file).name,
      url,
      size: source.size,
      packed: !!source.entry,
      ...(folder === 'system' && defaultSkin(file, source) ? { studioSkin: true } : {}),
    });
    sources.set(url, source);
  }
  for (const folder of folders) {
    let d = dir(root, folder);
    if (!fs.existsSync(d)) continue;
    const archive = p.join(d, folder + '.pak');
    if ((packs.includes(folder) || folder === 'video') && fs.existsSync(archive)) {
      plain(archive);
      packed.push(folder);
      for (const entry of pak.listPak(archive)) {
        const ext = pak.extensionFor(folder, entry.name, config);
        if (!assetExtensions.has(ext.toLowerCase())) fail('不支持的资源包后缀 ' + ext);
        record(folder, entry.name + ext, { path: archive, entry, size: entry.size, ext });
      }
      continue;
    }
    for (const item of fs.readdirSync(d, { withFileTypes: true })) {
      const ext = p.extname(item.name).toLowerCase();
      if (!item.isFile() || !assetExtensions.has(ext.toLowerCase())) continue;
      const path = p.join(d, item.name);
      record(folder, item.name, { path, ext, size: plain(path).size });
    }
  }
  Object.assign(project, { assets, sources, packed });
  return { assets, packed };
}
function view(project) {
  const { root, scripts, config, assets, warnings, packed } = project;
  return {
    root,
    projectType: project.projectType,
    scriptFolder: project.scriptFolder,
    scriptExtension: project.scriptExtension,
    scripts,
    config,
    assets,
    warnings,
    packed,
    cover: project.cover,
    font: project.font,
    formatVersion: project.formatVersion,
    needsUpgrade: project.needsUpgrade,
  };
}
function save(project, doc) {
  if (project.readOnly) fail('当前工程只读。');
  const { root, raw, meta } = project;
  const ext = project.scriptExtension || '.txt';
  const folder = dir(root, project.scriptFolder || 'script', true);
  const jobs = [],
    seen = new Set();
  validateConfig(doc.config);
  if (!Object.keys(doc.scripts).length) fail('请保留至少一个脚本。');
  function plan(file, old, text, key) {
    if (typeof text !== 'string' || text.includes('\0')) fail('无效文本');
    if (old && old.text === text) return;
    if (fs.existsSync(file) ? !old || readText(file).hash !== old.hash : !!old)
      fail('磁盘文件已被其他程序更改：' + p.basename(file) + '。请先另存副本，避免覆盖。');
    jobs.push({ file, key, text, temp: file + '.' + randomUUID() + '.tmp', old });
  }
  for (const [name, text] of Object.entries(doc.scripts)) {
    stem(name);
    const n = name.toLowerCase();
    if (seen.has(n)) fail('脚本重名：' + name);
    seen.add(n);
    plan(p.join(folder, meta.get(name)?.file || name + ext), meta.get(name), text, name);
  }
  if (JSON.stringify(project.config) !== JSON.stringify(doc.config))
    plan(p.join(root, 'gameconfig.txt'), raw, configText(doc.config, raw.text), null);
  if (doc.cover !== undefined && doc.cover !== project.cover) {
    const file = p.join(root, 'icon.png');
    if (Cover.read(root).coverHash !== project.coverHash)
      fail('磁盘封面 icon.png 已被其他程序更改。请另存副本，避免覆盖。');
    const data = doc.cover === null ? null : Cover.bytes(doc.cover);
    jobs.push({
      file,
      cover: true,
      data,
      old: project.coverHash,
      temp: file + '.' + randomUUID() + '.tmp',
    });
  }
  // Save game fonts alongside the configuration and back up any previous font.
  if (doc.font !== undefined && doc.font !== project.font) {
    const { file, fontHash } = Font.read(root);
    if (fontHash !== project.fontHash) fail('磁盘字体 system/default.ttf 已更改，请重新打开工程。');
    const data = doc.font === null ? null : Font.bytes(doc.font);
    if (data) dir(root, 'system', true);
    jobs.push({ file, font: true, data, old: fontHash, temp: file + '.' + randomUUID() + '.tmp' });
  }
  // Only explicitly removed, previously opened scripts can be retired. Merely
  // omitting a file from a document is never a request to delete it.
  for (const key of new Set(doc.removed || [])) {
    const file = p.join(folder, meta.get(key)?.file || stem(key) + ext),
      old = meta.get(key);
    if (!old || seen.has(key.toLowerCase()) || readText(file).hash !== old.hash)
      fail('脚本已变化，无法移除：' + key);
    jobs.push({ file, key, old, retire: true });
  }
  Format.commit(project);
  if (!jobs.length) return 0;
  const backup = dir(
    dir(root, '.pymo-history', true),
    new Date().toISOString().replace(/:/g, '-') + '-' + randomUUID().slice(0, 6),
    true,
  );
  try {
    for (const job of jobs) {
      if (job.cover || job.font) {
        if (job.data) fs.writeFileSync(job.temp, job.data, { flag: 'wx' });
      } else if (!job.retire) {
        if (job.key !== null && ext === '.ykm') fs.writeFileSync(job.temp, job.text, { flag: 'wx' });
        else writeText(job.temp, job.text);
      }
      if (job.old)
        fs.copyFileSync(
          job.file,
          p.join(
            backup,
            job.cover
              ? 'icon.png'
              : job.font
                ? Font.filename
                : job.key === null
                  ? 'gameconfig.txt'
                  : 'script-' + job.key + ext,
          ),
          fs.constants.COPYFILE_EXCL,
        );
    }
    for (const job of jobs) {
      if (job.cover) {
        if (Cover.read(root).coverHash !== job.old) fail('保存期间封面已被修改，请重新打开工程。');
        if (job.data) fs.renameSync(job.temp, job.file);
        else fs.unlinkSync(job.file);
        project.cover = doc.cover;
        project.coverHash = job.data ? Cover.hash(job.data) : null;
        continue;
      }
      if (job.font) {
        if (Font.read(root).fontHash !== job.old) fail('保存期间字体已更改，请重新打开工程。');
        if (job.data) fs.renameSync(job.temp, job.file);
        else fs.unlinkSync(job.file);
        project.font = doc.font;
        project.fontHash = job.data ? Font.hash(job.data) : null;
        continue;
      }
      if (job.retire) {
        if (readText(job.file).hash !== job.old.hash) fail('脚本已变化，无法移除：' + job.key);
        fs.unlinkSync(job.file);
        meta.delete(job.key);
        delete project.scripts[job.key];
        continue;
      }
      fs.renameSync(job.temp, job.file);
      const info = readText(job.file);
      if (job.key === null) {
        project.raw = info;
        project.config = { ...doc.config };
      } else {
        meta.set(job.key, { ...info, file: p.basename(job.file) });
        project.scripts[job.key] = job.text;
      }
    }
  } finally {
    for (const job of jobs) if (job.temp && fs.existsSync(job.temp)) fs.unlinkSync(job.temp);
  }
  return jobs.length;
}
function history(project, key, version) {
  stem(key);
  const name = 'script-' + key + (project.scriptExtension || '.txt');
  const d = dir(project.root, '.pymo-history');
  if (!fs.existsSync(d)) return [];
  const entries = fs
    .readdirSync(d, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{4}-[\dT.Z-]+-[a-f0-9]{6}$/.test(e.name))
    .map((e) => e.name)
    .filter((n) => fs.existsSync(p.join(d, n, name)))
    .sort()
    .reverse();
  if (!version) return entries.slice(0, 100);
  if (!entries.includes(version)) fail('没有这个历史版本。');
  return readText(p.join(dir(d, version), name)).text;
}
module.exports = {
  assetExtensions,
  create,
  open,
  scan,
  view,
  save,
  history,
  readText,
  decode,
  parseConfig,
  configText,
  validateConfig,
  dir,
  plain,
  unique,
  folders,
  packs,
  stem,
  defaults,
  writeText,
};
