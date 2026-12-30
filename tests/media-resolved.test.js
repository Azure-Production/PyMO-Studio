'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),p=require('node:path'),{spawnSync}=require('node:child_process');
const sharp=require('sharp');
const {extensions,importResolved}=require('../studio/media');

function fixture(t) {
  const base=fs.mkdtempSync(p.join(__dirname,'media-batch-'));
  t.after(()=>{if(p.dirname(base)===__dirname&&p.basename(base).startsWith('media-batch-')) fs.rmSync(base,{recursive:true,force:true});});
  const root=p.join(base,'成品 100%');fs.mkdirSync(root);
  function source(file,...args) {
    const out=p.join(base,file);
    const r=spawnSync('ffmpeg',['-v','error','-nostdin','-n',...args,out],{windowsHide:true,timeout:20000});
    assert.equal(r.status,0,r.stderr?.toString());return out;
  }
  return {base,source,root};
}
const hasFfmpeg=spawnSync('ffmpeg',['-version'],{windowsHide:true,timeout:10000}).status===0;

test('auto import decodes legacy pictures, generates solid backgrounds and converts video + audio',{skip:!hasFfmpeg},async t=>{
  const {base,root,source}=fixture(t);
  const items=['bmp','webp','gif','tga','tiff'].map(ext=>{
    assert.ok(extensions('bg').includes(ext));
    return {folder:'bg',name:ext,path:source('图片 80%.'+ext,'-f','lavfi','-i','color=c=green:s=16x10','-frames:v','1')};
  });
  const video=source('片头.avi','-f','lavfi','-i','color=c=red:s=32x24:d=0.2','-f','lavfi','-i','anullsrc=d=0.2','-c:v','mpeg4','-c:a','pcm_s16le');
  const audio=source('旁白.m4a','-f','lavfi','-i','anullsrc=d=0.25','-c:a','aac');
  const bad=p.join(base,'错误.bmp');fs.writeFileSync(bad,'error');
  items.push({folder:'bg',name:'color',color:'#ff8800'}, {folder:'video',name:'op',path:video}, {folder:'voice',name:'line',path:audio},
    {folder:'bg',name:'broken',path:bad},{folder:'video',name:'OP',path:video});
  const calls=[];
  const result=await importResolved({items,root,config:{imagesize:'15,17'},onProgress:(...args)=>calls.push(args)});
  assert.deepEqual(calls,items.map((item,i)=>[i+1,items.length,item]));
  assert.equal(result.issues.length,2,result.issues.join());
  assert.equal(result.added.length,items.length-2);
  for(const file of fs.readdirSync(p.join(root,'bg'))) {
    const {width,height,format}=await sharp(p.join(root,'bg',file)).metadata();
    assert.deepEqual([width,height,format],[15,17,'png']);
  }
  const rgb=await sharp(p.join(root,'bg','color.png')).removeAlpha().raw().toBuffer();
  assert.deepEqual([...rgb.subarray(0,3)],[255,136,0]);
  const mp4=fs.readFileSync(p.join(root,'video','op.mp4'));
  assert.ok(mp4.includes('ftyp') && mp4.includes('avc1') && mp4.includes('mp4a'));
  assert.ok(fs.readFileSync(p.join(root,'voice','line.ogg')).includes('vorbis'));
});

test('ONS import uses the first frame, color keys and inverted alpha masks',{skip:!hasFfmpeg},async t=>{
  const {root,base}=fixture(t);
  const path=p.join(base,'立绘.png');
  await sharp(Buffer.from([255,0,0,0,255,0,0,0,0,255,255,255]),{raw:{width:4,height:1,channels:3}}).png().toFile(path);
  const items=['l','r','a','#00ff00','c'].map((transparency,i)=>({folder:'chara',name:'s'+i,path,transparency,cells:i===0?2:1}));
  const {added,issues}=await importResolved({root,items});
  assert.deepEqual(issues,[]);
  const expected=[[0,255],[255,255,255,0],[255,0],[255,0,255,255],[255,255,255,255]];
  for(const [i,file] of added.entries()) {
    const rgba=await sharp(p.join(root,file)).ensureAlpha().raw().toBuffer();
    assert.deepEqual([...rgba.filter((_,at)=>at%4===3)],expected[i]);
  }
});

