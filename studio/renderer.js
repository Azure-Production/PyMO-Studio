'use strict';
let project,
  editor,
  preview,
  playing,
  vm,
  frame,
  file,
  saved,
  issues = [],
  logs = [],
  tabs = [],
  expanded,
  inspect = 0,
  deck = 'outline',
  board = false,
  fold = false,
  wrapped = true,
  scale = 100,
  checkTimer,
  redrawTimer,
  saving,
  closing = false,
  editing = false,
  opening = false,
  busy = false,
  shownRow,
  treeCap = 150;
const doc = () => ({
  scripts: { ...project.scripts },
  config: { ...project.config },
  cover: project.cover,
  font: project.font,
  removed: Object.keys(saved?.scripts || {}).filter((k) => !Object.hasOwn(project.scripts, k)),
});
const changed = (key) => project.scripts[key] !== saved.scripts[key];
const dirty = () =>
  project.cover !== saved.cover ||
  project.font !== saved.font ||
  Object.keys(saved.scripts).length !== Object.keys(project.scripts).length ||
  Object.keys(project.scripts).some(changed) ||
  JSON.stringify(project.config) !== JSON.stringify(saved.config);
const rowNo = () => editor.line().number;
const lines = () => project.scripts[file].split('\n');
const isYukimi = () => project?.projectType === 'cpymo';
const scriptExtension = () => (isYukimi() ? '.ykm' : '.txt');
const scriptName = (name) => name + scriptExtension();
const trimScriptExtension = (name) => {
  const clean = name.trim();
  return clean.toLowerCase().endsWith(scriptExtension()) ? clean.slice(0, -4) : clean;
};
const classicActions = new Set([
  'say',
  'narrate',
  'sel',
  'label',
  'goto',
  'set',
  'condition',
  'change',
  'wait',
  'fx',
  'map',
  'toCpymo',
  'story',
  'here',
  'references',
  'ons',
  'kag',
  'renpy',
  'csv',
  'tour',
]);
const sourceActions = new Set(['cpymo', 'cpymoPlay', 'yukimi', 'cpymoRepo']);
const windowsActions = new Set(['win', 'cpymo', 'cpymoPlay', 'agent']);
const hasAction = (id) => (!macStudio || !windowsActions.has(id)) && !(isYukimi() ? classicActions : sourceActions).has(id);
const filtered = (f) => project.assets.filter((a) => a.folder === f);
const entry = () =>
  Object.keys(project.scripts).find(
    (f) => f.toLowerCase() === project.config.startscript.toLowerCase(),
  ) || Object.keys(project.scripts)[0];
