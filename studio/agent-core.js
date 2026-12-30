'use strict';

// Project operations shared by CLI and MCP. Always reopen from disk: a long-lived
// agent may be looking at a project that a person edited between two requests.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const Project = require('./project');
const Lock = require('./project-lock');
const Review = require('./agent-review');
const Yukimi = require('./agent-yukimi');
const {
  diagnostics,
  checkProject,
  resolveAsset,
  searchScript,
  simulateBranch,
} = require('./agent-precision');
const { publish } = require('./publish');

const MiB = 1024 * 1024;
const maxScripts = 4096;
const maxBytes = 32 * MiB;

function fail(code, message, details) {
  throw Object.assign(new Error(message), { code, details });
}

function integer(name, value, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    fail('INVALID_ARGUMENT', name + ' 需要 ' + min + ' 到 ' + max + ' 之间的整数。');
  return value;
}

function directory(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root))
    fail('INVALID_ARGUMENT', '请使用工程的绝对路径。');
  const normalized = path.resolve(root);
  let parent = path.parse(normalized).root;
  for (const part of normalized.slice(parent.length).split(path.sep).filter(Boolean)) {
    parent = path.join(parent, part);
    const stat = fs.lstatSync(parent);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      fail('INVALID_PATH', '工程路径不能包含目录联接或链接：' + parent);
  }
  return fs.realpathSync(normalized);
}

function inputSize(file) {
  const stat = Project.plain(file);
  if (stat.nlink > 1) fail('INVALID_PATH', '工程文本不能使用硬链接：' + path.basename(file));
  return stat.size;
}

function preflight(root) {
  if (inputSize(path.join(root, 'gameconfig.txt')) > 256 * 1024)
    fail('LIMIT_EXCEEDED', '工程配置超过 256 KiB。');
  const source = require('./project-format').detect(root);
  const inputs = [[source.scriptFolder, source.scriptExtension]];
  if (source.projectType === 'cpymo') inputs.push(['script', '.txt']);
  let size = 0,
    count = 0;
  const supplementary = [];
  for (const [name, extension] of inputs) {
    const folder = Project.dir(root, name);
    if (!fs.existsSync(folder)) continue;
    for (const file of fs.readdirSync(folder)) {
      if (!file.toLowerCase().endsWith(extension)) continue;
      const full = path.join(folder, file);
      size += inputSize(full);
      if (++count > maxScripts || size > maxBytes)
        fail('LIMIT_EXCEEDED', 'Agent 最多处理 4096 个脚本，合计不超过 32 MiB。');
      if (name !== source.scriptFolder)
        supplementary.push([file, Review.digest(fs.readFileSync(full))]);
    }
  }
  return { size, count, supplementary };
}

function describe(script, { hash, codec, text }) {
  let lines = text.endsWith('\n') ? 0 : 1;
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lines++;
  return { script, hash, codec, lines };
}

function inspect(project) {
  const { root, config, meta, assets, packed, warnings } = project;
  const folders = Object.fromEntries(Project.folders.map((name) => [name, 0]));
  for (const item of assets) folders[item.folder]++;
  return {
    root,
    config,
    projectType: project.projectType,
    scriptFolder: project.scriptFolder,
    scriptExtension: project.scriptExtension,
    warnings,
    lockFilePresent: fs.existsSync(path.join(root, '.pymo-studio.lock')),
    scripts: Array.from(meta, ([name, info]) => describe(name, info)),
    assets: { total: assets.length, folders, packed },
  };
}

