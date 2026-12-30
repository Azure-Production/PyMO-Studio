'use strict';

// The separate, unmodified CPyMO 1.1.9 command-line utility is distributed in
// resources/tools together with its source, licenses and build instructions.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const publish = require('./publish');
const Project = require('./project');
const Pak = require('./pak');

// These are reference screen sizes, not fixed output dimensions. The upstream
// converter preserves aspect ratio and uses a cover fit for Nintendo 3DS.
const screens = {
  pymo: [800, 600],
  s60v3: [320, 240],
  s60v5: [540, 360],
  '3ds': [400, 240],
  psp: [480, 272],
  wii: [640, 480],
};
const presets = [
  { id: 'pymo', label: 'PyMO · PC / Android · 800 × 600' },
  { id: 's60v3', label: 'Symbian S60v3 · 320 × 240' },
  { id: 's60v5', label: 'Symbian S60v5 · 540 × 360' },
  { id: '3ds', label: 'Nintendo 3DS · 400 × 240' },
  { id: 'psp', label: 'Sony PSP · 480 × 272' },
  { id: 'wii', label: 'Nintendo Wii · 640 × 480' },
  { id: 'strip', label: '精简工程 · 仅保留引用资源' },
  { id: 'album', label: '生成相册缓存副本' },
];

function fail(message) {
  throw new Error(message);
}
function executable(file, expected) {
  if (
    !file ||
    !path.isAbsolute(file) ||
    path.basename(file).toLowerCase() !== expected ||
    !fs.existsSync(file) ||
    !fs.lstatSync(file).isFile()
  )
    fail('请使用完整安装包中的 ' + expected + '。');
}

