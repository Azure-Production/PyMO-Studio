'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync } = require('fflate');
const Project = require('../studio/project');
const publish = require('../studio/publish');
const { store } = require('../studio/autosave');

const picture = (file) => fs.readFileSync(path.join(__dirname, '../studio', file));
const original = picture('icon.png');
const replacement = picture('defaults/canvas.png');
const external = picture('defaults/splash.png');
const asUrl = (png) => 'data:image/png;base64,' + png.toString('base64');

function fixture(t, fields = 'gametitle,旧标题\\n原作小组', withCover = true) {
  const parent = fs.mkdtempSync(path.join(__dirname, 'game-info-'));
  t.after(() => {
    if (path.dirname(fs.realpathSync(parent)) === fs.realpathSync(__dirname) &&
        /^game-info-[\w-]{6}$/.test(path.basename(parent))) {
      fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  const root = path.join(parent, '原工程');
  const config = path.join(root, 'gameconfig.txt');
  const icon = path.join(root, 'icon.png');
  fs.mkdirSync(path.join(root, 'script'), { recursive: true });
  fs.mkdirSync(path.join(root, 'bg'));
  fs.writeFileSync(path.join(root, 'bg', 'sky.png'), external);
  fs.writeFileSync(path.join(root, 'script', 'start.txt'), '#bg sky\n#say 夜色渐深。\n');
  fs.writeFileSync(config, '# 保留注释\n' + fields + '\ncustom,42\nstartscript,start\n');
  if (withCover) fs.writeFileSync(icon, original);
  const project = Project.open(root);
  const doc = {
    scripts: { ...project.scripts },
    config: { ...project.config, gametitle: '潮汐', gameauthor: '远岸制作组' },
    cover: asUrl(replacement),
  };
  return { parent, root, config, icon, project, doc };
}

function checkMetadata(pr) {
  assert.equal(pr.config.gametitle, '潮汐');
  assert.equal(pr.config.gameauthor, '远岸制作组');
  assert.ok(pr.cover === asUrl(replacement), '替换后的封面应与原始 PNG 一致');
  assert.match(pr.raw.text, /^# 保留注释$/m);
  assert.match(pr.raw.text, /^custom,42$/m);
  assert.match(pr.raw.text, /^gametitle,潮汐\\n远岸制作组$/m);
}

test('game info reads PyMO title lines, saves together and archives previous files', (t) => {
  const { root, config, project, doc } = fixture(t);
  const oldConfig = fs.readFileSync(config);
  assert.equal(project.config.gametitle, '旧标题');
  assert.equal(project.config.gameauthor, '原作小组');
  assert.ok(Project.view(project).cover === asUrl(original));
  Project.save(project, doc);
  checkMetadata(Project.open(root));
  assert.ok(Project.view(project).cover === doc.cover);
  assert.equal(Project.save(project, doc), 0);
  const history = path.join(root, '.pymo-history');
  const revisions = fs.readdirSync(history);
  assert.equal(revisions.length, 1);
  const backup = (file) => fs.readFileSync(path.join(history, revisions[0], file));
  assert.ok(backup('icon.png').equals(original));
  assert.ok(backup('gameconfig.txt').equals(oldConfig));

  Project.save(project, { ...doc, config: { ...doc.config, gameauthor: '' }, cover: asUrl(original) });
  const reopened = Project.open(root);
  assert.equal(reopened.config.gametitle, '潮汐');
  assert.ok(!reopened.config.gameauthor);
  assert.match(reopened.raw.text, /^gametitle,潮汐$/m);
  assert.ok(reopened.cover === asUrl(original));
});

test('a separate author field can be cleared and a missing icon can be added', (t) => {
  const { project, root, doc } = fixture(t, 'gametitle,单行标题\ngameauthor,旧署名', false);
  assert.equal(project.config.gameauthor, '旧署名');
  assert.equal(Project.view(project).cover, null);
  Project.save(project, { ...doc, config: { ...project.config, gameauthor: '' } });
  const reopened = Project.open(root);
  assert.doesNotMatch(reopened.raw.text, /旧署名/);
  assert.ok(!reopened.config.gameauthor);
  assert.ok(reopened.cover === doc.cover);
});

test('external cover changes block combined saves before any config or script write', (t) => {
  const { icon, config, project, doc, root } = fixture(t);
  const before = fs.readFileSync(config);
  fs.writeFileSync(icon, external);
  doc.scripts.start = '#say 新对白';
  assert.throws(() => Project.save(project, doc), /封面|icon[.]png/);
  assert.ok(fs.readFileSync(config).equals(before));
  assert.ok(fs.readFileSync(icon).equals(external));
  assert.equal(Project.open(root).scripts.start, '#bg sky\n#say 夜色渐深。\n');
});

for (const kind of ['copy', 'zip', 'pak']) {
  test(kind + ' exports unsaved game info without writing back to the source', async (t) => {
    const { project, doc, parent, icon, config } = fixture(t);
    const before = fs.readFileSync(config);
    const out = await publish({ project, doc, parent, kind });
    assert.ok(path.basename(out.path).startsWith('潮汐 - '));
    if (kind === 'zip') {
      const files = unzipSync(fs.readFileSync(out.path));
      assert.ok(Buffer.from(files['icon.png']).equals(replacement));
      assert.match(Project.decode(files['gameconfig.txt']).text, /^gametitle,潮汐\\n远岸制作组$/m);
    } else {
      const exported = Project.open(out.path);
      checkMetadata(exported);
      if (kind === 'pak') assert.ok(exported.packed.includes('bg'));
    }
    assert.ok(fs.readFileSync(icon).equals(original));
    assert.ok(fs.readFileSync(config).equals(before));
  });
}

test('a cover-only draft survives reopening and reports a conflicting disk image', (t) => {
  const { parent, project, root, icon, doc } = fixture(t);
  const snapshots = store(path.join(parent, 'drafts'));
  snapshots.save(project, { scripts: {}, config: null, removed: [], file: 'start', cover: doc.cover });
  const draft = snapshots.load(Project.open(root));
  assert.ok(draft && draft.cover === doc.cover);
  assert.equal(draft.conflict, false);
  fs.writeFileSync(icon, external);
  const conflicted = snapshots.load(Project.open(root));
  assert.equal(conflicted.conflict, true);
  assert.ok(conflicted.cover === doc.cover);
  assert.ok(fs.readFileSync(icon).equals(external));
});
