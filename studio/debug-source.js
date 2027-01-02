'use strict';

const Project = require('./project');

// Compile a detached copy of the editor buffers. Debugging never saves source
// files, runs project build scripts, or replaces an existing game build.
async function prepare(project, document, parent) {
  if (!project || !['pymo', 'cpymo'].includes(project.projectType))
    throw Error('请先打开 PyMO 或 CPyMO 工程。');
  if (!document || !document.scripts || typeof document.scripts !== 'object' ||
      Array.isArray(document.scripts)) throw Error('调试剧本快照无效。');
  const config = { ...document.config };
  Project.validateConfig(config);
  const source = Object.create(null), names = new Set();
  for (const [name, text] of Object.entries(document.scripts)) {
    Project.stem(name);
    if (names.has(name.toLowerCase())) throw Error('剧本名称重复：' + name);
    if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > 32 * 1024 * 1024)
      throw Error('无效的调试剧本：' + name);
    names.add(name.toLowerCase());
    source[name] = text;
  }
  if (!names.size) throw Error('请保留至少一个剧本。');
  const maps = Object.create(null);
  const scripts = project.projectType === 'cpymo'
    ? await require('./yukimi').compileScripts(project, { scripts: source, config }, parent, null, maps)
    : source;
  if (!Object.keys(scripts).some(name => name.toLowerCase() === config.startscript.toLowerCase()))
    throw Error('找不到入口剧本：' + config.startscript);
  return { scripts, config, maps };
}

module.exports = { prepare };
