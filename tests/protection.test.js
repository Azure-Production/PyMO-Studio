'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:path');
const Project = require('../studio/project');
const Lock = require('../studio/project-lock');
const Format = require('../studio/project-format');
const { store } = require('../studio/autosave');
const { publish } = require('../studio/publish');
function fixture(t) {
  const dir = fs.mkdtempSync(p.join(__dirname, 'protect-'));
  t.after(() => {
    if (p.dirname(dir) === __dirname && /^protect-[a-z0-9]{6}$/i.test(p.basename(dir)))
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const pr = Project.create(dir, '测试');
  return { pr, dir, at: (name) => p.join(pr.root, name), snap: store(p.join(dir, 'autosave')) };
}
test('A reader cannot take over or release the active writer’s lease', (t) => {
  const { pr, at } = fixture(t);
  const first = Lock.acquire(pr.root),
    other = Lock.acquire(at('.'));
  assert(!first.readOnly && other.readOnly);
  assert.throws(() => other.assert(), /只读/);
  other.release();
  first.assert();
  first.release();
  const next = Lock.acquire(pr.root);
  assert(!next.readOnly);
  assert.throws(() => first.assert(), /失效/);
  first.release();
  next.assert();
  next.release();
});
test('Old projects open without mutation, upgrade on save, preserve metadata and reject future schemas', (t) => {
  const { at, pr } = fixture(t),
    marker = at(Format.name);
  const bytes = fs.readFileSync(at('gameconfig.txt'));
  fs.unlinkSync(marker);
  let old = Project.open(pr.root);
  assert(old.needsUpgrade && old.warnings.some((w) => w.includes('升级')));
  assert(!fs.existsSync(marker));
  fs.writeFileSync(marker, JSON.stringify({ formatVersion: '1.0', other: 3 }));
  old = Project.open(pr.root);
  Project.save(old, Project.view(old));
  assert.deepEqual(JSON.parse(fs.readFileSync(marker)), { formatVersion: 2, other: 3 });
  assert(!Project.open(pr.root).needsUpgrade);
  assert.deepEqual(fs.readFileSync(at('gameconfig.txt')), bytes);
  fs.writeFileSync(marker, JSON.stringify({ formatVersion: 99 }));
  assert.throws(() => Project.open(pr.root), /格式 99/);
});
test('Recovery overlays only changed chapters, respects external edits and handles a pending rename', (t) => {
  const { snap, pr, at } = fixture(t);
  const changes = {
    scripts: { newEnd: '最新结局' },
    config: { ...pr.config, fontsize: '23' },
    removed: ['epilogue'],
    file: 'newEnd',
  };
  snap.save(pr, changes);
  assert.deepEqual(snap.roots(), [pr.root]);
  fs.writeFileSync(at('script/start.txt'), '外部改动');
  const pending = snap.load(Project.open(pr.root));
  assert.deepEqual(pending.scripts, { start: '外部改动', newEnd: '最新结局' });
  assert(!pending.conflict);
  fs.writeFileSync(at('script/epilogue.txt'), '另一个作者');
  assert(snap.load(Project.open(pr.root)).conflict);
  assert(!snap.load({ ...pr, readOnly: true }));
  snap.clear({ ...pr, readOnly: true });
  assert(snap.load(pr));
  snap.save(pr, { scripts: {}, removed: [], config: null });
  assert.deepEqual(snap.roots(), []);
});
test('Recovery cannot merge PyMO text into a source project after the folder changes format', (t) => {
  const { snap, pr } = fixture(t);
  snap.save(pr, { scripts: { start: '#say 草稿' }, removed: [], file: 'start' });
  const replacement = { ...pr, projectType: 'cpymo', warnings: [] };
  assert.equal(snap.load(replacement), undefined);
  assert.match(replacement.warnings[0], /快照读取失败/);
});
test('Video PAK exports to an editable versioned project and excludes private history and locks', async (t) => {
  const { pr, dir, at } = fixture(t);
  fs.writeFileSync(at('video/intro.mp4'), 'movie');
  require('../studio/pak').pack(at('video'), at('video/video.pak'), '.mp4');
  fs.unlinkSync(at('video/intro.mp4'));
  const lease = Lock.acquire(pr.root);
  Project.scan(pr);
  const copy = await publish({ project: pr, parent: dir, doc: Project.view(pr), kind: 'copy' });
  lease.release();
  const result = Project.open(copy.path);
  assert(!result.needsUpgrade);
  assert.equal(result.packed.length, 0);
  assert.equal(fs.readFileSync(p.join(copy.path, 'video/INTRO.mp4'), 'utf8'), 'movie');
  assert(!fs.existsSync(p.join(copy.path, '.pymo-studio.lock')));
});
