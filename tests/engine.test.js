'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Pymo = require('../studio/engine.js');
const studio = name => fs.readFileSync(path.join(__dirname, '..', 'studio', name), 'utf8');

test('editing a chapter refreshes checks and new previews while a running preview retains its script',()=>{
  const scripts={start:'#change next',next:'#say 原文'};
  const old=Pymo.create(scripts);
  scripts.next='#say 新版';
  assert.equal(Pymo.create(scripts).next().text,'新版');
  assert.equal(old.next().text,'原文');
  delete scripts.next;
  assert.match(Pymo.check(scripts)[0].message,/找不到目标脚本/);
  scripts.Next='#say 重建';
  assert.deepEqual(Pymo.check(scripts),[]);
  assert.equal(Pymo.create(scripts).next().text,'重建');
});

test('browser script and Node module expose the same command palette', () => {
  const context = {};
  vm.runInNewContext(studio('engine.js'), context);
  assert.deepEqual(Object.keys(context.Pymo.commands), Object.keys(Pymo.commands));
  assert.equal(context.Pymo.create({ start: '#say 浏览器' }).next().text, '浏览器');
  for (const [key, item] of Object.entries(Pymo.commands)) {
    assert.ok(item.help && item.title && item.example.startsWith('#' + key));
    const target = ['if', 'goto'].includes(key) ? '\n' + Pymo.commands.label.example : '';
    const scripts = { start: item.example + '\n#say 停顿' + target, epilogue: '#say 尾声' };
    const errors = Pymo.check(scripts).filter(x => x.level === 'error');
    assert.deepEqual(errors, [], key + ': ' + JSON.stringify(errors));
  }
});

test('sample story takes both routes, converges in the epilogue and ends at EOF', () => {
  const scripts = { start: studio('demo.txt'), epilogue: studio('epilogue.txt') };
  const assets = [{ folder: 'bg', name: 'Canvas', file: 'Canvas.png' }, { folder: 'chara', name: 'guide', file: 'guide.png' }];
  assert.deepEqual(Pymo.check(scripts, { startscript: 'start', imagesize: '1280,720', bgformat: '.png' }, assets), []);
  const player = Pymo.create(scripts);
  const first = player.next();
  assert.equal(first.speaker, '向导');
  assert.equal(first.chars[0].x, 50);
  assert.equal(first.bg, 'canvas');
  assert.equal(first.line, 4);
  let menu = first;
  for (let i = 0; i < 10 && !menu.choices.length; i++) menu = player.next();
  assert.equal(menu.choices.length, 2);
  assert.deepEqual(player.next().choices, menu.choices);
  assert.ok(player.next(-1).error);
  for (const i of [0, 1]) {
    player.restore(JSON.parse(JSON.stringify(menu)));
    let current = player.next(i);
    assert.equal(current.vars.FSEL, i);
    assert.equal(current.chars.length, i);
    assert.match(current.text, i ? /把标签/ : /改写这两行/);
    for (let j = 0; j < 12 && !current.ended; j++) current = player.next();
    assert.equal(current.file, 'epilogue');
    assert.equal(current.error, undefined);
    assert.ok(current.ended);
  }
});

test('nested cross-file return stack survives JSON save round trip and saved data is detached', () => {
  const scripts = { start: '#set FTemp,3\n#set SScore,1\n#call side\n#say 回到入口',
    side: '#call detail\n#add SScore,FTemp\n#ret', detail: '#say 细节\n#ret' };
  const player = Pymo.create(scripts);
  const saved = player.next();
  assert.equal(saved.stack.length, 2);
  const loaded = Pymo.create(scripts);
  loaded.restore(JSON.parse(JSON.stringify(saved)));
  saved.vars.FTemp = 42;
  saved.stack.pop();
  const result = loaded.next();
  assert.equal(result.text, '回到入口');
  // The original change_script resets local variables when re-entering start.
  assert.deepEqual(result.vars, { SScore: 4 });
  assert.deepEqual(player.next(), result);
  assert.throws(() => loaded.restore({ ...result, pc: -1 }), /存档/);
  assert.ok(loaded.next().ended);
});

