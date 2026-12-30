'use strict';

// ZIP is an outer transport only. Do not unpack arbitrary documents, launchers,
// nested ZIPs or save data, and never recurse into a directory from a prior run.
const p = require('node:path');
const { setImmediate: tick } = require('node:timers/promises');
const packed = /\.(?:nsa|sar|ns2)$/i;
const ons =
  /^(?:\d{1,3}\.txt|(?:onscript|nscript|script|start|main)\.txt|.+\.(?:utf|ons|nt|scr))$/i;
const entry = /^0{1,3}\.(?:utf|txt)$/i;
const excluded =
  /^(?:\.|saves?$|savedata$|cache$|__macosx$|appdata$|userdata$|logs?$|backup$|(?:全cg)?存档$)/i;
function check(ok, reason = 'ZIP 目录损坏或数据越界。') {
  if (!ok) throw Error(reason);
}

// Standard single-volume, 32-bit ZIP. The central directory gives the payload
// length even when the local record uses a data descriptor (flag bit 3).
async function readZip(src, { maxIndex, media, safeName, decode }) {
  const tailSize = Math.min(src.length, 22 + 65535);
  const tail = await src.read(src.length - tailSize, tailSize);
  let end = tail.length - 22;
  for (; end >= 0; end--)
    if (
      tail.readUInt32LE(end) === 0x06054b50 &&
      end + 22 + tail.readUInt16LE(end + 20) === tailSize
    )
      break;
  check(end >= 0, '未找到 ZIP 目录，请确认文件完整。');
  const count = tail.readUInt16LE(end + 10);
  const size = tail.readUInt32LE(end + 12),
    start = tail.readUInt32LE(end + 16);
  check(
    tail.readUInt32LE(end + 4) === 0 &&
      tail.readUInt16LE(end + 8) === count &&
      count !== 65535 &&
      size !== 0xffffffff &&
      start !== 0xffffffff,
    '请先手动解压 ZIP64 或分卷 ZIP，再选择游戏文件夹。',
  );
  check(size <= maxIndex && start + size === src.length - tailSize + end);
  const index = await src.read(start, size);
  const files = [],
    roots = new Map();
  let pos = 0;
  for (let i = 0; i < count; i++) {
    if (!(i % 512)) {
      await tick();
      src.signal?.throwIfAborted();
    }
    const at = pos;
    check(at + 46 <= size && index.readUInt32LE(at) === 0x02014b50);
    const len = index.readUInt16LE(at + 28);
    pos += 46 + len + index.readUInt16LE(at + 30) + index.readUInt16LE(at + 32);
    check(len && len <= 4096 && pos <= size && index.readUInt16LE(at + 34) === 0);
    const raw = index.subarray(at + 46, at + 46 + len);
    const flags = index.readUInt16LE(at + 8);
    const decoded = flags & 0x800 ? raw.toString('utf8') : decode(raw);
    if (/[\\/]$/.test(decoded)) continue;
    const name = safeName(decoded).normalize('NFC');
    const parts = name.split('/'),
      leaf = parts.pop();
    if (parts.some((x) => excluded.test(x)) || leaf.startsWith('.')) continue;
    const script = ons.test(leaf);
    if (!script && !packed.test(leaf) && !media.has(p.posix.extname(leaf).slice(1).toLowerCase()))
      continue;
    const attrs = index.readUInt32LE(at + 38);
    const unixType = (attrs >>> 28) & 15;
    check(!(attrs & 0x410) && (!unixType || unixType === 8), 'ZIP 内的链接或特殊文件不受支持。');
    const method = index.readUInt16LE(at + 10);
    check(
      !(flags & 0x2041) && (method === 0 || method === 8),
      '仅支持未加密的普通 ZIP（存储或 Deflate）。',
    );
    const stored = index.readUInt32LE(at + 20),
      length = index.readUInt32LE(at + 24);
    check(method !== 0 || stored === length);
    check(
      length > 0 && length <= (script ? 32 : 2048) * 1024 * 1024,
      'ZIP 条目为空或过大（剧本限 32 MiB，其他文件限 2 GiB）：' + name,
    );
    const local = index.readUInt32LE(at + 42);
    check(local + 30 + len + stored <= start);
    const head = await src.read(local, 30 + len);
    check(
      head.readUInt32LE() === 0x04034b50 &&
        head.readUInt16LE(6) === flags &&
        head.readUInt16LE(8) === method &&
        head.readUInt16LE(26) === len &&
        head.subarray(30).equals(raw),
    );
    const offset = local + 30 + len + head.readUInt16LE(28);
    check(offset + stored <= start);
    files.push({
      name,
      size: length,
      crc: index.readUInt32LE(at + 16),
      segments: [{ method: method ? 'deflate' : 'raw', offset, stored, size: length }],
    });
    if (entry.test(leaf) && parts.length <= 1) {
      const root = parts.length ? parts[0] + '/' : '';
      roots.set(root.toLowerCase(), root);
    }
  }
  check(pos === index.length);
  check(roots.size, 'ZIP 根目录或一级文件夹内未找到 0.utf 或 0.txt，请先解压并选择游戏目录。');
  check(roots.size === 1, 'ZIP 中有多个 ONS 工程，请先解压并选择其中一个目录。');
  const [prefix] = roots.keys();
  const selected = files.filter((x) => x.name.toLowerCase().startsWith(prefix));
  if (prefix) for (const file of selected) file.name = file.name.slice(file.name.indexOf('/') + 1);
  return selected;
}
module.exports = { readZip, ons };
