'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { expand } = require('../studio/hybrid-ons');
const { convert } = require('../studio/convert');
const engine = require('../studio/engine');
const run = source => convert(source, 'ons', {hybrid:true});

test('ONS hybrid: repeated calls, numeric aliases and nested getparam arguments drive different assets', () => {
  const source = [
    '*define', 'numalias clip,9', 'stralias dir,"voice/"', 'defsub playclip', 'game',
    '*playclip', 'getparam %clip', 'inc %clip', 'itoa $2,%clip', 'gosub *speak,dir+$2+".ogg"', 'return',
    '*speak', 'getparam $3', 'dwave 0,$3', 'return',
    '*start', 'playclip 7', 'PLAYCLIP 11', '现在是%clip。@', 'end',
  ].join('\r\n');
  const result = expand(source);
  assert.equal(result.stats.expanded, 4);
  assert.equal(result.lineMap.length, result.text.split('\n').length);
  assert.equal(result.lineMap[result.text.split('\n').findIndex(s => s.startsWith('dwave'))], 14);
  const p = run(source);
  assert.deepEqual(p.issues, []);
  assert.deepEqual(p.assets.map(a => [a.folder, a.source]), [['voice','voice/8.ogg'], ['voice','voice/12.ogg']]);
  assert.match(p.script, /#vo 12\n#say 现在是12。/);
});

test('ONS hybrid: getparam2 defaults and quoted separators do not change command boundaries', () => {
  const source = [
    'game','*start','gosub *stage,"晴天,午后"','end',
    '*stage','getparam2 $1,%2,$3','add $1,$3', 'lsp 1,":a;chara/"+$1+".png",%2,120', 'return',
  ].join('\n');
  const p = run(source);
  assert.deepEqual(p.issues, []);
  assert.equal(p.assets[0].source,'chara/晴天,午后.png');
  assert.match(p.script, /#chara_y 0,1,晴天_午后,0,20,998,0/);
});

test('ONS hybrid: only proven string conditions are folded; random/choice outcomes stay unknown', () => {
  const source = [
    'mov $1,"day"', 'if $1="day" bg $1+".png",1', 'notif $1="day" bg "night.png",1',
    'mov %3,4', 'rnd %3,8', 'itoa $4,%3', 'bg $4,1',
    'mov $5,"left.png"','selnum %0,"左","右"','if %0=1 mov $5,"right.png"', 'bg $5,1',
  ].join('\n');
  const result = expand(source);
  assert.match(result.text, /bg "day.png",1/);
  assert.doesNotMatch(result.text, /night\.png/);
  assert.match(result.text, /rnd %3,8\nitoa \$4,%3\nbg \$4,1/);
  assert.match(result.text, /if %0=1 mov %\d+,2/);
  assert.ok(result.stats.skipped >= 2);
});

test('ONS hybrid: dispatch at runtime after conditional writes or reconverging labels, with collision-free temporaries', () => {
  for (const branch of [
    ['selnum %1,"甲","乙"','if %1=0 mov $0,"day"','if %1=1 mov $0,"night"','mov %1,9'],
    ['select "甲",*sun,"乙",*moon','*sun','mov $0,"day"','goto *join','*moon','mov $0,"night"','*join'],
  ]) {
    const source = ['; keep me','numalias used,900000','mov %used,77','mov %900001,88',...branch,
      'bg "bg/"+$0+".png",1','dwave 0,"voice/"+$0+".ogg"','下一幕。@','end'].join('\n');
    const result = expand(source);
    assert.equal(result.stats.skipped,0);
    assert.equal(result.lineMap.length,result.text.split('\n').length);
    const p = run(source);
    assert.deepEqual(p.issues,[]);
    assert.match(p.script,/^; keep me/);
    assert.equal(p.assets.length,4);
    for (const [choice,name] of ['day','night'].entries()) {
      const vm = engine.create({start:p.script},{startscript:'start'});
      assert.deepEqual(vm.next().choices,['甲','乙']);
      const frame = vm.next(choice);
      assert.equal(frame.text,'下一幕。');
      assert.equal(frame.bg,name);
      assert.equal(frame.vars.F900000,77);
      assert.equal(frame.vars.F900001,88);
      assert.equal(frame.events.filter(e => e.cmd === 'vo' && e.args[0] === name).length,1);
    }
  }
});

test('ONS hybrid: shared labels, recursive calls, indirect arguments and unsupported commands stay reviewable', () => {
  const source = ['defsub loop','game','*start','loop 2','gosub *shared','goto *shared','end',
    '*loop','getparam %1','loop %1','return','*shared','getparam i%2','return'].join('\n');
  const result = expand(source);
  assert.equal(result.stats.expanded,0);
  assert.equal(result.text,source);
  assert.ok(result.stats.skipped >= 2);
  assert.equal(expand('mov $1,"' + 'a'.repeat(18000) + '"').stats.skipped,1);
});

test('ONS hybrid: interpolating variables cannot create new dialogue controls or unsafe media', () => {
  const p = run(['mov $1,"@\\danger"','消息$1。@','mov $2,"../"','bg $2+"secret.png",1'].join('\n'));
  assert.match(p.script, /#say 消息\$1。/);
  assert.deepEqual(p.assets,[]);
  assert.equal(p.issues.length,2);
});

test('ONS hybrid: unbounded strings are left for review at original source lines, never the last known asset', () => {
  const script = ['*start', '', 'mov $0,"still.png"', 'rnd %1,100',
    'if %1>5 itoa $0,%1', '', 'bg $0,1'].join('\n');
  const p = run(script);
  assert.deepEqual(p.assets,[]);
  assert.equal(p.issues.at(-1).line,7);
  assert.equal(p.issues.at(-1).source,'bg $0,1');
  assert.ok(p.hybrid.skipped > 0);
});