// cpymo-tool uses narrow Windows file APIs, and invokes FFmpeg internally for
// audio/video. Validate just the resource-bearing fields; dialogue stays UTF-8.
function inspect(doc, action, pack) {
  const { config, scripts } = doc;
  Project.validateConfig(config);
  const albums = new Set();
  const media = [];
  const name = (value, where, max = 63) => {
    if (!value) return;
    if (!/^[a-z0-9_.+() -]+$/i.test(value) || value.length > max)
      fail(
        where +
          '：CPyMO 转换工具需要 ' +
          max +
          ' 字符以内的英文、数字或常规标点文件名：' +
          value.slice(0, 80),
      );
    Project.stem(value);
  };
  name(config.startscript, '入口脚本');
  if (Buffer.byteLength(config.gametitle + '\n' + (config.gameauthor || '')) > 255)
    fail('标题和署名超出 CPyMO 的 255 字节限制。');
  if (config.scripttype !== 'pymo') fail('请先将脚本编译为 PyMO 格式。');
  for (const k of ['bg', 'chara', 'charamask', 'bgm', 'se', 'voice']) {
    if (!/^\.[a-z0-9]{1,3}$/i.test(config[k + 'format']))
      fail('cpymo-tool 仅支持至多三位扩展名：' + k + 'format');
  }
  for (const [script, text] of Object.entries(scripts)) {
    let lineNo = 0;
    for (const line of text.split(/\r\n?|\n/)) {
      lineNo++;
      const m = line.match(/^\s*#([^ \t]+)(?:[ \t]+(.*))?$/s);
      if (!m) continue;
      const cmd = m[1],
        fields = (m[2] || '').split(',').map((x) => x.trim());
      const at = script + ':' + lineNo;
      // The native packer writes 31 bytes plus a trailing zero, including any
      // _mask suffix. Reject truncation before it can break script references.
      const archive = action !== 'album' && (action !== 'strip' || pack);
      const check = (i, kind) =>
        name(
          fields[i],
          at,
          archive && kind
            ? kind === 'chara' && (action.startsWith('s60') || config.platform.startsWith('s60'))
              ? 26
              : 31
            : 63,
        );
      switch (cmd) {
        case 'change':
        case 'call':
        case 'date':
          check(0);
          break;
        case 'scroll':
          check(0, 'bg');
          break;
        case 'album':
          check(0);
          albums.add(fields[0] || 'album_list');
          break;
        case 'bg':
        case 'textbox':
          check(0, cmd === 'bg' ? 'bg' : null);
          check(1);
          break;
        case 'sel':
        case 'select_img':
        case 'anime_on':
          check(1);
          break;
        case 'chara_scroll':
          check(2, 'chara');
          break;
        case 'chara':
        case 'chara_y':
        case 'select_imgs': {
          const y = cmd === 'chara_y';
          if (cmd === 'select_imgs' && !/^\d{1,4}$/.test(fields[0]))
            fail(at + '：图片选项数量无效。');
          for (let i = y ? 2 : 1; i < fields.length; i += y ? 5 : 4)
            check(i, cmd === 'select_imgs' ? null : 'chara');
          break;
        }
        case 'bgm':
        case 'se':
        case 'vo':
        case 'movie':
          check(0, cmd === 'se' || cmd === 'vo' ? cmd : null);
          if (fields[0])
            media.push([{ vo: 'voice', movie: 'video' }[cmd] || cmd, fields[0], script]);
          break;
      }
    }
  }
  const caches = [];
  for (const key of albums) {
    const script = Object.keys(scripts).find((k) => k.toLowerCase() === key.toLowerCase());
    if (!script) fail('相册清单不存在：script/' + key + '.txt');
    let pages = 0;
    for (const line of scripts[script].split(/\r\n?|\n/)) {
      if (!line.trim()) continue;
      const [page, count, , ...files] = line.split(',').map((x) => x.trim());
      if (!/^\d{1,3}$/.test(page) || !/^\d{1,3}$/.test(count) || +count > files.length)
        fail(key + '：请检查相册页码和 CG 数量。');
      for (const f of files.slice(0, +count)) name(f, key);
      pages = Math.max(pages, +page);
    }
    const prefix = key === 'album_list' ? 'albumbg' : key;
    for (let i = 0; i < pages; ++i) caches.push(prefix + '_' + i + '.png');
  }
  if (action === 'album' && !caches.length)
    fail('请先在剧本中使用 #album，并填写对应的相册清单（默认 script/album_list.txt）。');
  return { caches, media };
}

function runner(exe, ffmpeg, cwd) {
  const env = { ...process.env };
  // Child helpers must never be discovered in a game directory or random PATH.
  for (const key of Object.keys(env)) if (/^(path|pathext|comspec)$/i.test(key)) delete env[key];
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  env.PATH = [ffmpeg && path.dirname(ffmpeg), system].filter(Boolean).join(path.delimiter);
  env.PATHEXT = '.EXE';
  env.ComSpec = path.join(system, 'cmd.exe');
  return async (args) => {
    try {
      const { stdout, stderr } = await run(exe, args, {
        cwd,
        env,
        windowsHide: true,
        shell: false,
        timeout: 30 * 60 * 1000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const log = (stdout + '\n' + stderr).trim();
      const error = log.split(/\r?\n/).find((l) => /\[Error\]/i.test(l));
      if (error) fail(error);
      return log;
    } catch (e) {
      const detail = e.stdout?.match(/\[Error\].*/i)?.[0] || e.stderr?.trim() || e.message;
      fail('CPyMO 工具执行失败：' + detail.slice(0, 600));
    }
  };
}

// With a pygame source, upstream 1.1.9 omits the separate alpha masks required
// by Symbian. Use its resize-image command to split alpha before repacking.
async function symbianMasks(out, folder, config, action, invoke) {
  const [w, h] = config.imagesize.split(',').map(Number);
  const [tw, th] = screens[action];
  const scale = String(Math.min(tw / w, th / h));
  const ext = folder === 'chara' ? config.charaformat : '.png';
  for (const file of fs.readdirSync(path.join(out, folder))) {
    if (!/\.(jpg|png)$/i.test(file) || /_mask\./i.test(file)) continue;
    const stem = path.parse(file).name;
    await invoke([
      'resize-image',
      'input/' + folder + '/' + stem + ext,
      'result/' + folder + '/' + file,
      scale,
      scale,
      '--create-mask',
      file.slice(-3),
    ]);
  }
}

async function finishConversion({ out, input, config, action, pack, invoke, media, warnings }) {
  const file = path.join(out, 'gameconfig.txt');
  const raw = fs
    .readFileSync(file, 'utf8')
    .replace(/^charamaskformat,\.$/m, 'charamaskformat,.png');
  const result = Project.parseConfig(raw.replace(/^\uFEFF/, ''));
  Project.validateConfig(result);
  if (!fs.existsSync(path.join(out, 'script', config.startscript + '.txt')))
    fail('转换结果缺少入口脚本。');
  if (action !== 'strip') fs.writeFileSync(file, raw);
  if (fs.existsSync(path.join(input, 'CREDITS.txt')))
    fs.copyFileSync(path.join(input, 'CREDITS.txt'), path.join(out, 'CREDITS.txt'));
  const masks = action.startsWith('s60') && config.platform === 'pygame';
  const packed = new Map();
  for (const folder of Project.packs) {
    const dir = path.join(out, folder),
      archive = path.join(dir, folder + '.pak');
    if (!fs.existsSync(archive)) continue;
    const entries = Pak.listPak(archive);
    if (!entries.length) {
      fs.unlinkSync(archive);
      continue;
    }
    packed.set(folder, new Set(entries.filter((e) => e.size).map((e) => e.name.toLowerCase())));
    const fix = masks && folder === 'chara';
    if (pack && !fix) continue;
    for (const e of entries) {
      const key = folder === 'chara' && /_mask$/i.test(e.name) ? 'charamask' : folder;
      fs.writeFileSync(path.join(dir, e.name + result[key + 'format']), Pak.readEntry(archive, e), {
        flag: 'wx',
      });
    }
    fs.unlinkSync(archive);
    if (fix) await symbianMasks(out, folder, config, action, invoke);
    if (pack) {
      Pak.pack(dir, archive, result.charaformat);
      for (const f of fs.readdirSync(dir)) if (/\.jpg$/i.test(f)) fs.unlinkSync(path.join(dir, f));
    }
  }
  if (masks) await symbianMasks(out, 'system', config, action, invoke);
  // FFmpeg failure is not always reflected in the CLI's exit status.
  for (const [folder, key, script] of media) {
    if (!fs.existsSync(path.join(out, 'script', script + '.txt'))) continue;
    const dest = path.join(out, folder, key + (result[folder + 'format'] || '.mp4'));
    if (
      !packed.get(folder)?.has(key.toLowerCase()) &&
      !fs.statSync(dest, { throwIfNoEntry: false })?.size
    )
      warnings.push('未输出媒体：' + folder + '/' + key);
  }
}

// CPyMO 1.1.9 skips #if while collecting dependencies. Add only the nested
// commands to its private analysis copy, then restore the exact game scripts.
function analysisCopy(doc) {
  const extra = new Map();
  require('./engine').visitScriptRows(doc.scripts, doc.config, (file, row, list) => {
    if (list || !row.action) return;
    if (!extra.has(file)) extra.set(file, []);
    extra.get(file).push('#' + row.args[1]);
  });
  const scripts = { ...doc.scripts };
  for (const [file, lines] of extra) scripts[file] += '\n' + lines.join('\n') + '\n';
  return { analysis: { ...doc, scripts }, extra };
}

async function runTool({ project, doc, parent, exe, action, ffmpeg, pack = false }) {
  if (!presets.some((p) => p.id === action)) fail('请选择有效的 CPyMO 转换目标。');
  const { analysis, extra } = analysisCopy(doc);
  const info = inspect(analysis, action, pack);
  executable(exe, 'cpymo-tool.exe');
  if (ffmpeg) executable(ffmpeg, 'ffmpeg.exe');
  if (!path.isAbsolute(parent) || !fs.lstatSync(parent).isDirectory()) fail('请选择输出文件夹。');
  const base = fs.realpathSync(parent);
  const rel = path.relative(fs.realpathSync(project.root), base);
  if (!rel || (!path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..'))
    fail('请在原工程之外选择输出目录。');
  const cwd = fs.mkdtempSync(path.join(base, '.cpymo-'));
  try {
    const input = path.join(cwd, 'input');
    const album = action === 'album';
    const out = album ? input : path.join(cwd, 'result');
    const snapshot = await publish({
      project: { ...project, raw: undefined },
      doc,
      parent: cwd,
      kind: 'copy',
      omitFonts: action === '3ds',
    });
    fs.renameSync(snapshot.path, input);
    const originals = new Map();
    for (const file of extra.keys()) {
      const script = path.join(input, 'script', file + '.txt');
      originals.set(file, fs.readFileSync(script));
      fs.writeFileSync(script, '\uFEFF' + analysis.scripts[file]);
    }
    if (album) {
      // The CLI skips existing cache files. Clear only those in our private copy.
      for (const file of info.caches) fs.rmSync(path.join(input, 'system', file), { force: true });
    } else fs.mkdirSync(out);
    const invoke = runner(exe, ffmpeg, cwd);
    // In 1.1.9 convert's default packing mode is unreliable. Always request PAK
    // explicitly, then unpack validated records when loose output was requested.
    const args = album
      ? ['gen-album-cache', 'input']
      : action === 'strip'
        ? ['strip', 'input', 'result', ...(pack ? ['--pack'] : [])]
        : ['convert', action, 'input', 'result', '--pack'];
    const log = await invoke(args);
    for (const [file, data] of originals) {
      const script = path.join(out, 'script', file + '.txt');
      if (fs.existsSync(script)) fs.writeFileSync(script, data);
    }
    const warnings = log.split(/\r?\n/).filter((l) => /\[Warning\]/i.test(l));
    if (action === '3ds') warnings.unshift('Nintendo 3DS 版 CPyMO 默认使用思源黑体，输出未保留自定义字体。');
    if (album) {
      const generated = info.caches.filter(
        (f) => fs.statSync(path.join(input, 'system', f), { throwIfNoEntry: false })?.size,
      );
      if (!generated.length) fail('未生成相册缓存，请确认入口脚本能到达 #album 命令。');
      if (generated.length !== info.caches.length)
        warnings.push('部分相册未生成缓存，请检查脚本引用。');
    } else
      await finishConversion({
        out,
        input,
        config: doc.config,
        action,
        pack,
        invoke,
        media: info.media,
        warnings,
      });
    const label = { strip: '精简', album: '相册缓存' }[action] || action;
    const dest = Project.unique(
      base,
      path.basename(snapshot.path).replace(/ - 工程副本$/, '') + ' - CPyMO ' + label,
    );
    fs.renameSync(out, dest);
    return { path: dest, log: log.slice(-16000), warnings: [...new Set(warnings)].slice(0, 100) };
  } finally {
    if (
      fs.lstatSync(cwd, { throwIfNoEntry: false })?.isDirectory() &&
      path.dirname(fs.realpathSync(cwd)) === base
    )
      fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { presets, runTool };
