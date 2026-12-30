'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const iconv = require('iconv-lite');
const {extractArchive} = require('../studio/archives');

function fixture(t, ext, bytes) {
  const dir = fs.mkdtempSync(path.join(__dirname,'archives-'));
  const file = path.join(dir,'素材包.'+ext), dest = path.join(dir,'解包');
  fs.mkdirSync(dest);
  fs.writeFileSync(file,bytes);
  t.after(()=>{
    if (path.dirname(dir) === __dirname && /^archives-\w{6}$/.test(path.basename(dir))) fs.rmSync(dir,{recursive:true,force:true});
  });
  return {file,dest};
}
const cat = (...args) => Buffer.concat(args.map(b=>typeof b==='string'?Buffer.from(b):b));
const le = (n,w=8) => { const b = Buffer.alloc(w); b.writeUIntLE(n,0,Math.min(w,6)); return b; };
const be = (n,w=4) => le(n,w).reverse();
const chunk = (type,bytes) => cat(type, le(bytes.length),bytes);
function xp3(items) {
  const body = [], index = [];
  let offset = 19;
  for (const {name,data,flags=0,over=-1,corrupt=false} of items) {
    const plain = Buffer.from(data), first = plain.subarray(0,2), rest = plain.subarray(2);
    const packed = zlib.deflateSync(rest);
    const stored = first.length+packed.length;
    const size = over >= 0 ? over : plain.length;
    const info = chunk('info',cat(le(flags,4),le(size),le(stored),le(name.length,2),Buffer.from(name,'utf16le')));
    const segm = chunk('segm',cat(le(0,4),le(offset),le(first.length),le(first.length),
      le(1,4),le(offset+first.length),le(size-first.length),le(packed.length)));
    if (corrupt) packed[1] ^= 1;
    body.push(first,packed);
    offset += stored;
    const checksum = zlib.deflateSync(plain).readUInt32BE(zlib.deflateSync(plain).length-4);
    index.push(chunk('File',cat(info,segm,chunk('adlr',le(checksum,4)))));
  }
  const raw = cat(...index), zipped = zlib.deflateSync(raw);
  // A zero-sized raw index followed by a second, compressed directory.
  return cat(Buffer.from('5850330d0a200a1a8b6701','hex'),le(offset),...body,
    le(128,1),le(0),le(offset+17),le(1,1),le(zipped.length),le(raw.length),zipped);
}
function ons(entries, type='nsa') {
  const index = [], body = [];
  let offset = 0;
  for (const [name,bytes,method=0,size=bytes.length] of entries) {
    const raw = iconv.encode(name,'gb18030');
    index.push(type === 'ns2' ? cat('"',raw,'"',le(bytes.length,4)) :
      cat(raw,le(0,1),type==='nsa'?le(method,1):'',be(offset),be(bytes.length),type==='nsa'?be(size):''));
    body.push(bytes);
    offset += bytes.length;
  }
  const meta = cat(...index);
  return type==='ns2' ? cat(le(meta.length+5,4),meta,'e',...body) : cat(be(entries.length,2),be(meta.length+6),meta,...body);
}

test('XP3 reads a linked index and mixed zlib/raw segments with Unicode paths',async t=>{
  const data = Buffer.from('普通场景'.repeat(40000));
  const opts = fixture(t,'xp3',xp3([{name:'scenario/最初.ks',data},{name:'bgimage\\空.png',data:'abc'}]));
  const progress = [];
  const result = await extractArchive({...opts,onProgress:(i,n)=>progress.push([i,n])});
  assert.deepEqual(result,{added:['scenario/最初.ks','bgimage/空.png'],issues:[]});
  assert.deepEqual(fs.readFileSync(path.join(opts.dest,result.added[0])),data);
  assert.deepEqual(progress,[[1,2],[2,2]]);
});

test('XP3 rejects invalid streams, excessive output and protected entries while keeping valid siblings',async t=>{
  const opts = fixture(t,'xp3',xp3([
    {name:'skip.ks',flags:0x80000000,data:'123'}, {name:'broken.ks',corrupt:true,data:'abcde'},
    {name:'large.ks',over:2147483649,data:'abcde'}, {name:'too-small.ks',over:3,data:'abc'.repeat(30000)},
    {name:'ok.ks',data:'abcde'}]));
  const result = await extractArchive(opts);
  assert.deepEqual(result.added,['ok.ks']);
  assert.equal(result.issues.length,4);
  assert.match(result.issues[0],/保护/);
  assert.match(result.issues[2],/2 GiB/);
  assert.deepEqual(fs.readdirSync(opts.dest),['ok.ks']);
});

test('NSA reads literal and dictionary tokens, expands a tiny SPB and reports unknown compression',async t=>{
  // Literal A, then 4 copies starting at dictionary offset 239.
  const packed = Buffer.from('a0bbc8','hex');
  const opts = fixture(t,'nsa',ons([['0.txt',packed,2,5],['bg\\星空.spb',Buffer.from('00010001010203','hex'),1],['skip.wav','x',8]]));
  const result = await extractArchive({...opts,encoding:'gb18030'});
  assert.deepEqual(result.added,['0.txt','bg/星空.bmp']);
  assert.match(result.issues[0],/压缩/);
  assert.equal(fs.readFileSync(path.join(opts.dest,'0.txt'),'utf8'),'AAAAA');
  const bmp = fs.readFileSync(path.join(opts.dest,result.added[1]));
  assert.equal(bmp.toString('ascii',0,2),'BM');
  assert.equal(bmp.toString('hex',54),'01020300');
});

