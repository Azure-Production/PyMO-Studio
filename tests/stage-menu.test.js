'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Pymo = require('../studio/engine');
const { textLayout, imageLayout } = require('../studio/stage-menu');

test('320×240: seven title entries use percentage bounds and 19px pitch, not the viewport', () => {
  const game = Pymo.create({ start: '#select_text 7,开始,读取,章节,图库,音乐,设置,退出,25,35,75,95,#192C40,3' });
  const live = game.next(), preview = game.seek('start', 1);
  assert.deepEqual(preview.menu, live.menu);
  assert.equal(live.menu.initial, 3);
  assert.equal(live.menu.color, '#192C40');
  const rows = textLayout(live.menu.rect, live.choices.length, 16, 320, 240, {});
  assert.deepEqual(rows[0], { left: 80, top: 89, width: 160, height: 19 });
  assert.equal(rows[6].top, 203);
});

test('selection skin is horizontally centered at y=40 and hints remove the marker from labels', () => {
  const game = Pymo.create({ start: '#sel 2,answer\n○左\n×右\n#say 到了' });
  const frame = game.seek('start', 3);
  assert.deepEqual(frame.choices, ['左', '右']);
  assert.deepEqual(frame.menu.circles, [true, false]);
  assert.equal(frame.menu.initial, -1);
  assert.equal(frame.menu.line, 1);
  const rows = textLayout(frame.menu.rect, 2, 16, 320, 240, { width: 219, height: 110 });
  assert.deepEqual(rows[0], { left: 50, top: 76, width: 219, height: 19 });
  const after = game.next(1);
  assert.equal(after.vars.FSEL, 1);
  assert.equal(after.menu, undefined);
});

test('SelectText uses filtered highlight positions while SelectImg keeps original atlas rows', () => {
  const game = Pymo.create({ start: [
    '#set OFF,0', '#select_var 3,隐藏,OFF,甲,1,乙,1,10,5,90,95,#FFFFFF,1',
    '#select_img 3,buttons,10,10,OFF,25,20,1,75,80,1,2', '#say 确认',
  ].join('\n') });
  const text = game.next();
  assert.equal(text.menu.initial, 1);
  const sheet = game.next(text.menu.initial);
  assert.equal(sheet.vars.FSEL, 2);
  assert.equal(sheet.menu.initial, 1);
  assert.deepEqual(sheet.choiceMap, [1, 2]);
  const restored = game.restore(JSON.parse(JSON.stringify(sheet)));
  assert.deepEqual(restored.menu.images[1], { name: 'buttons', x: 75, y: 80 });
  const beforeUpgrade = { ...sheet };
  delete beforeUpgrade.menu;
  assert.deepEqual(game.restore(beforeUpgrade).menu, restored.menu);
  const rect = imageLayout(restored.menu.images[1], restored.choiceMap[1], restored.menu.count, 320, 240,
    { width: 180, height: 60 });
  assert.deepEqual(rect, { left: 195, top: 182, width: 90, height: 20, sourceY: 40 });
  assert.equal(game.next(0).vars.FSEL, 1);
});

test('SelectImgs shows all images if every flag is off; each file has two horizontal states', () => {
  const game = Pymo.create({ start: '#select_imgs 2,first,2,30,0,back,80.5,60,UNSET,-1' });
  const frame = game.next();
  assert.deepEqual(frame.choices, ['first', 'back']);
  assert.deepEqual(imageLayout(frame.menu.images[1], 0, 1, 320, 240, { width: 110, height: 27 }),
    { left: 230, top: 131, width: 55, height: 27, sourceY: 0 });
});

test('silent seek preserves prompts, original line break markers and the scroll origin', () => {
  const game = Pymo.create({ start: [
    '#title 序章', '#title_dsp', '#say 第一行\\n第二行\\r第三行',
    '#scroll field,20,10,0,0,500', '#bg field,BG_NOFADE,0,0,0',
  ].join('\n') });
  assert.equal(game.seek('start', 2).promptEvent.cmd, 'title_dsp');
  const say = game.next();
  assert.equal(say.promptEvent, undefined);
  assert.equal(say.sayRaw, '第一行\\n第二行\\r第三行');
  assert.equal(say.text, '第一行\n第二行\n第三行');
  assert.equal(game.seek('start', 4).bgScroll, true);
  assert.equal(game.seek('start', 5).bgScroll, false);
});
