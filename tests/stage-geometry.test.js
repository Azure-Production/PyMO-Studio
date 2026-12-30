'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../studio/stage-geometry');
const engine = require('../studio/engine');
const image = (naturalWidth, naturalHeight) => ({
  naturalWidth,
  naturalHeight,
  dataset: {},
  style: {},
});

test('a default background is centered at native size; scroll to 0,0 stays top left', () => {
  const vm = engine.create({ start: '#bg lake\n#waitkey\n#scroll lake,20,30,0,0,300\n#waitkey' });
  const img = image(641, 171);
  const draw = (s) => G.backdrop(img, s.bgX, s.bgY, 320, 240, s.bgScroll);
  draw(vm.next());
  assert.equal(img.style.left, '-161px');
  assert.equal(img.style.top, '34px');
  const scrolled = vm.next();
  draw(scrolled);
  assert.equal(img.style.left, '0px');
  assert.equal(img.style.top, '0px');
  assert.equal(vm.seek('start', 3).bgScroll, scrolled.bgScroll);
  assert.deepEqual(G.scrollFrames(img, 20, 30, 0, 0), [
    { left: '-128px', top: '-51px' },
    { left: '0px', top: '0px' },
  ]);
});

test('Symbian sprite anchors use full game dimensions and integer half widths', () => {
  const img = image(65, 101);
  const expected = [
    [32, 48],
    [0, 48],
    [224, 48],
    [0, -2],
    [32, 91],
    [0, 91],
    [224, 91],
  ];
  for (const [mode, origin] of expected.entries()) {
    G.place(img, { id: '3', x: 10.2, y: 20.2, mode }, 320, 240);
    const [dx, dy] = img.style.translate.split(' ').map(parseFloat);
    assert.deepEqual([parseFloat(img.style.left) + dx, parseFloat(img.style.top) + dy], origin);
  }
  assert.deepEqual(G.anchor({ x: -10.2, y: 100, mode: 5 }, 320, 240), {
    left: '-32px',
    top: '0px',
  });
});
