'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { spawn } = require('node:child_process');
const { PNG } = require('pngjs');
const Project = require('./project');
const publish = require('./publish').publish;

const demuxers = { png: 'png_pipe', jpeg: 'jpeg_pipe', mp3: 'mp3', vorbis: 'ogg', flac: 'flac', mp4: 'mov' };
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const mediaCategory = { bg: 'image', chara: 'image', system: 'image', bgm: 'audio', se: 'audio', voice: 'audio', video: 'video' };
const imageLimit = 64 * 1024 * 1024;
const pixelLimit = 16_000_000;

// Only preserve an asset's engine-visible filename and format. Existing PAK
// archives are copied as-is because recompressing their contents safely would
// require rebuilding them and validating every script reference.
const media = {
  image: new Map([['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg']]),
  audio: new Map([['.mp3', 'mp3'], ['.ogg', 'vorbis'], ['.flac', 'flac']]),
  video: new Map([['.mp4', 'mp4']]),
};
const presets = {
  quality: { jpeg: '3', mp3: '192k', vorbis: '5', mp4: '24' },
  balanced: { jpeg: '5', mp3: '128k', vorbis: '3', mp4: '28' },
  small: { jpeg: '8', mp3: '96k', vorbis: '1', mp4: '32' },
};
const stop = signal => signal?.throwIfAborted();
const fail = message => { throw new Error(message); };

function inside(parent, child) {
  const rel = path.relative(parent, child);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

function validFfmpeg(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) ||
      path.basename(file).toLowerCase() !== (process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
    fail('内置 FFmpeg 不可用，请修复安装后重试。');
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.isSymbolicLink()) fail('内置 FFmpeg 文件无效，请修复安装后重试。');
}

// The PNG encoder can drop animation, significant color chunks, and metadata.
// Optimize only plain static PNGs without optional chunks, then verify decoded pixels.
async function pngSource(file, size) {
  if (size > imageLimit) return false;
  const bytes = await fsp.readFile(file);
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') fail('PNG 文件头无效。');
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  if (!w || !h || w * h > pixelLimit || bytes[24] !== 8) return false;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const kind = bytes.toString('latin1', pos + 4, pos + 8);
    const length = bytes.readUInt32BE(pos);
    pos += 12 + length;
    if (pos > bytes.length) fail('PNG 数据不完整。');
    if (kind === 'IEND') return pos === bytes.length && length === 0 ? bytes : false;
    if (!['IHDR', 'PLTE', 'tRNS', 'IDAT'].includes(kind)) return false;
  }
  fail('PNG 数据不完整。');
}

async function jpegSafe(file, size) {
  const fd = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(size, 256 * 1024));
    const { bytesRead } = await fd.read(head, 0, head.length, 0);
    if (bytesRead < 4 || head.readUInt16BE(0) !== 0xffd8) fail('JPEG 文件头无效。');
    for (let pos = 2; pos + 4 <= bytesRead;) {
      if (head[pos++] !== 0xff) fail('JPEG 数据无效。');
      while (pos < bytesRead && head[pos] === 0xff) pos++;
      const marker = head[pos++];
      if (marker === 0xda) return true;
      if (pos + 2 > bytesRead) return false;
      const length = head.readUInt16BE(pos);
      if (length < 2) fail('JPEG 数据无效。');
      // Only standard JFIF APP0 data is eligible. Retain EXIF (including
      // orientation), profiles and metadata rather than dropping them.
      if (marker >= 0xe0 && marker <= 0xef &&
          (marker !== 0xe0 || length !== 16 || head.toString('latin1', pos + 2, pos + 7) !== 'JFIF\0')) return false;
      pos += length;
    }
    return false;
  } finally { await fd.close(); }
}

async function isVorbis(file) {
  const fd = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(283);
    const { bytesRead } = await fd.read(head, 0, head.length, 0);
    if (bytesRead < 27 || head.toString('ascii', 0, 4) !== 'OggS') fail('Ogg 文件头无效。');
    const packet = 27 + head[26];
    return packet + 7 <= bytesRead && head[packet] === 1 && head.toString('ascii', packet + 1, packet + 7) === 'vorbis';
  } finally { await fd.close(); }
}

async function encode(ffmpeg, kind, source, output, preset, signal) {
  stop(signal);
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-xerror', '-abort_on', 'empty_output',
    '-protocol_whitelist', 'file', '-max_pixels', String(kind === 'mp4' ? 40_000_000 : pixelLimit),
    '-f', demuxers[kind], '-noautorotate', '-i', source];
  const q = presets[preset];
  if (kind === 'png') args.push('-map', '0:v:0', '-frames:v', '1', '-an', '-c:v', 'png', '-compression_level', '9', '-pred', 'mixed', '-f', 'image2', '-update', '1');
  else if (kind === 'jpeg') args.push('-map', '0:v:0', '-frames:v', '1', '-an', '-c:v', 'mjpeg', '-q:v', q.jpeg, '-f', 'image2', '-update', '1');
  else if (kind === 'mp3') args.push('-map', '0', '-c', 'copy', '-c:a', 'libmp3lame', '-b:a', q.mp3, '-f', 'mp3');
  else if (kind === 'vorbis') args.push('-map', '0', '-c', 'copy', '-c:a', 'libvorbis', '-q:a', q.vorbis, '-f', 'ogg');
  else if (kind === 'flac') args.push('-map', '0', '-c', 'copy', '-c:a', 'flac', '-compression_level', '12', '-f', 'flac');
  else if (kind === 'mp4') args.push('-map', '0', '-c', 'copy', '-c:V', 'libx264', '-preset', 'medium', '-crf', q.mp4, '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-movflags', '+faststart', '-f', 'mp4');
  else fail('不支持的压缩格式。');
  args.push(output);
  await new Promise((resolve, reject) => {
    let child;
    let stderr = '';
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      if (child && child.exitCode === null && child.signalCode === null) child.kill();
    };
    try {
      child = spawn(ffmpeg, args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      reject(new Error('无法启动内置 FFmpeg。'));
      return;
    }
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => { stderr = (stderr + text).slice(-1800); });
    timer = setTimeout(() => { cancel(); }, 15 * 60 * 1000);
    signal?.addEventListener('abort', cancel, { once: true });
    child.once('error', () => { cleanup(); reject(new Error('无法启动内置 FFmpeg。')); });
    child.once('close', code => {
      cleanup();
      if (signal?.aborted) return reject(signal.reason || new Error('已取消压缩。'));
      if (code === 0) resolve();
      else reject(new Error(stderr.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 320) || 'FFmpeg 无法压缩此文件。'));
    });
  });
  stop(signal);
}

