'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { expand } = require('../studio/hybrid-renpy');
const { convert } = require('../studio/convert');
const Engine = require('../studio/engine');

function compile(source) {
  const result = expand(source.join('\n'));
  const game = convert(result.text, 'renpy', { hybrid: false });
  assert.deepEqual(game.issues, []);
  assert.deepEqual(Engine.check(game.scripts, { startscript: 'start' }, game.assets), []);
  return { ...result, ...game, vm: () => Engine.create(game.scripts) };
}

test('Ren’Py hybrid: real menu input controls generated media, dialogue and jump branches', () => {
  const game = compile([
    'define parent = "images/"',
    'label start:',
    '    menu:',
    '        "A":',
    '            $ route = "night"',
    '        "B":',
    '            $ route = "dawn"',
    '    scene expression (parent + route + ".png")',
    '    play music ("audio/" + route + ".ogg") loop',
    '    "your route: [route]"',
    '    jump expression ("end_" + route)',
    'label end_night:',
    '    "夜"',
    '    return',
    'label end_dawn:',
    '    "晨"',
    '    return',
  ]);
  assert.equal(game.lineMap.length, game.text.split('\n').length);
  assert.deepEqual(
    game.lineMap.filter((x) => x === 8),
    [8, 8, 8, 8],
  );
  assert.deepEqual(
    game.assets.map((a) => a.source),
    ['images/night.png', 'images/dawn.png', 'audio/night.ogg', 'audio/dawn.ogg'],
  );
  for (const [choice, name] of ['night', 'dawn'].entries()) {
    const vm = game.vm();
    assert.deepEqual(vm.next().choices, ['A', 'B']);
    const frame = vm.next(choice);
    assert.equal(frame.bg, name);
    assert.equal(frame.text, 'your route: ' + name);
    assert.equal(vm.next().text, choice ? '晨' : '夜');
    assert.ok(vm.next().ended);
  }
});

test('Ren’Py hybrid: known values, escaped text, character slots and call expression', () => {
  const game = compile([
    'define base = "art/"',
    'default nickname = "小晴"',
    'label start:',
    '    $ index = 2',
    '    $ sprite = base + "hero" + str(index) + ".png"',
    '    show expression sprite as hero at right',
    '    "[[nickname] [nickname] [index]"',
    '    $ dest = ".hello"',
    '    call expression dest from _call_hello',
    '    "回家"',
    '    return',
    'label .hello:',
    '    "到了"',
    '    return',
  ]);
  const vm = game.vm(),
    frame = vm.next();
  assert.equal(frame.text, '[nickname] 小晴 2');
  assert.equal(frame.chars[0].name, 'hero2');
  assert.equal(vm.next().text, '到了');
  assert.equal(vm.next().text, '回家');
});

test('Ren’Py hybrid: an if/else join supports string comparisons and derived filenames', () => {
  const game = compile([
    'define intro = "ready"',
    'label start:',
    '    if intro == "ready":',
    '        "开始"',
    '    menu:',
    '        "左":',
    '            $ flag = 1',
    '        "右":',
    '            $ flag = 0',
    '    if flag:',
    '        $ side = "left"',
    '    else:',
    '        $ side = "right"',
    '    $ sprite = "images/" + side + ".png"',
    '    show expression sprite as hero',
    '    if side == "left":',
    '        "向左"',
    '    else:',
    '        "向右"',
    '    return',
  ]);
  for (const i of [0, 1]) {
    const vm = game.vm();
    assert.equal(vm.next().text, '开始');
    assert.deepEqual(vm.next().choices, ['左', '右']);
    const frame = vm.next(i);
    assert.equal(frame.text, i ? '向右' : '向左');
    assert.equal(frame.chars[0].name, i ? 'right' : 'left');
  }
});

test('Ren’Py hybrid: incomplete branches, opaque code, loops and ambiguous fields stay unresolved', () => {
  const source = [
    'label start:',
    '    if unknown:',
    '        $ track = "blue"',
    '    play music track',
    '    $ path = "before"',
    '    python:',
    '        path = "after"',
    '    jump expression path',
    '    $ key = "old"',
    '    while cond:',
    '        "[key]"',
    '        $ key = "new"',
    '    $ dest = unsafe_call()',
    '    jump expression dest',
    '    $ invalid = "start # bad"',
    '    jump expression invalid',
  ];
  const result = expand(source.join('\n'));
  for (const i of [3, 6, 7, 10, 12, 13, 15]) assert.equal(result.text.split('\n')[i], source[i]);
  assert.ok(result.stats.skipped > 0);
});

test('Ren’Py hybrid: cap fan-out, reject overflowing values, map source rows across files', () => {
  const source = ['label start:', '    menu:'];
  for (let i = 0; i < 9; i++)
    source.push('        "' + i + '":', '            $ name = "v' + i + '"');
  source.push(
    '    jump expression name',
    '    $ huge = "' + 'x'.repeat(4096) + '" + "!"',
    'label other:',
    '    "[name]"',
  );
  const result = expand(source.join('\r\n'), {
    sources: [
      { line: 1, name: 'main' },
      { line: 23, name: 'other' },
    ],
  });
  assert.deepEqual(result.text.split('\n').slice(-4), source.slice(-4));
  assert.equal(result.lineMap.at(-1), source.length);
});
