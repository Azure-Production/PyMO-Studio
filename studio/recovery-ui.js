'use strict';
let hadSnapshot = false,
  snapshotFailed = false;
function requireWritable() {
  if (project.readOnly) throw Error('当前工程只读，请另存可编辑副本。');
}
// Send only dirty scripts. An immediate checkpoint closes the 30-second crash window.
function checkpoint() {
  if (!project || !saved || project.readOnly || project.recovery) return;
  const scripts = Object.fromEntries(
    Object.keys(project.scripts)
      .filter(changed)
      .map((k) => [k, project.scripts[k]]),
  );
  const removed = Object.keys(saved.scripts).filter((k) => !Object.hasOwn(project.scripts, k));
  const config =
    JSON.stringify(project.config) === JSON.stringify(saved.config) ? null : project.config;
  const cover = project.cover === saved.cover ? undefined : project.cover;
  const font = project.font === saved.font ? undefined : project.font;
  const pending = !!(
    cover !== undefined ||
    font !== undefined ||
    config ||
    removed.length ||
    Object.keys(scripts).length
  );
  if (!pending && !hadSnapshot) return;
  hadSnapshot = pending;
  const pr = project;
  invoke('snapshot', { root: pr.root, file, scripts, removed, config, cover, font })
    .then(() => {
      snapshotFailed = false;
    })
    .catch((e) => {
      if (pr !== project) return;
      hadSnapshot = true;
      if (!snapshotFailed) problem('自动保存失败，请手动保存：' + e.message);
      snapshotFailed = true;
    });
}
setInterval(checkpoint, 30000);
window.addEventListener('blur', checkpoint);
async function chooseSnapshot(pr) {
  const state = pr.recovery;
  if (!state) return;
  const message =
    '「' +
    pr.config.gametitle +
    '」在 ' +
    new Date(state.time).toLocaleString('zh-CN') +
    ' 有未保存的更改。' +
    (state.conflict
      ? '磁盘内容也发生了变化。恢复后仅可另存副本。'
      : '恢复到编辑器后，按 Ctrl+S 才会写回工程。');
  const result = await ask('恢复未保存的更改？', message, [
    ['discard', '放弃快照'],
    ['recover', '恢复'],
  ]);
  if (result === 'discard') await invoke('discardRecovery');
  else {
    pr.scripts = state.scripts;
    pr.config = state.config;
    if (state.cover !== undefined) pr.cover = state.cover;
    if (state.font !== undefined) pr.font = state.font;
    if (state.conflict) {
      pr.readOnly = true;
      pr.warnings.unshift('磁盘文件已更改。请使用「发布 → 可编辑工程」另存恢复内容。');
    }
    if (Object.hasOwn(pr.scripts, state.file)) pr.recoveredFile = state.file;
    pr.warnings.push('已恢复上次编辑的内容。');
  }
  delete pr.recovery;
}
