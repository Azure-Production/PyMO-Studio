'use strict';
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict'),test=require('node:test');
const sharp=require('sharp'),iconv=require('iconv-lite');
const {importGame}=require('../studio/auto-import');
const Engine=require('../studio/engine');
function fixture(t){
 const base=fs.mkdtempSync(p.join(__dirname,'auto-')),parent=p.join(base,'工作台'),src=p.join(base,'星空');
 t.after(()=>{if(p.dirname(base)===__dirname&&/^auto-[a-z0-9]{6}$/i.test(p.basename(base)))fs.rmSync(base,{recursive:true,force:true});});
 function write(rel,bytes){const path=p.join(src,rel);fs.mkdirSync(p.dirname(path),{recursive:true});fs.writeFileSync(path,bytes);return path}
 return {parent,src,write};
}
const png=()=>sharp({create:{width:12,height:12,channels:3,background:'navy'}}).png().toBuffer();
test('EXE is only a directory marker; custom source folders and no-extension references work',async t=>{
 const {parent,write}=fixture(t);
 const marker=write('game.exe',Buffer.from([0,0,0,0]));
 write('0.txt','*start\nbg "drawings/evening/moon",1\n夜晚。\\');
 write('drawings/evening/moon.png',await png());
 const {project,summary}=await importGame({paths:[marker],parent});
 assert.deepEqual(summary.issues,[]);assert.equal(summary.added,1);
 assert.match(project.scripts.start,/#bg moon,/);
});
test('ONS: selecting 0.txt combines numbered scripts, resolves assets, imports extras and generates backgrounds',async t=>{
 const {parent,write}=fixture(t);
 const file=write('0.txt',iconv.encode(';mode640\n*define\ngame\n*start\nbg black,1\nbg "bg/sky.png",1\ngoto *next','gb18030'));
 write('1.txt',iconv.encode('*next\n【小林】我们出发吧。\\\nend','gb18030'));
 write('bg/sky.PNG',await png());write('system/hud.png',await png());write('unrelated.png',await png());
 const {project:r,summary:s}=await importGame({parent,paths:[file]});
 assert.deepEqual(s.issues,[]);assert.equal(r.config.imagesize,'640,480');assert.equal(s.added,3);assert.equal(s.counts.system,1);
 assert.match(r.scripts.start,/#goto next\n#label next\n#say 小林,我们出发吧。/);
 assert.equal((await sharp(p.join(r.root,'bg','sky.png')).metadata()).width,640);
 const again=await importGame({parent,paths:[file],extras:false});assert.notEqual(r.root,again.project.root);assert.equal(again.summary.added,2);
});
test('KAG: nested first.ks finds siblings, colliding names stay distinct and a cross-chapter label is playable',async t=>{
 const {parent,write}=fixture(t);const data=await png();
 const file=write('data/scenario/first.ks',iconv.encode('@bg storage=day/room\n@jump storage="chapter.ks" target=*story','shift_jis'));
 write('data/scenario/chapter.ks',iconv.encode('飛ばす[p]\n*story\n@bg storage=night/room\nおはようございます。[p]','shift_jis'));
 write('data/bgimage/day/room.png',data);write('data/bgimage/night/room.png',data);
 const {project:r,summary:s}=await importGame({parent,paths:[file]});
 assert.deepEqual(s.issues,[]);assert.equal(s.added,2);assert.equal(s.scripts,2);assert.equal(r.config.startscript,'first');
 assert.match(r.scripts.first,/#bg room,/);assert.match(r.scripts.chapter,/#bg room_2,/);
 assert.equal(Engine.create(r.scripts,r.config).next().text,'おはようございます。');
});
test('ambiguous assets are reported, cancellation leaves no half-project',async t=>{
 const {parent,src,write}=fixture(t);write('scenario/first.ks','@bg storage=room\n你好[p]');
 for(const dir of ['day','night'])write('bgimage/'+dir+'/room.png',await png());
 const result=await importGame({parent,paths:[src],directory:true});
 assert.equal(result.summary.added,2);assert.match(result.summary.issues.join(),/多个素材同名/);
 const c=new AbortController();await assert.rejects(importGame({parent,paths:[src],directory:true,signal:c.signal,progress:phase=>{if(phase.includes('FFmpeg'))c.abort();}}),{name:'AbortError'});
 assert.deepEqual(fs.readdirSync(parent),[p.basename(result.project.root)]);
});
