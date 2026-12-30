'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Engine = require('./engine');
const Project = require('./project');
const References = require('./references');
const Pak = require('./pak');

const MiB = 1024 * 1024;
const scriptPath = (project, file) =>
  (project.scriptFolder || 'script') +
  '/' +
  (project.meta?.get(file)?.file || file + (project.scriptExtension || '.txt'));
function fail(code, message, details) {
  throw Object.assign(new Error(message), { code, details });
}
function integer(name, value, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    fail('INVALID_ARGUMENT', name + ' 需要 ' + min + ' 到 ' + max + ' 之间的整数。');
}
function queryText(key, value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\x00-\x1f]/.test(value))
    fail('INVALID_ARGUMENT', key + ' 需要 1 到 256 字符的查询文本。');
  return value.trim();
}

function diagnostics(all) {
  let errors = 0;
  const important = [],
    other = [];
  for (const issue of all) {
    const isError = issue.level === 'error';
    if (isError) errors++;
    const group = isError ? important : other;
    if (group.length < 200)
      group.push(
        Object.fromEntries(
          Object.entries(issue).map(([key, value]) => [
            key,
            typeof value === 'string' ? value.slice(0, 1024) : value,
          ]),
        ),
      );
  }
  const issues = important.concat(other.slice(0, 200 - important.length));
  return {
    valid: errors === 0,
    errors,
    warnings: all.length - errors,
    issues,
    truncated: issues.length < all.length,
  };
}

function checkProject(project, scripts = project.scripts) {
  const issues = Engine.check(scripts, project.config, project.assets, project.raw?.text);
  for (const issue of issues)
    if (issue.path !== 'gameconfig.txt') issue.path = scriptPath(project, issue.file);
  return issues;
}

function jpegSize(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 3 < b.length; ) {
    if (b[i++] !== 0xff) break;
    while (b[i] === 0xff) i++;
    if (i + 2 >= b.length) break;
    const marker = b[i++];
    if (marker === 0xda || marker === 0xd9) break;
    const size = b.readUInt16BE(i);
    if (size < 2 || i + size > b.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && size >= 8)
      return [b.readUInt16BE(i + 5), b.readUInt16BE(i + 3)];
    i += size;
  }
  return null;
}

function imageSize(b) {
  if (b.length >= 24 && b.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452')
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length >= 10 && /^(GIF87a|GIF89a)$/.test(b.toString('ascii', 0, 6)))
    return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.length >= 26 && b.toString('ascii', 0, 2) === 'BM') {
    const header = b.readUInt32LE(14);
    if (header === 12) return [b.readUInt16LE(18), b.readUInt16LE(20)];
    if (header >= 40) return [b.readInt32LE(18), Math.abs(b.readInt32LE(22))];
  }
  if (
    b.length >= 30 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  ) {
    switch (b.toString('ascii', 12, 16)) {
      case 'VP8X':
        return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      case 'VP8L':
        if (b[20] === 0x2f)
          return [1 + (b.readUInt32LE(21) & 0x3fff), 1 + ((b.readUInt32LE(21) >>> 14) & 0x3fff)];
        break;
      case 'VP8 ':
        if (b.toString('hex', 23, 26) === '9d012a')
          return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
        break;
    }
  }
  return jpegSize(b);
}

