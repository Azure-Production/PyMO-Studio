'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const quote = (s) => "'" + s.replace(/'/g, "''") + "'";
const json = (v) => JSON.stringify(v, null, 2);
const skillPath = 'pymo-studio/SKILL.md';
const configFiles = new Map([
  ['codex', 'config.toml'],
  ['claude', 'mcp.json'],
  ['workbuddy', 'mcp.json'],
]);

function profiles(root, exe, allowWrite = false) {
  const cpymo = require('./project-format').detect(root).projectType === 'cpymo';
  const args = ['mcp', '--project', root, ...(allowWrite ? ['--write'] : [])];
  const server = { command: exe, args };
  const stdio = json({ mcpServers: { pymo: { type: 'stdio', ...server } } });
  const common = {
    command: exe,
    arguments: args.join('\n'),
    checkCommand: '& ' + quote(exe) + ' check --json --project ' + quote(root),
    prompt:
      '先调用 pymo_inspect，确认根目录为「' +
      root +
      '」。' + (cpymo ? '这是 CPyMO 工程，只编辑 src/*.ykm。用 pymo_reference 查 YukimiScript 语法，用 pymo_check 编译检查。' : '用 pymo_check 查看问题。') +
      '用 pymo_resolve_asset 核对素材，用 pymo_simulate_branch 模拟首个菜单的前两条路线。列出对应文件、行号和建议，先不改文件。',
  };
  return [
    {
      id: 'codex',
      name: 'Codex',
      description: '将 TOML 片段合并到 Codex 的用户配置 config.toml，然后重新连接。服务参数绑定了当前工程。',
      config: '[mcp_servers.pymo]\ncommand = ' + JSON.stringify(exe) + '\nargs = ' + JSON.stringify(args),
    },
    {
      id: 'claude',
      name: 'Claude Code',
      description: '复制并运行注册命令，将服务添加到 Claude Code 的本地范围。随后可用 /mcp 确认连接。',
      config: stdio,
      registerCommand:
        'Set-Location -LiteralPath ' + quote(root) + '\n' +
        'claude mcp add --transport stdio --scope local pymo -- ' + [exe, ...args].map(quote).join(' '),
    },
    {
      id: 'workbuddy',
      name: 'WorkBuddy',
      description: '在腾讯 WorkBuddy 的自定义 MCP 连接器中填入程序路径和参数，再将当前工程设为本地任务的工作目录。',
      config: json({ mcpServers: { pymo: server } }),
    },
    {
      id: 'generic',
      name: '通用 / CLI',
      description: '其他客户端使用标准 MCP stdio 的程序和参数。也可复制 PowerShell 检查命令直接运行，用于人工检查或 CI。',
      config: stdio,
    },
  ].map((profile) => {
    const configFile = configFiles.get(profile.id);
    return { ...common, ...profile, configFile, files: configFile ? [configFile, 'README.md', skillPath] : [] };
  });
}

function configFolder(userData, root, clientId, allowWrite = false, create = false) {
  if (!configFiles.has(clientId)) throw Error('请选择支持生成接入文件的客户端。');
  const home = fs.realpathSync(userData);
  const project = fs.realpathSync(root);
  const relative = path.relative(project, home);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)))
    throw Error('接入文件的保存位置不能在当前工程内。');
  const key = process.platform === 'win32' ? project.toLowerCase() : project;
  const id = createHash('sha256').update(key).digest('hex').slice(0, 24);
  return ['agent-integrations', id, clientId, allowWrite ? 'write' : 'read-only'].reduce((base, part) => {
    const next = path.join(base, part);
    if (create) {
      try {
        fs.mkdirSync(next);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const stat = fs.lstatSync(next);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('无法使用接入文件目录：' + part);
    return next;
  }, home);
}

function exportConfig(userData, root, exe, allowWrite = false, clientId) {
  const client = profiles(root, exe, allowWrite).find(({ id }) => id === clientId);
  if (!client?.configFile) throw Error('请选择支持生成接入文件的客户端。');
  const directory = configFolder(userData, root, clientId, allowWrite, true);
  const skill = fs.readFileSync(path.join(__dirname, 'pymo-studio', 'SKILL.md'), 'utf8');
  const guide = [
    '# PyMO Studio · ' + client.name,
    '',
    '工程：' + root,
    '访问：' + (allowWrite ? '允许写入' : '只读'),
    '',
    client.description,
    '本目录只是导出的接入资料。请在客户端中配置或导入服务。',
    '可选技能见 pymo-studio/SKILL.md。',
    '',
    ...(client.registerCommand ? ['~~~powershell', client.registerCommand, '~~~', ''] : []),
    '## PowerShell 检查命令',
    '',
    '~~~powershell',
    client.checkCommand,
    '~~~',
    '',
    '## 起步提示词',
    '',
    client.prompt,
    '',
  ].join('\n');
  const created = [], skipped = [];
  const skillDir = path.join(directory, 'pymo-studio');
  try {
    fs.mkdirSync(skillDir);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const stat = fs.lstatSync(skillDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('无法使用技能文件目录。');
  for (const [name, contents] of [
    [client.configFile, client.config + '\n'],
    ['README.md', guide],
    [skillPath, skill],
  ]) {
    try {
      fs.writeFileSync(path.join(directory, name), contents, { flag: 'wx' });
      created.push(name);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      skipped.push(name);
    }
  }
  return { created, skipped, directory };
}

module.exports = { profiles, exportConfig, configFolder };
