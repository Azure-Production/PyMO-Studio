'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { resolveGameRoot } = require('../studio/open-root');

test('opening a wrapper only resolves a single direct project, with the selected root taking priority', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-root-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = (name, folder) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, 'gameconfig.txt'), 'startscript,start');
    return dir;
  };
  project('extra/deeper', 'script');
  assert.equal(resolveGameRoot(root), root);
  const game = project('遊戲', 'script');
  assert.equal(resolveGameRoot(root), game);
  project('source', 'src');
  assert.throws(() => resolveGameRoot(root), /多个游戏工程/);
  fs.writeFileSync(path.join(root, 'gameconfig.txt'), 'startscript,start');
  assert.equal(resolveGameRoot(root), root);
});
