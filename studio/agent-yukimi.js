'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Yukimi = require('./yukimi');
const { diagnostics, checkProject, simulateBranch } = require('./agent-precision');

// Engine and interpreter line numbers refer to generated PyMO rows. Remap
// only *after* running them, so their branch and diagnostic keys remain valid.
async function compile(project, scripts) {
  const maps = Object.create(null);
  let compiled;
  try {
    compiled = await Yukimi.compileScripts(
      project,
      { ...project, scripts },
      os.tmpdir(),
      undefined,
      maps,
    );
  } catch (e) {
    const issues = e.issues?.length
      ? e.issues
      : [
          {
            code: 'YUKIMI_COMPILE',
            level: 'error',
            file: project.config.startscript,
            path: 'gameconfig.txt',
            line: 1,
            message: e.message,
          },
        ];
    return { report: diagnostics(issues) };
  }
  const runtime = {
    ...project,
    projectType: 'pymo',
    scriptFolder: 'script',
    scriptExtension: '.txt',
    scripts: compiled,
    meta: new Map(),
  };
  function locate(item) {
    const map = maps[item.file];
    if (!map || item.path === 'gameconfig.txt') return item;
    return {
      ...item,
      path: 'src/' + (project.meta.get(item.file)?.file || item.file + '.ykm'),
      line: map[item.line] || 1,
      compiledLine: item.line,
    };
  }
  return { runtime, locate };
}

async function check(project, scripts) {
  const { runtime, locate, report } = await compile(project, scripts);
  if (!runtime) return { report };
  return { runtime, report: diagnostics(checkProject(runtime).map(locate)) };
}

async function simulate(project, args) {
  const { runtime, locate, report } = await compile(project, project.scripts);
  if (!runtime)
    return {
      ...report,
      status: 'error',
      error: report.issues[0].message,
      errorCode: 'YUKIMI_COMPILE',
      frames: [],
      decisions: [],
      labels: [],
      choices: [],
      usedChoices: 0,
      truncatedTrace: false,
    };
  const result = simulateBranch(runtime, args);
  for (const key of ['frames', 'decisions', 'labels', 'issues'])
    result[key] = result[key].map(locate);
  return result;
}

// Read signatures from the same bundled library that ykmc uses, never from
// the current project. Public macro wrappers override lower-level externs.
function reference(command) {
  const library = fs.readFileSync(path.join(Yukimi.tools, 'libpymo.ykm'), 'utf8');
  const entries = new Map([
    ['scene', '- scene "start"'],
    ['say', '旁白直接写一行。\n@__define_character a "小雨"\na:今天放晴了。'],
  ]);
  for (const [, name, params] of library.matchAll(/^-\s+(?:macro|extern)\s+(\w+)([^\r\n]*)/gm)) {
    if (!name.startsWith('__type')) entries.set(name, '@' + name + params.trimEnd());
  }
  const examples = new Map(
    require('./yukimi-reference').map(({ label, ...item }) => [
      label.replace(/^(@|-\s*)/, ''),
      item,
    ]),
  );
  examples.set('say', {
    title: '对白',
    example: '- scene "start"\n@__define_character a "小雨"\na:今天放晴了。',
  });
  const key = command?.trim().replace(/^(@|-\s*)/, '');
  const help = {
    projectType: 'cpymo',
    language: 'YukimiScript',
    note: 'src/start.ykm 须有同名场景。参数用空格分隔，字符串用双引号。# 是注释。宏签名中 = 后是默认值。',
  };
  if (!key)
    return {
      ...help,
      commands: Array.from(entries, ([command, syntax]) => ({
        command,
        syntax,
        title: examples.get(command)?.title,
      })),
    };
  if (!entries.has(key))
    throw Object.assign(Error('未收录的 YukimiScript 指令：' + key), { code: 'INVALID_ARGUMENT' });
  return { ...help, command: key, syntax: entries.get(key), ...examples.get(key) };
}

module.exports = { check, simulate, reference };
