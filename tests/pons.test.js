'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {convert}=require('../studio/convert');
const Engine=require('../studio/engine');
const nl=String.fromCharCode(10);

test('chapter table importer produces editable, playable PONS routes',()=>{
 const source=[
  ';-*- ponscripter -*-',';Narcissu Side 2nd',';mode800','caption "「短篇」简体中文版"',
  '*title','bg "e\\narcissu_b.jpg",3','*route_mini_title2',
  'tablegoto1 %11, *route_a, *route_b','*route_mini_title','tablegoto1 %11, *route_c',
  '*route_epilogue','mov $sys_midasi,"尾声 [h]"','^终章。\\','goto *title',
  '*route_a','mov $sys_midasi,"^#01 / 开场 [h]"','bg "e\\room.jpg",3',
  'mp3loop "bgm\\theme.mp3"','dwave 0,"w\\voice001.ogg"','【濑津美】你好，世界。\\','goto *route_b',
  '*route_b','mov $sys_midasi,"^#02 / 冬日 [h]"','!w500','她回答道。@然后继续。\\','goto *route_mini_title2',
  '*route_c','mov $sys_midasi,"^#01 / 本篇 [h]"','本篇故事。\\','goto *route_mini_title',
 ].join(nl);
 const result=convert(source,'ons',{multiScript:true,language:'cn'});
 assert.equal(result.stats.language,'cn');
 assert.equal(result.stats.chapters,4);
 assert(result.scripts.side_01.includes('#say 濑津美,你好，世界。'));
 assert(result.scripts.side_02.includes(['#wait 500','#say 她回答道。','#say 然后继续。'].join(nl)));
 assert(result.scripts.main_01.includes('#say 本篇故事。'));
 assert(result.scripts.epilogue_01.includes('#say 终章。'));
 assert.deepEqual(Engine.check(result.scripts,{}),[]);
 const vm=Engine.create(result.scripts,{}),menu=vm.next();
 assert.equal(menu.choices.length,4);
 const seen=[];let frame=vm.next(0);
 for(let i=0;i<30&&!frame.choices.length&&!frame.ended;i++){
  if(frame.file!==seen.at(-1))seen.push(frame.file);
  frame=vm.next();
 }
 assert.deepEqual(seen,['side_01','side_02']);
 assert.deepEqual(frame.choices,menu.choices);
});

test('ordinary ONS source bypasses game-specific chapter adaptation',()=>{
 const result=convert(['*define','game','*start','「保留原文」\\','end'].join(nl),'ons');
 assert.equal(result.scripts,undefined);
 assert.match(result.script,/#say 「保留原文」/);
});

test('static ONS tablegoto1 emits one based conditional labels',()=>{
 const result=convert(['*start','mov %1,2','tablegoto1 %1,*FIRST,*SECOND','*FIRST','end','*SECOND','end'].join(nl),'ons');
 assert.match(result.script,/#if F1=1,goto FIRST/);
 assert.match(result.script,/#if F1=2,goto SECOND/);
 assert.equal(result.issues.length,0);
});
