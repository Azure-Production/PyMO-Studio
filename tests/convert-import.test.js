'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {convert} = require('../studio/convert');
const engine = require('../studio/engine');

test('ONS: resolve repeated string aliases, sprite metadata, flat colors and preloaded channels', () => {
  const sources = [];
  const p = convert([
    'stralias base,"data/" : numalias hero,30',
    'mov $1,base+"voice/" : add $1,"hello.wav"',
    'bg black,1:bg base+"room.bmp",1:bg "data/room.bmp",1',
    'lsph hero,":l/2,200,0;girl.bmp",80,60 : vsp hero,1',
    'dwaveload 2,$1:dwaveplay 2:avi "intro.avi",1',
    '【小遥】你好。@'
  ].join('\n'), 'ons', {resolveAsset:item=>{sources.push(item);return item.name+'_import';}});
  assert.equal(sources.filter(x=>x.source==='data/room.bmp').length,2);
  assert.equal(p.assets.length,5);
  assert.equal(p.assets[0].color,'#000000');
  assert.deepEqual(p.assets[2],{source:'girl.bmp',folder:'chara',name:'girl_import',transparency:'l',cells:2});
  assert.equal(p.assets[3].source,'data/voice/hello.wav');
  assert.match(p.script, /#chara_y 0,30,girl_import,10,10,969,0\n#vo hello_import\n#movie intro_import\n#say 小遥,你好。/);
  assert.deepEqual(p.issues.map(i=>i.line),[4]);
});

test('KAG: resolve storage paths and cross-file calls, label jumps and choices at runtime', () => {
  const routes = new Map();
  const options = {routes, resolveScript:s=>({'scenario/chapter.ks':'chapter_2','root.ks':'start'})[s]};
  const chapter = convert('前言[p]\n*callme\n问候[p]\n@return\n*finish\n结局[p]\n@jump storage=root.ks target=*returnhere','kag',{...options,scriptName:'chapter_2'});
  const start = convert('@call storage="scenario/chapter.ks" target=*callme\n[link storage=scenario/chapter.ks target=*finish]好的[endlink][r]\n[link target=*returnhere]返回[endlink][s]\n*returnhere\n回家[p]', 'kag', {...options,scriptName:'start'});
  assert.deepEqual([...start.issues,...chapter.issues],[]);
  const scripts={start:start.script,chapter_2:chapter.script};
  const play=engine.create(scripts,{startscript:'start'});
  assert.equal(play.next().text,'问候');
  assert.deepEqual(play.next().choices,['好的','返回']);
  assert.equal(play.next(0).text,'结局');
  assert.equal(play.next().text,'回家');
});

test('KAG: static images, audio, movie slots, missing scripts and ignored macros', () => {
  const p=convert('[openvideo slot=2 storage=op.mpg][playvideo slot=2]\n@bg storage=city\n@image layer=1 storage=chara/一.webp\n@playse storage=voice/v.ogg buf=0\n@jump storage=missing.ks\n[macro name=unsafe][image storage=no.jpg][endmacro]','kag',{resolveScript:()=>null});
  assert.deepEqual(p.assets.map(a=>a.folder),['video','bg','chara','voice']);
  assert.match(p.script,/^#movie op\n#bg city,/);
  assert.match(p.script,/#vo v/);
  assert.doesNotMatch(p.script,/^#change/m);
  assert.deepEqual(p.issues.map(i=>i.line),[4,5,6]);
});
