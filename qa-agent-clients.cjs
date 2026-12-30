'use strict';
// node qa-agent-clients.cjs [path to pymo-agent.exe]
// Exercise local client configuration and MCP only. No model commands or user settings.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Project = require('./studio/project');
const { exportConfig } = require('./studio/agent-profiles');

const exe = path.resolve(
  process.argv[2] || path.join(__dirname, '../outputs/PyMO Studio/pymo-agent.exe'),
);
assert.ok(fs.statSync(exe).isFile(), 'Build PyMO Studio first');

// Invoke actual binaries without cmd.exe. Current npm shims wrap native executables.
function binary(candidates) {
  for (const dir of process.env.PATH.split(path.delimiter)) {
    for (const suffix of candidates) {
      const name = path.join(dir.replace(/^"|"$/g, ''), suffix);
      if (path.isAbsolute(name) && fs.statSync(name, { throwIfNoEntry: false })?.isFile())
        return name;
    }
  }
  throw Error('Missing client on PATH: ' + candidates[0]);
}
const codex = binary([
  'codex.exe',
  'node_modules/@openai/codex/vendor/x86_64-pc-windows-msvc/codex/codex.exe',
]);
const claude = binary(['claude.exe', 'node_modules/@anthropic-ai/claude-code/bin/claude.exe']);

const temp = fs.mkdtempSync(path.join(__dirname, 'qa-clients-'));
try {
  const { root } = Project.create(temp, '验证 工程', 'branch');
  const userData = path.join(temp, 'settings');
  fs.mkdirSync(userData);
  const codexExport = exportConfig(userData, root, exe, false, 'codex');
  const claudeExport = exportConfig(userData, root, exe, false, 'claude');
  const toml = fs.readFileSync(path.join(codexExport.directory, 'config.toml'), 'utf8');
  const { mcpServers } = JSON.parse(fs.readFileSync(path.join(claudeExport.directory, 'mcp.json'), 'utf8'));
  const [name] = Object.keys(mcpServers);
  const expected = mcpServers[name];
  assert.equal(path.resolve(expected.command), exe);
  assert.deepEqual(expected.args, ['mcp', '--project', root]);

  // Only child processes see this throwaway profile. In particular they do not inherit
  // auth variables, agent sessions, custom providers or developer environment overrides.
  const profile = path.join(temp, 'profile');
  const codexConfig = path.join(profile, '.codex');
  const claudeConfig = path.join(profile, '.claude');
  const local = path.join(profile, 'Local');
  const roaming = path.join(profile, 'Roaming');
  for (const dir of [codexConfig, claudeConfig, local, roaming])
    fs.mkdirSync(dir, { recursive: true });
  const env = {
    USERPROFILE: profile,
    HOME: profile,
    CODEX_HOME: codexConfig,
    CLAUDE_CONFIG_DIR: claudeConfig,
    APPDATA: roaming,
    LOCALAPPDATA: local,
    TEMP: temp,
    TMP: temp,
    CI: '1',
    NO_COLOR: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
  };
  for (const key of [
    'SystemRoot',
    'WINDIR',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'PATH',
    'PATHEXT',
    'ComSpec',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS',
    'OS',
    'USERNAME',
    'COMPUTERNAME',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const options = {
    cwd: root,
    env,
    windowsHide: true,
    timeout: 30000,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  };
  function run(command, args, input) {
    const result = spawnSync(command, args, { ...options, input });
    if (result.error) throw result.error;
    assert.equal(
      result.status,
      0,
      path.basename(command) + ': ' + (result.stderr || result.stdout),
    );
    return result.stdout;
  }
  console.log(run(codex, ['--version']).trim(), run(claude, ['--version']).trim());

  // Trust only the generated sample for this run, with an explicit workspace boundary.
  fs.mkdirSync(path.join(root, '.git'));
  const testConfig = path.join(codexConfig, 'config.toml');
  const trust = '[projects.' + JSON.stringify(root) + ']\ntrust_level = "trusted"\n';
  fs.writeFileSync(testConfig, trust + '\n' + toml);
  assert.ok(JSON.parse(run(codex, ['mcp', 'list', '--json'])).some((entry) => entry.name === name));
  const config = JSON.parse(run(codex, ['mcp', 'get', name, '--json']));
  assert.equal(config.name, name);
  assert.notEqual(config.enabled, false);
  assert.equal(config.transport.type, 'stdio');
  assert.equal(path.resolve(config.transport.command), exe);
  assert.deepEqual(config.transport.args, expected.args);

  // The Codex management command parses configuration; independently exercise its
  // resolved command and arguments. Claude performs its own MCP connection below.
  const messages = [
    {
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'pymo-qa', version: '1' },
      },
    },
    { method: 'notifications/initialized' },
    { id: 1, method: 'tools/list' },
    { id: 2, method: 'tools/call', params: { name: 'pymo_inspect', arguments: {} } },
  ];
  const wire = messages
    .map((message) => JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
    .join('');
  const replies = run(exe, config.transport.args, wire)
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    replies.map((r) => r.id),
    [0, 1, 2],
  );
  assert.equal(replies[0].result.serverInfo.name, 'pymo-studio');
  const names = replies[1].result.tools.map((t) => t.name);
  assert.ok(names.includes('pymo_inspect') && !names.includes('pymo_write'));
  assert.equal(replies[2].result.isError, false);
  assert.equal(replies[2].result.structuredContent.config.gametitle, path.basename(root));
  console.log(
    'Codex: parsed command + arguments passed independent stdio handshake and pymo_inspect.',
  );

  run(claude, ['mcp', 'add', '--transport', 'stdio', '--scope', 'local', name, '--', exe, ...expected.args]);
  const health = run(claude, ['mcp', 'list']);
  const server = health.split(/\r?\n/).find((line) => line.includes(name + ':'));
  assert.ok(server && /\bConnected\b|已连接/i.test(server), 'Claude MCP health check: ' + health);
  assert.ok(!fs.existsSync(path.join(root, '.mcp.json')) && !fs.existsSync(path.join(root, '.codex')));
  console.log('Claude Code: real MCP connection OK:', server.trim());
} finally {
  const exact = fs.realpathSync(temp);
  if (
    path.dirname(exact) === fs.realpathSync(__dirname) &&
    /^qa-clients-[a-zA-Z0-9]{6}$/.test(path.basename(exact))
  )
    fs.rmSync(exact, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
