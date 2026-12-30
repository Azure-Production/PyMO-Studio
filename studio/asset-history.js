'use strict';

// Only the main process knows the paths. The renderer may replay a previously
// issued ticket for the current project, never nominate arbitrary undo paths.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const Project = require('./project');
const sessions = new WeakMap();

function session(project) {
  if (!sessions.has(project)) sessions.set(project, { actions: new Map(), files: new Map() });
  return sessions.get(project);
}

function forget({ actions, files }, id) {
  const action = actions.get(id);
  if (!action) return;
  actions.delete(id);
  for (const { identity } of action.items) {
    if (--identity.refs === 0 && files.get(identity.path) === identity)
      files.delete(identity.path);
  }
}

function discard(project, ids) {
  const state = sessions.get(project);
  if (state && Array.isArray(ids)) for (const id of ids.slice(0, 250)) forget(state, id);
}

function trim(state) {
  if (state.actions.size > 300) forget(state, state.actions.keys().next().value);
}

function remember(state, id, items, applied) {
  const { actions } = state;
  for (const { identity } of items) identity.refs++;
  actions.set(id, { items, applied });
  return id;
}

function stamp(file) {
  const st = Project.plain(file);
  return [st.dev, st.ino, st.size, st.mtimeMs].join(':');
}

// Successive tickets refer to the same file even when a move must copy it to a
// new inode. A new external file at the same path starts a separate identity.
function identify(state, path) {
  const tag = stamp(path);
  let identity = state.files.get(path);
  if (identity?.stamp !== tag) {
    identity = { path, stamp: tag, refs: 0 };
    state.files.set(path, identity);
  }
  return identity;
}

function relocated(state, identity, from, to) {
  const tag = stamp(to);
  if (state.files.get(from) === identity) state.files.delete(from);
  identity.path = to;
  identity.stamp = tag;
  state.files.set(to, identity);
}

function locate(project, folder, file, archiveId) {
  if (
    !Project.folders.includes(folder) ||
    !file ||
    path.basename(file) !== file ||
    /[\\/:]/.test(file) ||
    !Project.assetExtensions.has(path.extname(file).toLowerCase())
  ) {
    throw Error('无效的素材路径。');
  }
  let parent = project.root;
  const live = Project.dir(parent, folder);
  if (fs.existsSync(path.join(live, folder + '.pak'))) {
    throw Error('分类已打包，无法修改。');
  }
  if (archiveId) {
    for (const name of ['.pymo-history', 'assets', archiveId])
      parent = Project.dir(parent, name, true);
  }
  return path.join(Project.dir(parent, folder, !!archiveId), file);
}

function imported(project, added) {
  if (!added.length) return null;
  const state = session(project);
  const id = randomUUID();
  const items = added.map((relative) => {
    const [folder, file] = relative.split('/');
    return { folder, before: null, after: file, identity: identify(state, locate(project, folder, file)) };
  });
  remember(state, id, items, true);
  trim(state);
  return id;
}

// Keep removed material in the project's private history. Hard links give
// atomic no-clobber semantics without copying videos; FAT volumes need copy.
function move(from, to) {
  try {
    fs.linkSync(from, to);
  } catch (e) {
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'ENOSYS', 'EINVAL', 'UNKNOWN'].includes(e.code)) throw e;
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  }
  try {
    fs.unlinkSync(from);
  } catch (e) {
    fs.unlinkSync(to);
    throw e;
  }
}

function replay(project, id, redo) {
  if (project.readOnly) throw Error('工程只读。');
  const state = sessions.get(project);
  const action = state?.actions.get(id);
  if (!action || typeof redo !== 'boolean' || action.applied === redo)
    throw Error('无效或已过期的撤销记录。');
  // Validate the whole batch before moving the first item. A user's later
  // edits and newly created name collisions must never be overwritten.
  const jobs = action.items.map((item) => {
    const { folder, before, after, identity } = item;
    const at = (name) => locate(project, folder, name || before || after, name ? null : id);
    const from = at(redo ? before : after),
      to = at(redo ? after : before);
    if (state.files.get(from) !== identity || !fs.existsSync(from) || stamp(from) !== identity.stamp || fs.existsSync(to)) {
      throw Error('素材已被外部修改或目标重名：' + (before || after) + '。请检查磁盘。');
    }
    return { item, from, to };
  });
  const done = [];
  try {
    for (const job of jobs) {
      move(job.from, job.to);
      done.push(job);
      relocated(state, job.item.identity, job.from, job.to);
    }
    const result = Project.scan(project);
    action.applied = redo;
    return result;
  } catch (e) {
    const errors = [];
    for (const { item, from, to } of done.reverse()) {
      try {
        move(to, from);
        relocated(state, item.identity, to, from);
      } catch (err) {
        errors.push(err.message);
      }
    }
    if (errors.length)
      throw Error(e.message + '；回滚未完成，请检查 .pymo-history/assets：' + errors.join('；'));
    throw e;
  }
}

function edit(project, { url, name, doc }) {
  const asset = project.assets.find((a) => a.url === url);
  if (!asset || asset.packed || project.readOnly) throw Error('无法操作此素材，请刷新后检查。');
  const { folder, file } = asset;
  const { blockReason } = require('./references');
  const reason = blockReason({ ...project, scripts: doc.scripts, config: doc.config }, asset);
  if (reason) throw Error(reason);
  if (blockReason(project, asset)) throw Error('磁盘剧本仍有引用，请先保存修改。');
  const after = name === null ? null : Project.stem(name) + path.extname(file);
  if (
    after &&
    project.assets.some((a) => a.folder === folder && a.name.toLowerCase() === name.toLowerCase())
  ) {
    throw Error('此分类已有同名素材。');
  }
  const state = session(project);
  const undoId = remember(
    state,
    randomUUID(),
    [{ folder, before: file, after, identity: identify(state, locate(project, folder, file)) }],
    false,
  );
  try {
    const result = replay(project, undoId, true);
    trim(state);
    return { ...result, undoId };
  } catch (e) {
    forget(state, undoId);
    throw e;
  }
}

module.exports = { imported, replay, edit, discard };
