'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { unzipSync } = require('fflate');
const exe = path.resolve(process.argv[2] || '../outputs/PyMO Studio/pymo-agent.exe');
const temp = fs.mkdtempSync(path.join(__dirname, 'e2e-agent-'));
const root = path.join(temp, "星夜 O'Brien");
function launch(args, input, status = 0) {
  const r = spawnSync(exe, args, {
    windowsHide: true,
    input,
    timeout: 30000,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  assert.equal(r.status, status, r.stderr + ' ' + r.stdout.slice(0, 400));
  return r.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
}
const cli = (action, args = [], input) => launch([action, '--project', root, ...args], input)[0];
function session(config, requests) {
  assert.equal(config.command, exe);
  const messages = [
    {
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'QA', version: '1' },
      },
    },
    { method: 'tools/list' },
    ...requests.map(([id, args]) => ({
      method: 'tools/call',
      params: { name: 'pymo_' + id, arguments: args },
    })),
  ];
  const wire = messages
    .map((m, id) => JSON.stringify({ jsonrpc: '2.0', id, ...m }) + '\n')
    .join('');
  const out = launch(config.args, wire);
  assert.equal(out.length, messages.length);
  assert.equal(out[0].result.serverInfo.version, require('./studio/package.json').version);
  return [
    out[1].result.tools.map((t) => t.name),
    ...out.slice(2).map((r) => r.error || r.result.structuredContent),
  ];
}
try {
  const profiles = cli('profiles').profiles;
  assert.deepEqual(profiles.map((p) => p.id), ['codex', 'claude', 'workbuddy', 'generic']);
  const readonly = JSON.parse(profiles.find((p) => p.id === 'generic').config).mcpServers.pymo;
  const editing = JSON.parse(
    cli('profiles', ['--write']).profiles.find((p) => p.id === 'claude').config,
  ).mcpServers.pymo;
  const [tools, created, script] = session(editing, [
    ['create', { template: 'branch' }],
    ['read', { script: 'start' }],
  ]);
  for (const id of ['write', 'revert', 'create', 'export']) assert(tools.includes('pymo_' + id));
  assert.equal(created.root, root);
  const [discovered, info] = session(readonly, [['inspect', {}]]);
  for (const id of ['check', 'resolve_asset', 'simulate_branch', 'search_script', 'diff', 'validate'])
    assert(discovered.includes('pymo_' + id));
  for (const id of ['write', 'revert', 'create', 'export']) assert(!discovered.includes('pymo_' + id));
  assert.equal(info.root, root);
  const buddy = profiles.find((p) => p.id === 'workbuddy');
  const userData = path.join(temp, 'settings');
  fs.mkdirSync(userData);
  const registration = require('./studio/agent-profiles').exportConfig(userData, root, exe, false, buddy.id);
  assert.deepEqual(registration.created, buddy.files);
  const buddyFile = fs.readFileSync(path.join(registration.directory, buddy.configFile), 'utf8');
  for (const name of ['.gitignore', '.workbuddy', '.codebuddy', '.codex', '.mcp.json', '.agents'])
    assert.ok(!fs.existsSync(path.join(root, name)), name + ' must not be created in the project');
  assert.equal(buddyFile.trim(), buddy.config);
  const [buddyTools, buddyInfo, buddyCheck] = session(JSON.parse(buddyFile).mcpServers.pymo, [
    ['inspect', {}],
    ['check', {}],
  ]);
  assert.equal(buddyInfo.root, root);
  assert.equal(buddyCheck.valid, true);
  assert.deepEqual(buddyTools, discovered);
  const buddyEdit = cli('profiles', ['--write']).profiles.find((p) => p.id === 'workbuddy');
  const writable = JSON.parse(buddyEdit.config).mcpServers.pymo;
  const genericWrite = JSON.parse(
    cli('profiles', ['--write']).profiles.find((p) => p.id === 'generic').config,
  ).mcpServers.pymo;
  const [full, game] = session(genericWrite, [['read', { script: 'start' }]]);
  assert.deepEqual(full, tools);
  assert.equal(game.hash, script.hash);
  const edit = {
    script: 'start',
    hash: script.hash,
    find: '故事从这里开始。',
    replace: '窗外下起了雨。',
    reason: '交代开幕的天气。',
  };
  const [safe, trial, denied, wrongRoot, attempt] = session(readonly, [
    ['validate', edit],
    ['write', { ...edit, dryRun: false }],
    ['inspect', { root: temp }],
    ['validate', { ...edit, dryRun: false }],
  ]);
  assert.deepEqual(safe, discovered);
  assert.equal(trial.changed, true);
  assert.equal(trial.saved, false);
  assert.equal(trial.diff.files[0].path, 'script/start.txt');
  assert.match(trial.diff.files[0].patch, /窗外下起了雨/);
  assert.equal(denied.code, -32602);
  assert.equal(wrongRoot.code, 'INVALID_ARGUMENT');
  assert.equal(attempt.code, 'INVALID_ARGUMENT');
  assert.equal(cli('read', ['--script', 'start']).hash, script.hash);
  assert.equal(cli('validate', ['--input', '-'], JSON.stringify(edit)).valid, true);
  const invalid = { ...edit, replace: '错误。\n#goto 不存在' };
  const [, rejected, saved, conflict, left, right, report, zip, history] = session(writable, [
    ['write', { ...invalid, dryRun: false }],
    ['write', { ...edit, dryRun: false, reviewId: trial.diff.reviewId }],
    ['write', { ...edit, dryRun: false, reviewId: trial.diff.reviewId }],
    ['simulate_branch', { choices: [0] }],
    ['simulate_branch', { choices: [1] }],
    ['check', {}],
    ['export', { kind: 'zip' }],
    ['diff', { script: 'start' }],
  ]);
  assert.equal(rejected.code, 'VALIDATION_ERROR');
  assert.equal(rejected.details.diff.status, 'rejected');
  assert.equal(rejected.details.errors, 1);
  assert.equal(saved.saved, true);
  assert.equal(saved.diff.status, 'applied');
  assert.equal(conflict.code, 'HASH_CONFLICT');
  assert.equal(report.valid, true);
  assert.equal(left.status, 'ended');
  assert.equal(right.status, 'ended');
  assert.notDeepEqual(left.frames, right.frames);
  assert.equal(left.frames[0].text, edit.replace);
  const files = unzipSync(fs.readFileSync(zip.path));
  assert.ok(Buffer.from(files['script/start.txt']).toString().includes(edit.replace));
  assert.ok(!Object.keys(files).some((name) => name.includes('.pymo-history')));
  assert.ok(!Object.keys(files).some((name) => /\.(work|code)buddy\//.test(name)));
  assert.ok(!fs.existsSync(path.join(root, '.pymo-studio.lock')));
  assert.ok(history.versions.some((item) => item.version === saved.diff.version));
  assert.deepEqual(cli('diff', ['--version', saved.diff.version]), saved.diff);
  const undo = { script: 'start', hash: saved.hash, version: saved.diff.version, reason: '恢复原开场。' };
  const [, undoTrial] = session(writable, [['revert', undo]]);
  const [, undone] = session(writable, [['revert', { ...undo, dryRun: false, reviewId: undoTrial.diff.reviewId }]]);
  assert.equal(undone.saved, true);
  assert.equal(cli('read', ['--script', 'start']).text, script.text);
  const checkFile = path.join(root, 'script/start.txt');
  fs.appendFileSync(checkFile, '#goto 缺失标签\n');
  const [failedCheck] = launch(['check', '--json', '--project', root], undefined, 2);
  assert.equal(failedCheck.errors, 1);
  assert.equal(failedCheck.issues[0].code, 'MISSING_LABEL');
  assert.match(cli('reference', ['--command', '#say']).example, /^#say /);
  const source = path.join(temp, '初雪 CPyMO');
  const [cpymo] = launch(['create', '--project', source, '--project-type', 'cpymo']);
  assert.equal(cpymo.scriptExtension, '.ykm');
  const config = { command: exe, args: ['mcp', '--project', source] };
  const change = { script: 'start', hash: cpymo.scripts[0].hash, find: '故事从这里开始。', replace: '初雪。', reason: '验证源文件编辑。' };
  const [, reference, plan] = session(config, [['reference', {command:'@bg'}], ['validate', change]]);
  assert.match(reference.syntax, /^@bg /);
  assert.equal(plan.diff.files[0].path, 'src/start.ykm');
  const [, result, play, published] = session({...config, args:[...config.args, '--write']}, [
    ['write', {...change, dryRun:false, reviewId:plan.diff.reviewId}],
    ['simulate_branch', {}], ['export', {kind:'folder'}],
  ]);
  assert.equal(result.saved, true);
  assert.equal(play.frames[0].text, '初雪。');
  assert.equal(play.frames[0].line, 3);
  assert.equal(play.frames[0].path, 'src/start.ykm');
  assert.ok(!fs.existsSync(path.join(source, 'script')));
  assert.match(fs.readFileSync(path.join(published.path, 'script/start.txt'), 'utf8'), /#say 初雪。/);
  fs.appendFileSync(path.join(source, 'src/start.ykm'), '@unknown_macro\n');
  const [compileFailure] = launch(['check', '--project', source], undefined, 2);
  assert.equal(compileFailure.issues[0].code, 'YUKIMI_COMPILE');
  assert.equal(compileFailure.issues[0].line, 4);
  console.log('PASS: CPyMO creation, macro reference, source edit, simulation, compiled publication and source diagnostics.');
  console.log(
    'PASS: packaged CLI, WorkBuddy, Claude and generic MCP config, rejection, reviewed edit, two routes, history, revert and ZIP contents.',
  );
} finally {
  const real = fs.realpathSync(temp);
  if (
    path.dirname(real) === fs.realpathSync(__dirname) &&
    /^e2e-agent-[a-z0-9]{6}$/i.test(path.basename(real))
  )
    fs.rmSync(real, { recursive: true, force: true, maxRetries: 5 });
}
