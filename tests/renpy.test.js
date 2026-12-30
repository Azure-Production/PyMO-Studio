'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  p = require('node:path');
const { convert } = require('../studio/convert'),
  { importGame } = require('../studio/auto-import');
const Engine = require('../studio/engine');
function fixture(t) {
  const root = fs.mkdtempSync(p.join(__dirname, 'rp-'));
  const dir = p.join(root, '测试工程'),
    game = p.join(dir, 'game'),
    parent = p.join(root, 'out');
  function write(file, body) {
    const dest = p.join(game, file);
    fs.mkdirSync(p.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
    return dest;
  }
  t.after(() => {
    if (p.dirname(root) === __dirname && /^rp-\w{6}$/.test(p.basename(root)))
      fs.rmSync(root, { recursive: true, force: true });
  });
  return { dir, game, parent, write };
}
function run(source) {
  const r = convert(source, 'renpy');
  assert.deepEqual(Engine.check(r.scripts, { startscript: 'start' }), []);
  assert.deepEqual(r.issues, []);
  return Engine.create(r.scripts, { startscript: 'start' });
}
test('Ren’Py: dialogue, hash in string, multilingual names, escapes and triple quoted paragraphs', () => {
  const vm = run(
    [
      'define e = Character(',
      '    _("小晴"), color="#ccc")',
      'label start:',
      '    e "{i}#1{/i}，\\"早上好\\"。" # 旁注',
      '    "路人" "[[晴天]{{测试}"',
      '    """第一段。',
      '',
      '    第二段。"""',
      '    return',
    ].join('\r\n'),
  );
  const a = vm.next();
  assert.equal(a.speaker, '小晴');
  assert.equal(a.text, '#1，"早上好"。');
  const b = vm.next();
  assert.equal(b.speaker, '路人');
  assert.equal(b.text, '[晴天]{测试}');
  assert.equal(vm.next().text, '第一段。');
  assert.equal(vm.next().text, '第二段。');
  assert(vm.next().ended);
});
test('Ren’Py: hidden choices retain source indexes; a fully disabled menu falls through', () => {
  const vm = run(
    [
      'default score = -1',
      'default visit = False',
      'label start:',
      '    menu:',
      '        "隐藏" if visit:',
      '            "不会出现"',
      '        "出发" if not visit and (score == -1 or score > 10):',
      '            $ score += 2',
      '        "离开":',
      '            return',
      '    menu:',
      '        "隐藏" if score < 1:',
      '            "错误"',
      '    if score == 0:',
      '        "错误"',
      '    elif score > 0:',
      '        "继续"',
      '    else:',
      '        "错误"',
      '    return',
    ].join('\n'),
  );
  assert.deepEqual(vm.next().choices, ['出发', '离开']);
  assert.equal(vm.next(0).text, '继续');
  assert(vm.next().ended);
});
test('Ren’Py: single file nested call / return, local labels and loops', () => {
  const vm = run(
    [
      'label foo:',
      '    call .sub',
      '    return',
      'label .sub:',
      '    "你好"',
      '    return',
      'label start:',
      '    $ a = 0',
      '    while a < 2:',
      '        call foo from _call_foo',
      '        $ a = a + 1',
      '    jump .sub',
      'label .sub:',
      '    "完成"',
      '    return',
    ].join('\n'),
  );
  assert.equal(vm.next().text, '你好');
  assert.equal(vm.next().text, '你好');
  assert.equal(vm.next().text, '完成');
  assert(vm.next().ended);
});
test('Ren’Py: skip opaque blocks, never evaluate Python or turn injected text into PyMO commands', () => {
  const r = convert(
    [
      'label start:',
      '    python:',
      '        "不显示"',
      '        x = 1',
      '    $ x = some_function()',
      '    if func():',
      '        "不显示"',
      '    else:',
      '        "保留 [x]"',
      '    jump missing',
      '    "不应抵达"',
    ].join('\n'),
    'renpy',
  );
  assert.equal(r.script.match(/^#say 不显示$/gm)?.length, 1);
  assert.deepEqual(
    r.issues.map((x) => x.line),
    [2, 5, 6, 9, 10],
  );
  const vm = Engine.create(r.scripts);
  assert.equal(vm.next().text, '保留 [x]');
  assert(vm.next().ended);
});
test('Ren’Py: game root, gui.init, autodefined images, definitions after use, cross-file call and jump', async (t) => {
  const { write, dir, parent } = fixture(t);
  write('gui.rpy', 'init python:\n    gui.init(1280, 720)');
  write('options.rpy', 'define config.name = _("测试:海湾")');
  write(
    'script.rpy',
    [
      'label start:',
      '    scene bg station with fade',
      '    show rin at center',
      '    call visit',
      '    if score == 2:',
      '        r "回来啦"',
      '    jump end',
    ].join('\n'),
  );
  write('lib-extra/characters.rpy', 'define r = Character("凛")\ndefault score = 1');
  write(
    'chapters/visit.rpy',
    [
      'label visit:',
      '    r "出发"',
      '    $ score += 1',
      '    return',
      'label end:',
      '    "再见"',
      '    return',
    ].join('\n'),
  );
  write('tl/english/script.rpy', 'label start:\n    "别导入"');
  write(
    'images/bg station.png',
    fs.readFileSync(p.join(__dirname, '../studio/defaults/canvas.png')),
  );
  write('images/rin.png', fs.readFileSync(p.join(__dirname, '../studio/defaults/guide.png')));
  const { project, summary } = await importGame({
    paths: [dir],
    directory: true,
    parent,
    extras: false,
  });
  assert.equal(summary.kind, "Ren'Py");
  assert.deepEqual(summary.issues, []);
  assert.equal(summary.renpy.files, 5);
  assert.equal(project.config.imagesize, '1280,720');
  assert.match(project.config.gametitle, /测试_海湾/);
  assert.equal(summary.added, 2);
  const vm = Engine.create(project.scripts, project.config);
  const a = vm.next();
  assert.equal(a.speaker, '凛');
  assert.equal(a.text, '出发');
  assert.equal(a.chars[0].name, 'rin');
  assert.equal(a.bg, 'bg_station');
  assert.equal(vm.next().text, '回来啦');
  assert.equal(vm.next().text, '再见');
  assert(vm.next().ended);
});
test('Ren’Py: nested .rpy selection includes siblings; diagnostics map back to the local line', async (t) => {
  const { write, parent } = fixture(t);
  const route = write(
    'routes/night/route.rpy',
    'label route:\n    "夜晚"\n    $ x = func()\n    return',
  );
  write('script.rpy', 'label start:\n    jump route');
  const { project, summary } = await importGame({ paths: [route], parent, extras: false });
  assert.equal(summary.issues.length, 1);
  assert.match(summary.issues[0], /route\.rpy:3 .*Python/);
  assert.equal(Engine.create(project.scripts, project.config).next().text, '夜晚');
});
test('Ren’Py: compiled-only source gives a clear message and leaves no false success', async (t) => {
  const { write, game, parent } = fixture(t);
  write('script.rpyc', Buffer.alloc(32));
  await assert.rejects(importGame({ paths: [game], directory: true, parent }), /\.rpyc/);
  assert.deepEqual(fs.readdirSync(parent), []);
});

test('Ren’Py: RPA source opens a playable project and a loose script overrides it', async (t) => {
  const { write, parent } = fixture(t);
  const body = Buffer.from('label start:\n    "从包内导入"\n    return\n');
  const index = Buffer.from(
    '80047d948c0a7363726970742e727079945d944b224b' + body.length.toString(16) + '430094879461732e',
    'hex',
  );
  const header = Buffer.from(
    'RPA-3.0 ' + (34 + body.length).toString(16).padStart(16, '0') + ' 00000000\n',
  );
  const file = write(
    'archive.rpa',
    Buffer.concat([header, body, require('node:zlib').deflateSync(index)]),
  );
  for (const text of ['从包内导入', '散文件覆盖']) {
    if (text === '散文件覆盖') write('script.rpy', 'label start:\n    "散文件覆盖"\n    return');
    const { project, summary } = await importGame({ parent, paths: [file] });
    assert.equal(summary.packs, 1);
    assert.deepEqual(summary.issues, []);
    assert.equal(Engine.create(project.scripts, project.config).next().text, text);
  }
});

test('Ren’Py: .rpyc plus usable artwork imports as an asset project, never a playable script', async (t) => {
  const { write, parent, game } = fixture(t);
  write('story.rpyc', Buffer.from('compiled'));
  write('images/bg/room.png', fs.readFileSync(p.join(__dirname, '../studio/defaults/canvas.png')));
  const { summary } = await importGame({ parent, paths: [game], directory: true, extras: false });
  assert.equal(summary.scripts, 0);
  assert.equal(summary.counts.bg, 1);
  assert.match(summary.issues[0], /\.rpyc/);
});
