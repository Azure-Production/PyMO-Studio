'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const entry = path.join(__dirname, '../studio/agent-cli.js');
function cli(args, input) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    windowsHide: true,
    input,
    timeout: 10000,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  assert.ok(result.stdout, 'expected a JSON response');
  const values = result.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  return { status: result.status, values, value: values[0] };
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'agent-interface-'));
  const root = path.join(dir, '游戏 之夜');
  t.after(() => {
    const real = fs.realpathSync(dir);
    if (
      path.dirname(real) === fs.realpathSync(__dirname) &&
      /^agent-interface-[\w-]{6}$/.test(path.basename(real))
    )
      fs.rmSync(real, { recursive: true, force: true, maxRetries: 3 });
  });
  const call = (action, ...args) => cli([action, '--project', root, ...args]);
  assert.equal(call('create', '--template', 'branch').status, 0);
  return { call, root, script: path.join(root, 'script', 'start.txt') };
}

test('CLI resolves known assets, searches scripts, simulates a route and reports failing checks as JSON', (t) => {
  const { call, script } = fixture(t);
  const check = call('check', '--json');
  assert.equal(check.status, 0);
  assert.equal(check.value.errors, 0);
  const { items } = call('assets', '--folder', 'bg').value;
  const asset = call('resolve-asset', '--folder', 'bg', '--name', items[0].name);
  assert.equal(asset.status, 0);
  assert.equal(asset.value.exists, true);
  assert.equal(asset.value.match.file, items[0].file);
  const route = call('simulate', '--choices', '0', '--seed', '3', '--json');
  assert.equal(route.status, 0);
  assert.ok(route.value.labels.length > 0);
  assert.equal(route.value.decisions[0].choice, 0);
  assert.equal(route.value.seed, 3);
  const search = call('search-script', '--command', '#say');
  assert.equal(search.status, 0);
  assert.equal(search.value.items[0].path, 'script/start.txt');
  fs.writeFileSync(script, '#goto MISSING\n');
  const invalid = call('check', '--json');
  assert.equal(invalid.status, 2);
  assert.equal(invalid.value.errors, 1);
  const [issue] = invalid.value.issues;
  assert.equal(issue.code, 'MISSING_LABEL');
  assert.equal(issue.path, 'script/start.txt');
  assert.equal(issue.line, 1);
  assert.equal(call('simulate', '--json').status, 2);
});

test('MCP returns rejected diff payloads and discovers only authorized tools', (t) => {
  const { call, root, script } = fixture(t);
  const { hash, text } = call('read', '--script', 'start').value;
  const edit = { script: 'start', hash, text: '#goto MISSING\n', reason: '校验跳转目标' };
  function session(write, calls) {
    const messages = [
      {
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'test', version: '1' },
        },
      },
      { method: 'tools/list' },
      ...calls.map(([name, args]) => ({ method: 'tools/call', params: { name, arguments: args } })),
    ];
    const wire = messages
      .map((message, id) => JSON.stringify({ jsonrpc: '2.0', id, ...message }) + '\n')
      .join('');
    const result = cli(['mcp', '--project', root, ...(write ? ['--write'] : [])], wire);
    assert.equal(result.status, 0);
    assert.equal(result.values.length, messages.length);
    return result.values.slice(1);
  }
  const [readonly, denied, validated] = session(false, [
    ['pymo_revert', {}],
    ['pymo_validate', edit],
  ]);
  const names = readonly.result.tools.map((tool) => tool.name);
  for (const name of ['resolve_asset', 'simulate_branch', 'search_script', 'diff'])
    assert.ok(names.includes('pymo_' + name));
  assert.ok(!names.includes('pymo_revert'));
  assert.ok(!names.includes('pymo_write'));
  assert.equal(denied.error.code, -32602);
  assert.equal(validated.result.structuredContent.diff.status, 'rejected');
  const [writable, rejected] = session(true, [
    [
      'pymo_write',
      { ...edit, dryRun: false, reviewId: validated.result.structuredContent.diff.reviewId },
    ],
  ]);
  assert.ok(writable.result.tools.some((tool) => tool.name === 'pymo_revert'));
  assert.equal(rejected.result.isError, true);
  const { code, details } = rejected.result.structuredContent;
  assert.equal(code, 'VALIDATION_ERROR');
  assert.equal(details.errors, 1);
  assert.equal(details.diff.reason, edit.reason);
  assert.match(details.diff.files[0].patch, /\+#goto MISSING/);
  assert.ok(!fs.readFileSync(script, 'utf8').includes('MISSING'));
  assert.equal(call('read', '--script', 'start').value.text, text);
});
