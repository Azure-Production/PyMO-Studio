'use strict';

// Project-wide undo/redo stack: text ChangeSets, reversible structure edits
// and filesystem tickets, all in the same chronological order.
const studioHistory = (() => {
  const past = [],
    future = [];
  let locked = false;
  function clear() {
    past.length = future.length = 0;
  }
  function remember(action) {
    const retired = future.filter((entry) => entry.kind === 'asset').map((entry) => entry.id);
    future.length = 0;
    past.push({ ...action, time: Date.now() });
    if (past.length > 250) {
      const first = past.shift();
      if (first.kind === 'asset') retired.push(first.id);
    }
    if (retired.length) invoke('forgetAssetHistory', { ids: retired }).catch(problem);
  }
  function text(event) {
    const at = performance.now(),
      last = past.at(-1);
    const kind = event.kind || 'text';
    const input =
      kind === 'text' && /^(input[.]type|delete[.](forward|backward))($|[.])/.test(event.type);
    if (
      !future.length &&
      input &&
      last?.kind === 'text' &&
      last.file === event.file &&
      last.type === event.type &&
      at - last.at < 500 &&
      last.after.eq(event.before)
    ) {
      last.forward = last.forward.compose(event.forward);
      last.backward = event.backward.compose(last.backward);
      last.after = event.after;
      last.at = at;
      last.time = Date.now();
    } else remember({ ...event, kind, at });
  }
  function structure(label, apply, detail) {
    remember({ kind: 'structure', label, detail, apply });
  }
  function asset(result, label = '导入素材', detail) {
    if (result?.undoId) remember({ kind: 'asset', id: result.undoId, label, detail });
  }
  function entries() {
    const summary =
      (applied) =>
      ({ kind, label, detail, file, time }) => ({
        applied,
        kind,
        label: label || '编辑脚本',
        detail: detail || (file ? scriptName(file) : ''),
        time,
      });
    return [...future.map(summary(false)), ...past.slice().reverse().map(summary(true))];
  }
  async function step(redo) {
    requireWritable();
    if (locked || busy || saving) return;
    const from = redo ? future : past,
      to = redo ? past : future;
    const action = from.at(-1);
    if (!action) return toast(redo ? '没有可重做的操作' : '没有可撤销的操作');
    locked = true;
    try {
      const label = (redo ? '重做' : '撤销') + (action.label || '编辑');
      if (action.kind === 'asset') {
        const result = await progress(label, () => invoke('assetHistory', { id: action.id, redo }));
        if (!result) return;
        syncAssets(result);
      } else if (action.apply) {
        action.apply(redo);
      } else {
        if (file !== action.file) jump(action.file, undefined, false);
        editor.replay(action, redo);
        renderPosition();
        if (!board) editor.view.focus();
      }
      from.pop();
      to.push(action);
      if (action.label) {
        record(label);
        toast(label);
      }
      return true;
    } finally {
      locked = false;
    }
  }
  const canStep = (redo) =>
    !locked && !busy && !saving && !project?.readOnly && (redo ? future : past).length > 0;
  return { clear, structure, text, asset, step, canStep, entries };
})();

function operationHistory() {
  const m = panel('操作历史', 'History', 605);
  m.d.classList.add('operationHistory');
  const names = { structure: '结构操作', text: '文本编辑', asset: '素材操作' };
  const kind = field(m.body, '操作类型', 'all', 'select', false, [
    ['all', '所有操作'],
    ...Object.entries(names),
  ]);
  const list = el('ul', 'historyList');
  list.setAttribute('aria-label', '操作记录');
  const count = el('p', 'hint');
  count.setAttribute('aria-live', 'polite');
  m.body.append(count, list);
  const move = async (redo) => {
    m.err.hidden = true;
    undo.disabled = redoButton.disabled = true;
    try {
      await studioHistory.step(redo);
    } finally {
      draw();
    }
  };
  const undo = m.add('撤销一步', () => move(false), false, 'Undo2');
  const redoButton = m.add('重做一步', () => move(true), false, 'Redo2');
  m.add('关闭', m.close, true);
  m.d.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (!shortcutMod(e) || e.altKey || e.isComposing || !['z', 'y'].includes(key)) return;
    e.preventDefault();
    if (!e.repeat) (key === 'y' || e.shiftKey ? redoButton : undo).click();
  });
  function draw() {
    const entries = studioHistory.entries();
    const rows = entries.filter((item) => kind.value === 'all' || kind.value === item.kind);
    count.textContent =
      '显示 ' + rows.length + ' / ' + entries.length + ' 步 · 撤销和重做仍按全局顺序执行。';
    list.replaceChildren(
      ...rows.map((item) => {
        const row = el('li', 'historyEntry');
        row.dataset.kind = item.kind;
        row.dataset.applied = String(item.applied);
        return put(
          row,
          put(div('historySummary'), el('b', '', item.label), span('', item.detail)),
          span('historyStatus', (item.applied ? '已应用' : '已撤销') + ' · ' + names[item.kind]),
          el('time', '', new Date(item.time).toLocaleTimeString('zh-CN', { hour12: false })),
        );
      }),
    );
    if (!rows.length) list.append(el('li', 'hint historyEmpty', '没有此类型的操作记录。'));
    undo.disabled = !studioHistory.canStep(false);
    redoButton.disabled = !studioHistory.canStep(true);
  }
  kind.onchange = draw;
  draw();
  m.show();
}

function refreshConfig(options) {
  $('canvas').style.aspectRatio = project.config.imagesize.replace(',', '/');
  preview?.destroy();
  resetPreview(project);
  vm = null;
  tree();
  caption();
  check();
  renderPosition(options);
}

