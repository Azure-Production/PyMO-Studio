'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), p = require('node:path');
const { createHash } = require('node:crypto');
const { convert } = require('../studio/convert');
const { importGame } = require('../studio/auto-import');
const engine = require('../studio/engine');

function fixture(t) {
  const tmp = fs.mkdtempSync(p.join(__dirname, 'processing-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const game = p.join(tmp, 'game');
  fs.mkdirSync(game);
  const put = (file, text) => fs.writeFileSync(p.join(game,file),text);
  const run = mode => importGame({ paths:[game], directory:true, parent:p.join(tmp,'out'), extras:false, mode });
  return {game,put,run};
}
test('project imports a shared KAG macro in another file, but refuses ambiguous definitions',async t=>{
  const {put,run}=fixture(t);
  put('first.ks','[macro name=showname][name text=%who][endmacro]\n[jump storage=story.ks]');
  put('story.ks','[showname who=林]初次见面。[p]\n[end]');
  const good = await run('hybrid');
  assert.equal(good.summary.hybrid.expanded,1);
  assert.match(good.project.scripts.story,/#say 林,初次见面。/);
  const old = await run('static');
  assert.doesNotMatch(old.project.scripts.story,/#say 林,/);
  put('another.ks','[macro name=showname][name text=乙][endmacro]');
  assert.equal((await run('hybrid')).summary.hybrid.expanded,0);
});
test('real trace merge rejects stale, conflicting, unsafe and unscanned paths',async t=>{
  const {put,run}=fixture(t);
  const source=['label start:','    scene expression view','    scene expression other','    scene expression bad','    scene expression absent','    return'].join('\n');
  put('script.rpy',source);
  put('station.png',fs.readFileSync(p.resolve(__dirname,'../studio/defaults/canvas.png')));
  const hash=createHash('sha256').update(source).digest('hex');
  const list=[[2,'station.png'],[3,'no.png'],[3,'station.png'],[4,'../station.png'],[5,'missing.png']];
  put('pymo-trace.jsonl',list.map(([line,v])=>JSON.stringify(['script.rpy',hash,line,v])).join('\n'));
  const r=await run('trace');
  assert.equal(r.summary.hybrid.observed,1);
  assert.equal(r.project.scripts.script.match(/#bg station,/g).length,1);
  assert.match(r.summary.issues.join('\n'),/多个值/);
  assert.equal((await run('hybrid')).summary.hybrid.observed,0);
  put('script.rpy',source+'\n# changed');
  assert.equal((await run('trace')).summary.hybrid.observed,0);
});
test('expanded Ren’Py menu routes across documents, preserving original issue locations',()=>{
  const a=['label start:','    menu:','        "A":','            $ go = "day"','        "B":','            $ go = "night"','    jump expression go'];
  const b=['label day:','    "晴"','    return','label night:','    "夜"','    $ missing = dynamic()','    return'];
  const r=convert([...a,...b].join('\n'),'renpy',{hybrid:true,sources:[{line:1,name:'first',file:'a.rpy'},{line:8,name:'second',file:'b.rpy'}]});
  assert.equal(r.issues[0].line,13);
  assert.match(r.scripts.second,/第 6 行/);
  for(const [choice,expected] of ['晴','夜'].entries()){
    const vm=engine.create(r.scripts,{startscript:'start'});
    assert.deepEqual(vm.next().choices,['A','B']);
    assert.equal(vm.next(choice).text,expected);
  }
});
