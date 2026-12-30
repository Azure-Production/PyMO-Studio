'use strict';
const fs = require('node:fs'),
  p = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const Project = require('./project');
function store(dir, log = () => {}) {
  const name = (root) => createHash('sha256').update(root.toLowerCase()).digest('hex') + '.json';
  const target = (pr) => p.join(dir, name(pr.root));
  function clear(pr) {
    if (!pr.readOnly) fs.rmSync(target(pr), { force: true });
  }
  function save(pr, { scripts, config, removed, file, cover, font }) {
    if (pr.readOnly) throw Error('只读工程不写入快照');
    if (font !== undefined && font !== null) require('./project-font').bytes(font);
    if (
      cover === undefined &&
      font === undefined &&
      !config &&
      !removed.length &&
      !Object.keys(scripts).length
    )
      return clear(pr);
    fs.mkdirSync(dir, { recursive: true });
    const base = Object.fromEntries(
      [...Object.keys(scripts), ...removed].map((key) => [key, pr.meta.get(key)?.hash ?? null]),
    );
    const state = {
      root: pr.root,
      projectType: pr.projectType || 'pymo',
      time: Date.now(),
      file,
      base,
      configHash: config ? pr.raw.hash : null,
      coverHash: cover === undefined ? undefined : pr.coverHash,
      cover,
      fontHash: font === undefined ? undefined : pr.fontHash,
      font,
      scripts,
      config,
      removed,
    };
    const out = target(pr),
      tmp = out + '.' + randomUUID();
    try {
      fs.writeFileSync(tmp, JSON.stringify(state), { flag: 'wx' });
      fs.renameSync(tmp, out);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }
  function read(file) {
    Project.plain(file);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  function roots() {
    if (!fs.existsSync(dir)) return [];
    const found = [];
    for (const f of fs.readdirSync(dir))
      if (/^[a-f0-9]{64}\.json$/.test(f)) {
        try {
          const { root, time } = read(p.join(dir, f));
          if (p.isAbsolute(root) && name(root) === f) found.push({ root, time });
        } catch (e) {
          log('快照无效', e.message);
        }
      }
    return found.sort((a, b) => b.time - a.time).map((r) => r.root);
  }
  function load(pr) {
    const path = target(pr);
    if (pr.readOnly || !fs.existsSync(path)) return;
    try {
      const d = read(path);
      if (d.root.toLowerCase() !== pr.root.toLowerCase()) throw Error('快照路径无效');
      if ((d.projectType || 'pymo') !== (pr.projectType || 'pymo'))
        throw Error('快照与当前工程的剧本格式不一致');
      const merged = { ...pr.scripts };
      let conflict = false;
      for (const [key, text] of Object.entries(d.scripts)) {
        Project.stem(key);
        if (typeof text !== 'string') throw Error('快照文本无效');
        if ((pr.meta.get(key)?.hash ?? null) !== d.base[key] && pr.scripts[key] !== text)
          conflict = true;
        merged[key] = text;
      }
      for (const key of d.removed) {
        Project.stem(key);
        if (pr.meta.has(key) && pr.meta.get(key).hash !== d.base[key]) conflict = true;
        delete merged[key];
      }
      if (!Object.keys(merged).length) throw Error('快照没有脚本');
      if (d.config) {
        Project.validateConfig(d.config);
        if (pr.raw.hash !== d.configHash && JSON.stringify(d.config) !== JSON.stringify(pr.config))
          conflict = true;
      }
      if (d.cover !== undefined) {
        if (d.cover !== null) require('./cover').bytes(d.cover);
        if (pr.coverHash !== d.coverHash && pr.cover !== d.cover) conflict = true;
      }
      if (d.font !== undefined) {
        if (d.font !== null) require('./project-font').bytes(d.font);
        if (pr.fontHash !== d.fontHash && pr.font !== d.font) conflict = true;
      }
      return {
        scripts: merged,
        cover: d.cover === undefined ? pr.cover : d.cover,
        font: d.font === undefined ? pr.font : d.font,
        config: d.config || pr.config,
        file: d.file,
        time: d.time,
        conflict,
      };
    } catch (e) {
      log('快照读取失败', e.message);
      pr.warnings.unshift('快照读取失败，已保留原文件：' + path);
      fs.renameSync(path, path + '.invalid-' + randomUUID());
    }
  }
  return { clear, save, load, roots };
}
module.exports = { store };