test('KiriKiri TLG5 compressed/raw channels and wrapped TLG6 decode to exact pixel values',{skip:!hasFfmpeg},async t=>{
  const {root,base}=fixture(t);
  const u32=n=>{const buf=Buffer.alloc(4);buf.writeUInt32LE(n);return buf;};
  const channel=(a,raw=1)=>Buffer.concat([Buffer.from([raw]),u32(a.length),Buffer.from(a)]);
  const v5=Buffer.concat([Buffer.from('TLG5.0\0raw\x1a\x04'),u32(2),u32(2),u32(2),u32(35),
    channel([1,0,16],0),channel([10,0,0,0]),channel([5,0,0,0]),channel([255,1,0,0])]);
  // Four zero-residual pixels (0, gamma 4) for B+R, four +1 (1, gamma 4, 01010101) for G.
  // Filter 1 adds G into B and R; odd rows run right-to-left.
  const v6=Buffer.concat([Buffer.from('TLG6.0\0raw\x1a\x03\0\0\0'),u32(2),u32(2),u32(14),
    u32(2),Buffer.from([0,2]),u32(6),Buffer.from([8]),u32(14),Buffer.from([137,42]),u32(6),Buffer.from([8])]);
  const wrapped=Buffer.concat([Buffer.from('TLG0.0\0sds\x1a'),u32(v6.length),v6]);
  const items=[v5,wrapped,v5.subarray(0,29),wrapped.subarray(0,19)].map((data,i)=>{
    const path=p.join(base,i+'.tlg');fs.writeFileSync(path,data);return {name:'test'+i,path,folder:'chara'};
  });
  const {added,issues}=await importResolved({root,items});
  assert.deepEqual(added,['chara/test0.png','chara/test1.png'],issues.join());
  assert.equal(issues.length,2);
  const pixels=async i=>[...await sharp(p.join(root,added[i])).ensureAlpha().raw().toBuffer()];
  assert.deepEqual(await pixels(0),[15,10,10,255,15,10,10,0,15,10,10,255,15,10,10,0]);
  assert.deepEqual(await pixels(1),[1,1,1,255,2,2,2,255,2,2,2,255,3,3,3,255]);
});

test('auto import preserves original Vorbis, converts Opus in OGG and reports malformed input',{skip:!hasFfmpeg},async t=>{
  const {root,base,source}=fixture(t);
  const data=['libvorbis','libopus'].map(codec=>source(codec+'.ogg','-f','lavfi','-i','anullsrc=d=0.25','-c:a',codec));
  const bad=p.join(base,'bad.ogg');fs.writeFileSync(bad,'not an OGG file');
  const items=[...data,bad].map((path,i)=>({path,name:'a'+i,folder:'voice'}));
  const {added,issues}=await importResolved({root,items});
  assert.deepEqual(added,['voice/a0.ogg','voice/a1.ogg'],issues.join());assert.equal(issues.length,1);
  assert.deepEqual(fs.readFileSync(p.join(root,added[0])),fs.readFileSync(data[0]));
  assert.ok(fs.readFileSync(p.join(root,added[1])).includes('vorbis'));
});

test('auto import obeys cancellation between items and skips remaining conversions',async t=>{
  const {root,base}=fixture(t),ac=new AbortController();
  const path=p.join(base,'effect.wav');
  const data=Buffer.alloc(48);data.write('RIFF');data.writeUInt32LE(40,4);data.write('WAVEfmt ',8);
  data.writeUInt16LE(1,20);data.writeUInt16LE(16,34);fs.writeFileSync(path,data);
  const items=['one','two'].map(name=>({name,path,folder:'se'}));
  await assert.rejects(importResolved({root,items,signal:ac.signal,onProgress:()=>ac.abort()}),{name:'AbortError'});
  assert.ok(fs.existsSync(p.join(root,'se','one.wav')));
  assert.ok(!fs.existsSync(p.join(root,'se','two.wav')));
});
