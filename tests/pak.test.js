'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listPak, readEntry, pack } = require('../studio/pak');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'pak-fixture-'));
  t.after(() => {
    if (path.dirname(dir) === __dirname && path.basename(dir).startsWith('pak-fixture-')) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  return { dir, file: path.join(dir, 'bg.pak') };
}

test('reads an independent PyMO 1.2 fixture with GBK bytes and absolute little-endian offsets', t => {
  const { file } = fixture(t);
  // D6 D0 CE C4 = 中文 in GBK; first payload begins at 4 + 2 * 40.
  const data = Buffer.from('02000000' + 'd6d0cec4' + '00'.repeat(28) + '5400000003000000'
    + '4247' + '00'.repeat(30) + '5700000002000000' + '0102ffdead', 'hex');
  fs.writeFileSync(file, data);
  const entries = listPak(file);
  assert.deepEqual(entries, [{name: '中文', offset: 84, size: 3}, {name: 'BG', offset: 87, size: 2}]);
  assert.equal(readEntry(file, entries[0]).toString('hex'), '0102ff');
  assert.equal(readEntry(file, {...entries[1]}).toString('hex'), 'dead');
  assert.throws(() => readEntry(file, {...entries[0], offset: 83}), /范围/);
  assert.throws(() => readEntry(file, {...entries[1], size: 3}), /范围/);
  assert.throws(() => readEntry(file, {...entries[0], name: 'OTHER'}), /未找到/);
  fs.truncateSync(file, 87);
  assert.throws(() => readEntry(file, entries[1]), /范围/);
});

test('packs only the requested file type, supports 32-byte names and preserves the old target', t => {
  const { dir, file } = fixture(t);
  const large = Buffer.alloc(1024 * 1024 + 3, 0xa5);
  large[large.length - 1] = 0xba;
  const fullName = '星'.repeat(16);
  fs.writeFileSync(path.join(dir, fullName + '.png'), large);
  fs.writeFileSync(path.join(dir, 'title.v2.PNG'), Buffer.from([0x42, 0x99]));
  fs.writeFileSync(path.join(dir, '空.png'), '');
  fs.writeFileSync(path.join(dir, 'skip.jpg'), 'ignored');
  fs.mkdirSync(path.join(dir, 'folder.png'));
  assert.equal(pack(dir, file, '.png'), 3);
  const index = listPak(file);
  assert.deepEqual(index.map(e => e.name), ['TITLE.V2', fullName, '空']);
  assert.deepEqual(readEntry(file, index[1]), large);
  assert.equal(readEntry(file, index[2]).length, 0);
  const raw = fs.readFileSync(file);
  assert.equal(raw.subarray(0, 12).toString('hex'), '030000005449544c452e5632');
  assert.equal(raw.subarray(36, 44).toString('hex'), '7c00000002000000');
  assert.equal(raw.subarray(124, 126).toString('hex'), '4299');
  assert.throws(() => pack(dir, file, '.jpg'), {code: 'EEXIST'});
  assert.deepEqual(fs.readFileSync(file), raw);
});

test('rejects invalid extensions, missing sources, unrepresentable names and oversized GBK names', t => {
  const { dir, file } = fixture(t);
  assert.throws(() => pack(dir, file, 'png'), /后缀/);
  assert.throws(() => pack(dir, file, '.png'), /没有/);
  fs.writeFileSync(path.join(dir, '星'.repeat(17) + '.png'), 'too long');
  assert.throws(() => pack(dir, file, '.png'), /32/);
  fs.writeFileSync(path.join(dir, '🌷.jpg'), 'unsupported');
  assert.throws(() => pack(dir, file, '.jpg'), /GBK/);
  assert.equal(fs.existsSync(file), false);
});

test('refuses malformed indexes, duplicate names and overlapping resources', t => {
  const { file } = fixture(t);
  function invalid(bytes, message) {
    fs.writeFileSync(file, bytes);
    assert.throws(() => listPak(file), message);
  }
  invalid(Buffer.alloc(3), /文件头/);
  invalid(Buffer.from('ffffffff', 'hex'), /条目数/);
  function record(name, offset, size) {
    const bytes = Buffer.alloc(40);
    bytes.write(name, 0, 'ascii');
    bytes.writeUInt32LE(offset, 32);
    bytes.writeUInt32LE(size, 36);
    return bytes;
  }
  const pair = (...records) => Buffer.concat([Buffer.from([2, 0, 0, 0]), ...records, Buffer.from('abc')]);
  invalid(pair(record('A', 84, 2), record('a', 86, 1)), /重名/);
  invalid(pair(record('A', 84, 2), record('B', 85, 2)), /重叠/);
  invalid(pair(record('A', 83, 1), record('B', 85, 2)), /越界/);
  invalid(pair(record('A', 84, 1), record('B', 85, 0xffffffff)), /越界/);
  for (const name of ['../INVALID', 'CON', 'A:B', '']) {
    invalid(pair(record(name, 84, 2), record('B', 86, 1)), /资源名无效/);
  }
});