function assetDimensions(project, item) {
  // Inspect image headers; no decoder, child process or full PAK member read.
  if (!['bg', 'chara', 'system'].includes(item.folder)) return null;
  const source = project.sources?.get(item.url);
  if (!source) return null;
  try {
    Project.dir(project.root, item.folder);
    Project.plain(source.path);
    const fd = source.entry
      ? Pak.openEntry(source.path, source.entry)
      : fs.openSync(source.path, 'r');
    try {
      const b = Buffer.alloc(Math.min(source.size, 128 * 1024));
      const n = fs.readSync(fd, b, 0, b.length, source.entry?.offset || 0);
      const dim = imageSize(b.subarray(0, n));
      return dim?.every((x) => x > 0) ? { width: dim[0], height: dim[1] } : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

// Banded Levenshtein; abandon candidates far from the query. Returns limit + 1
// for an out-of-band name without traversing its entire edit matrix.
function distance(a, b, limit) {
  const miss = limit + 1;
  if (Math.abs(a.length - b.length) > limit) return miss;
  let prev = new Uint16Array(b.length + 1),
    next = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const left = Math.max(1, i - limit),
      right = Math.min(b.length, i + limit);
    next[left - 1] = left === 1 ? i : miss;
    let min = next[left - 1];
    for (let j = left; j <= right; j++) {
      const d = (next[j] = Math.min(
        prev[j] + 1,
        next[j - 1] + 1,
        prev[j - 1] + (a[i - 1] !== b[j - 1]),
      ));
      min = Math.min(min, d);
    }
    next[right + 1] = miss;
    if (min > limit) return miss;
    [prev, next] = [next, prev];
  }
  return prev[b.length];
}

function resolveAsset(project, { folder, name, limit = 5 } = {}) {
  if (!Project.folders.includes(folder)) fail('INVALID_ARGUMENT', '未知素材目录：' + folder);
  name = queryText('name', name);
  if (/[/\\:*?"<>|]|^\.+$/.test(name)) fail('INVALID_ARGUMENT', '请提供资源名，不要使用路径。');
  integer('limit', limit, 1, 20);
  const expectedExtension = String(
    { system: '.png', video: '.mp4' }[folder] || project.config[folder + 'format'] || '',
  ).toLowerCase();
  const lower = name.toLowerCase();
  const requestedExtension = path.extname(lower);
  const knownExt =
    requestedExtension &&
    (Project.assetExtensions.has(requestedExtension) || requestedExtension === expectedExtension);
  const needle = knownExt ? lower.slice(0, -requestedExtension.length) : lower;
  const canUse = (item) =>
    !expectedExtension || item.file.toLowerCase().endsWith(expectedExtension);
  const display = (item) => {
    const { file, name, size, packed } = item;
    const formatMatches = canUse(item);
    return {
      folder,
      file,
      name,
      size,
      packed,
      formatMatches,
      dimensions: assetDimensions(project, item),
    };
  };
  let exact, exactFile, usableFilenameStem;
  for (const item of project.assets) {
    if (item.folder !== folder) continue;
    const base = item.name.toLowerCase(),
      file = item.file.toLowerCase();
    if (base === lower && (!exact || (!canUse(exact) && canUse(item)))) exact = item;
    if (file === lower && !exactFile) exactFile = item;
    if (knownExt && base === needle && canUse(item) && !usableFilenameStem)
      usableFilenameStem = item;
  }
  const chosen = exact || exactFile;
  const match = chosen ? display(chosen) : null;
  const scriptName = match?.formatMatches
    ? chosen.name
    : !exact && exactFile
      ? (usableFilenameStem?.name ?? null)
      : null;
  const ordered = [];
  const maxDistance = Math.max(1, Math.min(4, Math.ceil(needle.length / 3)));
  const compare = (a, b) =>
    a.score - b.score ||
    a.formatPenalty - b.formatPenalty ||
    a.item.file.localeCompare(b.item.file, 'en') ||
    (a.item.file < b.item.file ? -1 : Number(a.item.file > b.item.file));
  if (!scriptName)
    for (const item of project.assets) {
      if (item.folder !== folder || item === chosen) continue;
      const base = item.name.toLowerCase();
      const formatPenalty = canUse(item) ? 0 : 1;
      const score = distance(needle, base, maxDistance);
      if (score > maxDistance) continue;
      const candidate = { item, score, formatPenalty };
      if (ordered.length === limit && compare(candidate, ordered.at(-1)) >= 0) continue;
      ordered.push(candidate);
      ordered.sort(compare);
      if (ordered.length > limit) ordered.pop();
    }
  return {
    folder,
    name,
    exists: Boolean(match),
    expectedExtension,
    scriptName,
    match,
    matchType: exact ? 'stem' : exactFile ? 'filename' : null,
    suggestions: ordered.map(({ item, score }) => ({
      ...display(item),
      scriptName: canUse(item) ? item.name : null,
      distance: score,
    })),
  };
}

// Search the source itself so authors can locate a bad macro before the first
// successful build. The compiler remains authoritative for validation.
function visitYukimiRows({ scripts }, visit) {
  for (const [file, source] of Object.entries(scripts)) {
    const lines = source.split('\n');
    const globals = new Map();
    let scene = '',
      literalActor,
      names = new Map();
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i],
        text = raw.trim();
      if (!text || text.startsWith('#')) continue;
      const header = text.match(/^-\s*(\w+)\s+(?:"([^"]*)"|(\S+))/);
      const macro = text.match(/^@([\w]+)/);
      const fields = {};
      let cmd;
      if (header) {
        cmd = header[1];
        scene = cmd === 'scene' ? (header[2] ?? header[3]) : '';
        literalActor = undefined;
        names = new Map();
        if (scene) Object.assign(fields, { label: scene, labelRole: 'definition' });
      } else if (macro) {
        cmd = macro[1];
        const character = text.match(/^@__define_character\s+(\w+)\s+"([^"]*)"/);
        if (character) (scene === '$init' ? globals : names).set(character[1], character[2]);
        // The converter uses explicit text spans for dialogue that contains
        // source delimiters. Keep both the actual macro and its speaker.
        if (cmd === '__text_begin') literalActor = text.match(/--character\s+"(\w+)"/)?.[1];
        if (cmd === '__text_end') literalActor = undefined;
        if (cmd === '__text_type' && literalActor)
          fields.speaker = names.get(literalActor) ?? globals.get(literalActor) ?? literalActor;
        const jump = text.match(/^@(?:goto|if_goto|if_sel_goto)\s+.*?"([^"]+)"\s*(?:#.*)?$/);
        if (jump)
          Object.assign(fields, {
            label: jump[1],
            labelRole: cmd === 'goto' ? 'jump' : 'conditional_jump',
          });
      } else {
        cmd = 'say';
        const actor = text.match(/^(\w+)\s*:/)?.[1];
        if (actor) fields.speaker = names.get(actor) ?? globals.get(actor) ?? actor;
      }
      visit(file, { cmd, line: i + 1, raw }, fields);
    }
  }
}