function checkedOptions(options) {
  if (!options || !Object.hasOwn(presets, options.preset)) fail('请选择有效的压缩预设。');
  if (!Array.isArray(options.types) || !options.types.length ||
      options.types.some(t => !Object.hasOwn(media, t)) || new Set(options.types).size !== options.types.length)
    fail('请选择至少一种有效的素材类型。');
  return { preset: options.preset, types: new Set(options.types) };
}

async function compress({ project, doc, parent, options, ffmpeg, signal, progress }) {
  const selected = checkedOptions(options);
  validFfmpeg(ffmpeg);
  if (!project || typeof project.root !== 'string' || !path.isAbsolute(project.root)) fail('当前工程路径无效。');
  if (typeof parent !== 'string' || !path.isAbsolute(parent) || !fs.lstatSync(parent).isDirectory()) fail('请选择有效的保存目录。');
  const root = fs.realpathSync(project.root), outputParent = fs.realpathSync(parent);
  if (inside(root, outputParent)) fail('请将压缩副本保存到原工程目录之外。');
  stop(signal);
  const totals = { attempted: 0, compressed: 0, unchanged: 0, unsupported: 0, failed: 0, packed: 0, beforeBytes: 0, afterBytes: 0, issues: [] };
  const report = (phase, done, total, file = '') => progress?.({ phase, done, total, file });
  report('copy', 0, 0);
  const result = await publish({
    project, doc, parent, kind: 'copy', preservePaks: true, signal,
    prepareCopy: async staging => {
      const copy = Project.open(staging);
      const tasks = [];
      totals.packed = copy.packed.length;
      for (const asset of copy.assets) {
        const type = mediaCategory[asset.folder];
        if (asset.packed || !selected.types.has(type)) continue;
        const kind = media[type].get(path.extname(asset.file).toLowerCase());
        if (!kind) { totals.unsupported++; continue; }
        // Lossy JPEG encoding is restricted to backgrounds; PyMO character
        // art may encode sprite cut-out masks in image color values.
        if (kind === 'jpeg' && asset.folder !== 'bg') { totals.unsupported++; continue; }
        tasks.push({ asset, kind });
      }
      report('encode', 0, tasks.length);
      let finished = 0;
      for (const { asset, kind } of tasks) {
        stop(signal);
        const file = asset.folder + '/' + asset.file;
        const target = path.join(staging, asset.folder, asset.file);
        const info = await fsp.lstat(target);
        const temp = path.join(staging, '.pymo-' + finished + '.tmp');
        let eligible = true;
        try {
          if (!info.isFile() || info.isSymbolicLink() || !info.size) fail('不是有效的素材文件。');
          const png = kind === 'png' ? await pngSource(target, info.size) : null;
          if ((kind === 'png' && !png) || (kind === 'jpeg' && !await jpegSafe(target, info.size)) ||
              (kind === 'vorbis' && !await isVorbis(target))) {
            eligible = false;
            totals.unsupported++;
            continue;
          }
          await encode(ffmpeg, kind, target, temp, selected.preset, signal);
          const packed = await fsp.stat(temp);
          const fresh = await fsp.lstat(target);
          if (fresh.isSymbolicLink() || !fresh.isFile() || fresh.size !== info.size || fresh.mtimeMs !== info.mtimeMs)
            throw new Error('素材在压缩过程中发生变化。');
          if (!packed.size) fail('FFmpeg 生成了空文件。');
          if (packed.size < info.size) {
            if (png) {
              const before = PNG.sync.read(png);
              const after = PNG.sync.read(await fsp.readFile(temp));
              if (before.width !== after.width || before.height !== after.height || !before.data.equals(after.data)) fail('PNG 像素校验失败。');
            }
            stop(signal);
            await fsp.rename(temp, target);
            totals.compressed++;
            totals.afterBytes += packed.size;
          } else {
            await fsp.unlink(temp);
            totals.unchanged++;
            totals.afterBytes += info.size;
          }
        } catch (error) {
          await fsp.rm(temp, { force: true }).catch(() => {});
          if (signal?.aborted) throw signal.reason || error;
          totals.failed++;
          totals.afterBytes += info.size;
          if (totals.issues.length < 100) totals.issues.push({ file, message: String(error.message || error).slice(0, 320) });
        } finally {
          if (eligible) { totals.attempted++; totals.beforeBytes += info.size; }
          finished++;
          report('encode', finished, tasks.length, file);
        }
      }
      stop(signal);
    },
  });
  return { path: result.path, ...totals, omittedIssues: Math.max(0, totals.failed - totals.issues.length) };
}

module.exports = { compress, checkedOptions, presets, media };
