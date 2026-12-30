'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Explorer = require('../studio/explorer');
const Project = require('../studio/project');

function temporary(t) {
  const base = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(base, 'pymo-explorer-'));
  t.after(() => {
    const real = fs.realpathSync(dir);
    if (path.dirname(real) === base && /^pymo-explorer-\w{6}$/.test(path.basename(real)))
      fs.rmSync(real, { recursive: true, force: true, maxRetries: 3 });
  });
  return dir;
}

for (const type of ['pymo', 'cpymo']) {
  test('Explorer: ' + type + ' creates once, never overwrites a namesake, follows a moved pair', t => {
    const dir = temporary(t);
    const sibling = path.join(dir, '光 与 影');
    fs.mkdirSync(sibling);
    const file = sibling + '.' + type;
    fs.writeFileSync(file, '');
    const target = Explorer.resolve(Explorer.argument(['studio.exe', '--studio-open', file], true));
    assert.equal(fs.statSync(file).size, 0);
    const pr = Explorer.open(target);
    assert.equal(pr.projectType, type);
    assert.equal(pr.root, sibling + ' (2)');
    assert.deepEqual(fs.readdirSync(sibling), []);
    const next = path.join(dir, '新位置');
    fs.mkdirSync(next);
    const moved = path.join(next, '入口.' + type);
    fs.renameSync(file, moved);
    assert.throws(() => Explorer.resolve(moved), /找不到工程文件夹/);
    fs.renameSync(pr.root, path.join(next, path.basename(pr.root)));
    const again = Explorer.open(Explorer.resolve(moved));
    assert.deepEqual(again.scripts, pr.scripts);
    assert.equal(again.projectType, type);
    assert.equal(fs.readdirSync(next).length, 2);
  });
}

test('Explorer: selecting a script or asset resolves its owner, only a matching script gets focus', t => {
  const dir = temporary(t);
  const pr = Project.create(dir, '项目', 'sample', '1280,720', 'start', 'cpymo');
  const script = path.join(pr.root, 'src', 'ending.ykm');
  const focus = Explorer.resolve(script);
  assert.equal(focus.root, pr.root);
  assert.equal(Explorer.script(focus, pr), 'ending');
  for (const item of [dir, pr.root, path.dirname(script), path.join(pr.root, 'bg', 'canvas.png'), path.join(pr.root, 'gameconfig.txt')]) {
    const target = Explorer.resolve(item);
    assert.equal(target.root, pr.root);
    assert.equal(Explorer.script(target, pr), undefined);
  }
});

test('Explorer: reject unrelated, malformed, external, changed or hard-linked entries', t => {
  const dir = temporary(t);
  const file = path.join(dir, 'test.pymo');
  fs.writeFileSync(file, '');
  const target = Explorer.resolve(file);
  fs.writeFileSync(file, 'preserve');
  assert.throws(() => Explorer.open(target), /入口文件已改变/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'preserve');
  assert.throws(() => Explorer.resolve(file), /入口文件无效/);
  for (const directory of ['..', '../test', dir]) {
    fs.writeFileSync(file, JSON.stringify({ studioProject: 1, projectType: 'pymo', directory }));
    assert.throws(() => Explorer.resolve(file), /入口文件无效/);
  }
  const other = path.join(dir, 'notes.txt');
  fs.writeFileSync(file, '');
  fs.linkSync(file, other);
  assert.throws(() => Explorer.resolve(other), /未找到所属工程/);
  assert.throws(() => Explorer.open(Explorer.resolve(file)), /硬链接/);
  assert.equal(fs.statSync(other).size, 0);
});
