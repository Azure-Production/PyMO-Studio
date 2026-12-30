'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:path');
const { discover, indexFiles } = require('../studio/discovery');
const { readScenarios } = require('../studio/scenarios');
const { zipSync } = require('fflate');

function fixture(t) {
  const base = fs.mkdtempSync(p.join(__dirname, 'ons-discovery-'));
  t.after(() => {
    if (p.dirname(base) === __dirname && /^ons-discovery-\w{6}$/.test(p.basename(base)))
      fs.rmSync(base, { recursive: true, force: true });
  });
  const root = p.join(base, '游戏');
  function write(name, content = '') {
    const target = p.join(root, name);
    fs.mkdirSync(p.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
  }
  async function scan(file, format = 'auto', options = {}) {
    const issues = [],
      notes = [];
    const opts = {
      paths: [file || root],
      directory: !file,
      format,
      stage: p.join(base, 'stage'),
      issues,
      signal: new AbortController().signal,
      progress() {},
      ...options,
    };
    const catalog = await discover(opts);
    const scenarios = await readScenarios(catalog, opts, issues, notes);
    assert.deepEqual(issues, []);
    return { catalog, scenarios, notes };
  }
  return { write, scan };
}

test('ONS ZIP: flatten a single game, ignore launchers, saves and neighboring files, resume checked data', async (t) => {
  const { write, scan } = fixture(t);
  const text = Buffer.from(';mode800\n*start\n清晨。\\');
  const file = write(
    '游戏.ZIP',
    zipSync({
      '试玩/0.utf': text,
      '试玩/bg/sky.jpg': [Buffer.from('photo'), { level: 0 }],
      '试玩/saves/1.utf': text,
      '试玩/README.txt': text,
      '试玩/game.exe': text,
      '试玩/steam.dll': text,
      '试玩/more.zip': text,
      'extras/photo.jpg': text,
    }),
  );
  write('0.txt', '目录中的其它游戏');
  const { catalog, scenarios } = await scan(file);
  assert.equal(catalog.root, file);
  assert.equal(catalog.onsZip, true);
  assert.equal(scenarios.rows[0].text, text.toString());
  const dir = p.dirname(catalog.all.find((x) => x.rel === '0.utf').path);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['0.utf', 'bg']);
  assert.equal(fs.readFileSync(p.join(dir, 'bg', 'sky.jpg'), 'utf8'), 'photo');
  fs.writeFileSync(p.join(dir, 'stale.utf'), 'not in central directory');
  fs.writeFileSync(p.join(dir, 'bg', 'sky.jpg'), 'torn');
  const again = await scan(file);
  assert.equal(again.catalog.reused, 1);
  assert.deepEqual(
    again.catalog.all.map((x) => x.rel),
    ['0.utf', 'bg/sky.jpg'],
  );
  assert.equal(fs.readFileSync(p.join(dir, 'bg', 'sky.jpg'), 'utf8'), 'photo');
  assert.equal((await scan()).scenarios.rows[0].text, '目录中的其它游戏');
});

test('ONS ZIP: refuse ambiguous, invalid, oversized, damaged and mixed inputs', async (t) => {
  const { write, scan } = fixture(t);
  const text = Buffer.from('中文剧本。');
  const setup = (entries) => Buffer.from(zipSync(entries));
  const damaged = setup({ '0.utf': text });
  const index = damaged.indexOf(Buffer.from('504b0102', 'hex'));
  const huge = Buffer.from(damaged);
  huge.writeUInt32LE(33 * 1024 * 1024, index + 24);
  damaged[index + 16] ^= 1;
  await assert.rejects(scan(write('bad.zip', damaged)), /CRC32/);
  await assert.rejects(scan(write('huge.zip', huge)), /32 MiB/);
  await assert.rejects(
    scan(write('unsafe.zip', setup({ '0.utf': text, '../escape.jpg': text }))),
    /路径/,
  );
  await assert.rejects(
    scan(write('many.zip', setup({ 'a/0.utf': text, 'b/00.txt': text }))),
    /多个 ONS/,
  );
  await assert.rejects(scan(write('empty.zip', setup({ 'game.exe': text }))), /未找到/);
  const file = write('game.zip', setup({ '0.txt': text }));
  await assert.rejects(scan(file, 'kag'), /单独选择/);
  await assert.rejects(scan(file, 'auto', { paths: [file, write('0.txt', text)] }), /单独选择/);
});

