'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { deflateSync } = require('node:zlib');
const { extractArchive } = require('../studio/archives');
const resume = require('../studio/import-resume');

// Fixtures are CPython pickle.dumps of synthetic indexes, stored as bytes so
// the importer and the test suite need neither a Python nor a Ren'Py runtime.
function fixture(t, body, hex, mask) {
  const root = fs.mkdtempSync(path.join(__dirname, 'rpa-'));
  t.after(() => {
    if (path.dirname(root) === __dirname && /^rpa-\w{6}$/.test(path.basename(root)))
      fs.rmSync(root, { recursive: true, force: true });
  });
  const dest = path.join(root, 'extract'),
    file = path.join(root, 'archive.rpa');
  fs.mkdirSync(dest);
  const end = ((mask ? 34 : 24) + Buffer.byteLength(body)).toString(16).padStart(16, '0');
  const header = mask ? 'RPA-3.0 ' + end + ' ' + mask + '\n' : 'RPA-2.0 ' + end;
  assert.equal(header.length, mask ? 34 : 24);
  fs.writeFileSync(
    file,
    Buffer.concat([Buffer.from(header), Buffer.from(body), deflateSync(Buffer.from(hex, 'hex'))]),
  );
  return { file, dest };
}

test('RPA-3.0: standard protocol 5 index, Unicode, compiled scripts reported only, interrupted import resumes', async (t) => {
  const opts = fixture(
    t,
    'label start:\n Xyz00',
    '80059565000000000000007d94288c0a7363726970742e727079945d944a604242424a4c424242430094879461' +
      '8c0e696d616765732fe99baa2e706e67945d944a724242424a414242426803879461' +
      '8c0b7363726970742e72707963945d944a714242424a404242426803879461752e',
    '42424242',
  );
  const ctrl = new AbortController();
  const first = resume.archive(opts.dest, opts.file, 'auto');
  try {
    await assert.rejects(
      extractArchive({
        ...opts,
        dest: first.dest,
        journal: first,
        signal: ctrl.signal,
        onProgress: () => ctrl.abort(),
      }),
      { name: 'AbortError' },
    );
  } finally {
    first.close();
  }
  const journal = resume.archive(opts.dest, opts.file, 'auto');
  try {
    assert.equal(journal.cursor, 1);
    let info;
    const result = await extractArchive({
      ...opts,
      dest: journal.dest,
      journal,
      onIndex: (v) => (info = v),
    });
    assert.equal(result.reused, 1);
    assert.equal(info.counts['.rpyc'], 1);
    assert.deepEqual(result.added, ['script.rpy', 'images/雪.png']);
    assert.equal(fs.readFileSync(path.join(journal.dest, 'script.rpy'), 'utf8'), 'label start:\n ');
    assert.equal(fs.readFileSync(path.join(journal.dest, 'images/雪.png'), 'utf8'), 'Xyz');
    assert.equal(fs.existsSync(path.join(journal.dest, 'script.rpyc')), false);
  } finally {
    journal.close();
  }
});

test('RPA-2.0: legacy protocol 1 tuples and segmented files', async (t) => {
  const opts = fixture(
    t,
    'abcABCDEFG',
    '7d7100285805000000612e72707971015d7102284b184b03747103615805000000622e706e6771045d710528284b1b4b03747106284b1e4b0474710765752e',
  );
  assert.deepEqual(await extractArchive(opts), { added: ['a.rpy', 'b.png'], issues: [] });
  assert.equal(fs.readFileSync(path.join(opts.dest, 'b.png'), 'utf8'), 'ABCDEFG');
});

test('RPA-3.0: 32-bit public directory mask and inline prefix count toward file length', async (t) => {
  const opts = fixture(
    t,
    'go:',
    '8004952c000000000000007d948c0973746f72792e727079945d948a05ddffffff008a05fcffffff0043066c6162656c2094879461732e',
    'ffffffff',
  );
  assert.deepEqual(await extractArchive(opts), { added: ['story.rpy'], issues: [] });
  assert.equal(fs.readFileSync(path.join(opts.dest, 'story.rpy'), 'utf8'), 'label go:');
});

test('RPA: unsafe paths, reserved names, header/index overlaps, case collisions and nonmedia never overwrite data', async (t) => {
  const opts = fixture(
    t,
    'abOK!xy',
    '8004958d000000000000007d94288c082e2e2f612e727079945d944b184b018694618c076e756c2e706e67945d944b194b01869461' +
      '8c0a766964656f2e7765626d945d944b174b028694618c0b617564696f2f612e6f6767945d944b184b14869461' +
      '8c05732e727079945d944b1a4b038694618c05532e727079945d944b1d4b018694618c066c69622e7079945d944b1e4b01869461752e',
  );
  const result = await extractArchive(opts);
  assert.deepEqual(result.added, ['s.rpy']);
  assert.equal(result.issues.length, 6);
  assert.equal(fs.readFileSync(path.join(opts.dest, 's.rpy'), 'utf8'), 'OK!');
  assert.equal(fs.existsSync(path.join(opts.dest, '../a.rpy')), false);
});

test('RPA: reject unsupported opcodes, bad memo references, truncated indexes and nonstandard headers before writing', async (t) => {
  for (const hex of [
    '80027d632e',
    '80027d5501615d4b184b0168008761732e',
    '800495ff000000000000007d2e',
    '80027d5501615d4b184b01866173',
  ]) {
    const opts = fixture(t, 'a', hex);
    await assert.rejects(extractArchive(opts), /RPA 索引/);
    assert.deepEqual(fs.readdirSync(opts.dest), []);
    fs.writeFileSync(opts.file, 'RPA-4.0 0000000000000018\n');
    await assert.rejects(extractArchive(opts), /仅支持标准/);
  }
});
