'use strict';
const { run } = require('./agent-core');
const { commands } = require('./engine');
const { folders } = require('./project');
const str = (description) => ({ type: 'string', description });
const count = (minimum, maximum, def) => ({ type: 'integer', minimum, maximum, default: def });
const options = (values, def) => ({ type: 'string', enum: values, default: def });
const script = str('脚本名，使用 inspect 中的名称，不加 .txt 或 .ykm');
const reason = {
  ...str('说明这次改动的目的，写入时会和 diff 一起保存'),
  minLength: 1,
  maxLength: 512,
};
const formatVersion = str('pymo_diff 列出的版本号，原样提供');
const changeVersion = {
  script,
  hash: str('read 返回的完整 hash；当前脚本不存在时用 new'),
  reason,
};
const save = {
  dryRun: { type: 'boolean', default: true, description: '默认只生成审阅包。false 才会尝试保存。' },
  reviewId: str('同一份有效试改结果中的 diff.reviewId；实际保存时必填'),
};
const change = {
  ...changeVersion,
  text: str('完整脚本，包括未修改的部分。与 find + replace 二选一。'),
  find: str('在原脚本中唯一出现的非空原文，按字面量匹配'),
  replace: str('替换后的原文，允许空字符串'),
};
const branch = {
  choices: { type: 'array', items: { type: 'integer', minimum: 0 }, maxItems: 200 },
  steps: count(1, 200, 40),
};
const actions = {
  inspect: [
    '查看工程格式、配置、脚本、版本和素材。projectType=cpymo 时编辑 src/*.ykm，使用 YukimiScript。',
  ],
  read: [
    '分页读取剧本，按 nextStart 续读，hash 用于保存前检查版本。',
    { script, start: count(1, Number.MAX_SAFE_INTEGER, 1), limit: count(1, 2000, 300) },
    ['script'],
  ],
  assets: [
    '检索素材目录与 PAK 内素材，按 nextOffset 翻页。',
    {
      folder: options(folders),
      query: str('文件名的一部分'),
      offset: count(0, Number.MAX_SAFE_INTEGER, 0),
      limit: count(1, 500, 100),
    },
  ],
  reference: [
    '查询当前工程的指令语法，不提供 command 时列出目录。可指定 projectType 切换语言。',
    { command: str('如 say、#sel 或 @bg'), projectType: options(['pymo', 'cpymo']) },
  ],
  check: [
    '检查完整工程。CPyMO 会先编译 .ykm。返回 errors、warnings 和含 path、line、code 的结构化问题；无错误才允许写入。',
  ],
  resolve_asset: [
    '核实资源名，返回实际文件名、可用的脚本名和图片尺寸；不存在时给出最接近的资源建议。',
    {
      folder: options(folders),
      name: str('脚本中的资源名或文件名，不加目录'),
      limit: count(1, 20, 5),
    },
    ['folder', 'name'],
  ],
  preview: [
    '从入口模拟试玩，返回台词、场景、菜单与停止原因。choices 按遇到的菜单顺序填写，从 0 开始。',
    branch,
  ],
  simulate_branch: [
    '按 choices 指定的路线试玩，返回经过的标签、选择、路线上的问题和缺少的素材。choices 从 0 开始。',
    { ...branch, seed: count(0, 0xffffffff, 0) },
  ],
  search_script: [
    '按脚本、标签、指令或说话人查找定义及台词，可组合筛选，按 nextOffset 翻页。',
    {
      script,
      label: str('标签名或 YukimiScript 场景名'),
      command: str('如 #say、@bg、scene，YukimiScript 对白用 say 搜索'),
      speaker: str('说话人名'),
      offset: count(0, Number.MAX_SAFE_INTEGER, 0),
      limit: count(1, 500, 100),
    },
  ],
  validate: [
    '在内存中试改脚本并检查完整工程，返回含理由和行号的 diff 审阅包。用 text 或唯一的 find 和 replace。',
    change,
    ['script', 'hash', 'reason'],
  ],
  diff: [
    '列出 .pymo-history 中的变更版本，或读取指定版本的 diff。查看工作台保存的快照时还需提供 script。',
    {
      script,
      version: formatVersion,
      offset: count(0, Number.MAX_SAFE_INTEGER, 0),
      limit: count(1, 100, 50),
    },
  ],
  write: [
    '修改或新建一个脚本。先试改并审阅 diff，提交同一份修改时提供 dryRun=false 和 reviewId，完整工程没有错误才写入。',
    { ...change, ...save },
    ['script', 'hash', 'reason'],
    true,
  ],
  revert: [
    '将一个脚本恢复到指定历史版本保存前的状态。先试改并审阅 diff，再提交 dryRun=false 和 reviewId。',
    { ...changeVersion, version: formatVersion, ...save },
    ['script', 'hash', 'reason', 'version'],
    true,
  ],
  create: [
    '在指定的新路径创建工程。CPyMO 支持 blank、sample；PyMO 还支持 branch。已有工程不可覆盖。',
    {
      template: options(['blank', 'branch', 'sample'], 'blank'),
      projectType: options(['pymo', 'cpymo'], 'pymo'),
      reason,
    },
    [],
    true,
  ],
  export: [
    '检查并导出到工程下的 dist，新产物自动编号。CPyMO 导出编译结果，不包含 .ykm 源文件。',
    { kind: options(['zip', 'folder', 'pak', 'android', 'win'], 'zip'), reason },
    [],
    true,
  ],
};
const tools = Object.entries(actions).map(
  ([id, [description, properties = {}, required = [], mutates = false]]) => ({
    name: 'pymo_' + id,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: {
      readOnlyHint: !mutates,
      destructiveHint: ['write', 'revert'].includes(id),
      openWorldHint: false,
    },
  }),
);
function invalid(message) {
  throw Object.assign(Error(message), { code: 'INVALID_ARGUMENT' });
}
function valid(value, spec) {
  if (spec.enum && !spec.enum.includes(value)) return false;
  if (spec.type === 'array') {
    return (
      Array.isArray(value) &&
      value.length <= (spec.maxItems ?? Infinity) &&
      value.every((item) => valid(item, spec.items))
    );
  }
  if (spec.type === 'integer') {
    return (
      Number.isSafeInteger(value) &&
      value >= (spec.minimum ?? -Infinity) &&
      value <= (spec.maximum ?? Infinity)
    );
  }
  if (typeof value !== spec.type) return false;
  return (
    spec.type !== 'string' ||
    (value.length >= (spec.minLength ?? 0) && value.length <= (spec.maxLength ?? Infinity))
  );
}
async function dispatch(root, name, args = {}, allowWrite = false) {
  const tool = tools.find((t) => t.name === name);
  if (!tool || (!allowWrite && !tool.annotations.readOnlyHint)) invalid('此操作未启用：' + name);
  const { properties, required } = tool.inputSchema;
  if (!args || typeof args !== 'object' || Array.isArray(args)) invalid('请提供 JSON 对象。');
  for (const key of required) if (!Object.hasOwn(args, key)) invalid('缺少参数：' + key);
  for (const [key, val] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) invalid('未知参数：' + key);
    if (!valid(val, properties[key])) invalid('参数类型或取值错误：' + key);
  }
  const action = name.slice(5);
  if (action === 'reference') {
    const format =
      args.projectType ?? (root && require('./project-format').detect(root).projectType);
    if (format === 'cpymo') return require('./agent-yukimi').reference(args.command);
    const cmd = args.command?.trim().toLowerCase().replace(/^#/, '');
    if (!cmd)
      return {
        commands: Object.entries(commands).map(([command, { title }]) => ({ command, title })),
      };
    if (!Object.hasOwn(commands, cmd)) invalid('未收录的指令：' + cmd);
    return { command: cmd, ...commands[cmd] };
  }
  if (action === 'validate') return run(root, 'write', { ...args, dryRun: true });
  return run(root, action, args);
}
module.exports = { tools, dispatch, invalid };
