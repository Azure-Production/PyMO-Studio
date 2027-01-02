'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepare } = require('../studio/debug-source');
const Engine = require('../studio/engine');

test('Debug prepares independent unsaved PyMO buffers and validates the entry', async () => {
  const project = { projectType: 'pymo' };
  const doc = { scripts: { start: '#set F1,7\n#say 草稿' },
    config: { startscript: 'start', gametitle: '调试', imagesize: '1280,720' } };
  const result = await prepare(project, doc);
  doc.scripts.start = '#say 之后的编辑';
  doc.config.startscript = 'missing';
  assert.equal(Engine.create(result.scripts, result.config).next().vars.F1, 7);
  assert.equal(result.config.startscript, 'start');
  assert.deepEqual(Object.keys(result.maps), []);
  await assert.rejects(prepare(project, doc), /入口/);
  await assert.rejects(prepare(project, { ...doc, scripts: { '../bad': '#say x' } }), /名称/);
  await assert.rejects(prepare(project, { ...doc, scripts: { start: '#say \0' } }), /无效/);
});

test('CPyMO debugging maps all unsaved chapters and leaves project/build files untouched',
  { skip: process.platform !== 'win32' || process.arch !== 'x64' }, async t => {
    const root = fs.mkdtempSync(path.join(__dirname, 'debug-source-'));
    t.after(() => {
      if (path.dirname(root) === __dirname && /^debug-source-[a-z0-9]{6}$/i.test(path.basename(root)))
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    });
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'script'));
    fs.mkdirSync(path.join(root, 'build'));
    const original = '- scene "start"\n磁盘版本。\n';
    fs.writeFileSync(path.join(root, 'src/start.ykm'), original);
    fs.writeFileSync(path.join(root, 'script/legacy.txt'), '#say 保留的旧剧本');
    fs.writeFileSync(path.join(root, 'build/keep.txt'), '已有产物');
    const project = { root, projectType: 'cpymo' };
    const doc = { config: { startscript: 'start', gametitle: '调试', imagesize: '1280,720' },
      scripts: { start: '- scene "start"\n尚未保存。\n@change "ending"\n',
        ending: '- scene "ending"\n终章草稿。\n' } };
    const pending = prepare(project, doc, root);
    doc.scripts.ending = '- scene "ending"\n后续修改。\n';
    const result = await pending;
    assert.match(result.scripts.start, /尚未保存/);
    assert.match(result.scripts.ending, /终章草稿/);
    assert.equal(result.scripts.legacy, '#say 保留的旧剧本');
    for (const name of ['start', 'ending']) {
      const row = result.scripts[name].split('\n').findIndex(line => line.startsWith('#say ')) + 1;
      assert.equal(result.maps[name][row], 2);
    }
    const vm = Engine.create(result.scripts, result.config);
    assert.equal(vm.next().text, '尚未保存。');
    assert.equal(vm.next().text, '终章草稿。');
    assert.equal(fs.readFileSync(path.join(root, 'src/start.ykm'), 'utf8'), original);
    assert.equal(fs.readFileSync(path.join(root, 'build/keep.txt'), 'utf8'), '已有产物');
    assert.deepEqual(fs.readdirSync(root).sort(), ['build', 'script', 'src']);
    await assert.rejects(prepare(project, { ...doc, scripts: { start: '- scene "start"\n@missing_macro' } }, root),
      error => error.issues?.[0]?.line === 2);
    assert.deepEqual(fs.readdirSync(root).sort(), ['build', 'script', 'src']);
  });
