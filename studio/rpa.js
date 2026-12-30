'use strict';

// Ordinary RPA-2.0 and RPA-3.0. Format: renpy/loader.py (archive handlers)
// and launcher/game/archiver.rpy in https://github.com/renpy/renpy.
const { promisify } = require('node:util');
const inflate = promisify(require('node:zlib').inflate);
const { setImmediate: tick } = require('node:timers/promises');

function check(ok, reason = 'RPA 索引损坏或包含不支持的格式') {
  if (!ok) throw Error(reason);
}

// Parse the exact data grammar {name: [(offset, length[, prefix]), ...]}.
// Do not deserialize Python objects. No stack, constructors, function calls,
// globals or nested containers; only a byte prefix may be referenced again.
async function directory(data, start, end, mask, limit, signal) {
  let pos = 0,
    frameEnd = 0,
    memoSize = 0,
    parts = 0;
  const prefixes = new Map();
  const files = [];
  function take(n) {
    check(n <= data.length - pos && (!frameEnd || n <= frameEnd - pos));
    pos += n;
    return data.subarray(pos - n, pos);
  }
  function uint(n) {
    return take(n).readUIntLE(0, n);
  }
  function peek() {
    check(pos < data.length);
    if (pos === frameEnd) frameEnd = 0;
    if (data[pos] === 0x95) {
      // FRAME (protocols 4, 5)
      check(!frameEnd);
      pos++;
      const size = Number(take(8).readBigUInt64LE());
      check(size > 0 && size <= data.length - pos);
      frameEnd = pos + size;
    }
    return data[pos];
  }
  function accept(op) {
    if (peek() !== op) return false;
    pos++;
    return true;
  }
  function memo(prefix) {
    if (accept(0x71))
      check(uint(1) === memoSize); // BINPUT
    else if (accept(0x72))
      check(uint(4) === memoSize); // LONG_BINPUT
    else if (!accept(0x94)) return; // MEMOIZE
    if (prefix) prefixes.set(memoSize, prefix);
    memoSize++;
  }
  function bytes(isPrefix) {
    const op = peek();
    pos++;
    if (isPrefix && (op === 0x68 || op === 0x6a)) {
      // BINGET / LONG_BINGET
      const value = prefixes.get(uint(op === 0x68 ? 1 : 4));
      check(value);
      return value;
    }
    // SHORT_BINSTRING / SHORT_BINBYTES / SHORT_BINUNICODE and full variants.
    const short = op === 0x55 || op === 0x43 || op === 0x8c;
    check(short || op === 0x54 || op === 0x42 || op === 0x58);
    const size = uint(short ? 1 : 4);
    check(size <= 4096);
    let value = take(size);
    if (isPrefix && (op === 0x8c || op === 0x58)) {
      const text = value.toString('utf8');
      check(!/[^\x00-\xff]/.test(text));
      value = Buffer.from(text, 'latin1');
    }
    memo(isPrefix ? value : null);
    return value;
  }
  function number() {
    const op = peek();
    pos++;
    let value;
    if (op === 0x4b)
      value = uint(1); // BININT1
    else if (op === 0x4d)
      value = uint(2); // BININT2
    else if (op === 0x4a)
      value = take(4).readInt32LE(); // BININT
    else {
      check(op === 0x8a); // LONG1
      const width = uint(1);
      check(width <= 6);
      value = width ? take(width).readIntLE(0, width) : 0;
    }
    check(value >= 0);
    // RPA-3 uses the public directory mask from its header for the low
    // 32 bits of both fields. Keep the high bits in archives over 4 GiB.
    return Math.floor(value / 2 ** 32) * 2 ** 32 + ((value ^ mask) >>> 0);
  }

  function entry() {
    check(files.length < limit, 'RPA 条目超过 10 万');
    const name = bytes(false).toString('utf8');
    check(accept(0x5d)); // EMPTY_LIST
    memo();
    const segments = [];
    let size = 0,
      error;
    do {
      const batch = accept(0x28); // MARK for APPENDS, or a protocol 1 tuple
      const oldTuple = batch && peek() !== 0x28 && protocol < 2;
      do {
        check(++parts <= 4 * limit && segments.length < 4096, 'RPA 文件分段过多');
        const marked = oldTuple || accept(0x28);
        const offset = number(),
          stored = number();
        let prefix;
        if (!accept(marked ? 0x74 : 0x86)) {
          // TUPLE or TUPLE2
          prefix = bytes(true);
          check(accept(marked ? 0x74 : 0x87)); // TUPLE or TUPLE3
        }
        memo();
        const length = stored + (prefix?.length || 0);
        if (offset < start || offset > end - stored) error = 'RPA 数据范围越界';
        size += length;
        segments.push({ method: 'raw', offset, stored, size: length, prefix });
      } while (batch && !oldTuple && peek() !== 0x65);
      check(accept(batch && !oldTuple ? 0x65 : 0x61)); // APPENDS / APPEND
    } while (peek() === 0x28 && protocol >= 2);
    files.push({ name, size, segments, error });
  }

  const protocol = accept(0x80) ? uint(1) : 1;
  check(protocol >= 1 && protocol <= 5 && accept(0x7d)); // EMPTY_DICT
  memo();
  while (!accept(0x2e)) {
    // STOP
    const batch = accept(0x28);
    do {
      entry();
      if (!(files.length % 512)) {
        await tick();
        signal?.throwIfAborted();
      }
    } while (batch && peek() !== 0x75);
    check(accept(batch ? 0x75 : 0x73)); // SETITEMS / SETITEM
  }
  check(pos === data.length && files.length);
  return files;
}

async function readRpa(src, maxIndex, maxItems) {
  const header = (await src.read(0, Math.min(34, src.length))).toString('latin1');
  const match =
    /^RPA-2\.0 ([\da-fA-F]{16})/.exec(header) ||
    /^RPA-3\.0 ([\da-fA-F]{16}) ([\da-fA-F]{8})\n/.exec(header);
  check(match, '仅支持标准 RPA-2.0 和 RPA-3.0，请提供明文 .rpy 工程');
  const start = match[0].length,
    end = parseInt(match[1], 16),
    mask = parseInt(match[2] || '0', 16);
  check(Number.isSafeInteger(end) && end >= start && end < src.length, 'RPA 目录偏移越界');
  const size = src.length - end;
  check(size <= maxIndex, 'RPA 索引超过 64 MiB');
  const packed = await src.read(end, size);
  const index = await inflate(packed, { maxOutputLength: maxIndex }).catch(() => {
    throw Error('RPA 索引解压失败或超过 64 MiB');
  });
  src.signal?.throwIfAborted();
  return directory(index, start, end, mask, maxItems, src.signal);
}

module.exports = { readRpa };
