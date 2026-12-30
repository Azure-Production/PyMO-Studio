'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const Project = require('./project');

const schema = 1;
const historyName = '.pymo-history';
const reviewName = 'agent-diff.json';
const versionPattern = /^\d{4}-[\dT.Z-]+-[a-f0-9]{6}$/;
const maxRecordBytes = 8 * 1024 * 1024;
const hasScript = (entry, script, project) =>
  entry.path?.replace(/\.(txt|ykm)$/i, (ext) => ext.toLowerCase()) ===
  project.scriptFolder + '/' + script + project.scriptExtension;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const find = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
const newVersion = () =>
  new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 6);

function fail(code, message, details) {
  throw Object.assign(new Error(message), { code, details });
}

function reason(value, fallback) {
  const why = value === undefined ? fallback : value;
  if (
    typeof why !== 'string' ||
    !why.trim() ||
    why.length > 512 ||
    !why.isWellFormed() ||
    why.includes('\0')
  )
    fail('INVALID_ARGUMENT', '请用 reason 提供 1–512 个字符，说明为什么需要这次改动。');
  return why.trim();
}

// Keep exact lines, including whether a line is missing its final newline.
function lines(text) {
  if (!text) return [];
  let count = 0;
  for (let next = text.indexOf('\n'); next !== -1; next = text.indexOf('\n', next + 1)) {
    if (++count > 200000) fail('DIFF_TOO_LARGE', '脚本行数超过审阅上限。');
  }
  const list = text.split('\n');
  const last = list.pop();
  for (let i = 0; i < list.length; i++) list[i] += '\n';
  if (last) list.push(last);
  return list;
}

// Bounded Myers line diff. Trim common ends first; very large divergent blocks
// still produce a complete replacement hunk without quadratic memory growth.
function edits(before, after) {
  const n = before.length,
    m = after.length;
  let lo = 0,
    hi = 0;
  while (lo < n && lo < m && before[lo] === after[lo]) lo++;
  while (hi < n - lo && hi < m - lo && before[n - hi - 1] === after[m - hi - 1]) hi++;
  const a = before.slice(lo, n - hi),
    b = after.slice(lo, m - hi);
  const rows = before.slice(0, lo).map((line) => [' ', line]);
  const fallback = () => {
    for (const line of a) rows.push(['-', line]);
    for (const line of b) rows.push(['+', line]);
  };
  if (!a.length || !b.length) fallback();
  else {
    const frontier = new Map([[1, 0]]),
      trace = [];
    let found = false;
    search: for (let d = 0; d <= Math.min(a.length + b.length, 256); d++) {
      trace.push(new Map(frontier));
      for (let k = -d; k <= d; k += 2) {
        const down = k === -d || (k !== d && frontier.get(k - 1) < frontier.get(k + 1));
        let x = down ? frontier.get(k + 1) : frontier.get(k - 1) + 1,
          y = x - k;
        while (x < a.length && y < b.length && a[x] === b[y]) {
          x++;
          y++;
        }
        frontier.set(k, x);
        if (x === a.length && y === b.length) {
          const reverse = [];
          for (let step = d; step >= 0; step--) {
            const v = trace[step],
              diagonal = x - y;
            const insert =
              diagonal === -step ||
              (diagonal !== step && v.get(diagonal - 1) < v.get(diagonal + 1));
            const prevK = diagonal + (insert ? 1 : -1);
            const prevX = v.get(prevK),
              prevY = prevX - prevK;
            while (x > prevX && y > prevY) {
              reverse.push([' ', a[--x]]);
              y--;
            }
            if (step) reverse.push(insert ? ['+', b[--y]] : ['-', a[--x]]);
          }
          for (let j = reverse.length - 1; j >= 0; j--) rows.push(reverse[j]);
          found = true;
          break search;
        }
      }
    }
    if (!found) fallback();
  }
  for (let j = n - hi; j < n; j++) rows.push([' ', before[j]]);
  return rows;
}

