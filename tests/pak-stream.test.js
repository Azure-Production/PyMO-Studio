'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { listPak } = require('../studio/pak');
const { serveAsset } = require('../studio/preview-media');

// A valid on-disk index points into a 3 GiB virtual payload. No large file, RSS-based
// threshold, or support for sparse NTFS files is needed on a CI runner.
test('3 GiB PAK: suffix seeks use 64-bit positions and paused reads apply backpressure', async (t) => {
  const folder = fs.mkdtempSync(path.join(__dirname, 'pak-stream-'));
  const archive = path.join(folder, 'video.pak');
  t.after(() => {
    t.mock.restoreAll();
    fs.unlinkSync(archive);
    fs.rmdirSync(folder);
  });
  const size = 3 * 1024 ** 3;
  const index = Buffer.alloc(44);
  index.writeUInt32LE(1, 0);
  index.write('MOVIE', 4);
  index.writeUInt32LE(index.length, 36);
  index.writeUInt32LE(size, 40);
  fs.writeFileSync(archive, index);
  // A regression to eager readEntry() should fail without allocating gigabytes.
  for (const method of ['alloc', 'allocUnsafe']) {
    const allocate = Buffer[method];
    t.mock.method(Buffer, method, (length, ...rest) => {
      if (length >= size) throw Error('unexpected full PAK payload allocation');
      return allocate(length, ...rest);
    });
  }
  const id = fs.statSync(archive);
  for (const key of ['fstatSync', 'lstatSync']) {
    const original = fs[key];
    t.mock.method(fs, key, (...args) => {
      const info = original(...args);
      if (info?.dev === id.dev && info.ino === id.ino) info.size = index.length + size;
      return info;
    });
  }
  const streams = [],
    reads = [];
  let bytes = 0;
  const createStream = fs.createReadStream;
  t.mock.method(fs, 'createReadStream', (file, opts) => {
    if (file !== archive) return createStream(file, opts);
    const stream = createStream(file, {
      ...opts,
      fs: {
        close: fs.close,
        read(fd, buf, offset, length, position, cb) {
          reads.push({ position, length });
          bytes += length;
          if (bytes > 2 * 1024 ** 2) return setImmediate(cb, Error('read ahead exceeded budget'));
          buf.fill(position % 251, offset, offset + length);
          setImmediate(cb, null, length, buf);
        },
      },
    });
    streams.push(stream);
    return stream;
  });
  const item = { path: archive, ext: '.mp4', entry: listPak(archive)[0] };
  const request = (range) =>
    serveAsset(
      new Request('https://example.invalid/', {
        headers: range ? { range } : {},
      }),
      item,
    );
  const end = request('bytes=-32');
  assert.equal(end.status, 206);
  assert.equal(
    end.headers.get('content-range'),
    'bytes ' + (size - 32) + '-' + (size - 1) + '/' + size,
  );
  const abs = index.length + size - 32;
  assert.deepEqual(Buffer.from(await end.arrayBuffer()), Buffer.alloc(32, abs % 251));
  assert.deepEqual(reads, [{ position: abs, length: 32 }]);
  const full = request();
  assert.equal(full.status, 200);
  const reader = full.body.getReader();
  const first = await reader.read();
  assert(!first.done && first.value.length <= 256 * 1024);
  // Let the source read ahead, but leave the consumer paused.
  await delay(40);
  // Web-stream cancellation can emit AbortError before the underlying fd closes.
  const closed = new Promise((resolve) => streams.at(-1).once('close', resolve));
  await reader.cancel();
  await closed;
  assert(bytes <= 1024 ** 2, 'paused video read ' + bytes + ' bytes');
  assert.equal(reads[1].position, index.length);
  assert(streams.every((stream) => stream.closed));
});
