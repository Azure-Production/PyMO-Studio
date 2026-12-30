'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync } = require('fflate');
const Project = require('../studio/project');
const publish = require('../studio/publish').publish;
const { listPak, readEntry } = require('../studio/pak');

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(__dirname, 'publish-fixture-'));
  t.after(() => {
    if (path.dirname(fs.realpathSync(temp)) === fs.realpathSync(__dirname) && /^publish-fixture-[\w-]{6}$/.test(path.basename(temp))) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  const root = path.join(temp, '源工程'), parent = path.join(temp, '发布');
  fs.mkdirSync(root); fs.mkdirSync(parent);
  for (const sub of ['script', ...Project.folders, 'save', '.pymo-history']) fs.mkdirSync(path.join(root, sub));
  const write = (name, bytes) => fs.writeFileSync(path.join(root, name), bytes);
  write('gameconfig.txt', '# 工程注释\ngametitle,磁盘项目\nimagesize,1280,720\nstartscript,start\ncustom,42\n');
  write('script/start.txt', '#say 上一次保存的内容\n');
  const large = Buffer.alloc(1048579);
  for (let i = 0; i < large.length; i++) large[i] = (i * 17 + Math.floor(i / 65536)) % 251;
  const example = {
    'icon.png': 'icon', 'bg/傍晚.png': large, 'bg/logo1.png': 'logo', 'chara/rin.PNG': 'rin',
    'se/bell.wav': 'bell', 'voice/声.ogg': 'voice', 'bgm/sky.ogg': 'bgm', 'video/open.mp4': 'video',
    'system/menu.png': 'menu', 'system/default.ttf': 'font', 'system/message.png': 'message'
  };
  for (const [name, bytes] of Object.entries(example)) write(name, bytes);
  for (const name of ['save/1.sav', '.pymo-history/revision.txt', 'bg/private.txt', 'private.png', 'system/hidden.exe']) write(name, 'private');
  const project = Project.open(root);
  const doc = { config: { ...project.config, gametitle: '创作入门' }, scripts: { start: '#bg 傍晚\n#say 未保存的内容\n#change 第二章\n', 第二章: '#say 第二幕\n' } };
  return { project, doc, parent, root, example, write, temp };
}

test('copy publishes editor buffers and whitelisted assets, preserves prior exports and disk source', async t => {
  const f = fixture(t);
  const out = await publish({ ...f, kind: 'copy' });
  assert.ok(path.isAbsolute(out.path));
  const edited = Project.open(out.path);
  assert.deepEqual({ ...edited.scripts }, f.doc.scripts);
  assert.equal(edited.config.gametitle, f.doc.config.gametitle);
  assert.equal(edited.config.custom, '42');
  assert.match(edited.raw.text, /^# 工程注释/);
  for (const [file, contents] of Object.entries(f.example)) assert.deepEqual(fs.readFileSync(path.join(out.path, file)), Buffer.from(contents));
  for (const name of ['save', '.pymo-history', 'bg/private.txt', 'private.png', 'system/hidden.exe']) assert.equal(fs.existsSync(path.join(out.path, name)), false);
  fs.writeFileSync(path.join(out.path, 'keep.txt'), 'preserve');
  const second = await publish({ ...f, kind: 'copy' });
  assert.notEqual(second.path, out.path);
  assert.equal(fs.readFileSync(path.join(out.path, 'keep.txt'), 'utf8'), 'preserve');
  assert.equal(Project.open(f.root).scripts.start, '#say 上一次保存的内容\n');
});

test('PAK export reopens in Studio and round trips real offsets, GBK stems and all four content folders', async t => {
  const f = fixture(t);
  const packed = await publish({ ...f, kind: 'pak' });
  const project = Project.open(packed.path);
  assert.deepEqual(project.packed, ['bg', 'chara', 'se', 'voice']);
  for (const folder of project.packed) {
    assert.deepEqual(fs.readdirSync(path.join(packed.path, folder)), [folder + '.pak']);
    const file = path.join(packed.path, folder, folder + '.pak');
    const index = listPak(file);
    for (const item of index) {
      const key = Object.keys(f.example).find(k => k.startsWith(folder + '/') && path.parse(k).name.toUpperCase() === item.name);
      assert.deepEqual(readEntry(file, item), Buffer.from(f.example[key]));
    }
  }
  const copy = await publish({ ...f, project, kind: 'copy' });
  assert.deepEqual(Project.open(copy.path).packed, []);
  assert.deepEqual(fs.readFileSync(path.join(copy.path, 'bg/傍晚.png')), f.example['bg/傍晚.png']);
  assert.equal(fs.readFileSync(path.join(copy.path, 'se/BELL.wav'), 'utf8'), 'bell');
  assert.equal(fs.readFileSync(path.join(copy.path, 'voice/声.ogg'), 'utf8'), 'voice');
  const again = await publish({ ...f, project, kind: 'pak' });
  assert.notEqual(again.path, packed.path);
  assert.deepEqual(fs.readFileSync(path.join(again.path, 'bg/bg.pak')), fs.readFileSync(path.join(packed.path, 'bg/bg.pak')));
});

test('Android export supplies startup art, packs case-normalized assets and writes a BOM-free config', async t => {
  const f = fixture(t);
  const out = await publish({ ...f, kind: 'android' });
  const game = out.path;
  const config = fs.readFileSync(path.join(game, 'gameconfig.txt'));
  assert.notDeepEqual([...config.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(config.toString('utf8'), /gametitle,创作入门/);
  const opened = Project.open(game);
  assert.deepEqual(opened.packed, ['bg', 'chara', 'se', 'voice']);
  for (const folder of opened.packed) assert.deepEqual(fs.readdirSync(path.join(game, folder)), [folder + '.pak']);
  const bg = path.join(game, 'bg/bg.pak');
  const index = listPak(bg);
  assert.ok(index.some(entry => entry.name === 'LOGO1'));
  assert.ok(index.some(entry => entry.name === 'LOGO2'));
  assert.deepEqual(readEntry(bg, index.find(entry => entry.name === 'LOGO1')), Buffer.from('logo'));
  assert.deepEqual(readEntry(bg, index.find(entry => entry.name === 'LOGO2')), fs.readFileSync(path.join(__dirname, '../studio/defaults/splash.png')));
  assert.deepEqual(fs.readFileSync(path.join(game, 'bgm/sky.ogg')), Buffer.from('bgm'));
  assert.deepEqual(fs.readFileSync(path.join(game, 'system/menu.png')), Buffer.from('menu'));
  assert.ok(!fs.existsSync(path.join(game, 'save')));
});

test('streaming ZIP extracts mixed packed and loose files, preserves Chinese names and never overwrites', async t => {
  const f = fixture(t);
  const project = Project.open((await publish({ ...f, kind: 'pak' })).path);
  const result = await publish({ ...f, project, kind: 'zip' });
  assert.equal(path.extname(result.path), '.zip');
  const zip = unzipSync(fs.readFileSync(result.path));
  assert.equal(Project.decode(zip['script/第二章.txt']).text, f.doc.scripts.第二章);
  assert.match(Project.decode(zip['gameconfig.txt']).text, /gametitle,创作入门/);
  assert.deepEqual(Buffer.from(zip['bg/傍晚.png']), f.example['bg/傍晚.png']);
  assert.equal(Buffer.from(zip['system/default.ttf']).toString(), 'font');
  assert.ok(Object.keys(zip).every(name => !name.includes('\\') && !/save|history|\.pak$/.test(name)));
  fs.writeFileSync(result.path, 'previous');
  assert.notEqual((await publish({ ...f, kind: 'zip' })).path, result.path);
  assert.equal(fs.readFileSync(result.path, 'utf8'), 'previous');
});

test('Windows game includes the runtime allowlist and game only, without adjacent user files', async t => {
  const f = fixture(t);
  const folder = path.join(f.temp, '已安装');
  fs.mkdirSync(path.join(folder, 'resources'), { recursive: true });
  fs.mkdirSync(path.join(folder, 'locales'));
  const files = ['Studio.exe', 'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll',
    'dxcompiler.dll', 'dxil.dll', 'ffmpeg.dll', 'icudtl.dat', 'libEGL.dll', 'libGLESv2.dll', 'LICENSE',
    'LICENSES.chromium.html', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader_icd.json',
    'vk_swiftshader.dll', 'vulkan-1.dll', 'resources/app.asar', 'locales/en-US.pak', 'locales/zh-CN.pak'];
  const forbidden = ['Uninstall.exe', 'diary.txt', 'extra.dll', 'locales/private.pak', 'resources/other.asar'];
  for (const name of [...files, ...forbidden]) fs.writeFileSync(path.join(folder, name), name);
  const runtime = path.join(folder, 'Studio.exe');
  const win = await publish({ ...f, kind: 'win', runtime });
  assert.equal(win.exe, path.join(win.path, '创作入门.exe'));
  assert.equal(fs.readFileSync(win.exe, 'utf8'), 'Studio.exe');
  for (const name of files.slice(1)) assert.equal(fs.readFileSync(path.join(win.path, name), 'utf8'), name);
  for (const name of forbidden) assert.equal(fs.existsSync(path.join(win.path, name)), false);
  assert.equal(Project.open(path.join(win.path, 'resources/game')).scripts.start, f.doc.scripts.start);
  fs.unlinkSync(path.join(folder, 'resources/app.asar'));
  await assert.rejects(publish({ ...f, kind: 'win', runtime }), /app\.asar/);
});

test('invalid names, unsafe links, malformed PAKs and mismatched formats leave no partial output', async t => {
  const f = fixture(t);
  await assert.rejects(publish({ ...f, kind: 'copy', parent: path.join(f.root, 'bg') }), /请勿/);
  await assert.rejects(publish({ ...f, kind: 'zip', doc: { ...f.doc, scripts: { ...f.doc.scripts, '../escape': 'bad' } } }), /有效/);
  f.write('bg/wrong.jpg', 'jpg');
  await assert.rejects(publish({ ...f, kind: 'pak' }), /统一/);
  fs.unlinkSync(path.join(f.root, 'bg/wrong.jpg'));
  f.write('bg/过'.replace('过', '超'.repeat(17)) + '.png', 'long');
  await assert.rejects(publish({ ...f, kind: 'pak' }), /32/);
  f.write('bg/bg.pak', Buffer.from([1, 0, 0, 0]));
  await assert.rejects(publish({ ...f, kind: 'copy' }), /PAK/);
  fs.unlinkSync(path.join(f.root, 'bg/bg.pak'));
  fs.symlinkSync(f.parent, path.join(f.root, 'system/reference'), 'junction');
  await assert.rejects(publish({ ...f, kind: 'copy' }), /链接/);
  assert.deepEqual(fs.readdirSync(f.parent), []);
});
