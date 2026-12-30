'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { tools, dispatch, invalid } = require('./agent-tools');
const { version, display: displayVersion } = require('./release-version');
const send = (data) => process.stdout.write(JSON.stringify(data) + '\n');
const usage =
  'pymo-agent.exe <action> --project <工程目录> [--json] [--input <UTF-8 JSON 文件或 ->] [--参数 值]';
const aliases = {
  simulate: 'simulate_branch',
  'simulate-branch': 'simulate_branch',
  'resolve-asset': 'resolve_asset',
  'search-script': 'search_script',
};
function parse(argv) {
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    if (!/^--[a-z][a-zA-Z-]*$/.test(argv[i])) invalid('需要 --参数 值。');
    const key = argv[i].slice(2);
    if (Object.hasOwn(flags, key)) invalid('重复参数：' + key);
    if (key === 'write' || key === 'json') {
      flags[key] = true;
      continue;
    }
    if (++i === argv.length) invalid('缺少参数值：' + key);
    flags[key] = argv[i];
  }
  return flags;
}
async function loadInput(file) {
  if (!file) return {};
  const stream = file === '-' ? process.stdin : fs.createReadStream(path.resolve(file));
  const chunks = [];
  let size = 0;
  for await (const buf of stream) {
    if ((size += buf.length) > 8 * 1024 * 1024) invalid('JSON 输入超过 8 MiB。');
    chunks.push(buf);
  }
  try {
    const obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {}
  invalid('请传入 UTF-8 编码的 JSON 对象。');
}
function convert(value, spec, key) {
  if (spec.type === 'array') {
    if (!value) return [];
    if (!/^\d+(,\d+)*$/.test(value)) invalid('选项格式示例：--choices 0,1');
    return value.split(',').map(Number);
  }
  if (spec.type === 'integer' && /^\d+$/.test(value)) return Number(value);
  if (spec.type === 'boolean' && ['true', 'false'].includes(value)) return value === 'true';
  if (spec.type !== 'string') invalid('参数格式错误：' + key);
  return value;
}
async function main([requested = 'help', ...argv]) {
  const action = Object.hasOwn(aliases, requested) ? aliases[requested] : requested;
  if (['-h', '--help', 'help'].includes(action))
    return send({
      version,
      displayVersion,
      usage,
      actions: tools.map((t) => ({
        action: t.name.slice(5),
        description: t.description,
        ...t.inputSchema,
      })),
      mcp: 'mcp --project <目录> [--write]',
      cli: {
        aliases,
        json: '命令输出 UTF-8 JSON；--json 可用于显式声明此格式',
        exitCodes: {
          0: '成功',
          1: '参数或执行失败',
          2: '检查或指定路线发现错误，或候选写入未通过检查',
        },
      },
      profiles: 'profiles --project <目录> [--write]',
    });
  if (['-v', '--version', 'version'].includes(action)) return send({ version, displayVersion });
  const { project, write: allowWrite = false, input, json, ...flags } = parse(argv);
  if (!project && action !== 'reference') invalid('请用 --project 指定工程目录。');
  const root = project ? path.resolve(project) : undefined;
  if (['mcp', 'profiles'].includes(action)) {
    if (input !== undefined || Object.keys(flags).length || (action === 'mcp' && json))
      invalid('只接受 --project 和可选的 --write。');
    if (action === 'profiles')
      return send({
        profiles: require('./agent-profiles').profiles(
          root,
          path.join(path.dirname(process.execPath), 'pymo-agent.exe'),
          allowWrite,
        ),
      });
    return require('./agent-mcp').serve({
      tools,
      readOnly: !allowWrite,
      call: (name, args) => dispatch(root, name, args, allowWrite),
    });
  }
  if (allowWrite)
    invalid('--write 仅用于 mcp 或 profiles。保存脚本需使用 --dry-run false 和 --review-id。');
  const tool = tools.find((t) => t.name === 'pymo_' + action);
  if (!tool) invalid('未知命令，请运行 pymo-agent.exe help。');
  const args = await loadInput(input);
  for (const [key, value] of Object.entries(flags)) {
    const { properties } = tool.inputSchema;
    const property = key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (!Object.hasOwn(properties, property) || Object.hasOwn(args, property))
      invalid('未知或重复的参数：' + key);
    args[property] = convert(value, properties[property], key);
  }
  const data = await dispatch(root, tool.name, args, true);
  send(data);
  if (
    (['check', 'validate', 'write', 'revert'].includes(action) && data.valid === false) ||
    (['preview', 'simulate_branch'].includes(action) &&
      (data.status === 'error' || data.errors > 0))
  )
    process.exitCode = 2;
}
main(process.argv.slice(2)).catch((e) => {
  const msg = { error: { code: e.code || 'AGENT_ERROR', message: e.message, details: e.details } };
  if (process.argv[2] === 'mcp') process.stderr.write(JSON.stringify(msg) + '\n');
  else send(msg);
  process.exitCode = e.code === 'VALIDATION_ERROR' && process.argv[2] !== 'mcp' ? 2 : 1;
});