test('nonblocking effects are ordered, seek is linear and silent, character layers follow the script', () => {
  const scripts = { start: ['#bg sky', '#bgm theme,0', '#chara 0,back,10,2,1,front,80,1,250',
    '#wait 300', '#vo hi', '#say 向导,等一等\\r别走。', '#goto LAST', '#chara_y 0,0,back,20,15,9,0', '#say 未经过',
    '#label LAST', '#chara_pos 0,70', '#chara_cls 1,0', '#say 等到了', '#bg dark', '#waitkey'].join('\r\n') };
  const player = Pymo.create(scripts);
  const first = player.next();
  assert.equal(first.bgm, 'theme');
  assert.equal(first.bgmLoop, false);
  assert.deepEqual(first.events.map(e => e.cmd), ['bg', 'bgm', 'chara', 'wait', 'vo']);
  assert.deepEqual(first.events[3].args, ['300']);
  assert.equal(first.text, '等一等\n别走。');
  assert.deepEqual(first.chars.map(c => c.name), ['front', 'back']);
  assert.equal(player.next().text, '等到了');
  const preview = player.seek('start', 9);
  assert.deepEqual(preview.events, []);
  assert.equal(preview.text, '未经过');
  assert.deepEqual(preview.chars[1], { id: '0', name: 'back', x: 20, y: 15, mode: 0, layer: 9 });
  const scene = player.next();
  assert.equal(scene.chars.length, 1);
  assert.equal(scene.chars[0].x, 70);
  assert.equal(scene.chars[0].mode, 5);
  assert.deepEqual(player.next().chars, []);
  assert.ok(player.next().ended);
});

test('seeking an option line preserves the parent selection and consumes the correct number of lines', () => {
  const player = Pymo.create({ intro: '\uFEFF#sel 2,HINT_NONE\nA\nB\n#if FSEL=1,goto ITEM\n#say A\n#label ITEM\n#say B' }, { startscript: 'INTRO' });
  assert.deepEqual(player.seek('intro', 2).choices, ['A', 'B']);
  assert.equal(player.next(1).text, 'B');
});

test('conditional and image menus retain original zero-based FSEL indices', () => {
  const scripts = { start: ['#set F1,0', '#select_var 3,隐藏,F1,第一个,1,第二个,1,0,0,100,100,#FFFFFF,0',
    '#set LAST,FSEL', '#select_imgs 2,a,0,10,0,b,50,10,1,0', '#say 完成'].join('\n') };
  const player = Pymo.create(scripts);
  assert.deepEqual(player.next().choices, ['第一个', '第二个']);
  assert.deepEqual(player.next(1).choices, ['b']);
  assert.deepEqual(player.next(0).vars, { F1: 0, LAST: 2, FSEL: 1 });
});

test('diagnostics locate missing assets, invalid parameters and unresolved targets without flagging valid option text', () => {
  const scripts = { start: ['#bg sky', '#chara 0,guide,foo,1,300', '#label A', '#label A', '#goto B', '#change nowhere',
    '#sel 2', '甲', '乙', '#vo voice001', '#if F1=1,A', '#say A,hello,world', '#sel 2', 'only one'].join('\n') };
  const issues = Pymo.check(scripts, {}, []);
  assert.deepEqual(issues.map(item => item.line), [1, 2, 4, 5, 6, 10, 11, 12, 13]);
  assert.ok(issues.every(item => item.file === 'start' && item.level === 'error'));
  assert.match(issues[0].message, /bg\/sky/);
  assert.match(issues[5].message, /voice\/voice001/);
  assert.equal(Pymo.check({ start: '#UNKNOWN foo' }).at(-1).level, 'warning');
  assert.match(Pymo.check({ start: '#say 文字' }, { startscript: 'notThere' })[0].message, /入口/);
});

test('guardrails halt non-yielding loops, recursive calls, missing scripts and invalid ranges', () => {
  for (const [script, message] of [['#label LOOP\n#goto LOOP', /循环/], ['#call start', /递归/],
    ['#goto missing', /标签/], ['#change missing', /脚本/], ['#rand F1,100,0', /整数/], ['#sel 9999999999', /数量/]]) {
    const result = Pymo.create({ start: script }).next();
    assert.equal(result.ended, true);
    assert.match(result.error, message);
  }
});

test('S60 diagnostics ignore inert conversion marks, while keeping unfamiliar text and missing targets', () => {
  const scripts = { start: '*start\nbr\n#ff0000\n正文忘写指令\n#say 前进\n#goto absent' };
  const codes = config => Pymo.check(scripts, config).map(d => [d.line, d.code]);
  assert.deepEqual(codes({ platform: 's60v3' }), [[4, 'IGNORED_TEXT'], [6, 'MISSING_LABEL']]);
  assert.deepEqual(codes({ platform: 'pygame' }).slice(0, 3), [[1, 'IGNORED_TEXT'], [2, 'IGNORED_TEXT'], [3, 'UNKNOWN_COMMAND']]);
});