function textDiff(file, oldText, newText, why, beforeHash, afterHash) {
  const rows = edits(lines(oldText), lines(newText));
  const groups = [];
  let additions = 0,
    deletions = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] === ' ') continue;
    if (rows[i][0] === '+') additions++;
    else deletions++;
    const start = Math.max(0, i - 3),
      end = Math.min(rows.length, i + 4);
    const previous = groups.at(-1);
    if (previous && previous.end >= start) previous.end = end;
    else groups.push({ start, end });
  }
  const status = oldText === null ? 'added' : newText === null ? 'deleted' : 'modified';
  let oldLine = 0,
    newLine = 0,
    cursor = 0;
  const indexes = [];
  for (const range of groups) {
    while (cursor < range.start) {
      cursor++;
      oldLine++;
      newLine++;
    }
    const fromOld = oldLine,
      fromNew = newLine;
    while (cursor < range.end) {
      const type = rows[cursor++][0];
      if (type !== '+') oldLine++;
      if (type !== '-') newLine++;
    }
    const oldCount = oldLine - fromOld,
      newCount = newLine - fromNew;
    const oldStart = fromOld + (oldCount ? 1 : 0),
      newStart = fromNew + (newCount ? 1 : 0);
    indexes.push({ oldStart, oldCount, newStart, newCount });
  }
  const oldFile = oldText === null ? '/dev/null' : 'a/' + file;
  const newFile = newText === null ? '/dev/null' : 'b/' + file;
  let patch = '--- ' + oldFile + '\n+++ ' + newFile + '\n';
  for (let i = 0; i < groups.length; i++) {
    const { oldStart, oldCount, newStart, newCount } = indexes[i];
    patch += '@@ -' + oldStart + ',' + oldCount + ' +' + newStart + ',' + newCount + ' @@\n';
    for (let j = groups[i].start; j < groups[i].end; j++) {
      const [type, line] = rows[j];
      patch += type + (line.endsWith('\n') ? line : line + '\n\\ No newline at end of file\n');
    }
  }
  // Refuse an edit that cannot be reviewed in full.
  if (indexes.length > 4096 || Buffer.byteLength(patch) > 2 * 1024 * 1024)
    fail('DIFF_TOO_LARGE', '修改的差异超过审阅上限。请拆分为较小的改动。');
  return {
    path: file,
    status,
    reason: why,
    beforeHash,
    afterHash,
    additions,
    deletions,
    hunks: indexes,
    patch,
  };
}

function fromBytes(file, why, before, after) {
  const oldDoc = before && Project.decode(before);
  const newDoc = after && Project.decode(after);
  return {
    ...textDiff(
      file,
      oldDoc?.text ?? null,
      newDoc?.text ?? null,
      why,
      before ? digest(before) : null,
      after ? digest(after) : null,
    ),
    beforeCodec: oldDoc?.codec ?? null,
    afterCodec: newDoc?.codec ?? null,
  };
}

function bundle(operation, why, files, check, identity, extra = {}) {
  const reviewId = digest(JSON.stringify({ schema, operation, reason: why, files, identity }));
  return {
    schemaVersion: schema,
    operation,
    reason: why,
    files,
    check,
    reviewId,
    status: check.valid ? 'preview' : 'rejected',
    version: null,
    ...extra,
  };
}

function historyDir(root) {
  return Project.dir(root, historyName);
}

function versionDir(root, version) {
  if (typeof version !== 'string' || !versionPattern.test(version))
    fail('INVALID_ARGUMENT', '无效的历史版本 ID。');
  const folder = Project.dir(historyDir(root), version);
  if (!find(folder)) fail('VERSION_NOT_FOUND', '没有找到此历史版本。');
  return folder;
}

function load(root, version) {
  const file = path.join(versionDir(root, version), reviewName);
  const st = find(file);
  if (!st) return null;
  if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > maxRecordBytes)
    fail('INVALID_HISTORY', '无效的 Agent 历史记录。');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    fail('INVALID_HISTORY', '无法解析此 Agent 历史记录。');
  }
  if (
    data?.schemaVersion !== schema ||
    data.version !== version ||
    !Array.isArray(data.files) ||
    data.files.some((f) => !f || typeof f.path !== 'string') ||
    data.status !== 'applied'
  )
    fail('INVALID_HISTORY', '无法读取此 Agent 历史记录。');
  return data;
}

