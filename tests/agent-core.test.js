'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync } = require('fflate');
const { run } = require('../studio/agent-core');
const Project = require('../studio/project');
const Lock = require('../studio/project-lock');

async function fixture(t, template = 'branch', agentCreate = false) {
  const base = fs.mkdtempSync(path.join(__dirname, 'agent-'));
  const root = path.join(base, '灯塔 之夜');
  t.after(() => {
    if (
      path.dirname(fs.realpathSync(base)) === fs.realpathSync(__dirname) &&
      /^agent-[a-z0-9]{6}$/i.test(path.basename(base))
    )
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  });
  const call = (action, args) => run(root, action, args);
  if (!agentCreate) Project.create(base, path.basename(root), template);
  const info = agentCreate ? await call('create', { template }) : await call('inspect');
  return { root, base, info, call, at: (file) => path.join(root, file) };
}

async function apply(call, action, changes) {
  const { diff } = await call(action, changes);
  return call(action, { ...changes, dryRun: false, reviewId: diff.reviewId });
}

test('Creation persists a diff and refuses collisions', async (t) => {
  const { root, base, call, info, at } = await fixture(t, 'branch', true);
  const { diff } = info;
  assert.equal(diff.status, 'applied');
  assert.equal(diff.check.errors, 0);
  assert(diff.files.some((f) => f.path === 'script/start.txt' && f.additions > 0));
  assert(diff.files.some((f) => f.path === 'bg/logo2.png' && f.size > 0));
  assert.deepEqual(JSON.parse(fs.readFileSync(at(diff.packagePath), 'utf8')), diff);
  await assert.rejects(call('create'), { code: 'ALREADY_EXISTS' });
  assert.deepEqual(fs.readdirSync(base), [path.basename(root)]);
});

