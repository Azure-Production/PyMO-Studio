'use strict';
function tree() {
  const host = $('tree'),
    y = host.scrollTop,
    find = $('resourceFilter').value.trim().toLowerCase();
  host.replaceChildren();
  ObjectMenus.bind(host, ObjectMenus.root);
  const root = btn('', null, () => act('gameInfo'), 'treeItem root', '游戏信息 · ' + project.root);
  root.append(
    gameBadge(project.cover, project.config.gametitle, project.config.gameauthor),
    ico('Pencil', 'chev'),
  );
  host.append(root);
  function group(id, name, symbol, color, items, render) {
    const all = items.filter(
      (item) =>
        !find ||
        (id === 'script' ? scriptName(item) : item.file).toLowerCase().includes(find) ||
        name.includes(find),
    );
    if (find && !all.length) return;
    const show = expanded.has(id) || !!find;
    const b = swatch(
      btn(
        '',
        null,
        () => {
          if (expanded.has(id)) expanded.delete(id);
          else expanded.add(id);
          tree();
        },
        'treeItem folder',
        name,
      ),
      color,
    );
    b.append(
      ico(show ? 'ChevronDown' : 'ChevronRight', 'chev'),
      ico(symbol),
      span('ellipsis', name),
      el('b', '', all.length),
    );
    if (project.packed.includes(id)) b.append(el('small', 'badge', 'PAK'));
    ObjectMenus.bind(b, () => ObjectMenus.group(id, b));
    host.append(b);
    if (show) {
      for (let i = 0; i < Math.min(treeCap, all.length); i++) host.append(render(all[i], all, i));
      if (!all.length)
        host.append(
          btn(
            '添加' + name,
            'Plus',
            () => (id === 'script' ? newScript() : importDialog(id)),
            'treeItem entry dim',
          ),
        );
      if (all.length > treeCap)
        host.append(
          btn(
            '显示更多…',
            null,
            () => {
              treeCap += 200;
              tree();
            },
            'treeItem entry dim',
          ),
        );
    }
  }
  function withPreview(button, name, open, script) {
    const row = put(div('treeDoc'), button, ib('Eye', '预览 ' + name, open));
    ObjectMenus.bind(row, () =>
      script
        ? ObjectMenus.script(script, open)
        : [
            ObjectMenus.action('config', project.readOnly),
            ObjectMenus.item('只读预览', open),
            ObjectMenus.copyItem('复制文件名', name),
            ObjectMenus.action('folder'),
          ],
    );
    return row;
  }
  const start = entry();
  group(
    'script',
    isYukimi() ? 'YukimiScript 源文件' : '剧本',
    'FolderOpen',
    '#c38825',
    Object.keys(project.scripts).sort((a, b) =>
      a === start ? -1 : b === start ? 1 : a.localeCompare(b),
    ),
    (k, all, i) => {
      const t = btn(
        '',
        null,
        () => jump(k),
        'treeItem entry' + (k === file ? ' active' : ''),
        scriptName(k),
      );
      t.append(ico('FileText'), span('ellipsis', scriptName(k)));
      if (k === start) t.append(el('small', 'badge', '入口'));
      return withPreview(
        t,
        scriptName(k),
        () =>
          AssetPreview.open(
            all.map((key) => ({
              folder: 'script',
              name: key,
              file: scriptName(key),
              text: project.scripts[key],
            })),
            i,
            { label: '打开剧本', use: (a) => jump(a.name) },
          ),
        k,
      );
    },
  );
  for (const [f, [name, symbol, color]] of Object.entries(assetGroups))
    group(f, name, symbol, color, filtered(f), (a, all, i) => {
      const t = swatch(
        btn(
          '',
          null,
          () => showAsset(a, null, all, i),
          'treeItem entry treeAsset',
          '预览 ' +
            a.file +
            ' · ' +
            human(a.size) +
            (isYukimi() ? '' : ' · 右键查看交叉引用及管理素材'),
        ),
        color,
      );
      ObjectMenus.bind(t, () => ObjectMenus.asset(a, () => showAsset(a, null, all, i)));
      t.append(
        AssetPreview.thumbnail(a),
        span('ellipsis', a.file),
        ico(AssetPreview.kind(a) === 'image' ? 'Eye' : 'CirclePlay', 'peek'),
      );
      return t;
    });
  if (!find || 'gameconfig.txt'.includes(find) || '工程设置'.includes(find)) {
    const cfg = btn(
      'gameconfig.txt',
      'Settings2',
      () => settings(),
      'treeItem',
      '工程设置 · gameconfig.txt',
    );
    cfg.style.paddingLeft = '17px';
    host.append(
      withPreview(cfg, 'gameconfig.txt', () =>
        AssetPreview.open(
          [
            {
              folder: 'config',
              file: 'gameconfig.txt',
              text: Object.entries(project.config)
                .filter(([k]) => k !== 'gameauthor')
                .map(
                  ([k, v]) =>
                    k +
                    ',' +
                    v +
                    (k === 'gametitle' && project.config.gameauthor
                      ? '\\n' + project.config.gameauthor
                      : ''),
                )
                .join('\n'),
            },
          ],
          0,
          { label: '工程设置', use: () => settings() },
        ),
      ),
    );
  }
  host.scrollTop = y;
}
function tabBar() {
  const host = $('files');
  host.replaceChildren();
  for (const k of tabs) {
    const t = div('fileTab' + (k === file ? ' active' : ''));
    t.dataset.file = k;
    t.title = scriptName(k);
    t.tabIndex = 0;
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', k === file);
    t.onclick = () => jump(k);
    ObjectMenus.bind(t, () => ObjectMenus.script(k));
    t.onkeydown = (e) => {
      if (e.key === 'Enter') jump(k);
    };
    t.append(ico('FileText'), span('ellipsis', scriptName(k)), span('dot', ''));
    const close = ib('X', '关闭标签页', (e) => {
      e.stopPropagation();
      closeTab(k);
    });
    if (tabs.length > 1) t.append(close);
    host.append(t);
  }
  host.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  caption();
}
function closeTab(k) {
  if (tabs.length < 2) return;
  const i = tabs.indexOf(k);
  tabs = tabs.filter((x) => x !== k);
  if (k === file) jump(tabs[Math.min(i, tabs.length - 1)]);
  else tabBar();
  if (changed(k)) toast('已保留未保存的脚本，保存全部时写入工程。');
}
function jump(k, n, focus = true) {
  if (!Object.hasOwn(project.scripts, k)) {
    toast('未找到脚本：' + k, true);
    return;
  }
  const switched = file !== k;
  file = k;
  if (!tabs.includes(k)) tabs.push(k);
  opening = true;
  try {
    editor.open(k, project.scripts[k], n);
  } finally {
    opening = false;
  }
  if (switched) {
    tree();
    tabBar();
    markIssues();
    if (isYukimi()) showCompiledText();
    if (board) story();
  }
  renderPosition();
  DebugUI.markEditor();
  if (focus && !board) editor.view.focus();
  if (board) focusShot(true);
}
function setMode(s) {
  if (s && isYukimi()) return;
  board = s;
  $('source').hidden = s;
  $('story').hidden = !s;
  [...$('modes').children].forEach((x, i) => x.classList.toggle('active', i === Number(s)));
  if (s) {
    story();
    focusShot(true);
  } else {
    editor.refresh();
    editor.jump(rowNo());
    editor.view.focus();
  }
}
function story() {
  const host = $('story');
  const seq = lines(),
    frag = document.createDocumentFragment();
  let range = 500;
  const draw = () => {
    let first = frag.childNodes.length;
    for (let i = first; i < Math.min(range, seq.length); i++) {
      const raw = seq[i],
        row = i + 1,
        { key, args } = parseLine(raw),
        d = Pymo.commands[key],
        c = div('shot');
      c.dataset.line = row;
      c.tabIndex = 0;
      ObjectMenus.bind(c, () => ObjectMenus.shot(row, raw, seq.length));
      c.onclick = () => jump(file, row, false);
      c.ondblclick = () => {
        jump(file, row, false);
        setMode(false);
      };
      c.onkeydown = (e) => {
        if (e.key === 'Enter') jump(file, row, false);
      };
      const a = el('main');
      a.append(
        el(
          'b',
          '',
          key === 'say'
            ? args.length > 1
              ? args[0]
              : '旁白'
            : d?.title || (raw.trim() ? '选项或注释' : '空行'),
        ),
        el('p', '', key === 'say' ? args.at(-1) : d ? args.join('，') : raw || '＋'),
      );
      c.append(
        span('num', row),
        ico(IconMap[key] || 'AlignLeft'),
        a,
        ib('Pencil', '在脚本中编辑', (e) => {
          e.stopPropagation();
          jump(file, row, false);
          setMode(false);
        }),
      );
      frag.append(c);
    }
    host.replaceChildren(frag);
    if (range < seq.length)
      host.append(
        btn(
          '继续加载',
          'ChevronDown',
          () => {
            range += 500;
            draw();
            focusShot(false);
          },
          'borderBtn',
        ),
      );
  };
  range = Math.max(range, rowNo() + 50);
  draw();
  focusShot(false);
}
function focusShot(scroll) {
  const h = $('story');
  h.querySelector('.active')?.classList.remove('active');
  let t = h.querySelector('[data-line="' + rowNo() + '"]');
  if (!t && scroll) {
    story();
    t = h.querySelector('[data-line="' + rowNo() + '"]');
  }
  t?.classList.add('active');
  if (scroll) t?.scrollIntoView({ block: 'nearest' });
}
async function setProject(pr) {
  if (!pr) return;
  DebugUI.reset();
  AssetPreview.close();
  clearTimeout(checkTimer);
  clearTimeout(redrawTimer);
  preview?.destroy();
  project = pr;
  file = null;
  saved = null;
  saved = doc();
  hadSnapshot = false;
  if (pr.recovery) await chooseSnapshot(pr);
  editor.setReadOnly(!!pr.readOnly);
  studioHistory.clear();
  editor.reset();
  logs = [];
  issues = [];
  board = false;
  compiledScripts = null;
  sourceChecked = false;
  tabs = [pr.recoveredFile || entry()];
  expanded = new Set(['script', 'bg', 'chara']);
  treeCap = 150;
  inspect = 0;
  deck = isYukimi() ? 'issues' : 'outline';
  $('resourceFilter').value = '';
  const [w, h] = pr.config.imagesize.split(',').map(Number);
  $('canvas').style.aspectRatio = w + '/' + h;
  updateFormatChrome();
  resetPreview(pr);
  vm = null;
  frame = null;
  jump(tabs[0], firstLine(tabs[0]), false);
  setMode(false);
  check();
  record('已载入 ' + $('projectFormat').textContent + '：' + project.root);
  for (const msg of pr.warnings || []) record(msg);
  if (pr.warnings?.length) {
    deck = 'log';
    dock();
    toast(pr.warnings[0], true);
  }
  caption();
  $('boot').hidden = true;
  $('boot').classList.remove('failed');
  $('boot')
    .querySelectorAll(':scope > button')
    .forEach((button) => button.remove());
  requestAnimationFrame(() => editor.refresh());
}
function resetPreview(pr) {
  preview = SceneLayout.mount(pr);
  if (isYukimi()) YukimiPreview.attach(preview, pr);
  else $('sourcePreview').replaceChildren();
}
let compiledScripts;
function showCompiledText() {
  const host = $('sourcePreview').querySelector('.source-output');
  const text = compiledScripts?.[file];
  if (!host) return;
  host.replaceChildren();
  if (text) host.append(el('b', '', file + '.txt · 只读'), el('pre', '', text));
}
function onEdit(value) {
  if (opening || !file) return;
  if (value !== null) {
    project.scripts[file] = value;
    DebugUI.invalidate();
    vm = null;
    caption();
    clearTimeout(checkTimer);
    if (isYukimi()) {
      // Dispatch diagnostics after CodeMirror has completed its update.
      if (sourceChecked) checkTimer = setTimeout(check, 0);
    } else checkTimer = setTimeout(check, 260);
    if (board) story();
  }
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(renderPosition, value === null ? 16 : 75);
}
function renderPosition({ keepInspector = false } = {}) {
  if (!file) return;
  const l = editor.line();
  shownRow = l.number;
  const count = editor.view.state.doc.length;
  $('position').textContent = '行 ' + l.number + '，列 ' + editor.column();
  $('wordCount').textContent = count.toLocaleString() + ' 字符';
  if (isYukimi()) {
    put(
      $('crumb'),
      ico('FolderOpen'),
      span('ellipsis', project.scriptFolder || 'src'),
      ico('ChevronRight'),
      span('ellipsis', scriptName(file)),
    );
    preview.position(l.number);
    return;
  }
  const labels = lines()
    .slice(0, l.number)
    .filter((x) => /^\s*#label +/.test(x));
  const label = labels.at(-1)?.trim().slice(7) || '开场';
  put(
    $('crumb'),
    ico('FolderOpen'),
    span('ellipsis', 'script'),
    ico('ChevronRight'),
    span('ellipsis', scriptName(file)),
    ico('ChevronRight'),
    btn(label, null, () => act('map'), '', '在剧情地图中查看 ' + label),
  );
  vm ??= Pymo.create(project.scripts, project.config);
  frame = vm.seek(file, l.number);
  preview.paint(frame);
  if (!keepInspector) renderInspector();
  const last = editor.view.state.doc.lines;
  const prev = ib('ChevronLeft', '上一行', () => jump(file, Math.max(1, rowNo() - 1))),
    next = ib('ChevronRight', '下一行', () => jump(file, Math.min(last, rowNo() + 1)));
  prev.disabled = l.number <= 1;
  next.disabled = l.number >= last;
  put(
    $('transport'),
    prev,
    span('small', '第 ' + l.number + ' / ' + last + ' 行'),
    next,
    div('spacer'),
    btn('从此行试玩', 'Play', () => act('here'), 'run'),
    ib('RotateCcw', '从头试玩', () => act('run')),
  );
  if (board) focusShot(false);
}
function replace(from, to, text, history) {
  requireWritable();
  editor.replaceRows(from, to, text, false, history);
  renderPosition();
  if (board) story();
}
function insert(text, history) {
  requireWritable();
  editor.insert(text, history);
  renderPosition();
  if (board) {
    story();
    focusShot(true);
  }
  inspect = 0;
  renderInspector();
}
function moveActor(id, x) {
  requireWritable();
  const rows = lines(),
    current = rowNo(),
    history = { kind: 'structure', label: '移动立绘 ' + id };
  for (let i = current - 1; i >= 0; i--) {
    const { key, args } = parseLine(rows[i]);
    if (key === 'bg') break;
    let at = -1;
    if (key === 'chara' || key === 'chara_y') {
      for (let j = key === 'chara' ? 0 : 1; j < args.length - 1; j += key === 'chara' ? 4 : 5)
        if (args[j] === String(id)) at = j + 2;
    }
    if (key === 'chara_pos' && args[0] === String(id)) at = 1;
    if (key === 'chara_scroll' && args[1] === String(id)) at = args.length === 5 ? 2 : 5;
    if (at >= 0) {
      args[at] = String(x);
      editor.replaceRows(i + 1, i + 1, '#' + key + ' ' + args.join(','), true, history);
      renderPosition();
      toast('立绘 ' + id + ' 已移至 ' + x + '% · 第 ' + (i + 1) + ' 行');
      return;
    }
  }
  insert('#chara_pos ' + id + ',' + x, history);
}
function renderInspector() {
  if (!frame || isYukimi()) return;
  const host = $('inspector');
  host.replaceChildren();
  [...$('inspectTabs').children].forEach((b, i) => b.classList.toggle('active', i === inspect));
  $('where').textContent = 'L' + rowNo();
  window.Inspector.draw({
    host,
    project,
    file,
    line: rowNo(),
    snapshot: frame,
    tab: inspect,
    replace,
    jump,
    insert,
    browse: library,
  });
}
function markIssues() {
  if (!file) return;
  editor.diagnostics(issues.filter((d) => d.file === file && d.line > 0));
}
let sourceChecked = false;
function issueLocation(it) {
  const where = Object.hasOwn(project.scripts, it.file) ? scriptName(it.file) : it.file;
  return (where || '工程') + (it.line > 0 ? ':' + it.line : '');
}
function check() {
  clearTimeout(checkTimer);
  if (isYukimi()) {
    sourceChecked = false;
    compiledScripts = null;
    showCompiledText();
    issues = [];
    return renderDiagnostics();
  }
  issues = Pymo.check(project.scripts, project.config, project.assets);
  return renderDiagnostics();
}
function setSourceDiagnostics(next, scripts) {
  sourceChecked = true;
  compiledScripts = scripts;
  showCompiledText();
  issues = next;
  return renderDiagnostics();
}
function renderDiagnostics() {
  const errors = issues.filter((x) => x.level === 'error').length;
  if (isYukimi() && !sourceChecked) {
    put(
      $('health'),
      btn('全工程待检查', 'FileCode2', () => act('check'), '', '编译检查  F7'),
    );
  } else
    put(
      $('health'),
      btn(errors + ' 错误', 'CircleX', () => selectDock('issues')),
      btn(issues.length - errors + ' 警告', 'TriangleAlert', () => selectDock('issues')),
    );
  markIssues();
  dock();
  return errors;
}
function selectDock(k) {
  deck = k === 'outline' && isYukimi() ? 'issues' : k;
  fold = false;
  dock();
}
function dock() {
  const headings = [
    ...(isYukimi() ? [] : [['outline', '剧情大纲', 'ListTree']]),
    ['issues', '问题  ' + issues.length, 'CircleAlert'],
    ['log', '输出', 'Terminal'],
    ['debug', 'Debug 平台', 'Bug'],
  ];
  $('console').classList.toggle('fold', fold);
  put(
    $('dockTabs'),
    ...headings.map(([k, name, icon]) =>
      btn(name, icon, () => selectDock(k), k === deck ? 'active' : ''),
    ),
  );
  put(
    $('dockKeys'),
    ib(fold ? 'ChevronUp' : 'ChevronDown', fold ? '展开面板' : '折叠面板', () => {
      fold = !fold;
      dock();
    }),
  );
  const h = $('dockBody');
  h.replaceChildren();
  $('console').classList.toggle('debug-dock', deck === 'debug' && !fold);
  if (fold) return;
  if (deck === 'debug') return DebugUI.render(h);
  if (deck === 'log') {
    for (const msg of logs) {
      const row = div('log', msg);
      ObjectMenus.bind(row, () => ObjectMenus.log(msg));
      h.append(row);
    }
    if (!logs.length) h.append(div('empty', '暂无输出'));
    return;
  }
  if (deck === 'issues') {
    const canJump = (it) => Object.hasOwn(project.scripts, it.file) && it.line > 0;
    const ordered = [
      ...issues.filter((it) => it.level === 'error'),
      ...issues.filter((it) => it.level !== 'error'),
    ];
    for (const it of ordered.slice(0, 300)) {
      const b = btn(
        '',
        null,
        () => {
          if (canJump(it)) jump(it.file, it.line);
          else if (!isYukimi()) settings();
        },
        'issue',
      );
      b.append(
        ico(
          it.level === 'error' ? 'CircleX' : 'TriangleAlert',
          it.level === 'error' ? 'bad' : 'warn',
        ),
        el('small', '', issueLocation(it)),
        span('', it.message),
      );
      ObjectMenus.bind(b, () => ObjectMenus.issue(it));
      h.append(b);
    }
    if (!issues.length)
      h.append(
        isYukimi() && !sourceChecked
          ? div('empty', '实时预览仅编译当前文件。按 F7 检查整个工程。')
          : put(
              div('clearRow'),
              ico('CircleCheck'),
              isYukimi() ? 'YukimiScript 编译检查通过。' : '检查通过，未发现脚本或素材引用问题。',
            ),
      );
    if (issues.length > 300) h.append(span('dim', '仅显示前 300 条。'));
    return;
  }
  if (isYukimi()) return;
  const list = [];
  for (const [k, text] of Object.entries(project.scripts)) {
    const rows = text.split('\n');
    for (let i = 0; i < rows.length; i++) {
      const { key, raw } = parseLine(rows[i]);
      if (['title', 'sel', 'label', 'change', 'call'].includes(key))
        list.push([
          k,
          i + 1,
          key,
          key === 'sel'
            ? rows.slice(i + 1, i + 1 + Math.min(4, parseInt(raw) || 0)).join('  /  ')
            : raw,
        ]);
    }
  }
  for (const [k, n, key, text] of list.slice(0, 350)) {
    const b = btn('', null, () => jump(k, n), 'issue');
    b.append(
      ico(IconMap[key] || 'CornerUpRight'),
      el('small', '', k + ':' + n),
      span('dim', { sel: '选项', title: '章节', label: '标签', change: '跳至', call: '调用' }[key]),
      span('ellipsis', text),
    );
    ObjectMenus.bind(b, () => [
      ...ObjectMenus.location(k, n, project.scripts[k].split('\n')[n - 1]),
      ObjectMenus.copyItem('复制大纲文本', text),
      ObjectMenus.action('map'),
    ]);
    h.append(b);
  }
  if (!list.length) h.append(div('empty', '插入章节标题、选项或标签后，可在这里快速定位。'));
}