test('simple numeric loop, overlay and animation state are reproducible and safe with arbitrary variable names', () => {
  const player = Pymo.create({ start: ['#set __proto__,1', '#rand F1,2,2', '#label AGAIN', '#add F1,__proto__', '#if F1<5,goto AGAIN',
    '#sub F1,1', '#text F1,15,50,#FFFFFF,10', '#anime_on 3,rain,10,10,300,1', '#waitkey', '#text_off', '#anime_off rain', '#waitkey'].join('\n') });
  const first = player.next();
  assert.equal(first.vars.F1, 4);
  assert.equal(first.overlays[0].text, '4');
  assert.equal(first.animation.loop, true);
  const end = player.next();
  assert.equal(end.animation, null);
  assert.equal(end.overlays.length, 0);
});

test('CPyMO wait parses the ASCII integer prefix used by legacy full-width digit tokens', () => {
  const script = '#wait 500２\n#say 已兼容';
  assert.deepEqual(Pymo.check({ start: script }), []);
  const frame = Pymo.create({ start: script }).next();
  assert.equal(frame.text, '已兼容');
  assert.deepEqual(frame.events, [{ cmd: 'wait', args: ['500'] }]);
  assert.deepEqual(Pymo.check({ start: '#wait 500.5\n#say 原有小数' }), []);
  assert.deepEqual(Pymo.create({ start: '#wait 500.5\n#say 原有小数' }).next().events, [
    { cmd: 'wait', args: ['500.5'] },
  ]);
  assert.match(Pymo.check({ start: '#wait 错误时长' })[0].message, /非负数/);
  assert.match(Pymo.check({ start: '#wait 500ms' })[0].message, /非负数/);
  assert.match(Pymo.check({ start: '#wait -500２' })[0].message, /非负数/);
});

test('legacy blank dialogue pages remain advanceable and empty text falls back to narration', () => {
  const scripts = { start: '#say  \n#say 旁白,\n#say ,文字\n#say 人物,对白' };
  assert.deepEqual(Pymo.check(scripts), []);
  const vm = Pymo.create(scripts);
  const frames = Array.from({ length: 4 }, () => vm.next());
  assert.deepEqual(frames.map(({ line, speaker, text, ended }) => [line, speaker, text, ended]), [
    [1, '', ' ', false], [2, '', '旁白', false], [3, '', '文字', false], [4, '人物', '对白', false],
  ]);
});

test('legacy inline #goto and CPyMO audio flags use the reference playback semantics', () => {
  const scripts = { start: [
    '#set FLAG,1', '#if FLAG=1,#goto ROUTE', '#say 跳过', '#label ROUTE',
    '#bgm theme,10', '#se bell,1', '#se bell,10', '#se stop', '#say 读到此处',
  ].join('\n') };
  const assets = [
    { folder: 'bgm', name: 'theme', file: 'theme.mp3' }, { folder: 'se', name: 'bell', file: 'bell.mp3' },
  ];
  assert.deepEqual(Pymo.check(scripts, {}, assets), []);
  const frame = Pymo.create(scripts).next();
  assert.equal(frame.text, '读到此处');
  assert.equal(frame.bgmLoop, true);
  assert.deepEqual(frame.events, [
    { cmd: 'bgm', args: ['theme', '1'] }, { cmd: 'se', args: ['bell', '1'] },
    { cmd: 'se', args: ['bell', '0'] }, { cmd: 'se', args: ['stop'] },
  ]);
  assert.equal(Pymo.check({ start: '#se another' }, {}, assets)[0].code, 'MISSING_ASSET');
});

test('S60 unresolved jumps fall through with diagnostics, without guessing scripts or filenames', () => {
  const config = { platform: 's60v3' };
  const scripts = { start: '#bgm 03\n#goto missing\n#say 继续\n#change absent' };
  const assets = [{ folder: 'bgm', name: '3', file: '3.mp3' }];
  assert.deepEqual(Pymo.check(scripts, config, assets).map(d => [d.level, d.code]), [
    ['warning', 'MISSING_ASSET'], ['warning', 'MISSING_LABEL'], ['error', 'MISSING_SCRIPT'],
  ]);
  const vm = Pymo.create(scripts, config);
  assert.equal(vm.next().text, '继续');
  assert.equal(vm.next().errorCode, 'MISSING_SCRIPT');
  assert.equal(Pymo.create(scripts, { platform: 'pygame' }).next().errorCode, 'MISSING_LABEL');
  const loop = { start: '#label loop\n#goto absent\n#goto loop' };
  assert.equal(Pymo.create(loop, config).next().errorCode, 'VM_INSTRUCTION_LIMIT');
});
