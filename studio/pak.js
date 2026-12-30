'use strict';

// PyMO 1.2: uint32 count, then 40 bytes per entry and uncompressed data.
// Classic PyMO stores GBK stems; CPyMO tools can store UTF-8. The index has
// no encoding marker. Prefer one encoding for the archive, never a lossy decode.
const fs = require('node:fs');
const {isUtf8} = require('node:buffer');
const path = require('node:path');
const iconv = require('iconv-lite');

const NAME_BYTES = 32;
const RECORD_BYTES = 40;
const MAX_U32 = 0xffffffff;
const MAX_ENTRIES = 1000000;
const knownPositions = new WeakMap();

function readExact(fd, buffer, position) {
  for (let n = 0; n < buffer.length;) {
    const bytes = fs.readSync(fd, buffer, n, buffer.length - n, position + n);
    if (bytes === 0) throw new Error('PAK 文件过短或读取时发生了变化');
    n += bytes;
  }
  return buffer;
}

function writeAll(fd, buffer) {
  for (let n = 0; n < buffer.length;) {
    const bytes = fs.writeSync(fd, buffer, n, buffer.length - n);
    if (bytes === 0) throw new Error('无法继续写入 PAK 文件');
    n += bytes;
  }
}

function checkName(name) {
  // Names will be used as Windows file stems when extracted.
  if (!name || name !== name.trim() || /[\x00-\x1f<>:"/\\|?*\uFFFD]|\.$/.test(name)
      || /^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i.test(name)) {
    throw new Error('PAK 中的资源名无效：' + JSON.stringify(name));
  }
}

function checkUnique(seen, name) {
  const key = name.toUpperCase();
  if (seen.has(key)) throw new Error('PAK 中的资源重名：' + name);
  seen.add(key);
}

function header(fd) {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.size < 4) throw new Error('无效的 PAK 文件头');
  const count = readExact(fd, Buffer.alloc(4), 0).readUInt32LE(0);
  const dataStart = 4 + RECORD_BYTES * count;
  if (dataStart > stat.size || count > MAX_ENTRIES) throw new Error('PAK 目录长度或条目数无效');
  return {count, dataStart, length: stat.size};
}

function checkRange({offset, size}, info) {
  if (!Number.isInteger(offset) || !Number.isInteger(size) || offset < info.dataStart
      || offset > MAX_U32 || size < 0 || size > MAX_U32 || offset + size > info.length) {
    throw new Error('PAK 数据范围越界');
  }
}

function nameBytes(record) {
  const bytes = record.subarray(0, NAME_BYTES);
  const end = bytes.indexOf(0);
  return end === -1 ? bytes : bytes.subarray(0, end);
}

function decodeRecord(record, info, codec) {
  const name = iconv.decode(nameBytes(record), codec);
  checkName(name);
  const entry = {name, offset: record.readUInt32LE(32), size: record.readUInt32LE(36)};
  checkRange(entry, info);
  return entry;
}

function listPak(pakPath, codec = 'auto') {
  if (!['auto', 'gbk', 'utf8'].includes(codec)) throw new Error('未知的 PAK 文件名编码');
  const fd = fs.openSync(pakPath, 'r');
  try {
    const info = header(fd);
    const entries = [];
    const names = new Set();
    // A single short GBK stem such as 图 can also be valid two-byte UTF-8.
    // Retain classic interpretation unless the whole table is UTF-8 and at
    // least one name contains a longer sequence or cannot be decoded as GBK.
    const block = Buffer.allocUnsafe(Math.min(info.count, 1024) * RECORD_BYTES);
    if (codec === 'auto') {
      codec = 'gbk';
      detect: for (let i = 0; i < info.count; i += 1024) {
        const count = Math.min(info.count - i, 1024);
        readExact(fd, block.subarray(0, count * RECORD_BYTES), 4 + i * RECORD_BYTES);
        for (let j = 0; j < count; j++) {
          const b = nameBytes(block.subarray(j * RECORD_BYTES));
          if (!isUtf8(b) || b.length === NAME_BYTES) { codec = 'gbk'; break detect; }
          if (b.some(x => x >= 0xe0) || (b.some(x => x >= 0x80) && iconv.decode(b, 'gbk').includes('\uFFFD')))
            codec = 'utf8';
        }
      }
    }
    for (let i = 0; i < info.count; i += 1024) {
      const count = Math.min(info.count - i, 1024);
      readExact(fd, block.subarray(0, count * RECORD_BYTES), 4 + i * RECORD_BYTES);
      for (let j = 0; j < count; j++) {
        const entry = decodeRecord(block.subarray(j * RECORD_BYTES, (j + 1) * RECORD_BYTES), info, codec);
        checkUnique(names, entry.name);
        knownPositions.set(entry, {position: i + j, codec});
        entries.push(entry);
      }
    }
    let next = info.dataStart;
    for (const e of entries.filter(e => e.size).sort((a, b) => a.offset - b.offset)) {
      if (e.offset < next) throw new Error('PAK 资源数据区重叠：' + e.name);
      next = e.offset + e.size;
    }
    return entries;
  } finally { fs.closeSync(fd); }
}

