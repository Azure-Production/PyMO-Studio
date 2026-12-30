'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { convert } = require('../studio/convert.js');
const code = result => result.script.trim().split('\n').filter(s=>!s.startsWith(';'));

test('ONS branches, quoted delimiters, multiline select, aliases and zero based FSEL', () => {
  const p = convert('\uFEFF*define\r\nnumalias score,3\r\ngame\r\n*start\r\nmov %score,2:add %score,1 ; note\r\nif %3 >= 3 goto *YES\r\nselect "甲,乙",*yes,\r\n"返回",*start\r\n*yes\r\n【林】夏天到了。\\\r\nend', 'ons');
  assert.deepEqual(code(p),['#label define','#goto start','#label start','#set F3,2','#add F3,1','#if F3>=3,goto yes','#sel 2','甲,乙','返回','#if FSEL=0,goto yes','#if FSEL=1,goto start','#label yes','#say 林,夏天到了。','#goto __pymo_1','#label __pymo_1']);
  assert.deepEqual(p.issues, []);
});

test('ONS assets are relative, deduplicated, and collision safe', () => {
  const p = convert('bg "bg\\room.jpg",1\nbg "bg/room.jpg",1\nbg "night/room.jpg",1\nld c,":a;chara/n.png",1\ndwave 0,"voice/v.ogg"\nwave "se/rain.wav"\nmp3loop "music/summer.mp3"\nbg "../escape.png",1\nwave "C:\\data\\secret.wav"','ons');
  assert.deepEqual(p.assets.map(x=>[x.folder,x.name]), [['bg','room'],['bg','room_2'],['chara','n'],['voice','v'],['se','rain'],['bgm','summer']]);
  assert.deepEqual(p.issues.map(x=>x.line),[3,8,9]);
  assert.ok(code(p).includes('#chara 1,n,50,1,0'));
  assert.ok(code(p).includes('#vo v'));
});

test('ONS negative assignment and conditional compound actions', () => {
  const p = convert('mov %1,-5\nnotif %1=1 add %1,3:sub %1,-2\nrnd %2,4\nselnum %4,"甲","乙"','ons');
  assert.deepEqual(code(p),['#set F1,0','#sub F1,5','#if F1=1,goto __pymo_1','#add F1,3','#add F1,2','#label __pymo_1','#rand F2,0,3','#sel 2','甲','乙','#set F4,FSEL']);
});

test('KAG inline tags, expressions, options and nested branches', () => {
  const p = convert('*begin|晨光\n@eval exp="f.score=2"\n[if exp="f.score >= 2"]\n#澪\n你好[r]清晨[p]\n[if exp="!f.flag"][eval exp="f.score++"][endif]\n[else]阴天[p][endif]\n[link target=*next]走吧[endlink][r]\n[link target=*begin]再读一次[endlink][s]\n*next\n@call storage="ending.ks"\n@return','kag');
  assert.deepEqual(p.issues, []);
  assert.ok(p.script.includes('#if F_score<2,goto __pymo_2'));
  assert.ok(p.script.includes('#if F_flag!=0,goto __pymo_4'));
  assert.ok(p.script.includes('#say 澪,你好　清晨'));
  assert.ok(p.script.includes('#sel 2\n走吧\n再读一次\n#if FSEL=0,goto next\n#if FSEL=1,goto begin'));
  assert.ok(p.script.endsWith('#label next\n#call ending\n#ret\n'));
});

test('KAG relative position, audio and unknown code blocks', () => {
  const p = convert('[image storage="park.jpg" layer=base]\n@image layer=1 storage=girl.png left=320 top=90\n[playbgm storage="theme.ogg" loop=false][playse storage="bell.wav"]\n[iscript]\n#goto danger\n@jump target=*trap\n[endscript]\n[custom arg=1]\n@jump target=*missing\n你好,世界[p]','kag',{width:1280,height:720});
  assert.deepEqual(code(p),['#bg park,BG_NOFADE,0','#chara_y 0,1,girl,25,12.5,1,0','#bgm theme,0','#se bell,0','#say 你好，世界']);
  assert.deepEqual(p.issues.map(x=>x.line),[4,8,9,10]);
  assert.equal(p.issues[2].source, '@jump target=*missing');
});

test('dangerous or unsupported instructions remain comments and malformed tags are reported', () => {
  const o=convert('systemcall save\ngosub *x\nif %0=1 & %1=2 goto *x\n*X\nreturn','ons');
  assert.deepEqual(code(o),['#label X']);
  assert.deepEqual(o.issues.map(x=>x.line),[1,2,3,5]);
  const k=convert('[eval exp="f.a = evil()"]\n@jump storage=path.ks target=*chapter\n[broken\n@image layer=base storage=../../secret.jpg','kag');
  assert.deepEqual(code(k),[]);
  assert.equal(k.issues.length,4);
  assert.throws(()=>convert('x','other'),RangeError);
});