const firstLine = (k, source = project.scripts[k]) =>
  isYukimi()
    ? YukimiPreview.firstLine(source)
    : Math.max(
        1,
        source
          .split('\n')
          .findIndex((s) => /^\s*#(?:say|sel|waitkey|select_(?:imgs?|text|var))(?:\s|$)/.test(s)) +
          1,
      );
function record(msg) {
  logs.unshift(new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '  ' + msg);
  logs.length = Math.min(200, logs.length);
  if (deck === 'log') dock();
}
function caption() {
  checkpoint();
  const d = dirty(),
    title =
      (project.readOnly ? '[只读] ' : '') + PreviewWindow.cleanTitle(project.config.gametitle);
  $('caption').textContent = title + (d ? '  •  未保存' : '') + '   —   ' + scriptName(file);
  $('caption').title = project.root;
  document.title = (d ? '* ' : '') + title + ' - PyMO Studio';
  $('saveState').textContent = project.agentShared
    ? '已交给 Agent · 只读'
    : project.readOnly
      ? '只读'
      : d
        ? '有未保存的更改'
        : '已保存';
  $('agentReload').hidden = !project.agentShared;
  $('saveState').title = project.root;
  $('ratio').textContent = project.config.imagesize.replace(',', ' × ');
  for (const b of $('files').children)
    b.querySelector('.dot').textContent = changed(b.dataset.file) ? '●' : '';
}
async function save() {
  requireWritable();
  if (saving) return saving;
  const actual = doc();
  saving = (async () => {
    const n = await invoke('save', actual);
    saved = actual;
    project.needsUpgrade = false;
    caption();
    record('保存完成 · ' + n + ' 个文件已写入');
    toast(n ? '已保存 ' + n + ' 个文件' : '当前工程已是最新版本');
    return true;
  })();
  try {
    return await saving;
  } finally {
    saving = null;
  }
}
async function guard() {
  if (saving) await saving;
  if (project.readOnly || !dirty()) return true;
  const res = await ask('保存工程更改？', '「' + project.config.gametitle + '」有未保存的内容。', [
    ['cancel', '取消'],
    ['discard', '不保存'],
    ['save', '保存全部'],
  ]);
  if (res === 'save') {
    await save();
    return !dirty();
  }
  return res === 'discard';
}
async function closeStudio() {
  if (closing || busy) return;
  if (!project) return invoke('quit');
  if (playing) {
    stopPlaying();
    return;
  }
  const modal = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (modal) {
    modal.requestClose();
    return;
  }
  closing = true;
  try {
    if (await guard()) await invoke('quit');
  } finally {
    closing = false;
  }
}
async function progress(title, fn) {
  if (busy) return;
  busy = true;
  const m = panel(title, 'Loader', 385);
  m.h.lastElementChild.hidden = true;
  m.d.oncancel = (e) => e.preventDefault();
  m.body.append(put(div('loading'), span('spin'), '正在处理，请稍候…'));
  m.show();
  try {
    return await fn();
  } finally {
    busy = false;
    m.close();
  }
}
async function compileEditorSource() {
  clearTimeout(checkTimer);
  const result = await progress('正在编译 YukimiScript', () =>
    invoke('compileSource', { root: project.root, doc: doc() }),
  );
  if (!result) return;
  setSourceDiagnostics(result.issues || [], result.scripts);
  if (!result.scripts) {
    selectDock('issues');
    record('YukimiScript 编译失败 · ' + issues.length + ' 条问题');
    toast('编译失败，请查看问题列表。', true);
    return;
  }
  record('YukimiScript 编译通过');
  return result.scripts;
}
async function play(here) {
  if (playing) return;
  const scripts = isYukimi() ? await compileEditorSource() : project.scripts;
  if (!scripts) return;
  const host = $('player');
  $('shell').inert = true;
  host.hidden = false;
  playing = Stage.mount(host, { ...project, scripts }, { onClose: stopPlaying });
  playing.start(here ? file : undefined, here ? rowNo() : undefined);
}
function stopPlaying() {
  playing?.destroy();
  playing = null;
  $('player').hidden = true;
  $('shell').inert = false;
  invoke('full', { enabled: false }).catch(problem);
  if (!board) editor.view.focus();
}
function help() {
  const m = panel('快速入门', 'BookOpenText', 650);
  if (isYukimi()) {
    for (const [title, text] of [
      [
        '第一句对白',
        '在与脚本同名的场景里另起一行写旁白。按 F1 查语法并插入示例，输入 @ 或按 Ctrl+空格补全指令。',
      ],
      [
        '预览与调试',
        '将光标移到要查看的行，右侧会显示当前场景。按 F7 编译检查整个工程，按 F5 从入口试玩。Ctrl+S 保存源文件。',
      ],
      [
        '转换与发布',
        macStudio ? '在「转译」编译为 PyMO 副本，也可以导出工程 ZIP、PAK 或安卓工程。外部 CPyMO 播放器和平台转换工具未包含在 macOS 版中。' :
          '在「转译」编译为 PyMO 副本，或用「平台转换」处理资源。在「发布」可选本机 cpymo.exe 试玩，或导出 Windows 游戏。',
      ],
      ['帮助与协作', macStudio ? '在「帮助」中查看 CPyMO 上游源码和使用手册。AI Agent 命令行工具目前仅支持 Windows。' :
        '在「帮助」中查看 CPyMO 上游源码、使用手册和 AI Agent 接入方式。'],
    ])
      m.body.append(el('b', '', title), el('p', 'hint', shortcutText(text)));
    m.add('CPyMO 语法', () => {
      m.close();
      yukimiPalette();
    });
    m.add('使用手册', () => invoke('manual'), true, 'BookOpenText');
    return m.show();
  }
  for (const [title, text] of [
    [
      '快速开始',
      '在「文件 → 新建工程」选择「入门教程 · 对话与分支」。打开 start.txt，找到第一条 #say，改写逗号后的对白。按 Ctrl+S 保存、F7 检查、F5 试玩。按 Shift+F1 查看完整教程和常见问题。',
    ],
    [
      '游戏信息',
      '按 Ctrl+I 或点击左侧的游戏名称，可改标题、署名和封面。可选择、拖入或粘贴图片。点“应用”后可继续编辑，点“保存全部”会同时保存工程中的其他改动。试玩时打开“设置”可查看游戏信息。',
    ],
    [
      '字体编辑',
      macStudio ? '在「插入 → 字体编辑」中选择 macOS 常用字体，或导入 TTF。设置字号和色号后点「应用字体」，按 Ctrl+S 保存。' :
        '在「插入 → 字体编辑」或右击剧本、对白正文打开。在字体框输入中文或英文名搜索 Windows 已安装的字体，也可以选常用预设或导入 TTF。设置字号和色号后点「应用字体」，按 Ctrl+S 保存。选中的文字只用于试排，字体设置应用于整个工程。',
    ],
    [
      '剧本与场景',
      '在当前行之后插入指令，输入 # 获取补全。选择分镜卡片可调整参数，双击返回脚本。点「定位」查看坐标和选项范围，拖动文字菜单或图片按钮可更新脚本。普通 #sel 使用固定底图。放大后可切换原始大小。拖动预览里的角色可更新横坐标。预览按行重建状态，实际走分支请按 F5。',
    ],
    [
      '素材',
      '单击工程资源或素材库中的素材即可预览。滚轮缩放图片，拖动平移，双击切换原大与适应窗口；← / → 翻页，R 旋转，F 全屏。音视频可拖动进度条、调整音量与倍速，Page Up / Page Down 切换文件。剧本和配置旁的眼睛按钮可只读查看当前内容。' +
        (macStudio ? '素材格式转换需要 FFmpeg，可通过 Homebrew 安装。' : '内置 FFmpeg 会按工程设置转换格式。') +
        '原版优先使用 PAK，修改包内素材请先另存工程副本。',
    ],
    [
      '试玩',
      'F5 从头，Shift+F5 从当前行，空格或单击推进，数字键选择，S 存档，L 读档，H 回看，A 自动。按住 Ctrl 临时快进，或按 K 切换连续快进，遇到选项会停下。F11 切换全屏，Esc 停止快进或退出试玩。窗口右上角的 × 可关闭试玩并返回编辑器。',
    ],
    [
      '转译与自动导入（实验性功能，正在开发中，不保证稳定性）',
      '选择“转译 → 自动导入”，打开 0.utf、0.txt、first.ks、.rpy、标准未加密资源包或游戏文件夹，自动新建独立工程。对照单个脚本可使用旁边的 ONScripter、KRKR / KAG 或 Ren’Py。乱码可切换编码重新解码。请复核问题清单，TJS、自定义宏及原作特殊效果需手工处理。',
    ],
    [
      'Ren’Py 导入',
      '建议在“自动导入”中选择项目根目录或 game 文件夹，集中解析各个 .rpy 中的角色、图片和标签。也可选择 .rpy 或标准 RPA 2 / 3 资源包。剧本需要明文源文件，不反编译 .rpyc。导入后按 F5 核对分支和演出；Python 代码、自定义界面和复杂动画需手工处理。',
    ],
    [
      '发布',
      macStudio ? 'F7 检查脚本。可导出工程 ZIP、PAK，或生成适用于 PyMO 1.2 安卓版的工程包。Windows 游戏导出需使用 Windows 版。' :
        'F7 检查脚本。可导出 Windows 游戏、PyMO 工程，或生成适用于 PyMO 1.2 安卓版的工程包。自定义遮罩与图片菜单在内置播放器中会简化。',
    ],
    [
      'CPyMO 与 YukimiScript',
      macStudio ? '在「转译 → 转为 CPyMO 工程」生成独立的 .ykm 工程。打开新工程后可实时预览、查阅语法，并按 F5 编译试玩。' :
        '在「转译 → 转为 CPyMO 工程」生成独立的 .ykm 工程。打开新工程后可实时预览、查阅语法，用「平台转换」处理资源，或选择本机 cpymo.exe 试玩。',
    ],
    [
      '交叉引用',
      '按 Ctrl+Shift+F，或右击素材选择「交叉引用与管理」。可按素材、标签或说话人查引用，双击或按 Enter 跳转。已引用的素材需先修改并保存剧本才能删除。',
    ],
    [
      '撤销与重做',
      'Ctrl+Z 撤销，Ctrl+Y 重做。在「开始 → 操作历史」可筛选结构操作、文本编辑和素材操作。最近 250 步按全局顺序撤销；保存不会清空记录，切换或重新加载工程时会清空。',
    ],
    [
      '崩溃恢复',
      '编辑后会保存恢复快照，失焦和每 30 秒补写。异常退出后选择恢复，检查后按 Ctrl+S。导入中断可在自动导入中继续，手动取消会清理暂存。',
    ],
    [
      '版本恢复',
      '保存改动会在 .pymo-history 中保留脚本上一个版本。在“文件 → 历史版本”选择并恢复后，按 Ctrl+S 写入。',
    ],
  ])
    m.body.append(el('b', '', title), el('p', 'hint', shortcutText(text)));
  if (!isYukimi())
    m.add('指令参考', () => {
      m.close();
      commandPalette();
    });
  m.add('使用手册', () => invoke('manual'), true, 'BookOpenText');
  m.show();
}
async function act(id, options) {
  if (busy || !project || playing) return;
  if (!hasAction(id)) {
    if (id === 'here') return toast('YukimiScript 试玩从游戏入口开始。请按 F5。');
    return;
  }
  if (['undo', 'redo'].includes(id)) return studioHistory.step(id === 'redo');
  if (id === 'operationHistory') {
    if (saving) await saving;
    return operationHistory();
  }
  if (id === 'renameScript') return renameScript();
  if (['up', 'down', 'duplicate', 'remove', 'hint'].includes(id)) requireWritable();
  if (['find', 'go', 'up', 'down', 'duplicate', 'remove', 'hint'].includes(id)) {
    if (board && ['find', 'go', 'hint'].includes(id)) setMode(false);
    editor.run(id);
    return;
  }
  if (['bg', 'chara', 'bgm', 'voice', 'se', 'video'].includes(id)) {
    if (filtered(id).length) library(id);
    else importDialog(id);
    return;
  }
  if (['label', 'goto', 'change', 'set', 'condition', 'wait'].includes(id)) return insertSimple(id);
  if (['win', 'copy', 'zip', 'pak', 'android'].includes(id)) return publish(id);
  switch (id) {
    case 'toCpymo':
      return toCpymoPanel();
    case 'cpymoRepo':
      return invoke('upstream', { id: 'cpymo' });
    case 'cpymo':
      return cpymoPanel();
    case 'cpymoPlay':
      return cpymoPlayer();
    case 'yukimi':
      return yukimiPanel();
    case 'agent':
      return agentPanel();
    case 'autoImport':
      return openImport();
    case 'references':
      return openReferences();
    case 'new':
      return newProject();
    case 'open':
      return loadProject();
    case 'recent':
      return recent();
    case 'config':
      return settings();
    case 'fonts':
      return fontEditor(options);
    case 'gameInfo':
      return gameInfo();
    case 'script':
      return newScript();
    case 'history':
      return versions();
    case 'save':
      return save();
    case 'folder':
      return invoke('show');
    case 'reload':
      if (await guard()) await setProject(await invoke('reload'));
      return;
    case 'library':
      return library();
    case 'import':
      return importDialog();
    case 'compress':
      return compressionDialog();
    case 'scan':
      syncAssets(await invoke('scan'));
      toast('已刷新工程素材');
      return;
    case 'say':
    case 'narrate':
      return talk(id === 'narrate');
    case 'sel':
      return branch();
    case 'fx':
      return commandPalette('画面');
    case 'commands':
      return isYukimi() ? yukimiPalette() : commandPalette();
    case 'map':
      return StoryMap.open({ project, file, line: rowNo(), jump });
    case 'csv':
      return exportCSV();
    case 'check': {
      if (isYukimi()) {
        if (await compileEditorSource()) {
          selectDock('issues');
          toast('YukimiScript 编译检查通过');
        }
        return;
      }
      const n = check();
      selectDock('issues');
      record('检查完成 · ' + n + ' 个错误，' + (issues.length - n) + ' 个警告');
      return;
    }
    case 'issues':
      selectDock('issues');
      return;
    case 'run':
    case 'here':
      return play(id === 'here');
    case 'ons':
    case 'kag':
    case 'renpy':
      return translate(id);
    case 'publish':
      return publishMenu();
    case 'story':
    case 'source':
      return setMode(id === 'story');
    case 'wrap':
      wrapped = !wrapped;
      editor.wrap(wrapped);
      toast(wrapped ? '已开启自动换行' : '已关闭自动换行');
      return;
    case 'collapse':
      $('shell').classList.toggle('compact');
      return;
    case 'layout':
      for (const k of ['--left', '--right', '--size'])
        document.documentElement.style.removeProperty(k);
      scale = 100;
      $('zoom').querySelector('span').textContent = '100%';
      fold = false;
      deck = isYukimi() ? 'issues' : 'outline';
      dock();
      ribbon('开始');
      setMode(false);
      return;
    case 'zoomIn':
    case 'zoomOut':
      scale = Math.max(70, Math.min(190, scale + (id === 'zoomIn' ? 10 : -10)));
      document.documentElement.style.setProperty(
        '--size',
        Math.round(((innerWidth <= 1250 ? 14 : 15) * scale) / 100) + 'px',
      );
      $('zoom').querySelector('span').textContent = scale + '%';
      editor.refresh();
      return;
    case 'manual':
    case 'htmlHelp':
      return invoke(id);
    case 'tour':
      return StudioTour.open();
    case 'help':
      return help();
    case 'license': {
      const m = panel('开源许可', 'ScrollText', 720);
      m.body.append(el('pre', '', await invoke('notices')));
      m.add('关闭', m.close, true);
      m.show();
      return;
    }
    case 'studioSite':
    case 'studioRepo':
      return invoke('upstream', { id });
    case 'website':
    case 'repo':
      return invoke('website', { repo: id === 'repo' });
    case 'about': {
      const m = panel('关于 PyMO Studio', 'Info', 682);
      m.body.append(
        put(
          div('about-product'),
          div('about-logo'),
          put(
            div(''),
            el('strong', '', 'PyMO Studio ' + project.version + ' · ' +
              (macStudio ? 'macOS ' + (studio.arch === 'arm64' ? 'Apple Silicon' : 'Intel') : 'Windows x64')),
            div('about-description', (macStudio ? 'macOS' : 'Windows 10 / 11') + ' 中文视觉小说编辑器 · PyMO / CPyMO'),
          ),
        ),
        studioIdentity(),
        edenCredits(true),
      );
      m.add('查看启动页', () => invoke('viewSplash'));
      m.add('开源许可', () => act('license'));
      m.add('使用手册', () => invoke('manual'));
      m.add('关闭', m.close, true);
      return m.show();
    }
    default:
      throw Error('无法识别的操作：' + id);
  }
}
window.addEventListener(
  'keydown',
  (e) => {
    if (!$('boot').hidden) return;
    if (!playing && e.key === 'F1' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) safe(() => invoke('manual'))();
      return;
    }
    if (!project || e.isComposing || document.querySelector('dialog[open]') || playing) return;
    const k = e.key.toLowerCase();
    const mod = shortcutMod(e);
    if (mod && ['z', 'y'].includes(k) && e.target.matches?.('input,textarea,select')) return;
    let name = mod
      ? {
          z: e.shiftKey ? 'redo' : 'undo',
          y: 'redo',
          s: e.shiftKey ? 'copy' : 'save',
          o: 'open',
          n: 'new',
          i: 'gameInfo',
          f1: 'collapse',
          '=': 'zoomIn',
          '-': 'zoomOut',
          w: 'closeTab',
        }[k]
      : { f2: 'renameScript', f5: e.shiftKey ? 'here' : 'run', f7: 'check', f1: 'commands' }[k];
    if (!name) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) safe(() => (name === 'closeTab' ? closeTab(file) : act(name)))();
  },
  true,
);
window.addEventListener('unhandledrejection', (e) => {
  problem(e.reason);
  e.preventDefault();
});
window.addEventListener('error', (e) => {
  if (e.message) problem(e.message);
});
let openingFromShell = false;
async function openShellSelection() {
  if (openingFromShell || closing) return;
  openingFromShell = true;
  try {
    for (;;) {
      if (busy || playing || document.querySelector('dialog[open]')) {
        setTimeout(safe(openShellSelection), 400);
        return;
      }
      const request = await invoke('shellPending');
      if (!request) return;
      let selected = request.shellScript;
      if (!request.same) {
        const pr = await invoke('shellOpen', { serial: request.serial, confirm: await guard() });
        if (!pr) continue;
        await setProject(pr);
        selected = pr.shellScript;
      }
      if (selected && Object.hasOwn(project.scripts, selected)) jump(selected);
    }
  } finally {
    openingFromShell = false;
  }
}
async function startStudio() {
  studio.onClose(safe(closeStudio));
  setupChrome();
  $('agentReload').onclick = safe(() => act('reload'));
  editor = createEditor($('source'), onEdit, () => project, studioHistory.text);
  const initial = await invoke('boot');
  const recovering = !!initial.recovery;
  if (recovering) await invoke('studioReady');
  await setProject(initial);
  if (initial.shellScript && Object.hasOwn(project.scripts, initial.shellScript))
    jump(initial.shellScript);
  const welcome = !recovering && (await invoke('studioReady'));
  studio.onShellOpen(safe(openShellSelection));
  await openShellSelection().catch(problem);
  if (initial.shellLaunch) return;
  await offerResumeImport().catch(problem);
  if (welcome && !isYukimi() && !document.querySelector('dialog[open]') && !busy && !playing)
    StudioTour.open();
}
startStudio().catch((e) => {
  invoke('studioReady').catch(problem);
  console.error(e.stack);
  $('boot').hidden = false;
  $('boot').classList.add('failed');
  $('boot-status').textContent = '载入失败：' + e.message;
  $('boot').append(
    btn('打开其他工程', 'FolderOpen', async () => setProject(await invoke('open')), 'borderBtn'),
    btn('退出', null, () => invoke('quit'), 'borderBtn'),
  );
});
