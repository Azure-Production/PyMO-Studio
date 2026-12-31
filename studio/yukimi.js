'use strict';

// CPyMO-YukimiScript-Template: the default src/*.ykm -> script/*.txt pipeline.
// A .pipe file is executable build logic. We never interpret it, nor do we
// discover programs or libraries from the selected project's working tree.
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const Project = require('./project');
const { publish } = require('./publish');

const tools = path.join(
  path.dirname(__dirname),
  path.basename(__dirname) === 'app.asar' ? 'tools' : 'vendor-yukimi',
);
const packaged = path.basename(__dirname) === 'app.asar';
const compilerName = process.platform === 'win32' ? 'ykmc.exe' : 'ykmc';

function list(root, folder, ext) {
  const dir = Project.dir(root, folder);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(ext))
    .map((e) => path.join(dir, e.name));
}

// A source tree and its build are independent editable projects. Only fall
// back to build when the parent contains neither kind of editable script.
function resolveRoot(root) {
  if (!fs.existsSync(path.join(root, 'gameconfig.txt')) || list(root, 'script', '.txt').length ||
      list(root, 'src', '.ykm').length)
    return root;
  if (!fs.existsSync(path.join(root, 'project-config.pipe'))) return root;
  const build = Project.dir(root, 'build');
  if (fs.existsSync(path.join(build, 'gameconfig.txt')) && list(build, 'script', '.txt').length)
    return build;
  throw Error(
    '模板中没有 src/*.ykm 源文件，也没有可打开的 build 剧本。',
  );
}

// ykmc -g points expanded macros into libpymo, not the caller. In each
// conditional ykmc emits the tests first, then the default arm, then the
// numbered arms. Track that order even when the same macro occurs in each.
function macroCalls(source) {
  const stack = [], calls = new Map();
  let body = [];
  for (const [i, row] of source.split(/\r?\n/).entries()) {
    const name = row.match(/^\s*@(\w+)/)?.[1];
    if (!name) continue;
    const block = stack.at(-1);
    if (name === 'if' || name === 'if_sel') {
      stack.push({ parent: body, arms: [], fallback: [] });
      body.push(['if', i + 1]);
      body = stack.at(-1).arms;
    } else if (block && (name === 'elif' || name === 'elif_sel')) {
      block.parent.push(['if', i + 1]);
    } else if (block && name === 'else') {
      body = block.fallback;
    } else if (block && name === 'endif') {
      stack.pop();
      body = block.parent;
      for (const item of block.fallback) body.push(item);
      for (const item of block.arms) body.push(item);
    } else if (name !== 'select_text' && name !== 'select_var') {
      const key = name.replace(/^if_(?:sel_)?goto$/, 'if')
        .replace(/^(select_text|select_var)_do$/, '$1')
        .replace(/^chara_y_multi_do$/, 'chara_y')
        .replace(/^chara_scroll_complex$/, 'chara_scroll');
      body.push([key, i + 1]);
    }
  }
  for (const [key, line] of body.reverse()) {
    if (!calls.has(key)) calls.set(key, []);
    calls.get(key).push(line);
  }
  return calls;
}

function sourceMap(debug, sourceFile, source, map) {
  const calls = macroCalls(source);
  const rows = [];
  map.push(0);
  let line = 1, external = false;
  for (const row of debug.split('\n')) {
    const marker = row.match(/^;YKMDBG;(?:SCENE=".*";)?L(\d+);F="([^"]+)"$/);
    if (marker) {
      external = marker[2] !== sourceFile;
      if (!external) line = Number(marker[1]);
      continue;
    }
    if ((external && row.startsWith('#') && !row.startsWith('#goto IF_END_')) || row.startsWith('#if ')) {
      const pending = calls.get(row.slice(1).split(' ', 1)[0]);
      if (pending?.length) line = pending.pop();
    }
    external = false;
    rows.push(row);
    map.push(line);
  }
  return rows.join('\n');
}

function sourceJob(name, source) {
  Project.stem(name);
  if (typeof source !== 'string' || source.includes('\0') || Buffer.byteLength(source) > 32 * 1024 * 1024)
    throw Error('无效的 YukimiScript 源文件：' + name);
  return { name, source };
}

// A live edit needs just one translation unit. Do not scan unrelated legacy
// scripts or require other chapters to be valid while the author is typing.
async function previewSource(name, source, parent) {
  const maps = Object.create(null);
  const scripts = await compileJobs([sourceJob(name, source)], parent, null, maps);
  return { text: scripts[name], map: maps[name] };
}

