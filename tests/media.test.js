'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { importFiles, migrate } = require('../studio/media');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(__dirname,'media-fixture-'));
  const root = path.join(dir, '工程'), sourceRoot = path.join(dir, '源素材');
  fs.mkdirSync(root); fs.mkdirSync(sourceRoot);
  const write = (relative, bytes='fixture') => {
    const file = path.join(sourceRoot,relative);
    fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,bytes); return file;
  };
  t.after(()=>{
    if (path.dirname(dir) === __dirname && path.basename(dir).startsWith('media-fixture-')) fs.rmSync(dir,{recursive:true,force:true});
  });
  return { root, sourceRoot, write };
}
function wave() {
  const buf = Buffer.alloc(44 + 16000);
  buf.write('RIFF'); buf.writeUInt32LE(buf.length-8,4); buf.write('WAVEfmt ',8);
  buf.writeUInt32LE(16,16); buf.writeUInt16LE(1,20); buf.writeUInt16LE(1,22);
  buf.writeUInt32LE(8000,24); buf.writeUInt32LE(16000,28); buf.writeUInt16LE(2,32); buf.writeUInt16LE(16,34);
  buf.write('data',36); buf.writeUInt32LE(buf.length-44,40);
  for (let i=0;i<8000;i++) buf.writeInt16LE(Math.round(4000*Math.sin(i*440*2*Math.PI/8000)),44+i*2);
  return buf;
}
async function electronTest() {
  const { app,nativeImage } = require('electron');
  await app.whenReady();
  const cleanup = [];
  try {
    const {root,write} = fixture({after:f=>cleanup.push(f)});
    const picture = nativeImage.createFromBitmap(Buffer.alloc(6*4*4,255),{width:6,height:4});
    const source = write('背景.jpg',picture.toJPEG(95));
    const invalid = write('损坏.jpg','not an image');
    const config = {imagesize:'1280,720',bgformat:'.png',charaformat:'.jpg'};
    const a = await importFiles({root,folder:'bg',paths:[source,invalid],config});
    assert.deepEqual(a.added,['bg/背景.png']); assert.equal(a.issues.length,1);
    const data = fs.readFileSync(path.join(root,a.added[0]));
    assert.equal(data.subarray(1,4).toString(),'PNG');
    assert.deepEqual(nativeImage.createFromBuffer(data).getSize(),{width:1280,height:720});
    const b = await importFiles({root,folder:'chara',paths:[write('立绘.png',picture.toPNG())],config});
    assert.deepEqual(b.added,['chara/立绘.jpg']);
    const jpeg = fs.readFileSync(path.join(root,b.added[0]));
    assert.equal(jpeg.readUInt16BE(),0xffd8);
    assert.deepEqual(nativeImage.createFromBuffer(jpeg).getSize(),{width:6,height:4});
    const c = await importFiles({root,folder:'bg',paths:[write('过大.png',picture.toPNG())],config:{imagesize:'65535,65535'}});
    assert.equal(c.added.length,0); assert.match(c.issues.join(),/分辨率/);
    fs.writeSync(1,'native-image-check-ok\n');
  } finally { for (const f of cleanup) f(); }
}
if (process.versions.electron && process.argv.includes('--check-media-image')) {
  electronTest().then(()=>require('electron').app.exit(0),e=>{fs.writeSync(2,String(e.stack)+'\n');require('electron').app.exit(1);});
} else {
  const test = require('node:test');
  test('imports explicit files, refuses conflicting names and invalid categories', async t=>{
    const {root,write} = fixture(t);
    const files = [write('a/雨.wav','rain'),write('b/雨.wav','other'),write('not-a-sound.exe'),write('bad,comma.wav')];
    const res = await importFiles({root,folder:'se',paths:files,config:{seformat:'.wav'}});
    assert.deepEqual(res.added,['se/雨.wav']); assert.equal(res.issues.length,3);
    assert.equal(fs.readFileSync(path.join(root,'se','雨.wav'),'utf8'),'rain');
    const invalid = await importFiles({root,folder:'../bg',paths:files});
    assert.equal(invalid.added.length,0); assert.match(invalid.issues.join(),/分类/);
    const invalidExt = await importFiles({root,folder:'se',paths:files,config:{seformat:'../etc'}});
    assert.equal(invalidExt.added.length,0); assert.match(invalidExt.issues.join(),/格式/);
  });
  test('migration resolves KAG folders and extensions; ambiguous, absolute, reserved and traversing paths never transfer', async t=>{
    const {root,sourceRoot,write} = fixture(t);
    const exact = write('data/bgm/theme.ogg'); write('se/ambiguous.wav');write('sound/ambiguous.wav');
    write('sound/风铃.wav'); write('clips/intro.mp4');
    const assets = [{source:'theme',name:'music',folder:'bgm'},{source:'风铃',name:'bell',folder:'se'},
      {source:'clips\\intro.mp4',name:'op',folder:'video'},{source:'ambiguous',name:'ambiguous',folder:'se'},
      ...[exact, '../theme.ogg','data/../../escape.ogg','D:foo.ogg','\\\\server\\share\\a.ogg','aux.ogg','a.ogg:stream'].map(source=>({source,name:'x',folder:'bgm'})),
      ...['../escape','CON','a:stream','ending.','NUL.txt'].map(name=>({source:'data/bgm/theme.ogg',name,folder:'bgm'}))];
    const r = await migrate({root,sourceRoot,assets});
    assert.deepEqual(r.added,['bgm/music.ogg','se/bell.wav','video/op.mp4']); assert.equal(r.issues.length,assets.length-3);
    assert.ok(r.issues.some(s=>s.includes('多个匹配')));
    assert.deepEqual(fs.readdirSync(path.join(root,'bgm')),['music.ogg']);
  });
  test('directory junctions and hard links cannot redirect import or migration', async t=>{
    const {root,sourceRoot,write} = fixture(t);
    const original = write('ordinary.wav'); const outside = path.join(path.dirname(root),'outside');
    fs.mkdirSync(outside); fs.writeFileSync(path.join(outside,'hidden.wav'),'external');
    fs.symlinkSync(outside,path.join(sourceRoot,'link'),'junction');
    const r = await migrate({root,sourceRoot,assets:[{source:'link/hidden.wav',name:'hidden',folder:'se'}]});
    assert.deepEqual(r.added,[]);assert.match(r.issues.join(),/链接|联接/);
    fs.symlinkSync(outside,path.join(root,'se'),'junction');
    const s = await importFiles({root,folder:'se',paths:[original]});assert.deepEqual(s.added,[]);assert.match(s.issues.join(),/链接|联接/);
    assert.deepEqual(fs.readdirSync(outside),['hidden.wav']);
    fs.linkSync(original,path.join(sourceRoot,'copy.wav'));
    const h = await importFiles({root,folder:'voice',paths:[original],config:{voiceformat:'.wav'}});
    assert.deepEqual(h.added,[]); assert.match(h.issues.join(),/硬链接/);
  });
  test('missing FFmpeg reports format mismatch without writing mislabeled audio',async t=>{
    const {root,write}=fixture(t);const file=write('audio.wav',wave());
    const stat=fs.promises.stat.bind(fs.promises);
    // Include packaged tools, explicit overrides and Homebrew, independently of
    // which FFmpeg installations happen to be available on the test machine.
    t.mock.method(fs.promises,'stat',async (name,...args)=>{
      if(typeof name==='string' && /^ffmpeg(?:\.exe)?$/.test(path.basename(name)))
        throw Object.assign(new Error('FFmpeg not installed'),{code:'ENOENT'});
      return stat(name,...args);
    });
    const r = await importFiles({root,folder:'bgm',paths:[file]});
    assert.deepEqual(r.added,[]);assert.match(r.issues.join(),/FFmpeg/);assert.deepEqual(fs.readdirSync(path.join(root,'bgm')),[]);
  });
  test('available FFmpeg transcodes a real wave file and removes staging artifacts',async t=>{
    const {root,write}=fixture(t);const file=write('声音 & (1).wav',wave());
    const r = await importFiles({root,folder:'voice',paths:[file],config:{voiceformat:'.ogg'}});
    if (r.issues.some(s=>s.includes('未找到 FFmpeg'))) return t.skip('FFmpeg not installed');
    assert.deepEqual(r.issues,[]);assert.deepEqual(r.added,['voice/声音 & (1).ogg']);
    assert.equal(fs.readFileSync(path.join(root,r.added[0])).subarray(0,4).toString(),'OggS');
    assert.deepEqual(fs.readdirSync(path.join(root,'voice')),['声音 & (1).ogg']);
    const bad = await importFiles({root,folder:'voice',paths:[write('bad.wav','not WAV')]});
    assert.equal(bad.issues.length,1);assert.deepEqual(fs.readdirSync(path.join(root,'voice')),['声音 & (1).ogg']);
  });
  test('Electron nativeImage converts PNG/JPEG, scales only backgrounds, rejects broken images',t=>{
    let exe;try{exe=require('electron');}catch{return t.skip('Electron not installed');}
    if (process.platform === 'linux' && !process.env.DISPLAY) return t.skip('Electron needs a display');
    const env = {...process.env};delete env.NODE_TEST_CONTEXT;delete env.ELECTRON_RUN_AS_NODE;
    const result=spawnSync(exe,[__filename,'--check-media-image'],{timeout:22000,windowsHide:true,encoding:'utf8',env});
    assert.equal(result.status,0,String(result.error || result.stderr || result.stdout));assert.match(result.stdout,/native-image-check-ok/);
  });
}