async function create(target, { template = 'blank', reason, projectType = 'pymo' }) {
  if (!['blank', 'branch', 'sample'].includes(template))
    fail('INVALID_ARGUMENT', 'template 可选 blank、branch 或 sample。');
  if (
    !['pymo', 'cpymo'].includes(projectType) ||
    (projectType === 'cpymo' && template === 'branch')
  )
    fail('INVALID_ARGUMENT', '请选择 PyMO 或 CPyMO 工程，CPyMO 支持 blank、sample 模板。');
  const why = Review.reason(
    reason,
    '使用 ' + template + ' 模板创建 ' + (projectType === 'cpymo' ? 'CPyMO' : 'PyMO') + ' 工程。',
  );
  if (typeof target !== 'string' || !path.isAbsolute(target))
    fail('INVALID_ARGUMENT', '请指定新工程的绝对路径。');
  const name = Project.stem(path.basename(target));
  const parent = directory(path.dirname(target));
  const root = path.join(parent, name);
  if (fs.lstatSync(root, { throwIfNoEntry: false }))
    fail('ALREADY_EXISTS', '目标已存在。请指定尚未创建的工程目录。');
  // Project.create normally auto-numbers collisions. Stage it so a concurrent
  // request cannot produce a project outside the exact root assigned to us.
  const scratch = fs.mkdtempSync(path.join(parent, '.pymo-create-'));
  try {
    const project = Project.create(scratch, name, template, undefined, undefined, projectType);
    const { report } = await check(project);
    const files = [];
    for (const entry of fs.readdirSync(project.root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const source = path.join(entry.parentPath, entry.name);
      const file = relative(project.root, source);
      files.push(
        file === 'gameconfig.txt' ||
          /^(?:script\/.+\.txt|src\/.+\.ykm)$/i.test(file) ||
          file === '.pymo-studio.json'
          ? Review.fromBytes(file, why, null, fs.readFileSync(source))
          : artifact(file, why, fs.statSync(source).size, 'added'),
      );
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    const diff = Review.bundle('create', why, files, report, { root, template, projectType });
    if (!report.valid) rejectReview(diff);
    const history = Review.pending(project.root, diff);
    history.install();
    if (Review.find(root)) fail('ALREADY_EXISTS', '目标已存在。请指定尚未创建的工程目录。');
    fs.renameSync(project.root, root);
    return { ...inspect({ ...project, root }), diff: history.pkg };
  } finally {
    if (
      path.dirname(fs.realpathSync(scratch)) === parent &&
      /^\.pymo-create-[\w-]{6}$/.test(path.basename(scratch))
    )
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

function read(project, { script, start = 1, limit = 300 }) {
  const info = project.meta.get(Project.stem(script));
  if (!info) fail('SCRIPT_NOT_FOUND', '脚本不存在，请用 inspect 查看脚本名称。');
  const result = describe(script, info);
  integer('start', start, 1, result.lines);
  integer('limit', limit, 1, 2000);
  // Preserve each newline so concatenating pages reconstructs the whole script.
  let from = 0;
  for (let i = 1; i < start; i++) from = info.text.indexOf('\n', from) + 1;
  let to = from,
    next = start;
  while (next < start + limit && next <= result.lines) {
    const newline = info.text.indexOf('\n', to);
    const end = newline < 0 ? info.text.length : newline + 1;
    if (end - from > 256 * 1024) break;
    to = end;
    next++;
  }
  if (next === start) fail('LIMIT_EXCEEDED', '单行文本超过 Agent 分页上限。');
  return {
    ...result,
    path: project.scriptFolder + '/' + info.file,
    start,
    text: info.text.slice(from, to),
    nextStart: next <= result.lines ? next : null,
  };
}

function assets(project, { folder, query = '', offset = 0, limit = 100 }) {
  if (folder !== undefined && !Project.folders.includes(folder))
    fail('INVALID_ARGUMENT', '未知素材目录。可选：' + Project.folders.join('、'));
  if (typeof query !== 'string' || query.length > 256)
    fail('INVALID_ARGUMENT', '请输入不超过 256 字符的素材关键词。');
  integer('offset', offset, 0);
  integer('limit', limit, 1, 500);
  const key = query.toLowerCase();
  const items = [];
  let total = 0;
  for (const item of project.assets) {
    if ((folder && folder !== item.folder) || !item.file.toLowerCase().includes(key)) continue;
    if (total++ < offset || items.length >= limit) continue;
    const { folder: group, file, name, size, packed } = item;
    items.push({ folder: group, file, name, size, packed });
  }
  const end = offset + items.length;
  return { total, offset, items, nextOffset: end < total ? end : null };
}

function editText(value) {
  if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed())
    fail('INVALID_ARGUMENT', 'text、find、replace 必须使用有效文本。');
  if (Buffer.byteLength(value) > MiB) fail('LIMIT_EXCEEDED', '单项编辑文本不能超过 1 MiB。');
  return value.replace(/\r\n?/g, '\n');
}

function editedScript(old, { text, find, replace }) {
  if (find === undefined && replace === undefined) return editText(text).replace(/^\uFEFF/, '');
  if (text !== undefined || !old)
    fail('INVALID_ARGUMENT', '新建脚本请用 text。修改已有脚本时，text 与 find + replace 二选一。');
  const needle = editText(find),
    replacement = editText(replace);
  if (!needle) fail('INVALID_ARGUMENT', 'find 不能为空。');
  const index = old.text.indexOf(needle);
  if (index < 0) fail('NO_MATCH', '未找到 find 指定的原文，请重新读取脚本。');
  if (old.text.indexOf(needle, index + 1) >= 0)
    fail('MULTIPLE_MATCHES', '匹配了多处原文，请为 find 增加上下文。');
  // Literal replacement: an author's $&, $$ or $1 are not substitution tokens.
  return old.text.slice(0, index) + replacement + old.text.slice(index + needle.length);
}

function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function artifact(file, reason, size, status = 'generated') {
  return { path: file, status, reason, size, hunks: [], patch: null };
}

function rejectReview(diff) {
  fail('VALIDATION_ERROR', '修改后的完整工程仍有错误，未写入。', { ...diff.check, diff });
}

function snapshot(project, inputs = preflight(project.root)) {
  // Bind reviews to a project and the inputs used by engine.check. Any script
  // edit, change to settings or change to the asset names invalidates them.
  return Review.digest(
    JSON.stringify({
      root: project.root,
      projectType: project.projectType,
      supplementary: inputs.supplementary,
      settings: project.raw.hash,
      scripts: Array.from(project.meta, ([script, info]) => [script, info.file, info.hash]).sort(),
      assets: project.assets
        .map(({ folder, file, size, packed }) => [folder, file, size, packed])
        .sort(),
    }),
  );
}

function scriptFile(project, script) {
  const dir = Project.dir(project.root, project.scriptFolder);
  return path.join(dir, project.meta.get(script)?.file || script + project.scriptExtension);
}

function currentScript(project, script, hash) {
  Project.stem(script);
  if (typeof hash !== 'string' || (hash !== 'new' && !/^[a-f0-9]{64}$/.test(hash)))
    fail('INVALID_ARGUMENT', '请提供 read 返回的完整 hash，新建脚本时使用 new。');
  const old = project.meta.get(script);
  const current = old ? old.hash : 'new';
  if (
    current !== hash ||
    (!old && [...project.meta.keys()].some((name) => name.toLowerCase() === script.toLowerCase()))
  )
    fail('HASH_CONFLICT', '脚本版本或大小写不符，请重新读取后合并修改。');
  return old;
}

function bytesAt(file, expected) {
  const st = Review.find(file);
  if (st && (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > maxBytes))
    fail('INVALID_PATH', '脚本须为普通文件且不能使用链接。');
  const bytes = st ? fs.readFileSync(file) : null;
  if ((bytes ? Review.digest(bytes) : 'new') !== expected)
    fail('HASH_CONFLICT', '磁盘脚本版本已变化，请重新读取。');
  return bytes;
}

function commitScript(project, diff, { script, hash, file, before, after, identity }, lease) {
  const work = () => {
    lease.assert();
    bytesAt(file, hash);
    if (snapshot(Project.open(project.root)) !== identity)
      fail('REVIEW_CONFLICT', '工程在审阅期间发生变化，请重新试改。');
  };
  work();
  const temp = after ? path.join(path.dirname(file), '.pymo-agent-' + randomUUID() + '.tmp') : null;
  let staged;
  try {
    if (temp) fs.writeFileSync(temp, after, { flag: 'wx' });
    staged = Review.pending(
      project.root,
      diff,
      before && { script, bytes: before, extension: project.scriptExtension },
    );
    work();
    staged.install();
    if (!after) fs.unlinkSync(file);
    else if (before) fs.renameSync(temp, file);
    else {
      // Publish a fully staged new script without overwriting an existing file.
      try {
        fs.linkSync(temp, file);
      } catch (error) {
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EINVAL', 'UNKNOWN'].includes(error.code)) throw error;
        fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
      }
    }
    return staged.pkg;
  } catch (error) {
    staged?.cancel();
    throw error;
  } finally {
    if (temp) fs.rmSync(temp, { force: true, maxRetries: 3 });
  }
}

async function scriptChange(project, args, inputs, lease, operation) {
  const { script, hash, dryRun = true, reviewId, version } = args;
  if (typeof dryRun !== 'boolean') fail('INVALID_ARGUMENT', 'dryRun 须为布尔值。');
  const old = currentScript(project, script, hash);
  const why = Review.reason(args.reason);
  const file = scriptFile(project, script);
  const before = bytesAt(file, hash);
  const scripts = { ...project.scripts };
  let after;
  if (operation === 'write') {
    const normalized = editedScript(old, args);
    after =
      old?.text === normalized
        ? before
        : Buffer.from(
            project.projectType === 'cpymo'
              ? normalized
              : '\uFEFF' + normalized.replace(/\n/g, '\r\n'),
          );
  } else {
    after = Review.previous(project, script, version);
  }
  if (
    inputs.size - (before?.length || 0) + (after?.length || 0) > maxBytes ||
    (!old && after && inputs.count >= maxScripts)
  )
    fail('LIMIT_EXCEEDED', '写入后将超过工程脚本上限。');
  if (after) scripts[script] = Project.decode(after).text;
  else delete scripts[script];
  const nextHash = after ? Review.digest(after) : 'new';
  const changed = hash !== nextHash;
  const identity = snapshot(project, inputs);
  const { report } = await check(project, scripts);
  const files = changed ? [Review.fromBytes(relative(project.root, file), why, before, after)] : [];
  let diff = Review.bundle(
    operation,
    why,
    files,
    report,
    { identity, script, version },
    operation === 'revert' ? { targetVersion: version } : {},
  );
  if (!dryRun && !report.valid) rejectReview(diff);
  const saved = !dryRun && changed;
  if (saved) {
    if (reviewId === undefined)
      fail('REVIEW_REQUIRED', '请先试改并审阅 diff，再提供 reviewId 写入。', { diff });
    if (reviewId !== diff.reviewId)
      fail('REVIEW_CONFLICT', '改动与已审阅的 diff 不一致，请重新试改。', { diff });
    diff = commitScript(project, diff, { script, hash, file, before, after, identity }, lease);
  }
  return {
    script,
    hash: saved ? nextHash : hash,
    dryRun,
    changed,
    saved,
    ...report,
    diff,
  };
}

async function historyDiff(project, { script, version, offset = 0, limit = 50 }) {
  if (script !== undefined) Project.stem(script);
  integer('offset', offset, 0);
  integer('limit', limit, 1, 100);
  if (version === undefined) return Review.list(project, { script, offset, limit });
  const found = Review.load(project.root, version);
  if (found) return found;
  if (!script) fail('INVALID_ARGUMENT', '读取编辑器的历史快照还需要提供 script。');
  const after = Review.previous(project, script, version);
  const file = scriptFile(project, script);
  const before = bytesAt(file, project.meta.get(script)?.hash || 'new');
  const why = '比较磁盘脚本与工作台历史快照。';
  const scripts = { ...project.scripts, [script]: Project.decode(after).text };
  const { report } = await check(project, scripts);
  const files = before?.equals(after)
    ? []
    : [Review.fromBytes(relative(project.root, file), why, before, after)];
  return Review.bundle(
    'history-diff',
    why,
    files,
    report,
    { version, script },
    { targetVersion: version },
  );
}

async function check(project, scripts = project.scripts) {
  if (project.projectType === 'cpymo') return Yukimi.check(project, scripts);
  return { runtime: project, report: diagnostics(checkProject(project, scripts)) };
}

async function publishProject(project, { kind = 'zip', reason }, lease, inputs) {
  if (!['zip', 'folder', 'pak', 'android', 'win'].includes(kind))
    fail('INVALID_ARGUMENT', 'kind 可选 zip、folder、pak、android 或 win。');
  if (kind === 'win' && !process.versions.electron)
    fail('NOT_PACKAGED', '请使用打包的 Windows 版 PyMO Studio 导出 Windows 游戏。');
  const why = Review.reason(
    reason,
    (project.projectType === 'cpymo' ? '编译 CPyMO 源工程并' : '') + '导出为 ' + kind + '。',
  );
  const identity = snapshot(project, inputs);
  const { runtime, report } = await check(project);
  if (!report.valid) rejectReview(Review.bundle('export', why, [], report, { identity, kind }));
  const parent = Project.dir(project.root, 'dist', true);
  let applied;
  const output = await publish({
    project: runtime,
    doc: Project.view(runtime),
    parent,
    kind: kind === 'folder' ? 'copy' : kind,
    runtime: process.execPath,
    beforeCommit(staged, result) {
      lease.assert();
      if (snapshot(Project.open(project.root)) !== identity)
        fail('REVIEW_CONFLICT', '工程在导出期间发生变化，请重新导出。');
      const rel = relative(project.root, result.path);
      const stat = fs.statSync(staged);
      const files = stat.isFile()
        ? [artifact(rel, why, stat.size)]
        : fs
            .readdirSync(staged, {
              recursive: true,
              withFileTypes: true,
            })
            .filter((entry) => entry.isFile())
            .map((entry) => {
              const file = path.join(entry.parentPath, entry.name);
              return artifact(rel + '/' + relative(staged, file), why, fs.statSync(file).size);
            })
            .sort((a, b) => a.path.localeCompare(b.path));
      const diff = Review.bundle(
        'export',
        why,
        files,
        report,
        { identity, kind },
        { artifact: rel },
      );
      const history = Review.pending(project.root, diff);
      try {
        history.install();
      } catch (error) {
        history.cancel();
        throw error;
      }
      applied = history.pkg;
      return () => history.cancel();
    },
  });
  return { kind, ...output, warnings: report.warnings, diff: applied };
}

async function run(root, action, args = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args))
    fail('INVALID_ARGUMENT', '操作参数须为对象。');
  if (action === 'create') return create(root, args);
  const dir = directory(root);
  // Hold the same exclusive lease as the editor until the export finishes so
  // a long-running publication cannot mix different versions of the project.
  const mutating =
    action === 'export' || (['write', 'revert'].includes(action) && args.dryRun === false);
  const lease = mutating ? Lock.acquire(dir) : null;
  try {
    if (lease?.readOnly) fail('PROJECT_LOCKED', lease.reason);
    const inputs = preflight(dir);
    const project = Project.open(dir);
    const source = project.projectType === 'cpymo';
    switch (action) {
      case 'inspect':
        return inspect(project);
      case 'read':
        return read(project, args);
      case 'assets':
        return assets(project, args);
      case 'check':
        return (await check(project)).report;
      case 'resolve_asset':
        return resolveAsset(project, args);
      case 'search_script':
        return searchScript(project, args);
      case 'preview':
      case 'simulate_branch':
        return source ? Yukimi.simulate(project, args) : simulateBranch(project, args);
      case 'write':
      case 'revert':
        return await scriptChange(project, args, inputs, lease, action);
      case 'diff':
        return historyDiff(project, args);
      case 'export':
        return await publishProject(project, args, lease, inputs);
      default:
        fail('INVALID_ARGUMENT', '未知的 Agent 操作。');
    }
  } finally {
    lease?.release();
  }
}

module.exports = { run };
