'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { profiles, exportConfig, configFolder } = require('../studio/agent-profiles');

test('Client exports leave project and existing workspaces untouched; permissions and projects are separated', (t) => {
  const base = fs.mkdtempSync(path.join(__dirname, 'config-'));
  t.after(() => {
    const real = fs.realpathSync(base);
    if (path.dirname(real) === fs.realpathSync(__dirname) && /^config-[a-z0-9]{6}$/i.test(path.basename(real)))
      fs.rmSync(real, { recursive: true, force: true });
  });
  const root = path.join(base, "灯塔 O'Brien");
  const second = path.join(base, '第二个工程');
  const userData = path.join(base, 'settings');
  const exe = path.join(base, "O'Brien Studio", 'pymo-agent.exe');
  const legacy = path.join(root, '.workbuddy', 'mcp.json');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.mkdirSync(second);
  fs.mkdirSync(userData);
  fs.writeFileSync(legacy, 'User client configuration');

  const read = profiles(root, exe);
  assert.deepEqual(read.map(({ id }) => id), ['codex', 'claude', 'workbuddy', 'generic']);
  const expected = { command: exe, args: ['mcp', '--project', root] };
  const generic = read.at(-1);
  assert.deepEqual(generic.files, []);
  assert.deepEqual(JSON.parse(generic.config).mcpServers.pymo, { type: 'stdio', ...expected });
  assert.match(generic.checkCommand, /O''Brien Studio.*check --json/);
  assert.throws(() => exportConfig(userData, root, exe, false, generic.id), /请选择/);
  for (const client of read.slice(0, -1)) {
    const first = exportConfig(userData, root, exe, false, client.id);
    assert.deepEqual(first.created, client.files);
    assert.deepEqual(first.skipped, []);
    assert.equal(first.directory, configFolder(userData, root, client.id));
    assert.ok(first.directory.startsWith(userData + path.sep));
    assert.equal(fs.readFileSync(path.join(first.directory, client.configFile), 'utf8').trim(), client.config);
    assert.match(fs.readFileSync(path.join(first.directory, 'pymo-studio', 'SKILL.md'), 'utf8'), /name: pymo-studio/);
    const written = path.join(first.directory, client.configFile);
    fs.writeFileSync(written, 'User export changes');
    const again = exportConfig(userData, root, exe, false, client.id);
    assert.deepEqual(again.created, []);
    assert.deepEqual(again.skipped, client.files);
    assert.equal(fs.readFileSync(written, 'utf8'), 'User export changes');
  }
  const secondRead = exportConfig(userData, second, exe, false, 'workbuddy');
  const write = exportConfig(userData, root, exe, true, 'workbuddy');
  assert.notEqual(secondRead.directory, write.directory);
  assert.notEqual(secondRead.directory, configFolder(userData, root, 'workbuddy'));
  const writable = JSON.parse(fs.readFileSync(path.join(write.directory, 'mcp.json'), 'utf8'));
  assert.deepEqual(writable.mcpServers.pymo, { ...expected, args: [...expected.args, '--write'] });
  assert.deepEqual(fs.readdirSync(second), []);
  assert.deepEqual(fs.readdirSync(root), ['.workbuddy']);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'User client configuration');
  assert.throws(() => exportConfig(path.dirname(legacy), root, exe, false, 'codex'), /不能在当前工程内/);
  assert.match(read[1].registerCommand, /Set-Location -LiteralPath '.*O''Brien'[^\n]*\nclaude mcp add --transport stdio --scope local/);
});