function openEntry(pakPath, entry) {
  const fd = fs.openSync(pakPath, 'r');
  try {
    const info = header(fd);
    if (!entry || typeof entry.name !== 'string') throw new Error('PAK 资源条目无效');
    checkRange(entry, info);
    // Recheck the selected record before allocation: the archive may have changed
    // since listing. Entries copied through IPC no longer have a cached position.
    const known = knownPositions.get(entry), pos = known?.position;
    const rec = Buffer.allocUnsafe(RECORD_BYTES);
    for (let i = pos ?? 0; i < info.count; i++) {
      readExact(fd, rec, 4 + i * RECORD_BYTES);
      if (rec.readUInt32LE(32) === entry.offset && rec.readUInt32LE(36) === entry.size) {
        const b = nameBytes(rec);
        const codec = known?.codec ?? (isUtf8(b) && b.toString('utf8') === entry.name ? 'utf8' : 'gbk');
        if (decodeRecord(rec, info, codec).name !== entry.name) continue;
        return fd;
      }
      if (pos !== undefined) break;
    }
    throw new Error('未找到对应的 PAK 条目，请重新载入资源包');
  } catch (err) { fs.closeSync(fd); throw err; }
}

function readEntry(pakPath, entry) {
  const fd = openEntry(pakPath, entry);
  try { return readExact(fd, Buffer.allocUnsafe(entry.size), entry.offset); }
  finally { fs.closeSync(fd); }
}

function extensionFor(folder, name, config) {
  if (folder === 'chara' && /_mask$/i.test(name) && config.charamaskformat) return config.charamaskformat;
  return config[folder + 'format'] || '.mp4';
}

function pack(folderPath, targetPakPath, extension, maskExtension = extension) {
  if (typeof extension !== 'string' || !/^\.[a-z0-9]+$/i.test(extension)) {
    throw new Error('请指定带点的资源后缀，如 .png');
  }
  if (typeof maskExtension !== 'string' || !/^\.[a-z0-9]+$/i.test(maskExtension)) throw new Error('请指定带点的遮罩后缀');
  const files = fs.readdirSync(folderPath, {withFileTypes: true})
    .filter(item => {
      if (!item.isFile()) return false;
      const {name, ext} = path.parse(item.name);
      return ext.toLowerCase() === (/_mask$/i.test(name) ? maskExtension : extension).toLowerCase();
    })
    .map(item => item.name).sort();
  if (!files.length) throw new Error('文件夹中没有 ' + extension + ' 资源');
  if (files.length > MAX_ENTRIES) throw new Error('PAK 条目数超过限制');
  const index = Buffer.alloc(4 + files.length * RECORD_BYTES);
  index.writeUInt32LE(files.length);
  const names = new Set();
  let offset = index.length;
  const sources = files.map((filename, i) => {
    const name = path.parse(filename).name.toUpperCase();
    checkName(name);
    checkUnique(names, name);
    const bytes = iconv.encode(name, 'gbk');
    if (iconv.decode(bytes, 'gbk') !== name) throw new Error('资源名无法使用 GBK 编码：' + filename);
    if (bytes.length > NAME_BYTES) throw new Error('资源名超过 32 个 GBK 字节：' + filename);
    const file = path.join(folderPath, filename);
    const size = fs.statSync(file).size;
    if (offset + size > MAX_U32) throw new Error('资源包超过 PyMO 的 4 GiB 限制');
    const pos = 4 + i * RECORD_BYTES;
    bytes.copy(index, pos);
    index.writeUInt32LE(offset, pos + 32);
    index.writeUInt32LE(size, pos + 36);
    offset += size;
    return {file, size};
  });

  // Open exclusively before the cleanup scope. Never remove an existing target.
  const out = fs.openSync(targetPakPath, 'wx');
  try {
    try {
      writeAll(out, index);
      const scratch = Buffer.allocUnsafe(1024 * 1024);
      for (const {file, size} of sources) {
        const input = fs.openSync(file, 'r');
        try {
          if (fs.fstatSync(input).size !== size) throw new Error('打包时源文件发生变化：' + file);
          for (let n = 0; n < size; n += scratch.length) {
            writeAll(out, readExact(input, scratch.subarray(0, Math.min(size - n, scratch.length)), n));
          }
        } finally { fs.closeSync(input); }
      }
      fs.fsyncSync(out);
    } finally { fs.closeSync(out); }
  } catch (error) {
    try { fs.unlinkSync(targetPakPath); } catch { /* keep original write error */ }
    throw error;
  }
  return files.length;
}

module.exports = {listPak, readEntry, openEntry, pack, extensionFor};