for (const format of ['ns2','sar']) test(format+' skips unsafe names, non-media and duplicates without overwriting originals',async t=>{
  const opts = fixture(t,format,ons([['../escape.txt','ab'],['C:\\evil.txt','x'],['nul.ks','x'],['evil.exe','x'],['sound/test.wav','abc'],['Sound/TEST.wav','xyz'],['0.txt','script']],format));
  const result = await extractArchive(opts);
  assert.deepEqual(result.added,['sound/test.wav','0.txt']);
  assert.equal(fs.readFileSync(path.join(opts.dest,'sound/test.wav'),'utf8'),'abc');
  assert.equal(fs.existsSync(path.join(opts.dest,'../escape.txt')),false);
  assert.equal(fs.existsSync(path.join(opts.dest,'evil.exe')),false);
  assert.equal(result.issues.length,5);
  assert.equal((await extractArchive(opts)).added.length,0);
});

test('aborts between entries and rejects cyclic XP3 directories',async t=>{
  const opts = fixture(t,'xp3',xp3([{name:'a.ks',data:'abcd'},{name:'b.ks',data:'efgh'}]));
  const ctrl = new AbortController();
  await assert.rejects(extractArchive({...opts,signal:ctrl.signal,onProgress:()=>ctrl.abort()}),{name:'AbortError'});
  assert.deepEqual(fs.readdirSync(opts.dest),['a.ks']);
  const bytes = fs.readFileSync(opts.file), ptr = bytes.readUInt32LE(11);
  bytes.writeUInt32LE(ptr,ptr+9);
  fs.writeFileSync(opts.file,bytes);
  await assert.rejects(extractArchive(opts),/循环/);
});

function interrupted(t) {
  const entries=Array.from({length:6},(_,i)=>({name:'scenario/'+i+'.ks',data:'第'+i+'章[p]'}));
  const {file,dest}=fixture(t,'xp3',xp3(entries));
  const resumeDir=path.join(path.dirname(file),'userData','imports');
  const opts={parent:dest,resumeDir,paths:[file],language:'cn',extras:true};
  const result=require('node:child_process').spawnSync(process.execPath,['-e',[
    "const {importGame}=require('./studio/auto-import');",
    "const opts=JSON.parse(process.argv[1]);",
    "importGame({...opts,progress(phase,n){if(phase.includes('解包')&&n===4)process.kill(process.pid,'SIGKILL')}})",
    ".catch(e=>{console.error(e);process.exitCode=2});"
  ].join('\n'),JSON.stringify(opts)],{cwd:path.dirname(__dirname),windowsHide:true,timeout:20000,encoding:'utf8'});
  assert.ifError(result.error);
  assert.equal(result.stderr,'');
  assert.notEqual(result.status,0);
  const resume=require('../studio/import-resume');
  const jobs=resume.pending(resumeDir);
  assert.equal(jobs.length,1);
  const settings=resume.load(resumeDir,jobs[0].id);
  assert.deepEqual(settings.paths,opts.paths);
  assert.throws(()=>resume.load(resumeDir,'../bad'));
  const stage=path.join(dest,fs.readdirSync(dest)[0]);
  assert.match(path.basename(stage),/^\.pymo-/);
  return {file,entries,stage,resumeDir,resume,opts:{...settings,resumeDir}};
}

test('forced exit: resume XP3 from the recorded cursor, repair torn rows and damaged files, match clean import',async t=>{
  const {stage,resumeDir,resume,opts}=interrupted(t);
  const ledger=path.join(stage,fs.readdirSync(stage).find(f=>f.endsWith('.jsonl')));
  fs.appendFileSync(ledger,'[4,"sce');
  const folder=path.join(ledger.slice(0,-6),'scenario');
  fs.truncateSync(path.join(folder,'1.ks'),1);
  fs.writeFileSync(path.join(folder,'4.ks'),'unfinished');
  const events=[];
  const {importGame}=require('../studio/auto-import');
  const resumed=await importGame({...opts,progress:(phase,n,total)=>{if(phase.includes('解包')&&total)events.push(n)}});
  assert.deepEqual(events,[4,5,6]);
  assert.equal(resumed.summary.reused,3);
  assert.equal(resumed.summary.scripts,6);
  assert.deepEqual(resume.pending(resumeDir),[]);
  assert.ok(!fs.existsSync(stage));
  const clean=await importGame(opts);
  assert.deepEqual(resumed.project.scripts,clean.project.scripts);
  assert.deepEqual({...resumed.summary,reused:0},clean.summary);
});

test('replacing the source archive invalidates old extracted entries before resume',async t=>{
  const {file,entries,opts}=interrupted(t);
  entries[0].data='新内容[p]';
  fs.writeFileSync(file,xp3(entries));
  const result=await require('../studio/auto-import').importGame(opts);
  assert.equal(result.summary.reused,0);
  assert.equal(result.summary.scripts,6);
  assert.match(Object.values(result.project.scripts).join(''),/新内容/);
});