function commitStructure(label, before, after, restore, detail) {
  restore(after);
  studioHistory.structure(label, (redo) => restore(redo ? after : before), detail);
}

function applyConfig(patch, label = '工程设置', detail) {
  const before = { ...project.config };
  const after = { ...before, ...patch };
  if (Object.keys(patch).every((key) => before[key] === after[key])) return;
  commitStructure(
    label,
    before,
    after,
    (state) => {
      project.config = { ...state };
      refreshConfig();
    },
    detail,
  );
}

// A structural edit records only affected chapters. Reopening them invalidates
// old editor buffers, but earlier text changes stay in the project timeline.
function scriptState(names) {
  return {
    chapters: names.map((key) => [
      key,
      Object.hasOwn(project.scripts, key) ? project.scripts[key] : null,
    ]),
    start: project.config.startscript,
    active: file,
    row: rowNo(),
    tabs: [...tabs],
  };
}

function restoreScripts(state) {
  for (const [key, value] of state.chapters) {
    if (value === null) delete project.scripts[key];
    else project.scripts[key] = value;
  }
  project.config.startscript = state.start;
  tabs = state.tabs.filter((key) => Object.hasOwn(project.scripts, key));
  file = vm = null;
  editor.reset();
  jump(Object.hasOwn(project.scripts, state.active) ? state.active : entry(), state.row);
  check();
}

function changeScripts(label, state, detail) {
  const before = scriptState(state.chapters.map(([key]) => key));
  commitStructure(label, before, { ...before, ...state }, restoreScripts, detail);
}

// libpymo uses a scene named after the source file as its entry point.
function renameSourceScene(old, name) {
  return project.scripts[old].replace(
    /^([ \t]*-[ \t]+scene[ \t]+)"([^"\n]+)"/gm,
    (whole, prefix, scene) => (scene === old ? prefix + JSON.stringify(name) : whole),
  );
}
function renameScriptChanges(old, name) {
  if (isYukimi())
    return [
      [old, null],
      [name, renameSourceScene(old, name)],
    ];
  const byFile = new Map();
  const target = old.toLowerCase();
  Pymo.visitScriptRows(project.scripts, project.config, (key, row, list) => {
    row = row.action || row;
    if (
      list ||
      !['call', 'change', 'album'].includes(row.cmd) ||
      row.args[0]?.toLowerCase() !== target
    )
      return;
    if (!byFile.has(key)) byFile.set(key, project.scripts[key].split('\n'));
    const lines = byFile.get(key);
    const i = row.line - 1;
    lines[i] = lines[i].replace(
      /^(\s*#(?:if\s+[^,]+,\s*)?(?:change|call|album)\s+)([^,]*?)(\s*(?:,.*)?)$/,
      (_, prefix, target, suffix) => prefix + name + suffix,
    );
  });
  const chapters = [
    [old, null],
    [name, byFile.has(old) ? byFile.get(old).join('\n') : project.scripts[old]],
  ];
  for (const [key, lines] of byFile) if (key !== old) chapters.push([key, lines.join('\n')]);
  return chapters;
}

function renameScript() {
  requireWritable();
  const old = file;
  if (/^(?:album_list|music_list|title_list)$/i.test(old)) throw Error('系统列表脚本不能改名。');
  const m = panel('重命名脚本', 'Pencil', 455);
  const input = field(m.body, '新名称（不含 ' + scriptExtension() + '）', old);
  m.body.append(
    div(
      'hint',
      isYukimi()
        ? '将同步更新游戏入口和同名场景声明。请手动更新其他源文件中的引用。按 Ctrl+S 写入磁盘。'
        : '同时更新入口和 #call、#change、#album 引用。按 Ctrl+S 写入磁盘，原文件会保留在工程历史中。',
    ),
  );
  m.cancel();
  const confirm = m.add(
    '重命名',
    async () => {
      const name = trimScriptExtension(input.value);
      await invoke('validateName', { name });
      if (
        /^(?:album_list|music_list|title_list)$/i.test(name) ||
        Object.keys(project.scripts).some((k) => k.toLowerCase() === name.toLowerCase())
      )
        throw Error('请使用不同且未占用的脚本名。');
      m.close();
      const start = project.config.startscript;
      changeScripts(
        '重命名脚本',
        {
          chapters: renameScriptChanges(old, name),
          active: name,
          start: start.trim().toLowerCase() === old.toLowerCase() ? name : start,
          tabs: tabs.map((k) => (k === old ? name : k)),
        },
        scriptName(old) + ' → ' + scriptName(name),
      );
    },
    true,
  );
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) confirm.click();
  };
  m.show();
  input.select();
}

async function editAsset(asset, name) {
  requireWritable();
  const label = name === null ? '删除素材' : '重命名素材';
  const result = await progress(label, () =>
    invoke('assetEdit', { url: asset.url, name, doc: doc() }),
  );
  if (!result) return;
  studioHistory.asset(result, label, name === null ? asset.file : asset.file + ' → ' + name);
  syncAssets(result);
  record(label + '：' + asset.file);
  toast(label + '完成 · Ctrl+Z 可撤销');
}
function deleteAsset(asset) {
  return editAsset(asset, null);
}
function renameAsset(asset, name) {
  return editAsset(asset, name);
}

defActions.renameScript = ['重命名脚本', 'Pencil', 'F2'];
ribbons['剧本'][0].splice(2, 0, 'renameScript');
defActions.operationHistory = ['操作历史', 'History'];
ribbons['开始'][1].push('operationHistory');
