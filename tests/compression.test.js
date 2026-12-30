'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PNG } = require('pngjs');
const Project = require('../studio/project');
const { pack } = require('../studio/pak');
const { compress, checkedOptions } = require('../studio/compression');
const ffmpeg = process.env.PYMO_FFMPEG;

test('asset compression rejects invalid presets and categories before writing', () => {
  assert.throws(() => checkedOptions({ preset: 'ultra', types: ['image'] }), /压缩预设/);
  assert.throws(() => checkedOptions({ preset: 'balanced', types: ['image', 'image'] }), /素材类型/);
  assert.throws(() => checkedOptions({ preset: 'balanced', types: [] }), /素材类型/);
});

test('FFmpeg copies current editor changes, validates alpha, and retains PAKs and unsupported assets', { skip: !ffmpeg }, async t => {
  const temp = fs.mkdtempSync(path.join(fs.realpathSync(__dirname), 'compress-fixture-'));
  t.after(() => {
    if (!fs.lstatSync(temp).isSymbolicLink() && path.dirname(fs.realpathSync(temp)) === fs.realpathSync(__dirname))
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const root = path.join(temp, '源工程'), parent = path.join(temp, '输出');
  fs.mkdirSync(root);
  fs.mkdirSync(parent);
  for (const name of ['script', 'bg', 'bgm', 'voice', 'se', 'system', 'video']) fs.mkdirSync(path.join(root, name));
  const original = new Map();
  const write = (name, bytes) => {
    const data = Buffer.from(bytes);
    fs.writeFileSync(path.join(root, name), data);
    original.set(name, data);
    return data;
  };
  const make = (name, args) => {
    const file = path.join(root, name);
    const result = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-v', 'error', ...args, file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    original.set(name, fs.readFileSync(file));
  };
  write('script/start.txt', '#say original');
  write('gameconfig.txt', 'gametitle,压缩验证\nstartscript,start\nimagesize,320,240\n');
  const png = new PNG({ width: 128, height: 96 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 32;
    png.data[i + 1] = 64;
    png.data[i + 2] = 96;
    png.data[i + 3] = (i >> 2) % 256;
  }
  const pixels = write('system/透明%图.png', PNG.sync.write(png, { deflateLevel: 0 }));
  write('system/坏图.png', 'not a PNG');
  write('se/保持.wav', 'unsupported');
  write('voice/demo.ogg', 'packed');
  const archive = path.join(root, 'voice/voice.pak');
  pack(path.join(root, 'voice'), archive, '.ogg');
  original.delete('voice/demo.ogg');
  fs.unlinkSync(path.join(root, 'voice/demo.ogg'));
  original.set('voice/voice.pak', fs.readFileSync(archive));
  make('system/动画.png', ['-f', 'lavfi', '-i', 'testsrc=s=24x24:r=3:d=1', '-f', 'apng']);
  make('bg/photo.jpg', ['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=1:d=1', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '1']);
  make('bgm/silence.mp3', ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=2', '-c:a', 'libmp3lame', '-b:a', '320k']);
  make('bgm/silence.ogg', ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=2', '-c:a', 'libvorbis', '-q:a', '8']);
  make('video/test.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=7:d=1', '-c:v', 'libx264', '-qp', '0']);
  const project = Project.open(root);
  const doc = { config: project.config, scripts: { start: '#say unsaved copy\n' } };
  const settings = { project, doc, parent, ffmpeg, options: { preset: 'small', types: ['image', 'audio', 'video'] } };
  const states = [];
  const result = await compress({ ...settings, progress: x => states.push(x) });
  assert.deepEqual(states[0], { phase: 'copy', done: 0, total: 0, file: '' });
  assert.equal(states.at(-1).done, states.at(-1).total);
  assert.equal(result.packed, 1);
  assert.equal(result.unsupported, 2);
  assert.equal(result.failed, 1, JSON.stringify(result.issues));
  assert.equal(result.attempted, result.compressed + result.unchanged + result.failed);
  assert.ok(result.beforeBytes > result.afterBytes);
  assert.match(result.path, /压缩副本$/);
  const read = name => fs.readFileSync(path.join(result.path, name));
  for (const name of ['voice/voice.pak', 'se/保持.wav', 'system/坏图.png', 'system/动画.png'])
    assert.deepEqual(read(name), original.get(name));
  assert.ok(read('system/透明%图.png').length < pixels.length);
  assert.deepEqual(PNG.sync.read(read('system/透明%图.png')).data, png.data);
  for (const name of ['bg/photo.jpg', 'bgm/silence.mp3', 'video/test.mp4']) assert.ok(read(name).length < original.get(name).length, name);
  for (const [name, data] of original) assert.deepEqual(fs.readFileSync(path.join(root, name)), data);
  assert.equal(Project.open(result.path).scripts.start, doc.scripts.start);
  const cancel = new AbortController();
  await assert.rejects(compress({ ...settings, signal: cancel.signal, progress: e => { if (e.phase === 'encode') cancel.abort(); } }), { name: 'AbortError' });
  assert.deepEqual(fs.readdirSync(parent), [path.basename(result.path)]);
  await assert.rejects(compress({ ...settings, parent: root }), /原工程目录之外/);
});
