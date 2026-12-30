'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const media = require('./media');
const { plain } = require('./project');
const { openEntry } = require('./pak');

const mime = {
  '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.jpe':'image/jpeg',
  '.gif':'image/gif', '.avif':'image/avif', '.webp':'image/webp', '.bmp':'image/bmp',
  '.mp3':'audio/mpeg', '.opus':'audio/ogg', '.ogg':'audio/ogg', '.oga':'audio/ogg',
  '.wav':'audio/wav', '.flac':'audio/flac', '.aac':'audio/aac', '.m4a':'audio/mp4',
  '.mp4':'video/mp4', '.m4v':'video/mp4', '.webm':'video/webm', '.mov':'video/quicktime',
  '.ogv':'video/ogg', '.mpeg':'video/mpeg', '.mpg':'video/mpeg', '.mkv':'video/x-matroska'
};
const images = new Set(media.extensions('system'));
const videos = new Set(media.extensions('video'));
const audio = new Set(media.extensions('voice'));

// Ranges are relative to an individual resource, never to the enclosing PAK.
function rangeFor(value, size) {
  if (value == null) return {start:0,end:size-1};
  const parts = /^bytes=([0-9]*)-([0-9]*)$/i.exec(value.trim());
  if (!parts || !size || (!parts[1] && !parts[2])) return null;
  const first = Number(parts[1]), last = Number(parts[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  const start = parts[1] ? first : Math.max(0,size-last);
  const end = parts[1] && parts[2] ? Math.min(last,size-1) : size-1;
  return start <= end ? {start,end} : null;
}
function slice(item, start, end) {
  const base = item.entry?.offset || 0;
  const fd = item.entry ? openEntry(item.path,item.entry) : fs.openSync(item.path,'r');
  try {
    return fs.createReadStream(item.path,{fd,start:base+start,end:base+end,autoClose:true,highWaterMark:128*1024});
  } catch (err) { fs.closeSync(fd); throw err; }
}
function serveAsset(req,item) {
  if (!item) return new Response(null,{status:404});
  if (req.method!=='GET' && req.method!=='HEAD') return new Response(null,{status:405});
  try {
    const info = plain(item.path), size = item.entry?.size ?? info.size;
    const range = req.headers.get('range');
    const part = rangeFor(range,size);
    if (!part) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
    const {start,end} = part;
    const headers = {
      'Accept-Ranges':'bytes', 'Content-Type':mime[item.ext.toLowerCase()]||'application/octet-stream',
      'Content-Length':String(end-start+1), 'Cache-Control':'private, no-cache'
    };
    // CSS luminance masks on the local file: renderer use CORS image requests.
    const origin = req.headers.get('origin');
    if (headers['Content-Type'].startsWith('image/') && ['null','file://'].includes(origin))
      headers['Access-Control-Allow-Origin'] = origin;
    if (range) headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
    // Limit queued chunks when a video is paused or seeks into a large file.
    const body = req.method==='HEAD'||!size ? null : Readable.toWeb(slice(item,start,end),{strategy:{highWaterMark:1}});
    return new Response(body,{status:range?206:200,headers});
  } catch { return new Response(null,{status:404}); }
}

// Only the main process maps opaque project URLs to files. A transformed preview
// never becomes part of the project or its export. Each job owns one scratch dir.
class PreviewCache {
  constructor(base=os.tmpdir(), convert=media.transcodePreview) {
    this.base=path.resolve(base); this.convert=convert;
    this.jobs=new Map(); this.entries=new Map(); this.urls=new Map(); this.disposals=new Set();
  }
  lookup(url) { return this.urls.get(url); }
  cancel(url) {
    const job=this.jobs.get(url);
    if (job) { this.jobs.delete(url); job.controller.abort(); }
  }
  discard(dir) {
    if (path.dirname(dir)!==this.base || !/^pymo-preview-[a-z0-9]{6}$/i.test(path.basename(dir))) return;
    const deletion=fs.promises.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:160}).catch(()=>{});
    this.disposals.add(deletion); deletion.finally(()=>this.disposals.delete(deletion));
    return deletion;
  }
  forget(key) {
    const old=this.entries.get(key);
    if (!old) return;
    this.entries.delete(key); this.urls.delete(old.url); this.discard(old.dir);
  }
  async clear() {
    const active=[...this.jobs.values()];
    for (const key of this.jobs.keys()) this.cancel(key);
    for (const key of this.entries.keys()) this.forget(key);
    await Promise.allSettled([...active.map(job=>job.done),...this.disposals]);
  }
  async prepare(key,item) {
    if (!item) throw Error('素材已变更，请刷新工程资源。');
    const info=plain(item.path), size=item.entry?.size ?? info.size;
    if (!size) throw Error('文件为空。');
    const ext=item.ext.toLowerCase().slice(1);
    const target=images.has(ext)?'.png':videos.has(ext)?'.webm':audio.has(ext)?'.wav':null;
    if (!target) throw Error('此格式暂不支持兼容预览，请先将素材转换为通用格式。');
    if (target==='.png' && size>128*1024*1024) throw Error('图片超过 128 MB，无法生成预览。');
    const existing=this.entries.get(key);
    if (existing && existing.mtime===info.mtimeMs && existing.originalSize===size && fs.existsSync(existing.path)) {
      this.entries.delete(key); this.entries.set(key,existing); return {url:existing.url};
    }
    this.forget(key);
    if (this.jobs.has(key)) return this.jobs.get(key).done;
    const controller=new AbortController(), {signal}=controller;
    const job={controller}; this.jobs.set(key,job);
    job.done=(async()=>{
      let dir;
      try {
        dir=await fs.promises.mkdtemp(path.join(this.base,'pymo-preview-'));
        signal.throwIfAborted();
        let source=item.path;
        if (item.entry) {
          source=path.join(dir,'packed.'+ext);
          await pipeline(slice(item,0,size-1),fs.createWriteStream(source,{flags:'wx'}),{signal});
        }
        const output=path.join(dir,'preview'+target);
        await this.convert({source,output,signal});
        if (item.entry) await fs.promises.unlink(source);
        signal.throwIfAborted();
        const outputSize=plain(output).size;
        if (!outputSize) throw Error('无法生成预览，请检查素材内容。');
        const url='pymo://preview/'+randomUUID();
        const entry={dir,path:output,ext:target,size:outputSize,mtime:info.mtimeMs,originalSize:size,url};
        this.entries.set(key,entry); this.urls.set(url,entry);
        let total=0;
        for (const it of this.entries.values()) total+=it.size;
        while (this.entries.size>1 && (this.entries.size>6 || total>512*1024*1024)) {
          const [oldKey,old]=this.entries.entries().next().value;
          total-=old.size; this.forget(oldKey);
        }
        return {url};
      } catch (err) {
        if (dir) await this.discard(dir);
        throw err;
      } finally { if (this.jobs.get(key)===job) this.jobs.delete(key); }
    })();
    return job.done;
  }
}
module.exports={serveAsset,PreviewCache};
