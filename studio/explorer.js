'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Project = require('./project');
const { resolveGameRoot } = require('./open-root');
const { resolveRoot } = require('./yukimi');

function argument(argv, packaged) {
  const i = argv.indexOf('--studio-open');
  const target = i >= 0 ? argv[i + 1] : packaged && argv.length === 2 ? argv[1] : null;
  return typeof target === 'string' && path.isAbsolute(target) ? path.normalize(target) : '';
}

// ShellNew supplies a zero-byte document. Its first open creates a normal project;
// afterwards the document is a relative link to one sibling, never an arbitrary path.
function entry(file, stat, projectType) {
  const { dir, name } = path.parse(file);
  if (!stat.size) return { file, projectType, create: Project.stem(name) };
  let data;
  try {
    if (stat.size > 4096) throw Error();
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.studioProject !== 1 || data.projectType !== projectType) throw Error();
    Project.stem(data.directory.replace(/ \(\d{1,9}\)$/, ''));
  } catch {
    throw Error('工程入口文件无效。请直接打开含 gameconfig.txt 的工程文件夹。');
  }
  const root = Project.dir(dir, data.directory);
  if (!fs.existsSync(root)) throw Error('找不到工程文件夹「' + data.directory + '」。请将入口文件和工程文件夹放在同一目录。');
  return { root: fs.realpathSync(root), projectType };
}

function resolve(target) {
  if (typeof target !== 'string' || !path.isAbsolute(target)) throw Error('请选择本地工程。');
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink() || !(stat.isFile() || stat.isDirectory()))
    throw Error('工程位置不存在或不是普通文件、文件夹。');
  const file = fs.realpathSync(target);
  const ext = path.extname(file).toLowerCase();
  if (stat.isFile() && (ext === '.pymo' || ext === '.cpymo')) return entry(file, stat, ext.slice(1));

  // For a file or asset folder, prefer the nearest enclosing project. Only
  // directories explicitly selected by the user may be searched for wrappers.
  let root = stat.isFile() ? path.dirname(file) : file;
  while (!fs.existsSync(path.join(root, 'gameconfig.txt'))) {
    const parent = path.dirname(root);
    if (parent === root) {
      if (stat.isDirectory()) root = resolveGameRoot(file);
      if (!fs.existsSync(path.join(root, 'gameconfig.txt')))
        throw Error('未找到所属工程。请选择工程入口、含 gameconfig.txt 的文件夹或其中的剧本、素材。');
      break;
    }
    root = parent;
  }
  const resolved = resolveRoot(root);
  return { root: resolved, selected: stat.isFile() ? file : null, build: resolved !== root };
}

function script(target, project) {
  if (!target.selected) return;
  const parsed = path.parse(target.selected);
  if (parsed.dir.toLowerCase() !== path.join(project.root, project.scriptFolder).toLowerCase() ||
      parsed.ext.toLowerCase() !== project.scriptExtension) return;
  return Object.keys(project.scripts).find(key => key.toLowerCase() === parsed.name.toLowerCase());
}

function open(target) {
  const { file, projectType, create } = target;
  if (!create) {
    const pr = Project.open(target.root, { projectType });
    if (target.build) pr.warnings.unshift('未找到源文件，已打开模板的 build 剧本目录。');
    return pr;
  }
  const fd = fs.openSync(file, 'r+');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size || stat.nlink !== 1 || Project.plain(file).ino !== stat.ino)
      throw Error('入口文件已改变或存在硬链接，请重新选择普通的空白工程文件。');
    const pr = Project.create(path.dirname(file), create, 'blank', '1280,720', 'start', projectType);
    const directory = path.basename(pr.root);
    try {
      fs.writeFileSync(fd, JSON.stringify({ studioProject: 1, projectType, directory }) + '\n');
    } catch {
      throw Error('入口文件写入失败。已创建工程，请直接打开：' + pr.root);
    }
    return pr;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { argument, resolve, script, open };
