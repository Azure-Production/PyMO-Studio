'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), p=require('node:path');
const {PreviewCache,serveAsset}=require('../studio/preview-media');
const Project=require('../studio/project'), pak=require('../studio/pak');
function fixture(t) {
  const dir=fs.mkdtempSync(p.join(__dirname,'preview-test-'));
  t.after(()=>{if (p.dirname(dir)===__dirname && p.basename(dir).startsWith('preview-test-')) fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  const pr=Project.create(dir,'测试预览','blank');
  const se=p.join(pr.root,'se'),video=p.join(pr.root,'video');
  fs.writeFileSync(p.join(se,'demo.wav'),'abcdefg');
  fs.writeFileSync(p.join(se,'more.wav'),'private');
  pak.pack(se,p.join(se,'se.pak'),'.wav');
  fs.writeFileSync(p.join(video,'test.wmv'),'abcdefg');
  Project.scan(pr);
  const source=f=>pr.sources.get(pr.assets.find(a=>a.folder===f).url);
  return {dir,packed:source('se'),loose:source('video')};
}
function request(item,range,method='GET') {
  return serveAsset(new Request('https://asset.invalid/',{method,headers:range?{range}:{}}),item);
}
test('seeks use resource-relative offsets and never leak adjacent PAK payloads',async t=>{
  const {packed,loose}=fixture(t);
  for (const file of [packed,loose]) {
    assert.equal(await request(file).text(),'abcdefg');
    const r=request(file,'bytes=2-4');assert.equal(r.status,206);
    assert.equal(r.headers.get('content-range'),'bytes 2-4/7');
    assert.equal(r.headers.get('content-length'),'3');assert.equal(await r.text(),'cde');
    assert.equal(await request(file,'bytes=4-').text(),'efg');
    assert.equal(await request(file,'bytes=5-999').text(),'fg');
    assert.equal(await request(file,'bytes=-2').text(),'fg');
    for(const range of ['bytes=7-','bytes=-0','bytes=4-1','bytes=0-1,4-6','bytes=-'])assert.equal(request(file,range).status,416);
    const head=request(file,null,'HEAD');assert.equal(head.headers.get('content-length'),'7');assert.equal(await head.text(),'');
  }
  fs.truncateSync(packed.path,5);assert.equal(request(packed,'bytes=2-').status,404);
  assert.equal(request(undefined).status,404);
});
test('preview fallback isolates temporary files, reuses cached media and releases them on project change',async t=>{
  const {dir,packed}=fixture(t);let conversions=0;
  const cache=new PreviewCache(dir,async({source,output})=>{
    conversions++;assert.equal(fs.readFileSync(source,'utf8'),'abcdefg');fs.writeFileSync(output,'test output');
  });
  const {url}=await cache.prepare('demo',packed);
  assert.equal((await cache.prepare('demo',packed)).url,url);assert.equal(conversions,1);
  assert.equal(await request(cache.lookup(url)).text(),'test output');
  await assert.rejects(cache.prepare('../bad',undefined),/刷新/);
  await cache.clear();assert.equal(cache.lookup(url),undefined);
  assert.deepEqual(fs.readdirSync(dir),['测试预览']);
});
test('aborted preview cannot publish stale output',async t=>{
  const {dir,loose}=fixture(t);
  const cache=new PreviewCache(dir,async()=>{throw Error('should have stopped')});
  const job=cache.prepare('movie',loose);cache.cancel('movie');await assert.rejects(job,{name:'AbortError'});
  await cache.clear();assert.deepEqual(fs.readdirSync(dir),['测试预览']);
});
