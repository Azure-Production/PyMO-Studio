'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Y = require('../studio/yukimi');
const Project = require('../studio/project');
const Engine = require('../studio/engine');

const nativeCompiler = process.platform === 'darwin' && process.env.PYMO_YKMC;
if (nativeCompiler) {
  assert(path.isAbsolute(nativeCompiler), 'PYMO_YKMC must be an absolute executable path');
  assert(fs.existsSync(nativeCompiler), 'PYMO_YKMC must exist');
  assert(fs.statSync(nativeCompiler).isFile(), 'PYMO_YKMC must be a file');
  fs.accessSync(nativeCompiler, fs.constants.X_OK);
}
const compilerTest = { skip: !((process.platform === 'win32' && process.arch === 'x64') || nativeCompiler) };
function template(t) {
  const parent = fs.mkdtempSync(path.join(__dirname, 'ykm-'));
  const root = path.join(parent, '剧本 源码');
  t.after(() => {
    if (
      path.dirname(fs.realpathSync(parent)) === fs.realpathSync(__dirname) &&
      /^ykm-[a-z0-9]{6}$/i.test(path.basename(parent))
    )
      fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  });
  const put = (name, text) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  put('gameconfig.txt', '\uFEFFgametitle,雨过天晴\nstartscript,startup\nimagesize,1024,768\n');
  put('src/startup.ykm', '- scene "startup"\n你好，世界！\n@change "ending"\n');
  put('src/ending.ykm', require('iconv-lite').encode('- scene "ending"\n再见！\n', 'gbk'));
  put('project-config.pipe', 'invalid custom build script');
  return { root, parent, put };
}

test('Open the source, not its build; neither detection nor inspection mutates templates', (t) => {
  const { root, put } = template(t);
  const before = fs.readdirSync(root);
  const source = Project.open(Y.resolveRoot(root));
  assert.equal(source.projectType, 'cpymo');
  assert.match(source.scripts.startup, /^- scene/);
  assert.deepEqual(fs.readdirSync(root), before);
  assert.throws(() => Project.open(root, { projectType: 'pymo' }), /CPyMO/);
  put('build/gameconfig.txt', 'gametitle,成品\n');
  put('build/script/start.txt', '#say 已构建\n');
  assert.equal(Y.resolveRoot(root), root);
  const compiled = Project.open(path.join(root, 'build'));
  assert.equal(compiled.projectType, 'pymo');
  assert.equal(compiled.scripts.start, '#say 已构建\n');
  put('script/startup.txt', '#say 普通工程');
  assert.equal(Y.resolveRoot(root), root);
});

test('Agent reads .ykm source and rejects invalid edits without touching the project', compilerTest, async t => {
  const { root } = template(t);
  const { run } = require('../studio/agent-core');
  const info = await run(root, 'inspect');
  assert.equal(info.projectType, 'cpymo');
  const read = await run(root, 'read', { script: 'startup' });
  assert.match(read.text, /^- scene/);
  assert.equal(read.path, 'src/startup.ykm');
  const edit = { script: 'startup', hash: read.hash, text: '#say wrong format', reason: '拦截格式错误' };
  const trial = await run(root, 'write', edit);
  assert.equal(trial.issues[0].code, 'YUKIMI_COMPILE');
  assert.equal(trial.diff.status, 'rejected');
  await assert.rejects(run(root, 'write', { ...edit, dryRun: false, reviewId: trial.diff.reviewId }), { code: 'VALIDATION_ERROR' });
  assert.equal((await run(root, 'read', { script: 'startup' })).hash, read.hash);
  const route = await run(root, 'preview');
  assert.equal(route.frames[0].text, '你好，世界！');
  assert.equal(route.frames[0].path, 'src/startup.ykm');
  assert.equal(route.frames[0].line, 2);
  assert.equal(route.frames[1].text, '再见！');
  assert.equal(fs.existsSync(path.join(root, '.pymo-history')), false);
  assert.equal(fs.existsSync(path.join(root, 'script')), false);
});

