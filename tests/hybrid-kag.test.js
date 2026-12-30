'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { expand, collectMacros } = require('../studio/hybrid-kag');
const { convert } = require('../studio/convert');
const engine = require('../studio/engine');

test('KAG: both selections reach their assigned background after a string join', () => {
  const source = [
    '[link target=*day]白天[endlink][link target=*night]夜晚[endlink][s]',
    '*day',
    '[eval exp="f.flag=1"][jump target=*join]',
    '*night',
    '[eval exp="f.flag=0"]',
    '*join',
    '[if exp="f.flag"]',
    '[eval exp="f.path=\'sun.png\'"]',
    '[else]',
    '[eval exp="f.path=\'moon.png\'"]',
    '[endif]',
    '@image layer=base storage=&f.path',
    '到达[p]',
  ].join('\n');
  const p = convert(source, 'kag', { hybrid: true });
  assert.deepEqual(p.issues, []);
  assert.deepEqual(
    p.assets.map((a) => a.source),
    ['sun.png', 'moon.png'],
  );
  for (const [choice, name] of ['sun', 'moon'].entries()) {
    const play = engine.create({ start: p.script }, { startscript: 'start' });
    assert.deepEqual(play.next().choices, ['白天', '夜晚']);
    const frame = play.next(choice);
    assert.equal(frame.bg, name);
    assert.equal(frame.text, '到达');
  }
});

test('KAG: incomplete or impure string joins do not guess an asset', () => {
  for (const other of [
    '',
    '[else][eval exp="f.other=\'night\'"]',
    '[else][iscript]opaque[endscript]',
    '[else][eval exp="f.path=evil()"]',
  ]) {
    const src =
      '[if exp="f.flag"][eval exp="f.path=\'day\'"]' + other + '[endif]\n[bg storage=&f.path]';
    const p = convert(src, 'kag', { hybrid: true });
    assert.deepEqual(p.assets, []);
    assert.ok(
      p.issues.some((issue) => issue.line === 2 && issue.source === '[bg storage=&f.path]'),
    );
  }
});

test('KAG: nested macro parameters, defaults and forwarding work across files', () => {
  const kagMacros = collectMacros(
    [
      '@macro name=shot',
      '@image layer=base storage=%file|sky.png',
      '@playbgm storage=%song|sky.ogg',
      '@endmacro',
      '[macro name=外景][shot * song=rain.ogg][endmacro]',
    ].join('\n'),
  );
  const x = expand('*start\r\n@外景 file="dawn sky.png"\r\n[shot song=sea.ogg]\r\n最后[p]', {
    kagMacros,
  });
  const p = convert(x.text, 'kag');
  assert.deepEqual(p.issues, []);
  assert.deepEqual(
    p.assets.map((a) => a.source),
    ['dawn sky.png', 'rain.ogg', 'sky.png', 'sea.ogg'],
  );
  assert.equal(x.stats.expanded, 3);
  assert.deepEqual(x.lineMap, [1, 2, 2, 3, 3, 4]);
  assert.match(p.script, /#say 最后/);
});

test('KAG: evaluate simple strings, coordinates, cond, text and arithmetic in a basic block', () => {
  const source = [
    '[eval exp="f.a=\'flower\'"]',
    '[eval exp="f.n=1+2"]',
    '[eval exp="f.n++"]',
    '[image storage="&f.a + f.n + \'.png\'" layer=base]',
    '[playse storage=no.wav cond="f.n<4"]',
    '[playse storage=bell.wav cond="f.n==4"]',
    '图：[emb exp="f.a"][p]',
  ].join('\n');
  const x = expand(source);
  const p = convert(x.text, 'kag');
  assert.deepEqual(p.issues, []);
  assert.match(p.script, /#set F_n,3\n#add F_n,1/);
  assert.match(p.script, /#say 图：flower/);
  assert.deepEqual(
    p.assets.map((a) => a.source),
    ['flower4.png', 'bell.wav'],
  );
});

test('KAG: retain runtime branch, no value leaks between paths or through opaque code', () => {
  const s = [
    '[if exp="f.flag"]',
    '[eval exp="f.file=\'day\'"][bg storage=&f.file]',
    '[else][eval exp="f.file=\'night\'"][bg storage=&f.file][endif]',
    '[bg storage=&f.file]',
    '[eval exp="f.file=\'stale\'"]',
    '[iscript]\n[eval exp="f.file=\'unsafe\'"]\n[endscript]',
    '[bg storage=&f.file]',
    '[eval exp="f.file=evil()"]',
  ].join('\n');
  const x = expand(s),
    p = convert(x.text, 'kag');
  assert.match(p.script, /#if F_flag=0,goto/);
  assert.deepEqual(
    p.assets.map((a) => a.source),
    ['day', 'night'],
  );
  assert.match(x.text, /\[iscript\]\n\[eval exp="f.file='unsafe'"\]\n\[endscript\]/);
  assert.ok(x.text.includes('evil()'));
  assert.equal(x.text.match(/storage=&f.file/g).length, 2);
});

test('KAG: macro expansion is atomic on missing parameters, recursion and unknown extensions', () => {
  for (const body of ['[scene]', '[bg storage=%unknown]', '[unhandled]']) {
    const x = expand(
      '[macro name=scene][bg storage=partial]' + body + '[endmacro]\n[scene]\n[bg storage=good]',
    );
    assert.ok(x.text.endsWith('[scene]\n[bg storage=good]'));
    assert.ok(x.text.includes('[macro name=scene]'));
    assert.deepEqual(
      convert(x.text, 'kag').assets.map((a) => a.source),
      ['good'],
    );
    assert.equal(x.stats.expanded, 0);
    assert.ok(x.stats.skipped > 0);
    assert.equal(x.lineMap[1], 2);
  }
});

test('KAG: conflicting, conditional and erased definitions are never exported as usable macros', () => {
  for (const source of [
    '[if exp="f.flag"][macro name=show][bg storage=day][endmacro][endif]',
    '[macro name=show][bg storage=day][endmacro][macro name=show][bg storage=night][endmacro]',
    '[macro name=show][bg storage=day][endmacro][erasemacro name=show]',
  ]) {
    const kagMacros = collectMacros(source);
    assert.equal(kagMacros.get('show'), null);
    assert.equal(expand('[show]', { kagMacros }).text, '[show]');
  }
});

test('KAG: expansion depth is bounded; literal brackets never become executable tags', () => {
  const chain = Array.from(
    { length: 20 },
    (_, i) => '[macro name=m' + i + '][m' + (i + 1) + '][endmacro]',
  ).join('');
  const x = expand(
    chain +
      '[macro name=m20][bg storage=bad][endmacro]\n[m0]\n文本：[emb exp="\'[bg storage=bad]\'"]',
  );
  const p = convert(x.text, 'kag');
  assert.deepEqual(p.assets, []);
  assert.match(p.script, /#say 文本：\[bg storage=bad\]/);
  assert.equal(x.stats.expanded, 0);
});