async function compileScripts(project, doc, parent, compilerExe, maps) {
  if (project.projectType !== 'cpymo') throw Error('当前工程没有可编译的 YukimiScript 源文件。');
  const root = project.root, config = doc.config;
  Project.validateConfig(config);
  const scripts = Object.create(null);
  const names = new Set();
  const input = (file) => {
    const key = Project.stem(path.parse(file).name);
    if (names.has(key.toUpperCase())) throw Error('源文件与已有剧本重名：' + key);
    names.add(key.toUpperCase());
    return key;
  };
  for (const file of list(root, 'script', '.txt'))
    scripts[input(file)] = Project.readText(file).text;
  const jobs = Object.entries(doc.scripts).map(([name, source]) => {
    const job = sourceJob(name, source);
    input(name + '.ykm');
    return job;
  });
  if (!jobs.length) throw Error('请保留至少一个 .ykm 源文件。');
  if (!names.has(config.startscript.toUpperCase()))
    throw Error(
      '找不到入口剧本：' + config.startscript + '。请检查 gameconfig.txt 的 startscript。',
    );

  return compileJobs(jobs, parent, compilerExe, maps, scripts);
}

async function compileJobs(jobs, parent, compilerExe, maps, scripts = Object.create(null)) {
  parent = fs.realpathSync(parent);
  const compiler = compilerExe || (!packaged && process.platform !== 'win32' && process.env.PYMO_YKMC) ||
    path.join(tools, compilerName);
  if (
    !path.isAbsolute(compiler) ||
    !fs.existsSync(compiler) ||
    !fs.existsSync(path.join(tools, 'libpymo.ykm'))
  )
    throw Error('未找到 ' + compilerName + ' 或 libpymo.ykm。请重新安装或完整解压便携版。');
  Project.plain(compiler);
  const temp = fs.mkdtempSync(path.join(parent, '.pymo-ykm-'));
  try {
    for (const { source: buffer, name } of jobs) {
      const output = path.join(temp, name + '.txt');
      // ykmc expects UTF-8. Give it a snapshot so GBK and UTF-16 scripts are
      // decoded like other Studio text, without touching the originals.
      const source = path.join(temp, name + '.ykm');
      fs.writeFileSync(source, buffer.replace(/^\uFEFF/, ''), { flag: 'wx' });
      try {
        await run(compiler, [source, '--target-pymo', output, '-L' + tools, '-lpymo', ...(maps ? ['-g'] : [])], {
          cwd: temp,
          env: { ...process.env, YKM_LIB_PATH: tools },
          windowsHide: true,
          encoding: 'buffer',
          timeout: 60_000,
          maxBuffer: 1024 * 1024,
        });
      } catch (e) {
        const reason = e.killed ? '编译超时' : e.stderr?.length ? Project.decode(e.stderr).text :
          e.stdout?.length ? Project.decode(e.stdout).text : e.message;
        const message = reason.trim().slice(0, 2000);
        const error = Error('编译失败：' + name + '.ykm\n' + message);
        error.issues = message.split(/\r?\n/).filter(Boolean).map(line => {
          const position = line.match(/\.ykm\((\d+)\)\s*[:：]\s*(.*)/i);
          return { level: 'error', code: 'YUKIMI_COMPILE', file: name, path: 'src/' + name + '.ykm',
            line: +(position?.[1] || 1), message: position?.[2] || line };
        });
        throw error;
      }
      const text = fs.existsSync(output) && Project.readText(output).text;
      if (!text || !text.trim())
        throw Error('编译器未生成有效剧本：' + name + '.ykm');
      scripts[name] = maps ? sourceMap(text, source, buffer, maps[name] = []) : text;
    }
    return scripts;
  } finally {
    if (
      !fs.lstatSync(temp).isSymbolicLink() &&
      path.dirname(fs.realpathSync(temp)) === parent &&
      /^\.pymo-ykm-[a-z0-9]{6}$/i.test(path.basename(temp))
    )
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Keep compiler inputs in a private scratch directory and never overwrite the
// project's script/, build/ or original source files, even for a dirty preview.
async function runtime(project, doc, parent, compilerExe) {
  if (project.projectType !== 'cpymo') return { project, doc };
  const scripts = await compileScripts(project, doc, parent, compilerExe);
  return {
    project: { ...project, projectType: 'pymo', scriptFolder: 'script', scriptExtension: '.txt', scripts },
    doc: { ...doc, scripts },
  };
}

async function compile(root, compilerExe, parent, current, doc) {
  root = fs.realpathSync(root);
  parent = fs.realpathSync(parent);
  const relative = path.relative(root, parent);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
    throw Error('请在 YukimiScript 源工程之外选择保存位置。');
  const project = current || Project.open(root, { projectType: 'cpymo' });
  if (project.root !== root || project.projectType !== 'cpymo') throw Error('请重新选择 YukimiScript 源工程。');
  const compiled = await runtime(project, doc || project, parent, compilerExe);
  return (await publish({ ...compiled, parent, kind: 'copy' })).path;
}

module.exports = { resolveRoot, compile, compileScripts, runtime, previewSource, tools };