function searchScript(project, { script, label, command, speaker, offset = 0, limit = 100 } = {}) {
  if ([script, label, command, speaker].every((query) => query === undefined))
    fail('INVALID_ARGUMENT', '请提供 script、label、command 或 speaker。');
  script = script === undefined ? undefined : queryText('script', script).toLowerCase();
  label = label === undefined ? undefined : queryText('label', label);
  speaker = speaker === undefined ? undefined : queryText('speaker', speaker);
  command =
    command === undefined
      ? undefined
      : queryText('command', command).replace(/^[#@]/, '').toLowerCase();
  if (command !== undefined && !/^[^#\s]+$/.test(command))
    fail('INVALID_ARGUMENT', '请提供一个指令名，例如 #say。');
  integer('offset', offset, 0);
  integer('limit', limit, 1, 500);
  const items = [];
  let total = 0;
  const visit = project.projectType === 'cpymo' ? visitYukimiRows : References.visitSearchRows;
  visit(project, (file, row, fields) => {
    if (
      script !== undefined &&
      script !== file.toLowerCase() &&
      script !== (file + (project.scriptExtension || '.txt')).toLowerCase()
    )
      return;
    if (label !== undefined && label !== fields.label) return;
    if (speaker !== undefined && speaker !== fields.speaker) return;
    if (
      command !== undefined &&
      command !== row.cmd.toLowerCase() &&
      !(project.projectType === 'cpymo' && command === 'say' && row.cmd === '__text_type')
    )
      return;
    if (total++ < offset || items.length >= limit) return;
    items.push({
      file,
      path: scriptPath(project, file),
      line: row.line,
      command: row.cmd,
      ...fields,
      text: row.raw.slice(0, 1024),
    });
  });
  const end = offset + items.length;
  return { total, offset, items, nextOffset: end < total ? end : null };
}

function simulateBranch(project, { steps = 40, choices = [], seed = 0 } = {}) {
  integer('steps', steps, 1, 200);
  integer('seed', seed, 0, 0xffffffff);
  if (
    !Array.isArray(choices) ||
    choices.length > 200 ||
    choices.some((x) => !Number.isSafeInteger(x) || x < 0)
  )
    fail('INVALID_ARGUMENT', 'choices 应为最多 200 个从 0 开始的选项序号。');
  const all = checkProject(project);
  const locations = new Map();
  const pathIssues = all.filter((it) => it.path === 'gameconfig.txt');
  for (const issue of all) {
    if (issue.path !== 'gameconfig.txt') {
      const key = issue.file + '\0' + issue.line;
      if (!locations.has(key)) locations.set(key, []);
      locations.get(key).push(issue);
    }
  }
  const labels = [],
    decisions = [],
    frames = [],
    seen = new Set();
  const rand = () =>
    (randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0) / 0x100000000;
  let randomState = seed,
    state,
    truncatedTrace = false,
    bytes = 0,
    usedChoices = 0;
  function visit(file, line, exitCode) {
    const key = file + '\0' + line;
    if (!seen.has(key)) {
      seen.add(key);
      for (const issue of locations.get(key) || [])
        if (issue.code !== 'MISSING_LABEL') pathIssues.push(issue);
    }
    if (exitCode === 'MISSING_LABEL') {
      const issue = locations.get(key)?.find((it) => it.code === exitCode);
      if (issue) pathIssues.push(issue);
    }
  }
  const vm = Engine.create(project.scripts, project.config, {
    random: rand,
    onVisit(file, row) {
      visit(file, row.line);
    },
    onLabel(file, line, label, via) {
      visit(file, line);
      if (labels.length === 200) {
        truncatedTrace = true;
        return;
      }
      labels.push({
        file,
        path: scriptPath(project, file),
        line,
        label: label.slice(0, 1024),
        via,
      });
    },
  });
  for (let i = 0; i < steps; i++) {
    let choice;
    if (state?.choices.length) {
      if (usedChoices === choices.length) break;
      choice = choices[usedChoices++];
      if (choice >= state.choices.length)
        fail('INVALID_CHOICE', '选项序号越界。', {
          file: state.file,
          line: state.line,
          count: state.choices.length,
        });
      decisions.push({
        file: state.file,
        path: scriptPath(project, state.file),
        line: state.line,
        choice,
        text: state.choices[choice].slice(0, 1024),
        fsel: state.choiceMap[choice],
      });
    }
    state = vm.next(choice);
    const { file, line, speaker, text, bg, chars, choices: options } = state;
    const frame = {
      file,
      path: scriptPath(project, file),
      line,
      speaker,
      text,
      bg,
      chars,
      choices: options,
    };
    bytes += Buffer.byteLength(JSON.stringify(frame));
    if (bytes > MiB) fail('LIMIT_EXCEEDED', '模拟结果超过 1 MiB，请减少 steps。');
    frames.push(frame);
    if (state.ended) break;
  }
  if (state.error) {
    visit(state.file, state.line, state.errorCode);
    if (
      !pathIssues.some(
        (it) =>
          it.code === state.errorCode &&
          it.file === state.file &&
          (it.line === state.line || it.path === 'gameconfig.txt'),
      )
    )
      pathIssues.push({
        code: state.errorCode,
        level: 'error',
        file: state.file,
        path: scriptPath(project, state.file),
        line: state.line,
        message: state.error,
      });
  }
  const status = state.error
    ? 'error'
    : state.ended
      ? 'ended'
      : state.choices.length && usedChoices === choices.length
        ? 'choice'
        : 'limit';
  // Count distinct missing assets, but leave each referencing line in issues.
  const missingAssets = new Set(),
    missingLabels = new Set();
  for (const it of pathIssues) {
    if (it.code === 'MISSING_ASSET') missingAssets.add(References.assetKey(it.folder, it.name));
    if (it.code === 'MISSING_LABEL') missingLabels.add(it.file + '\0' + it.line);
  }
  return {
    status,
    seed,
    frames,
    decisions,
    labels,
    truncatedTrace,
    usedChoices,
    choices: state.choices,
    ...(state.error ? { error: state.error, errorCode: state.errorCode } : {}),
    missingAssets: missingAssets.size,
    missingLabels: missingLabels.size,
    ...diagnostics(pathIssues),
  };
}

module.exports = { diagnostics, checkProject, resolveAsset, simulateBranch, searchScript };
