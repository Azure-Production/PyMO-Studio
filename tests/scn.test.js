'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {convertScn}=require('../studio/scn');
const Engine=require('../studio/engine');

function convert(scenes,scriptName='start',routes=new Map()){
 return convertScn({languages:['en','cn'],scenes},{
  routes,scriptName,language:'cn',width:1280,height:720,
  stats:{scenes:0,dialogue:0,voices:0,choices:0},
  resolveScript:storage=>({'start.ks':'start','next.ks':'next'})[storage],
  resolveAsset:ref=>ref.name
 });
}
const say=text=>[null,[[null,'原文'],[null,'EN'],['甲',text]]];

test('SCN omits missing branches through empty local hops and keeps correct choice indices',()=>{
 const routes=new Map();
 const {script,issues}=convert([
  {label:'*menu',selects:[
   {text:'不可用',storage:'start.ks',target:'*stub'},
   {text:'原文',language:[null,null,{text:'继续'}],exp:'f.a=4',target:'*go'},
   {text:'返回',target:'*back'}]},
  {label:'*stub',nexts:[{storage:'missing.ks'}]},
  {label:'*go',nexts:[{storage:'next.ks',target:'*wanted'}]},
  {label:'*back',texts:[say('结束')]}
 ],'start',routes);
 const next=convert([{label:'*other',texts:[say('错误分支')]},{label:'*wanted',texts:[say('正确分支')]}],'next',routes).script;
 assert.match(issues[0].message,/不可用.*missing.ks/);
 const scripts={start:script,next};
 assert.deepEqual(Engine.check(scripts),[]);
 const player=Engine.create(scripts),menu=player.next();
 assert.deepEqual(menu.choices,['继续','返回']);
 const result=player.next(0);
 assert.equal(result.text,'正确分支');assert.equal(result.vars.F_a,4);
 player.restore(menu);assert.equal(player.next(1).text,'结束');
});

test('SCN checks strict inequality at the boundary and falls through missing conditional targets',()=>{
 const {script}=convert([
  {label:'*first',preevals:['f.score=2'],nexts:[{eval:'f.score<2',target:'*low'},{eval:'f.score==2',storage:'missing.ks'},{target:'*ok'}]},
  {label:'*low',texts:[say('低')]},
  {label:'*ok',texts:[say('后句'),say('前句')],lines:[2,1]}
 ]);
 const player=Engine.create({start:script});
 assert.equal(player.next().text,'前句');assert.equal(player.next().text,'后句');
});