test('ONS ZIP: support cancellation between entries and reuse the completed prefix', async (t) => {
  const { write, scan } = fixture(t);
  const file = write(
    'game.zip',
    zipSync({ '0.utf': Buffer.from('*start'), '1.utf': Buffer.from('第一章') }),
  );
  const c = new AbortController();
  await assert.rejects(
    scan(file, 'ons', {
      signal: c.signal,
      progress(phase, n) {
        if (n === 1) c.abort();
      },
    }),
    { name: 'AbortError' },
  );
  const { catalog, scenarios } = await scan(file, 'ons');
  assert.equal(catalog.reused, 1);
  assert.equal(scenarios.rows[0].text, '*start\n第一章');
});

test('ONS: .utf editions combine in numeric order, without duplicates or parallel .txt translations', async (t) => {
  const { write, scan } = fixture(t);
  write('0.UTF', '\uFEFF;mode800, -*- ponscripter -*-\r\n*start');
  const padded = write('00.utf', '另一份序章');
  write('10.utf', '第十章');
  const second = write('2.utf', '第二章');
  const legacy = write('0.txt', '旧版');
  write('1.txt', '旧版第二段');
  write('locale/0.utf', '另一种语言');
  write('extras.ks', '附录');
  const expected = ';mode800, -*- ponscripter -*-\n*start\n第二章\n第十章';
  const { scenarios, notes } = await scan();
  assert.equal(scenarios.kind, 'ons');
  assert.equal(scenarios.size, '800,600');
  assert.equal(scenarios.rows.length, 1);
  assert.equal(scenarios.rows[0].text, expected);
  assert.deepEqual(
    scenarios.rows[0].sources.map((s) => s.line),
    [1, 3, 4],
  );
  assert.match(notes.join('\n'), /重复编号/);
  assert.equal((await scan(second)).scenarios.rows[0].text, expected);
  assert.equal((await scan(padded)).scenarios.rows[0].text, '另一份序章\n第二章\n第十章');
  assert.equal((await scan(legacy)).scenarios.rows[0].text, '旧版\n旧版第二段');
});

test('ONS: short asset directories only classify matching media types, and decoded NBZ resolves WAV', async (t) => {
  const { write, scan } = fixture(t);
  write('0.utf', '*start');
  write('first.ks', '序章[p]');
  for (const path of [
    'w/0/a.ogg',
    'w2/b.ogg',
    'wn/c.wav',
    'wn/c.ogg',
    'en/p.jpg',
    'en/p.wav',
    'se/w/d.wav',
  ])
    write(path);
  const { catalog } = await scan();
  const folders = Object.fromEntries(catalog.all.map((x) => [x.rel, x.folder]));
  for (const file of ['w/0/a.ogg', 'w2/b.ogg', 'wn/c.wav']) assert.equal(folders[file], 'voice');
  assert.equal(folders['en/p.jpg'], 'bg');
  assert.equal(folders['en/p.wav'], null);
  assert.equal(folders['se/w/d.wav'], 'se');
  const find = indexFiles(catalog.all);
  assert.equal(find('WN\\C.NBZ', 'voice', catalog.specs.voice).match.rel, 'wn/c.wav');
  const kag = (await scan(null, 'kag')).catalog;
  assert.equal(kag.all.find((x) => x.rel === 'w2/b.ogg').folder, null);
  assert.equal(kag.all.find((x) => x.rel === 'en/p.jpg').folder, null);
});