test('Paged script and asset reads leave a legacy project untouched', async (t) => {
  const { call, info, at } = await fixture(t);
  fs.unlinkSync(at('.pymo-studio.json'));
  const snapshot = await call('inspect');
  assert.equal(snapshot.config.gametitle, '灯塔 之夜');
  assert.deepEqual(snapshot.scripts, info.scripts);
  assert.equal(snapshot.assets.folders.bg, 2);
  const first = await call('read', { script: 'start', limit: 2 });
  const rest = await call('read', { script: 'start', start: first.nextStart });
  assert.equal(first.nextStart, 3);
  assert.equal(rest.nextStart, null);
  assert.equal(first.hash, info.scripts[0].hash);
  assert.equal(first.text + rest.text, Project.readText(at('script/start.txt')).text);
  const page = await call('assets', { folder: 'bg', query: 'LOGO', limit: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.nextOffset, 1);
  assert.equal(page.items[0].url, undefined);
  assert.equal(fs.existsSync(at('.pymo-studio.json')), false);
  assert.equal(fs.existsSync(at('.pymo-history')), false);
  assert.equal(fs.existsSync(at('.pymo-studio.lock')), false);
});

test('Interpreter distinguishes choice, end, step budget, bad index and script error', async (t) => {
  const { call, at } = await fixture(t);
  const menu = await call('preview');
  assert.equal(menu.status, 'choice');
  assert.deepEqual(menu.choices, ['向左', '向右']);
  for (const index of [0, 1]) {
    const route = await call('preview', { choices: [index] });
    assert.equal(route.status, 'ended');
    assert.equal(route.usedChoices, 1);
    assert(route.frames.some((frame) => frame.text.includes(index ? '右边' : '左边')));
  }
  assert.equal((await call('preview', { steps: 1 })).status, 'limit');
  await assert.rejects(call('preview', { choices: [2] }), { code: 'INVALID_CHOICE' });
  fs.writeFileSync(at('script/start.txt'), '#goto UNKNOWN');
  assert.equal((await call('preview')).status, 'error');
  assert.equal((await call('check')).valid, false);
  await assert.rejects(call('export'), { code: 'VALIDATION_ERROR' });
  assert.equal(fs.existsSync(at('dist')), false);
});

test('Dry run and lock contention do not write; a committed edit backs up only the target and rejects stale retries', async (t) => {
  const { call, at, root } = await fixture(t, 'sample');
  const { hash, text } = await call('read', { script: 'start' });
  const args = {
    script: 'start',
    hash,
    text: '#say 新开场\r\n' + text,
    reason: '交代故事发生的时间。',
  };
  const { diff } = await call('write', args);
  const commit = { ...args, dryRun: false, reviewId: diff.reviewId };
  assert.equal(diff.status, 'preview');
  assert.equal(diff.files.length, 1);
  assert.equal(diff.files[0].reason, args.reason);
  assert.equal(diff.files[0].path, 'script/start.txt');
  assert.equal(diff.files[0].hunks[0].newStart, 1);
  assert.match(diff.files[0].patch, /^\+#say 新开场$/m);
  const lock = Lock.acquire(root);
  try {
    assert.equal((await call('inspect')).lockFilePresent, true);
    const preview = await call('write', args);
    assert(preview.changed && preview.dryRun && !preview.saved);
    await assert.rejects(call('write', commit), { code: 'PROJECT_LOCKED' });
    await assert.rejects(call('export'), { code: 'PROJECT_LOCKED' });
    lock.assert();
    assert.equal(fs.existsSync(at('.pymo-history')), false);
    assert.equal(fs.existsSync(at('dist')), false);
  } finally {
    lock.release();
  }
  await assert.rejects(call('write', { ...commit, reviewId: undefined }), {
    code: 'REVIEW_REQUIRED',
  });
  await assert.rejects(call('write', { ...commit, reason: '另一个理由。' }), {
    code: 'REVIEW_CONFLICT',
  });
  assert.equal(fs.existsSync(at('.pymo-history')), false);
  const saved = await call('write', commit);
  assert(saved.saved && saved.hash !== hash);
  assert.equal(saved.hash, Project.readText(at('script/start.txt')).hash);
  const history = Project.history({ root }, 'start');
  assert.equal(history.length, 1);
  assert.equal(Project.history({ root }, 'start', history[0]), text);
  assert.deepEqual(fs.readdirSync(at('.pymo-history/' + history[0])), [
    'agent-diff.json',
    'script-start.txt',
  ]);
  assert.equal(saved.diff.version, history[0]);
  assert.equal(saved.diff.reviewId, diff.reviewId);
  assert.deepEqual(JSON.parse(fs.readFileSync(at(saved.diff.packagePath), 'utf8')), saved.diff);
  assert.deepEqual(await call('diff', { version: history[0] }), saved.diff);
  await assert.rejects(call('write', commit), { code: 'HASH_CONFLICT' });
  assert.equal((await call('write', { ...commit, hash: saved.hash })).saved, false);
  assert.equal(fs.existsSync(at('.pymo-studio.lock')), false);
});

test('Literal edits require one unique match and preserve untouched lines and dollar tokens', async (t) => {
  const { call } = await fixture(t);
  const { hash, text } = await call('read', { script: 'start' });
  const args = {
    script: 'start',
    hash,
    find: '向左\r\n向右',
    replace: '左 $&\n右 $$',
    reason: '调整选项文字。',
  };
  const commit = (extra) => call('write', { ...args, dryRun: false, ...extra });
  await assert.rejects(commit({ find: '' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(commit({ text: '#say 不允许' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(commit({ find: '不存在' }), { code: 'NO_MATCH' });
  await assert.rejects(commit({ find: '#say' }), { code: 'MULTIPLE_MATCHES' });
  await assert.rejects(commit({ script: 'next', hash: 'new' }), { code: 'INVALID_ARGUMENT' });
  assert.equal((await call('write', args)).saved, false);
  assert.equal((await apply(call, 'write', args)).saved, true);
  const result = await call('read', { script: 'start' });
  assert.equal(
    result.text,
    text.replace('向左\n向右', () => args.replace),
  );
  await assert.rejects(commit(), { code: 'HASH_CONFLICT' });
});

test('The complete candidate project must pass even when an error predates the edit', async (t) => {
  const { at, call } = await fixture(t, 'blank');
  fs.writeFileSync(at('script/start.txt'), '#change 终章\n#goto MISS\n');
  const args = { script: '终章', text: '#say 夜明け。', hash: 'new', reason: '创建结尾剧本。' };
  const planned = await call('write', args);
  assert.equal(planned.errors, 1);
  assert.equal(planned.diff.status, 'rejected');
  assert.equal(fs.existsSync(at('script/终章.txt')), false);
  await assert.rejects(
    call('write', { ...args, dryRun: false, reviewId: planned.diff.reviewId }),
    (error) =>
      error.code === 'VALIDATION_ERROR' &&
      error.details.issues[0].code === 'MISSING_LABEL' &&
      error.details.issues[0].line === 2 &&
      error.details.issues[0].path === 'script/start.txt' &&
      error.details.diff.reviewId === planned.diff.reviewId,
  );
  assert.equal(fs.existsSync(at('script/终章.txt')), false);
  assert.equal(fs.existsSync(at('.pymo-history')), false);
  const { hash, text } = await call('read', { script: 'start' });
  await assert.rejects(
    call('write', {
      script: 'start',
      hash,
      text: '#say 开始。\n' + text,
      dryRun: false,
      reason: '开头加入一句对白。',
    }),
    { code: 'VALIDATION_ERROR' },
  );
  assert.equal(Project.readText(at('script/start.txt')).hash, hash);
  const fixed = await apply(call, 'write', {
    script: 'start',
    hash,
    text: '#say 开始。',
    reason: '修复无效跳转。',
  });
  assert.equal(fixed.errors, 0);
  const undo = {
    script: 'start',
    hash: fixed.hash,
    version: fixed.diff.version,
    reason: '确认旧版能否恢复。',
  };
  const undoPlan = await call('revert', undo);
  assert.equal(undoPlan.errors, 2);
  await assert.rejects(apply(call, 'revert', undo), { code: 'VALIDATION_ERROR' });
  assert.equal(Project.readText(at('script/start.txt')).hash, fixed.hash);
  await apply(call, 'write', args);
  assert.equal((await call('read', { script: args.script })).text, args.text);
});

test('A review goes stale when a different script changes; revert restores exact historic bytes', async (t) => {
  const { at, call, root } = await fixture(t, 'blank');
  const file = at('script/start.txt');
  const original = Buffer.from('\uFEFF#say 旧开头。\r\n', 'utf16le');
  fs.writeFileSync(file, original);
  const { hash } = await call('read', { script: 'start' });
  const args = { script: 'start', hash, text: '#say 新开头。\n', reason: '替换开场对白。' };
  const { diff } = await call('write', args);
  fs.writeFileSync(at('script/other.txt'), '#say 另一场戏。');
  await assert.rejects(call('write', { ...args, dryRun: false, reviewId: diff.reviewId }), {
    code: 'REVIEW_CONFLICT',
  });
  assert.deepEqual(fs.readFileSync(file), original);
  const written = await apply(call, 'write', args);
  assert.equal(written.diff.files[0].beforeCodec, 'utf16-le');
  const revert = {
    script: 'start',
    hash: written.hash,
    version: written.diff.version,
    reason: '恢复原开场。',
  };
  const undone = await apply(call, 'revert', revert);
  assert.deepEqual(fs.readFileSync(file), original);
  assert.equal(undone.hash, hash);
  assert.equal(undone.diff.targetVersion, written.diff.version);
  const doc = Project.open(root);
  Project.save(doc, {
    ...Project.view(doc),
    scripts: { ...doc.scripts, start: '#say 手动保存。' },
  });
  const history = await call('diff', { script: 'start', limit: 1 });
  assert.equal(history.versions[0].operation, 'studio-save');
  assert.equal(history.nextOffset, 1);
  const studioVersion = history.versions[0].version;
  assert((await call('diff')).versions.some(({ version }) => version === studioVersion));
  const studioDiff = await call('diff', { script: 'start', version: studioVersion });
  assert.match(studioDiff.files[0].patch, /\+#say 旧开头。/);
  await apply(call, 'revert', {
    ...revert,
    hash: doc.meta.get('start').hash,
    version: studioVersion,
  });
  assert.deepEqual(fs.readFileSync(file), original);
});

test('Reverting an added script previews deletion and can be reverted again', async (t) => {
  const { at, call } = await fixture(t, 'blank');
  const script = '番外';
  const added = await apply(call, 'write', {
    script,
    hash: 'new',
    text: '#say 番外',
    reason: '新增番外。',
  });
  const revert = { script, hash: added.hash, version: added.diff.version, reason: '移除番外。' };
  const { diff } = await call('revert', revert);
  assert.equal(diff.files[0].status, 'deleted');
  assert.match(diff.files[0].patch, /\+\+\+ \/dev\/null/);
  assert.equal(fs.existsSync(at('script/番外.txt')), true);
  const removed = await call('revert', { ...revert, dryRun: false, reviewId: diff.reviewId });
  assert.equal(removed.hash, 'new');
  assert.equal(fs.existsSync(at('script/番外.txt')), false);
  await apply(call, 'revert', {
    script,
    hash: 'new',
    version: removed.diff.version,
    reason: '恢复番外。',
  });
  assert.equal((await call('read', { script })).text, '#say 番外');
});

test('Export uses an isolated numbered destination and omits history and lock files', async (t) => {
  const { call, at } = await fixture(t, 'blank');
  const { hash } = await call('read', { script: 'start' });
  await apply(call, 'write', {
    script: 'start',
    hash,
    text: '#say 你好。',
    reason: '准备导出示例。',
  });
  const first = await call('export');
  assert.equal(path.dirname(first.path), at('dist'));
  const files = unzipSync(fs.readFileSync(first.path));
  assert(files['script/start.txt']);
  assert(!Object.keys(files).some((name) => /lock|history|dist/.test(name)));
  assert.equal(first.diff.status, 'applied');
  assert.equal(first.diff.files[0].path, 'dist/' + path.basename(first.path));
  assert.notEqual((await call('export')).path, first.path);
  for (const kind of ['folder', 'pak', 'android']) {
    const output = await call('export', { kind });
    assert.equal(Project.open(output.path).scripts.start, '#say 你好。');
  }
});

test('Invalid edits, oversized payloads, linked exports and linked project roots are rejected', async (t) => {
  const { call, root, base, at } = await fixture(t);
  const change = {
    script: '../outside',
    hash: 'new',
    text: 'no',
    dryRun: false,
    reason: '测试输入校验。',
  };
  await assert.rejects(call('write', change));
  await assert.rejects(call('write', { ...change, script: 'start', dryRun: 'false' }), {
    code: 'INVALID_ARGUMENT',
  });
  await assert.rejects(call('write', { ...change, script: 'next', text: '大'.repeat(400000) }), {
    code: 'LIMIT_EXCEEDED',
  });
  assert.equal(fs.existsSync(at('outside.txt')), false);
  const alias = path.join(base, '别名');
  fs.symlinkSync(root, alias, 'junction');
  await assert.rejects(run(alias, 'inspect'), { code: 'INVALID_PATH' });
  const outside = path.join(base, '独立目录');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, at('dist'), 'junction');
  await assert.rejects(call('export'), /链接/);
  assert.deepEqual(fs.readdirSync(outside), []);
});
