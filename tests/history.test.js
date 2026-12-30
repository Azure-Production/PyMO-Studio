'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Project = require('../studio/project');
const History = require('../studio/asset-history');
const { importFiles, migrate } = require('../studio/media');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(__dirname,'history-fixture-'));
  t.after(()=>{
    if (path.dirname(base) === __dirname && /^history-fixture-\w{6}$/.test(path.basename(base))) {
      fs.rmSync(base,{recursive:true,force:true});
    }
  });
  const pr = Project.create(base,'素材历史','blank');
  const paths = ['雨.wav','风.wav'].map(name=>{
    const file = path.join(base,name);
    fs.writeFileSync(file,name);
    return file;
  });
  const se = name => path.join(pr.root,'se',name);
  async function batch() {
    const result = await importFiles({root:pr.root,folder:'se',paths,config:pr.config});
    assert.deepEqual(result.issues,[]);
    Project.scan(pr);
    return History.imported(pr,result.added);
  }
  return {base,pr,paths,se,batch};
}

test('one undo removes exactly the imported batch; redo does not reread source',async t=>{
  const {pr,paths,se,batch}=fixture(t);
  fs.writeFileSync(se('旧.wav'),'kept');
  const id=await batch();
  const undo=History.replay(pr,id,false);
  assert.deepEqual(undo.assets.filter(a=>a.folder==='se').map(a=>a.file),['旧.wav']);
  for(const file of paths) assert.equal(fs.readFileSync(file,'utf8'),path.basename(file));
  fs.writeFileSync(paths[0],'changed source');
  History.replay(pr,id,true);
  assert.equal(fs.readFileSync(se('雨.wav'),'utf8'),'雨.wav');
  assert.equal(fs.readFileSync(se('旧.wav'),'utf8'),'kept');
  assert.throws(()=>History.replay(pr,id,true));
  assert.throws(()=>History.replay(Project.open(pr.root),id,false));
});

test('undo preflights the entire batch; redo preserves a new conflicting file',async t=>{
  const {pr,se,batch}=fixture(t);
  const id=await batch();
  pr.readOnly=true;
  assert.throws(()=>History.replay(pr,id,false),/只读/);
  pr.readOnly=false;
  fs.writeFileSync(se('风.wav'),'external');
  assert.throws(()=>History.replay(pr,id,false),/外部修改/);
  assert.equal(fs.readFileSync(se('雨.wav'),'utf8'),'雨.wav');
  const next=History.imported(pr,['se/雨.wav','se/风.wav']);
  History.replay(pr,next,false);
  fs.writeFileSync(se('风.wav'),'new');
  assert.throws(()=>History.replay(pr,next,true),/目标重名/);
  assert.equal(fs.existsSync(se('雨.wav')),false);
  assert.equal(fs.readFileSync(se('风.wav'),'utf8'),'new');
});

test('saved script rename/undo retires only explicit scripts and archives previous text', t=>{
  const {pr}=fixture(t);
  const start=pr.scripts.start;
  const doc={scripts:{第二章:start},config:{...pr.config,startscript:'第二章'},removed:['start']};
  Project.save(pr,doc);
  assert.deepEqual(Object.keys(Project.open(pr.root).scripts),['第二章']);
  assert.equal(Project.history(pr,'start',Project.history(pr,'start')[0]),start);
  const undo={scripts:{start},config:{...pr.config,startscript:'start'},removed:['第二章']};
  fs.writeFileSync(path.join(pr.root,'script','第二章.txt'),'external');
  assert.throws(()=>Project.save(pr,undo),/已变化/);
  assert.equal(Project.open(pr.root).scripts.第二章,'external');
  assert.equal(fs.existsSync(path.join(pr.root,'script','start.txt')),false);
});