test('Agent compiles CPyMO source, tracks only .ykm changes, and publishes a runnable copy', compilerTest, async t => {
  const { parent } = template(t);
  const root = path.join(parent, '源剧本');
  const { dispatch } = require('../studio/agent-tools');
  const call = (action, args, write = false) => dispatch(root, 'pymo_' + action, args, write);
  const created = await call('create', { projectType: 'cpymo' }, true);
  assert.equal(created.projectType, 'cpymo');
  assert.ok(created.diff.files.find(f => f.path === 'src/start.ykm').patch.includes('- scene'));
  assert.match((await call('reference', { command: '@bg' })).syntax, /^@bg filename/);
  const script = 'start', file = path.join(root, 'src/start.ykm');
  const before = fs.readFileSync(file);
  const { hash } = await call('read', { script });
  const edit = { script, hash, reason: '添加主角和选项', text: [
    '- scene "start"', '@__define_character a "主角"', 'a:走哪边？',
    '@sel "左"', '@sel "右"', '@sel_do', '@if_sel 0', '向左。', '@else', '向右。', '@endif', '',
  ].join('\n') };
  const trial = await call('validate', edit);
  assert.equal(trial.valid, true);
  assert.equal(trial.diff.files[0].path, 'src/start.ykm');
  assert.deepEqual(fs.readFileSync(file), before);
  const commit = { ...edit, dryRun: false, reviewId: trial.diff.reviewId };
  await assert.rejects(call('write', commit), { code: 'INVALID_ARGUMENT' });
  const saved = await call('write', commit, true);
  assert.equal(fs.readFileSync(file, 'utf8'), edit.text);
  const version = saved.diff.version;
  assert.deepEqual(fs.readFileSync(path.join(root, '.pymo-history', version, 'script-start.ykm')), before);
  assert.equal((await call('diff', { script })).versions[0].version, version);
  assert.equal((await call('search_script', { speaker: '主角' })).items[0].line, 3);
  assert.equal((await call('search_script', { command: '@sel' })).total, 2);
  assert.equal((await call('search_script', { label: 'start' })).items[0].line, 1);
  for (const [i, direction] of ['左', '右'].entries()) {
    const route = await call('simulate_branch', { choices: [i] });
    assert.equal(route.status, 'ended');
    assert.equal(route.decisions[0].line, 6);
    assert.ok(route.frames.some(frame => frame.text === '向' + direction + '。' && frame.line === 8 + i*2));
  }
  const output = await call('export', { kind: 'folder' }, true);
  assert.equal(Project.open(output.path).projectType, 'pymo');
  assert.match(Project.open(output.path).scripts.start, /#say 主角,走哪边？/);
  assert.equal(fs.existsSync(path.join(root, 'script')), false);
  const undo = { script, hash: saved.hash, version, reason: '恢复原版' };
  const preview = await call('revert', undo, true);
  await call('revert', { ...undo, dryRun: false, reviewId: preview.diff.reviewId }, true);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('Agent reports source lines, protects mixed script inputs and never runs a custom pipe', compilerTest, async t => {
  const { root, put } = template(t);
  const { run } = require('../studio/agent-core');
  const call = (action, args) => run(root, action, args);
  put('script/extra.txt', '#say 补充剧本。\n');
  put('src/startup.ykm', '- scene "startup"\n\n@unknown_macro\n');
  const invalid = await call('check');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.issues[0].path, 'src/startup.ykm');
  assert.equal(invalid.issues[0].line, 3);
  assert.equal((await call('simulate_branch')).status, 'error');
  assert.equal((await call('search_script', { command: '@unknown_macro' })).items[0].line, 3);
  put('src/prose.ykm', '- scene "$init"\n@__define_character c0 "冬青"\n- scene "prose"\n@__text_begin --character "c0"\n@__text_type "#1"\n@__text_end false\n');
  const literal = await call('search_script', { command: 'say', speaker: '冬青' });
  assert.equal(literal.items[0].path, 'src/prose.ykm');
  assert.equal(literal.items[0].line, 5);
  const { hash } = await call('read', { script: 'startup' });
  const edit = { script: 'startup', hash, reason: '替换无效宏', find: '@unknown_macro', replace: '@bg "missing"' };
  const issue = (await call('write', edit)).issues.find(i => i.code === 'MISSING_ASSET');
  assert.equal(issue.path, 'src/startup.ykm');
  assert.equal(issue.line, 3);
  edit.replace = '新开头。';
  const { diff } = await call('write', edit);
  assert.equal(diff.check.valid, true);
  put('script/extra.txt', '#say 另一个补充剧本。\n');
  await assert.rejects(call('write', { ...edit, dryRun: false, reviewId: diff.reviewId }), { code: 'REVIEW_CONFLICT' });
  assert.equal((await call('read', { script: 'startup' })).hash, hash);
});

test('New source templates, dirty preview, source history, errors and mixed editable copies', compilerTest, async t => {
  const { parent } = template(t);
  for (const kind of ['sample', 'blank']) {
    const project = Project.create(parent, '新作', kind, '1280,720', 'start', 'cpymo');
    const doc = Project.view(project);
    assert.equal(doc.projectType, 'cpymo');
    assert.equal(doc.scriptFolder, 'src');
    assert.equal(doc.scriptExtension, '.ykm');
    const source = path.join(project.root, 'src/start.ykm');
    const marker = JSON.parse(fs.readFileSync(path.join(project.root, '.pymo-studio.json'), 'utf8'));
    assert.equal(marker.projectType, 'cpymo');
    const compiled = await Y.compileScripts(project, doc, parent);
    assert.deepEqual(Engine.check(compiled, doc.config, doc.assets), []);
    assert.ok(Engine.create(compiled, doc.config).next().text);
    const original = fs.readFileSync(source, 'utf8');
    const edited = { ...doc, scripts: { ...doc.scripts, start: '- scene "start"\n未保存的对白。\n' } };
    const preview = await Y.compileScripts(project, edited, parent);
    assert.match(preview.start, /未保存的对白/);
    assert.equal(fs.readFileSync(source, 'utf8'), original);
    assert.equal(fs.existsSync(path.join(project.root, 'script/start.txt')), false);
    const failed = { ...edited, scripts: { start: '- scene "start"\n@unknown_macro\n' } };
    await assert.rejects(Y.compileScripts(project, failed, parent), e =>
      e.issues[0].line === 2 && e.issues[0].file === 'start' && e.issues[0].message.includes('unknown_macro'));
    assert.equal(Project.save(project, edited), 1);
    assert.equal(fs.readFileSync(source, 'utf8'), edited.scripts.start);
    const [revision] = Project.history(project, 'start');
    assert.equal(Project.history(project, 'start', revision), original);
    fs.mkdirSync(path.join(project.root, 'script'));
    fs.writeFileSync(path.join(project.root, 'script/bonus.txt'), '#say 额外剧本');
    const copy = await require('../studio/publish')({ project, doc: edited, parent, kind: 'copy' });
    const reopened = Project.open(copy.path);
    assert.equal(reopened.projectType, 'cpymo');
    assert.equal(reopened.scripts.start, edited.scripts.start);
    const playable = Project.open(await Y.compile(copy.path, null, parent));
    assert.equal(playable.projectType, 'pymo');
    assert.equal(playable.scripts.bonus, '#say 额外剧本');
    assert.match(playable.scripts.start, /未保存的对白/);
  }
});

test(
  'Bundled ykmc produces a playable independent copy with assets and no build tools',
  compilerTest,
  async (t) => {
    const { root, parent, put } = template(t);
    put('bg/sea.png', fs.readFileSync(path.join(__dirname, '../studio/icon.png')));
    put('script/bonus.txt', '#say 番外');
    put('build/script/startup.txt', '#say 不应被覆盖');
    const dest = await Y.compile(root, null, parent);
    const game = Project.open(dest);
    assert.equal(game.config.imagesize, '1024,768');
    assert.equal(game.config.gametitle, '雨过天晴');
    assert.equal(game.scripts.bonus, '#say 番外');
    assert.deepEqual(Engine.check(game.scripts, game.config, game.assets), []);
    const player = Engine.create(game.scripts, game.config);
    assert.equal(player.next().text, '你好，世界！');
    assert.equal(player.next().text, '再见！');
    assert.equal(game.assets[0].file, 'sea.png');
    for (const name of ['src', 'project-config.pipe', 'libpymo.ykm', 'ykmc', 'ykmc.exe', 'build'])
      assert.equal(fs.existsSync(path.join(dest, name)), false);
    assert.equal(
      fs.readFileSync(path.join(root, 'build/script/startup.txt'), 'utf8'),
      '#say 不应被覆盖',
    );
    assert.notEqual(await Y.compile(root, null, parent), dest);
  },
);

test(
  'Compiler diagnostics identify the failing script and leave no incomplete copy',
  compilerTest,
  async (t) => {
    const { root, parent, put } = template(t);
    put('src/ending.ykm', '- scene "ending"\n@unknown_macro\n');
    await assert.rejects(Y.compile(root, null, parent), /ending\.ykm[\s\S]*unknown_macro/);
    assert.deepEqual(fs.readdirSync(parent), [path.basename(root)]);
  },
);

test('Reject ambiguous names, missing start scripts, and output inside the source', async (t) => {
  const { root, parent, put } = template(t);
  await assert.rejects(Y.compile(root, null, root), /工程之外/);
  put('gameconfig.txt', 'startscript,missing');
  await assert.rejects(Y.compile(root, null, parent), /入口剧本：missing/);
  put('script/Startup.txt', '#say 混用');
  await assert.rejects(Y.compile(root, null, parent), /重名/);
});