function list(project, { script, offset = 0, limit = 50 }) {
  const { root, scriptFolder, scriptExtension } = project;
  const folder = historyDir(root);
  if (!find(folder)) return { versions: [], nextOffset: null };
  const versions = [];
  let matches = 0;
  const entries = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isDirectory() && versionPattern.test(d.name))
    .map((d) => d.name)
    .sort()
    .reverse();
  for (const version of entries) {
    const data = load(root, version);
    let files;
    if (data) {
      if (script && !data.files.some((f) => hasScript(f, script, project))) continue;
      files = data.files.map(({ path, status }) => ({ path, status }));
    } else {
      files = fs
        .readdirSync(versionDir(root, version), { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() &&
            /^script-.+/i.test(entry.name) &&
            entry.name.toLowerCase().endsWith(scriptExtension),
        )
        .map((entry) => ({ path: scriptFolder + '/' + entry.name.slice(7), status: 'snapshot' }));
      if (script) files = files.filter((entry) => hasScript(entry, script, project));
      if (files.length === 0) continue;
    }
    if (matches++ < offset) continue;
    if (versions.length === limit) break;
    versions.push({
      version,
      operation: data?.operation ?? 'studio-save',
      reason: data?.reason ?? null,
      files,
    });
  }
  return {
    versions,
    nextOffset: matches > offset + versions.length ? offset + versions.length : null,
  };
}

function previous(project, script, version) {
  const { root, scriptExtension } = project;
  const record = load(root, version);
  const file = path.join(versionDir(root, version), 'script-' + script + scriptExtension);
  const entry = record?.files.find((f) => hasScript(f, script, project));
  if (record && (!entry || !['write', 'revert'].includes(record.operation)))
    fail('VERSION_NOT_FOUND', '此 Agent 历史版本没有该脚本的可恢复快照。');
  if (entry?.status === 'added' && entry.beforeHash === null) return null;
  const st = find(file);
  if (!st) fail('VERSION_NOT_FOUND', '该脚本没有这个历史版本。');
  if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > 32 * 1024 * 1024)
    fail('INVALID_HISTORY', '无效的历史脚本文件。');
  const bytes = fs.readFileSync(file);
  if (entry && digest(bytes) !== entry.beforeHash)
    fail('INVALID_HISTORY', '历史脚本与审阅记录不一致。');
  return bytes;
}

function pending(root, diff, before) {
  const version = newVersion();
  const pkg = {
    ...diff,
    version,
    status: 'applied',
    packagePath: historyName + '/' + version + '/' + reviewName,
  };
  const json = JSON.stringify(pkg, null, 2) + '\n';
  if (Buffer.byteLength(json) > maxRecordBytes) fail('DIFF_TOO_LARGE', '审阅包过大，请拆分改动。');
  const history = Project.dir(root, historyName, true);
  const dest = path.join(history, version);
  const staged = fs.mkdtempSync(path.join(history, '.pymo-review-'));
  const safeRemove = (folder, pattern) => {
    const stat = find(folder);
    if (
      stat?.isDirectory() &&
      !stat.isSymbolicLink() &&
      pattern.test(path.basename(folder)) &&
      path.dirname(fs.realpathSync(folder)) === fs.realpathSync(history)
    ) {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    }
  };
  try {
    if (before)
      fs.writeFileSync(
        path.join(staged, 'script-' + before.script + before.extension),
        before.bytes,
        {
          flag: 'wx',
        },
      );
    fs.writeFileSync(path.join(staged, reviewName), json, { flag: 'wx' });
  } catch (error) {
    safeRemove(staged, /^\.pymo-review-[\w-]{6}$/);
    throw error;
  }
  let installed = false;
  return {
    pkg,
    install() {
      if (find(dest)) fail('HISTORY_CONFLICT', '审阅记录版本冲突，请重试。');
      fs.renameSync(staged, dest);
      installed = true;
    },
    cancel() {
      if (installed) safeRemove(dest, versionPattern);
      else safeRemove(staged, /^\.pymo-review-[\w-]{6}$/);
    },
  };
}

module.exports = {
  bundle,
  digest,
  find,
  fromBytes,
  list,
  load,
  pending,
  previous,
  reason,
  textDiff,
};