test('asset edits honor both saved and unsaved references; rename and delete can both be undone',async t=>{
  const {pr,se,batch}=fixture(t);
  const batchId=await batch();
  const doc={scripts:{start:'#se 雨,0'},config:pr.config};
  const edit=(name,newName)=>History.edit(pr,{url:pr.assets.find(x=>x.name===name).url,doc,name:newName});
  assert.throws(()=>edit('雨',null),/引用/);
  Project.save(pr,doc);
  doc.scripts.start='#say 结束';
  assert.throws(()=>edit('雨','雨天'),/先保存/);
  Project.save(pr,doc);
  const renamed=edit('雨','雨天');
  const removed=edit('雨天',null);
  assert.equal(fs.existsSync(se('雨天.wav')),false);
  History.replay(pr,removed.undoId,false);
  assert.equal(fs.readFileSync(se('雨天.wav'),'utf8'),'雨.wav');
  History.replay(pr,renamed.undoId,false);
  assert.equal(fs.readFileSync(se('雨.wav'),'utf8'),'雨.wav');
  History.replay(pr,batchId,false);
  assert.deepEqual(fs.readdirSync(path.dirname(se('雨.wav'))),[]);
});

test('migration, rename and delete replay together on volumes without hard links',async t=>{
  const {base,pr,paths,se}=fixture(t);
  const result=await migrate({root:pr.root,sourceRoot:base,config:pr.config,assets:[
    {source:'雨.wav',name:'雷雨',folder:'se'},
    {source:'风.wav',name:'晚风',folder:'se'},
    {source:'不存在.wav',name:'缺少',folder:'se'},
  ]});
  assert.deepEqual(result.added,['se/雷雨.wav','se/晚风.wav']);
  assert.equal(result.issues.length,1);
  Project.scan(pr);
  const migrated=History.imported(pr,result.added);
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(new Error('hard links unavailable'),{code:'ENOTSUP'});});
  const doc={scripts:pr.scripts,config:pr.config};
  const edit=(oldName,name)=>History.edit(pr,{url:pr.assets.find(x=>x.name===oldName).url,doc,name}).undoId;
  const renamed=edit('雷雨','阵雨');
  const removed=edit('阵雨',null);
  const fileNames=()=>fs.readdirSync(path.dirname(se('晚风.wav'))).sort();
  assert.deepEqual(fileNames(),['晚风.wav']);
  History.replay(pr,removed,false);
  History.replay(pr,renamed,false);
  assert.equal(fs.readFileSync(se('雷雨.wav'),'utf8'),'雨.wav');
  History.replay(pr,migrated,false);
  assert.deepEqual(fileNames(),[]);
  fs.writeFileSync(paths[0],'changed source');
  History.replay(pr,migrated,true);
  History.replay(pr,renamed,true);
  assert.equal(fs.readFileSync(se('阵雨.wav'),'utf8'),'雨.wav');
  History.replay(pr,removed,true);
  assert.deepEqual(fileNames(),['晚风.wav']);
  History.replay(pr,removed,false);
  fs.writeFileSync(se('阵雨.wav'),'external edit');
  assert.throws(()=>History.replay(pr,renamed,false),/外部修改/);
  assert.equal(fs.readFileSync(se('阵雨.wav'),'utf8'),'external edit');
});

test('dropping a redo ticket leaves older live tickets and their shared asset identity usable',async t=>{
  const {pr,se,batch}=fixture(t);
  const imported=await batch();
  const renamed=History.edit(pr,{
    url:pr.assets.find(asset=>asset.name==='雨').url,
    name:'雨天',
    doc:{scripts:pr.scripts,config:pr.config},
  }).undoId;
  History.replay(pr,renamed,false);
  History.discard(pr,[renamed,renamed]);
  assert.throws(()=>History.replay(pr,renamed,true),/已过期/);
  History.replay(pr,imported,false);
  History.replay(pr,imported,true);
  assert.equal(fs.readFileSync(se('雨.wav'),'utf8'),'雨.wav');
});
