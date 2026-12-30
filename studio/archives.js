'use strict';

// Standard, unprotected archives only. Format references: KiriKiri Z
// base/XP3Archive.cpp and ONScripter SarReader.cpp / DirectReader.cpp.
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { Readable, compose } = require('node:stream');
const { promisify } = require('node:util');
const tick = promisify(setImmediate);
const inflate = promisify(zlib.inflate);
const iconv = require('iconv-lite');
const { extensions } = require('./media');

const MiB = 1024 * 1024;
const MAX_INDEX = 64 * MiB, MAX_ITEMS = 100000, MAX_FILE = 2048 * MiB, MAX_TOTAL = 16384 * MiB;
const MAX_BUFFER = 128 * MiB;
const XP3 = Buffer.from('5850330d0a200a1a8b6701','hex');
const media = [...extensions('bg'), ...extensions('bgm'), ...extensions('video')];
const supported = new Set(['ks','kag','scn','pbd','sinfo','stand','txt','utf','ons','nt','spb','nbz','tlg', ...media]);
const renpy = new Set(['rpy', ...media]);
const check = (ok, message='资源包目录损坏或不完整') => { if (!ok) throw new Error(message); };
function uint64(buf, at=0) {
  const n = Number(buf.readBigUInt64LE(at));
  check(Number.isSafeInteger(n), '资源包数据长度超出范围');
  return n;
}
function safeName(name) {
  const parts = name.replaceAll('\\', '/').split('/');
  check(name.length <= 1024 && parts.length <= 32 && parts.every(p =>
    p && p.length <= 255 && p.trim() === p && !/[. ]$|[<>:"|?*\x00-\x1f\x7f\uFFFD]|\.asar$/i.test(p) &&
    !/^(?:CON|PRN|NUL|AUX|CONIN\$|CONOUT\$|CLOCK\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i.test(p)), '资源路径无效或越界');
  return parts.join('/');
}

function reader(handle, length, signal) {
  function range(start, size) {
    check(start >= 0 && size >= 0 && size <= length - start, '资源数据范围越界');
  }
  async function read(start, size) {
    signal?.throwIfAborted();
    range(start, size);
    check(size <= MAX_BUFFER, '压缩数据块过大');
    const buf = Buffer.allocUnsafe(size);
    for (let at = 0; at < size;) {
      const {bytesRead} = await handle.read(buf, at, size-at, start+at);
      check(bytesRead, '资源包不完整或读取期间发生变化');
      at += bytesRead;
    }
    return buf;
  }
  async function* stream({offset, stored}) {
    for (let at = 0; at < stored; at += MiB) yield await read(offset+at, Math.min(MiB,stored-at));
  }
  return {read, range, stream, signal, length};
}

function* chunks(buf) {
  for (let at = 0; at < buf.length;) {
    check(buf.length - at >= 12, 'XP3 区块头不完整');
    const kind = buf.toString('latin1', at, at+4);
    const size = uint64(buf, at+4);
    at += 12;
    check(size <= buf.length - at, 'XP3 区块越界');
    yield [kind, buf.subarray(at,at+size)];
    at += size;
  }
}

function xp3File(data, src) {
  let info, segm, adlr;
  for (const [type, value] of chunks(data)) {
    if (type === 'info') info = value;
    if (type === 'segm') segm = value;
    if (type === 'adlr') adlr = value;
  }
  check(info?.length >= 22, 'XP3 缺少文件信息');
  const end = 22 + 2 * info.readUInt16LE(20);
  check(end <= info.length && end <= 2070, 'XP3 文件名长度无效');
  const name = info.toString('utf16le',22,end);
  if (info.readUInt32LE(0)) return {name, error:'已跳过受保护或非标准 XP3 条目'};
  check(segm && segm.length % 28 === 0 && segm.length <= 4096*28, 'XP3 文件分段无效');
  const size = uint64(info,4), stored = uint64(info,12), segments = [];
  let original = 0, compressed = 0;
  for (let i = 0; i < segm.length; i += 28) {
    const method = segm.readUInt32LE(i), offset = uint64(segm,i+4);
    const unpacked = uint64(segm,i+12), packed = uint64(segm,i+20);
    check(method === 0 || method === 1, 'XP3 不支持此分段压缩方式');
    check(offset >= 19 && (method || unpacked === packed), 'XP3 分段偏移或长度无效');
    src.range(offset, packed);
    original += unpacked;
    compressed += packed;
    check(original <= size && compressed <= stored, 'XP3 分段总长度越界');
    segments.push({offset, stored:packed, size:unpacked, method:method?'zlib':'raw'});
  }
  check(original === size && compressed === stored, 'XP3 分段总长度不一致');
  // Several XP3 writers emit a zero adlr placeholder for all entries. A zero
  // here means absent; zlib still verifies its own Adler trailer on inflate.
  return {name,size,segments,checksum:adlr?.readUInt32LE(0)||undefined};
}

async function readXp3(src) {
  check((await src.read(0,11)).equals(XP3), '不是标准 XP3 资源包');
  const seen = new Set(), files = [];
  let ptr = 11, remaining = MAX_INDEX, remainingStored = MAX_INDEX;
  for (;;) {
    const offset = uint64(await src.read(ptr,8));
    check(offset >= 19 && !seen.has(offset) && seen.size < 128, 'XP3 索引链循环或过长');
    seen.add(offset);
    const header = await src.read(offset,9);
    const flags = header[0], packed = uint64(header,1);
    check(!(flags & 0x7e), '不支持此 XP3 索引格式');
    const zipped = flags & 1;
    const size = zipped ? uint64(await src.read(offset+9,8)) : packed;
    check(size <= remaining && packed <= remainingStored, 'XP3 索引超过 64 MiB');
    remaining -= size;
    remainingStored -= packed;
    const dataStart = offset + (zipped ? 17 : 9);
    const data = await src.read(dataStart, packed);
    const index = zipped ? await inflate(data,{maxOutputLength:Math.max(1,size)}) : data;
    check(index.length === size, 'XP3 索引解压长度不一致');
    for (const [kind, chunk] of chunks(index)) {
      if (kind !== 'File') continue;
      check(files.length < MAX_ITEMS, '资源包条目超过 10 万');
      try { files.push(xp3File(chunk,src)); }
      catch (e) { files.push({name:'#'+(files.length+1),error:e.message}); }
      if (!(files.length % 1024)) { await tick(); src.signal?.throwIfAborted(); }
    }
    if (!(flags & 128)) break;
    ptr = dataStart + packed;
  }
  check(files.length, 'XP3 中没有标准文件索引');
  return files;
}

function decodeName(bytes, encoding) {
  if (['utf8','gbk','gb18030','shift_jis','big5'].includes(encoding)) return iconv.decode(bytes,encoding);
  if (require('node:buffer').isUtf8(bytes)) return bytes.toString('utf8');
  const jp = iconv.decode(bytes,'shift_jis'), cn = iconv.decode(bytes,'gb18030');
  if (!jp.includes('\ufffd') && (cn.includes('\ufffd') || /[\u3041-\u3096\u30a1-\u30fa]/u.test(jp))) return jp;
  return cn;
}

async function readOns(src, ext, encoding) {
  const ns2 = ext === '.ns2', nsa = ext === '.nsa';
  const head = await src.read(0, ns2 ? 4 : 6);
  const start = ns2 ? head.readUInt32LE(0) : head.readUInt32BE(2);
  const count = ns2 ? null : head.readUInt16BE(0);
  check(start >= head.length && start <= MAX_INDEX, 'ONS 资源包目录偏移无效或大于 64 MiB');
  const index = await src.read(head.length,start-head.length), files = [];
  let pos = 0, next = start;
  while (ns2 ? pos < index.length-1 : files.length < count) {
    check(files.length < MAX_ITEMS, '资源包条目超过 10 万');
    if (ns2) check(index[pos++] === 34, 'NS2 缺少文件名引号');
    const end = index.indexOf(ns2 ? 34 : 0,pos);
    check(end > pos && end-pos <= 4096 && end+1+(ns2?4:nsa?13:8) <= index.length, 'ONS 资源目录记录不完整');
    const name = decodeName(index.subarray(pos,end),encoding);
    pos = end+1;
    let type = nsa ? index[pos++] : 0;
    const offset = ns2 ? next : start + index.readUInt32BE(pos);
    const stored = ns2 ? index.readUInt32LE(pos) : index.readUInt32BE(pos+4);
    const original = nsa ? index.readUInt32BE(pos+8) : stored;
    pos += ns2 ? 4 : nsa ? 12 : 8;
    next = offset+stored;
    if (!type && /\.spb$/i.test(name)) type = 1;
    if (!type && /\.nbz$/i.test(name)) type = 4;
    const method = ({0:'raw',1:'spb',2:'lzss',4:'nbz'})[type];
    const size = type === 2 ? original : stored;
    let error;
    try { src.range(offset,stored); check(method,'不支持的 ONS 压缩方式：'+type); }
    catch (e) { error = e.message; }
    files.push({name, size, error, segments:[{method,offset,stored,size,ons:true}]});
    if (!(files.length % 1024)) { await tick(); src.signal?.throwIfAborted(); }
  }
  check(files.length, 'ONS 资源包没有有效文件');
  return files;
}

// ONS image and dictionary encodings both use most-significant-bit first.
function bits(buf) {
  let pos = 0;
  return n => {
    check(pos+n <= buf.length*8, 'ONS 压缩流被截断');
    const word = buf[pos>>3]*256 + (buf[(pos>>3)+1] || 0);
    const result = (word >> (16-(pos&7)-n)) & ((1<<n)-1);
    pos += n;
    return result;
  };
}
async function lzss(buf, size, signal, fill=0) {
  const read = bits(buf), window = Buffer.alloc(256,fill), output = Buffer.allocUnsafe(size);
  let write = 239, at = 0, next = MiB;
  function put(byte) { output[at++] = window[write++ & 255] = byte; }
  while (at < size) {
    if (read(1)) put(read(8));
    else {
      const from = read(8), count = 2+read(4);
      check(count <= size-at, 'LZSS 解压长度越界');
      for (let i = 0; i < count; i++) put(window[(from+i)&255]);
    }
    if (at >= next) { await tick(); signal?.throwIfAborted(); next += MiB; }
  }
  return output;
}
async function spb(buf, size, signal) {
  const w = buf.readUInt16BE(), h = buf.readUInt16BE(2), stride = (w*3+3)&~3;
  const read = bits(buf.subarray(4));
  const bmp = Buffer.alloc(size);
  bmp.write('BM');
  for (const [at,value] of [[2,size],[10,54],[14,40],[18,w],[22,h],[34,size-54]]) bmp.writeUInt32LE(value,at);
  bmp.writeUInt16LE(1,26);
  bmp.writeUInt16LE(24,28);
  // Each B/G/R plane is stored in alternating scanline directions. The last
  // group can contain padding pixels; consume all four before the next plane.
  for (let plane = 0; plane < 3; plane++) {
    let color = read(8), left = 0, n = 0;
    for (let y = 0; y < h; y++) {
      if (!(y % 128)) { await tick(); signal?.throwIfAborted(); }
      let dest = 54+(h-1-y)*stride + plane + (y%2 ? 3*(w-1) : 0);
      for (let x = 0; x < w; x++) {
        if (x || y) {
          if (!left) {
            const mode = read(3);
            n = mode === 7 ? read(1)+1 : mode ? mode+2 : 0;
            left = 4;
          }
          const code = n ? read(n) : 0;
          color = n === 8 ? code : color + (code & 1 ? (code+1)/2 : -code/2);
          left--;
        }
        bmp[dest] = color;
        dest += y%2 ? -3 : 3;
      }
    }
    while (left-- && n) read(n);
  }
  return bmp;
}

// Some PONScripter packs wrap an NBZ payload in LZSS or mark it as raw,
// retaining the original .bmp/.wav suffix. Check both length and bzip header.
function isNbz(bytes) {
  return bytes.length >= 8 && bytes.toString('latin1',4,7)==='BZh' && bytes[7]>=49 && bytes[7]<=57;
}
function decodeNbz(bytes, limit) {
  check(isNbz(bytes),'NBZ 数据头不完整');
  const size=bytes.readUInt32BE(0);
  check(size>0 && size<=MAX_BUFFER && size<=limit,'NBZ 解压长度无效、超过 128 MiB 或超出解包总量限制');
  const bz=require('seek-bzip'), input=new bz.Stream(), output=Buffer.allocUnsafe(size);
  let pos=4, written=0;
  // Throw at EOF instead of treating a truncated stream as zero padding.
  // The decoder checks the CRC of every block and the complete stream.
  input.readByte=()=>{
    if (pos>=bytes.length) throw Error('输入被截断');
    return bytes[pos++];
  };
  try {
    bz.decode(input,{writeByte(value){
      if (written>=size) throw Error('解压数据超过声明长度');
      output[written++]=value;
    }});
  } catch(e) { throw Error('NBZ 解压或校验失败：'+e.message); }
  check(written===size,'NBZ 解压长度与声明不符');
  return output;
}
async function prepareOns(src,item,limit) {
  const part=item.segments[0];
  if (part.method==='spb') return;
  const explicit=part.method==='nbz' || /\.nbz$/i.test(item.name);
  if (!explicit && !/\.(?:bmp|wav)$/i.test(item.name)) return;
  const nested=part.method==='lzss';
  if (!nested && !explicit && (part.stored<8 || !isNbz(await src.read(part.offset,8)))) return;
  check(part.stored<=MAX_BUFFER && part.size<=MAX_BUFFER,'ONS 压缩素材超过 128 MiB');
  const packed=await src.read(part.offset,part.stored);
  const payload=nested ? await lzss(packed,part.size,src.signal) : packed;
  let decoded=payload;
  if (explicit || isNbz(payload)) {
    try { decoded=decodeNbz(payload,limit); }
    catch(e) {
      if (!nested) throw e;
      // Some writers prefill the LZSS dictionary with spaces instead of NULs.
      // Accept the alternate interpretation only if the inner CRC validates.
      const alternate=await lzss(packed,part.size,src.signal,32);
      if (alternate.equals(payload)) throw e;
      decoded=decodeNbz(alternate,limit);
    }
    if (/\.nbz$/i.test(item.name)) {
      const magic=decoded.toString('latin1',0,4);
      const suffix=magic.startsWith('BM') ? '.bmp' : magic==='OggS' ? '.ogg' : '.wav';
      item.name=item.name.replace(/\.nbz$/i,suffix);
    }
  }
  item.size=part.size=decoded.length;
  part.decoded=decoded;
}

async function prepare(src, item, limit) {
  const part = item.segments[0];
  if (part?.method === 'spb') {
    check(part.stored >= 4,'SPB 文件不完整');
    const header = await src.read(part.offset,4);
    const w = header.readUInt16BE(), h = header.readUInt16BE(2);
    check(w && h,'SPB 分辨率无效');
    item.size = part.size = 54 + ((w*3+3)&~3)*h;
    item.name = item.name.replace(/\.[^./]+$/,'.bmp');
  }
  if (part?.ons) await prepareOns(src,item,limit);
  if (part?.method === 'spb' || part?.method === 'lzss') {
    check(item.size <= MAX_BUFFER && part.stored <= MAX_BUFFER, 'ONS 压缩素材超过 128 MiB');
  }
  check(item.size > 0 && item.size <= MAX_FILE, '单个文件为空或超过 2 GiB');
}

async function* unpack(src, part) {
  const {method,offset,stored,size} = part;
  if (part.decoded) yield part.decoded;
  else if (method === 'raw') {
    if (part.prefix?.length) yield part.prefix;
    yield* src.stream(part);
  }
  else if (method === 'zlib' || method === 'deflate') {
    // Most voices have only a few dozen KiB. Avoid setting up two streams and
    // hundreds of tiny writes per sprite/voice. Large movies still stream.
    if (method === 'zlib' && size <= 4*MiB && stored <= 4*MiB) {
      yield await inflate(await src.read(offset,stored),{maxOutputLength:Math.max(1,size)});
      return;
    }
    const decoder = method === 'deflate' ? zlib.createInflateRaw({chunkSize:256*1024}) : zlib.createInflate();
    const stream = compose(Readable.from(src.stream(part),{objectMode:false}),decoder);
    try { yield* stream; } finally { stream.destroy(); }
  } else {
    const packed = await src.read(offset,stored);
    yield await (method === 'spb' ? spb : lzss)(packed,size,src.signal);
  }
}

// XP3's optional adlr field covers the whole file, across segment boundaries.
function adler(sum, data) {
  let a = sum & 65535, b = sum >>> 16;
  for (let i = 0; i < data.length;) {
    const end = Math.min(i+5552,data.length);
    while (i < end) { a += data[i++]; b += a; }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

async function writeItem(src, item, dest, journal, index) {
  let dir = dest;
  const parts = item.name.split('/'), leaf = parts.pop();
  for (const part of parts) {
    dir = path.join(dir,part);
    try { await fs.mkdir(dir); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const info = await fs.lstat(dir);
      check(info.isDirectory() && !info.isSymbolicLink(),'资源子目录不能是链接或普通文件');
    }
  }
  const target = path.join(dir,leaf);
  if (journal) {
    const old=await fs.lstat(target).catch(e=>{if(e.code!=='ENOENT') throw e;});
    if (old) {
      if (journal.reusable(index,item,old)) return true;
      // Only this private revision's unpack directory may have leftovers.
      // A crash can leave even a full-size file before checksum validation.
      check(old.isFile() && old.nlink===1,'解包断点不是独立的普通文件');
      await fs.unlink(target);
    }
  }
  const handle = await fs.open(target,'wx');
  let sum = 1, crc = 0;
  try {
    try {
      for (const part of item.segments) {
        let written = 0;
        for await (const block of unpack(src,part)) {
          src.signal?.throwIfAborted();
          written += block.length;
          check(written <= part.size,'实际解压数据超过声明长度');
          if (item.checksum != null) sum = adler(sum,block);
          if (item.crc != null) crc = zlib.crc32(block,crc);
          await handle.writeFile(block);
        }
        check(written === part.size,'解压数据长度与索引不符');
      }
      check(item.checksum == null || sum === item.checksum,'XP3 校验不一致，文件损坏或含非标准数据');
      check(item.crc == null || crc === item.crc,'ZIP CRC32 校验失败：'+item.name);
    } finally { await handle.close(); }
  } catch (e) {
    await fs.unlink(target).catch(()=>{});
    throw e;
  }
  if (journal) journal.record(index,item,await fs.lstat(target));
  return false;
}

async function extractArchive({file,dest,signal,onProgress,encoding='auto',accept,onIndex,journal}) {
  signal?.throwIfAborted();
  const ext = path.extname(file).toLowerCase();
  check(['.xp3','.nsa','.sar','.ns2','.rpa','.zip'].includes(ext),'不支持该资源包类型');
  const dir = await fs.lstat(dest), source = await fs.lstat(file);
  check(source.isFile() && !source.isSymbolicLink(),'请选择普通资源包文件');
  check(dir.isDirectory() && !dir.isSymbolicLink(),'请使用独立临时目录解包');
  const input = await fs.open(file,'r');
  try {
    const src = reader(input,(await input.stat()).size,signal);
    const files = ext === '.zip' ? await require('./ons-zip').readZip(src,{
      maxIndex:MAX_INDEX, media:new Set(media),
      safeName, decode:bytes=>decodeName(bytes,encoding),
    }) : ext === '.rpa' ? await require('./rpa').readRpa(src,MAX_INDEX,MAX_ITEMS)
      : ext === '.xp3' ? await readXp3(src) : await readOns(src,ext,encoding);
    const allowed = ext === '.rpa' ? renpy : supported;
    if (onIndex) {
      const counts=Object.create(null);
      for(const item of files) {
        const suffix=path.extname(item.name).toLowerCase() || '无后缀';
        counts[suffix]=(counts[suffix]||0)+1;
      }
      onIndex({counts,entries:files.length});
    }
    const added = [], issues = [], names = new Set();
    let total = 0, omitted = 0, ignored = 0, reused = 0;
    const cursor=Math.min(journal?.cursor||0,files.length);
    if (cursor) onProgress?.(cursor,files.length,'正在核对断点…');
    for (const [i,item] of files.entries()) {
      if (!(i%512)) await tick();
      signal?.throwIfAborted();
      let complete=false;
      try {
        if (item.error) throw new Error(item.error);
        item.name = safeName(item.name);
        const suffix = path.extname(item.name).slice(1).toLowerCase();
        if (ext !== '.zip' && !allowed.has(suffix)) { ignored++; continue; }
        if (suffix === 'rpy') check(item.size <= 32*MiB,'单个 Ren’Py 剧本超过 32 MiB');
        if (['scn','sinfo','stand','pbd'].includes(suffix)) {
          if (ext!=='.xp3') { ignored++; continue; }
          check(item.size <= (suffix==='scn'?32:4)*MiB,'场景或图层描述文件过大');
        }
        await prepare(src,item,MAX_TOTAL-total);
        if (accept && !accept(item.name)) { ignored++; continue; }
        const key = item.name.toUpperCase();
        check(!names.has(key),'存在同名文件，未覆盖');
        check(total+item.size <= MAX_TOTAL,'解包总量超过 16 GiB');
        total += item.size;
        if (await writeItem(src,item,dest,journal,i)) reused++;
        complete=true;
        names.add(key);
        added.push(item.name);
      } catch (e) {
        signal?.throwIfAborted();
        if (e.code === 'ENOSPC') throw Object.assign(new Error('解包时磁盘空间不足，已保留断点。'),{code:e.code});
        if (e.checkpoint || ext === '.zip') throw e;
        if (issues.length < 500) issues.push(item.name.slice(0,200)+'：'+e.message);
        else omitted++;
      } finally {
        if (item.segments?.[0]?.decoded) delete item.segments[0].decoded;
        if (!complete && !signal?.aborted) journal?.record(i);
        if (i>=cursor) onProgress?.(i+1,files.length,item.name);
      }
    }
    signal?.throwIfAborted();
    if (omitted) issues.push('另有 '+omitted+' 个解包问题未逐项显示');
    if (ignored) issues.push('已略过 '+ignored+' 个非脚本或非媒体文件');
    return journal ? {added,issues,reused} : {added,issues};
  } finally { await input.close(); }
}

module.exports = {extractArchive};
