'use strict';
// Optional scale test: a synthetic, uncompressed XP3. No game files needed.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {importGame} = require('./studio/auto-import');
const resume = require('./studio/import-resume');
const count = 22203, cutoff = 7079;

function integer(n,size=8) {
  const b=Buffer.alloc(size);
  b.writeUIntLE(n,0,Math.min(size,6));
  return b;
}
const parts=(...args)=>Buffer.concat(args);
const chunk=(name,body)=>parts(Buffer.from(name),integer(body.length),body);
const entryName=i=>i===0?'first.ks':'note-'+i+'.txt';
const payload=i=>Buffer.from(i===0?'开始[p]':'data '+i);
function fixture(file) {
  const bodies=[],directory=[];
  let at=19;
  for(let i=0;i<count;i++) {
    const name=entryName(i),bytes=payload(i),size=integer(bytes.length);
    const info=chunk('info',parts(integer(0,4),size,size,integer(name.length,2),Buffer.from(name,'utf16le')));
    const segments=chunk('segm',parts(integer(0,4),integer(at),size,size));
    directory.push(chunk('File',parts(info,segments)));
    bodies.push(bytes);at+=bytes.length;
  }
  const index=Buffer.concat(directory);
  fs.writeFileSync(file,parts(Buffer.from('5850330d0a200a1a8b6701','hex'),integer(at),Buffer.concat(bodies),integer(0,1),integer(index.length),index));
}
async function run() {
  const child=process.argv[2]==='--child';
  const base=child?process.argv[3]:fs.mkdtempSync(path.join(__dirname,'qa-resume-'));
  const file=path.join(base,'data.xp3'),parent=path.join(base,'output'),resumeDir=path.join(base,'profile','imports');
  if(child) {
    await importGame({paths:[file],parent,resumeDir,progress(phase,n) {
      if (phase.includes('解包') && n===cutoff) process.kill(process.pid,'SIGKILL');
    }});
    throw Error('Import was not interrupted');
  }
  try {
    fixture(file);
    const r=spawnSync(process.execPath,[__filename,'--child',base],{windowsHide:true,encoding:'utf8',timeout:120000});
    assert.ifError(r.error);assert.equal(r.stderr,'');assert.notEqual(r.status,0);
    const [job]=resume.pending(resumeDir);
    const opts=resume.load(resumeDir,job.id);
    const verified=[];
    for (const mode of ['resume','clean']) {
      let cursor,checked=0;
      const result=await importGame({...opts,resumeDir,progress(phase,n,total) {
        if (!phase.includes('解包') || !total) return;
        cursor??=n;
        if (n!==total) return;
        const stage=path.join(parent,fs.readdirSync(parent).find(x=>x.startsWith('.pymo-')));
        const dest=path.join(stage,fs.readdirSync(stage).find(x=>/^pack-[a-f0-9]+$/.test(x)));
        assert.equal(fs.readdirSync(dest).length,count);
        for (let i=0;i<count;i++) {
          assert.ok(fs.readFileSync(path.join(dest,entryName(i))).equals(payload(i)));
          checked++;
        }
      }});
      assert.equal(cursor,mode==='resume'?cutoff:1);
      assert.equal(checked,count);
      assert.equal(result.summary.reused,mode==='resume'?cutoff:0);
      assert.deepEqual(resume.pending(resumeDir),[]);
      verified.push(result.project.scripts);
      console.log({mode,cursor,checked,reused:result.summary.reused});
    }
    assert.deepEqual(...verified);
  } finally {
    if (path.dirname(base)===__dirname && /^qa-resume-\w{6}$/.test(path.basename(base))) {
      fs.rmSync(base,{recursive:true,force:true,maxRetries:3});
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
