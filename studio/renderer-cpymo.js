'use strict';

function projectLink(id, name) {
  return btn(name, 'ExternalLink', () => invoke('upstream', { id }), 'cpymo-link');
}
function studioIdentity() {
  const section = el('section', 'studio-id');
  const mark = div('azure-seal');
  mark.setAttribute('aria-label', 'Azure Production');
  mark.setAttribute('role', 'img');
  const avatar = el('img', 'studio-founder-avatar');
  avatar.src = 'brand/founder.jpg';
  avatar.alt = '蓝色柳丁的头像';
  avatar.width = avatar.height = 70;
  avatar.draggable = false;
  const official = put(
    div('studio-official'),
    projectLink('studioSite', 'PyMO Studio 官网'),
    projectLink('studioRepo', 'PyMO Studio GitHub'),
  );
  const founder = put(
    div('studio-founder'),
    avatar,
    put(
      div('studio-founder-info'),
      div('small', '项目创始开发者'),
      el('strong', '', '蓝色柳丁 · Konatalover'),
      put(
        div('studio-founder-links'),
        projectLink('founderGithub', 'GitHub'),
        projectLink('founderBilibili', 'B站 · @神秘的蓝发女人'),
        projectLink('founderXiaohongshu', '小红书'),
        projectLink('founderTieba', '百度贴吧'),
      ),
    ),
  );
  const links = div('studio-sources');
  for (const [id, label, note] of [
    ['pymo', 'PyMO', '原版引擎与剧本格式'],
    ['cpymo', 'CPyMO', 'C 语言引擎、转换工具与脚本库'],
    ['template', 'CPyMO-YukimiScript-Template', '参考工程结构和编译方式'],
    ['gui', 'CPyMO-GUITool', '参考平台转换、精简与相册缓存流程'],
    ['ykmc', 'YukimiScript', '剧本编译器 ykmc 0.8.3'],
  ])
    links.append(projectLink(id, label), span('small', note));
  section.append(
    mark,
    put(div('studio-heading'), div('azure-word'), el('strong', '', 'Azure Production 工作室')),
    official,
    founder,
    addStudioCredits(div('studio-rights')),
    el('h3', 'studio-upstream-title', '上游项目与工具'),
    links,
  );
  return section;
}
function yukimiPalette() {
  const m = panel('CPyMO 语法 · YukimiScript', 'BookOpen', 690);
  const input = query(m.body, '搜索指令、用途或示例，例如 @sel、立绘、跳转');
  const list = div('cmdList ykm-list');
  m.body.append(
    list,
    div(
      'hint',
      project.readOnly
        ? '当前工程只读，可查阅示例。'
        : '点击插入示例后，请改用本工程中的素材、角色和场景名。',
    ),
  );
  function render() {
    const needle = input.value.trim().toLowerCase();
    list.replaceChildren();
    for (const { label, title, example, help } of yukimiReference) {
      if (![label, title, example, help].join(' ').toLowerCase().includes(needle)) continue;
      const b = option(title, help, 'Code2', () => {
        m.close();
        insert(example, { kind: 'structure', label: '插入 ' + label });
      });
      b.disabled = project.readOnly;
      b.querySelector('b').prepend(el('code', '', label + '  '));
      b.querySelector('div').append(el('pre', 'ykm-example', example));
      list.append(b);
    }
    if (!list.children.length) list.append(div('empty', '没有匹配的语法。'));
  }
  input.oninput = render;
  render();
  m.add('使用手册', () => invoke('manual'), false, 'BookOpenText');
  m.add('关闭', m.close);
  m.show();
  input.focus();
}
function toCpymoPanel() {
  const m = panel('转为 CPyMO 工程', 'ArrowRightLeft', 550);
  m.body.append(
    el('strong', '', '从 PyMO 剧本生成可编辑的 YukimiScript 源文件'),
    div(
      'tools-note',
      '将当前编辑内容（含未保存的修改）和素材另存到新工程。Studio 会把剧本转为 src/*.ykm，逐个编译并核对台词和选项。',
    ),
    div(
      'tools-note',
      '相册、音乐等清单仍放在 script。不能直接转换的章节会保留为 .txt，并在结果中说明原因。请在新工程中按 F5 复查各条分支。',
    ),
    projectLink('pymo2ykm', '查看上游 pymo2ykm 转换脚本'),
  );
  m.cancel();
  m.add(
    '选择输出目录',
    async () => {
      const result = await progress('正在转换并核对 YukimiScript', () =>
        invoke('toCpymo', { root: project.root, doc: doc() }),
      );
      if (!result) return;
      m.close();
      cpymoResult(result);
    },
    true,
    'FolderOpen',
  );
  m.show();
}
async function cpymoPanel() {
  const presets = await invoke('cpymoPresets');
  const m = panel('CPyMO 平台转换', 'ArrowRightLeft', 554);
  const dest = field(
    m.body,
    '转换目标或资源操作',
    'pymo',
    'select',
    true,
    presets.map(({ id, label }) => [id, label]),
  );
  const note = div('tools-note');
  const fontNote = div(
    'tools-note warn',
    'Nintendo 3DS 版 CPyMO 默认使用思源黑体。转换输出不会保留工程的自定义字体，原工程不受影响。',
  );
  fontNote.setAttribute('role', 'status');
  const pack = el('input');
  pack.type = 'checkbox';
  const toggle = put(el('label', 'tools-toggle'), pack, '将支持的素材打包为 PAK');
  const refresh = () => {
    toggle.hidden = dest.value === 'album';
    fontNote.hidden = dest.value !== '3ds';
    note.textContent =
      dest.value === 'album'
        ? '在副本中刷新 #album 使用的相册背景。请确认相册清单和 CG 素材齐全。'
        : dest.value === 'strip'
          ? '根据入口剧本的引用精简素材。使用动态文件名的项目，请先在副本中逐一核对分支。'
          : '按目标屏幕调整画面和媒体格式，输出可供对应引擎读取的游戏目录。实际尺寸取决于原画比例。转换会按剧本引用筛选资源。';
  };
  dest.onchange = refresh;
  refresh();
  m.body.append(
    note,
    fontNote,
    toggle,
    div('small', '包含当前未保存的编辑。请选择原工程之外的目录，结果会保存为新副本。'),
    div('tools-note', '内置 cpymo-tool 1.1.9  ·  素材名建议使用英文和数字。'),
  );
  m.cancel();
  m.add(
    '选择输出目录',
    async () => {
      const result = await progress('正在处理 CPyMO 工程', () =>
        invoke('cpymoConvert', {
          root: project.root,
          doc: doc(),
          action: dest.value,
          pack: pack.checked && !toggle.hidden,
        }),
      );
      if (!result) return;
      m.close();
      cpymoResult(result);
    },
    true,
    'FolderOpen',
  );
  m.show();
}
function cpymoResult(result) {
  record('CPyMO 输出：' + result.path);
  const m = panel(
    result.warnings.length
      ? '转换完成，请核对提示'
      : result.summary
        ? 'CPyMO 工程已生成'
        : '输出完成',
    'FolderCheck',
    570,
  );
  if (result.summary) m.body.append(div('tools-note', result.summary));
  m.body.append(el('pre', '', result.path));
  if (result.warnings.length)
    m.body.append(div('warn', '工具提示'), el('pre', '', result.warnings.join('\n')));
  if (result.log)
    m.body.append(
      put(
        el('details', 'tools-detail'),
        el('summary', '', '查看工具日志'),
        el('pre', '', result.log),
      ),
    );
  m.add('完成', m.close);
  m.add('打开输出目录', () => invoke('show', { output: true }), false, 'FolderOpen');
  m.add(
    '在 Studio 中打开',
    async () => {
      if (!(await guard())) return;
      const pr = await invoke('openCpymoOutput');
      m.close();
      await setProject(pr);
    },
    true,
    'FolderInput',
  );
  m.show();
}
function yukimiPanel() {
  const current = isYukimi();
  const m = panel(
    current ? '编译当前 YukimiScript 工程' : '编译 YukimiScript 模板',
    'FileCode2',
    540,
  );
  m.body.append(
    el('strong', '', '从 .ykm 源文件生成可编辑的 PyMO 工程'),
    div(
      'tools-note',
      current
        ? '使用当前编辑内容（包括未保存的修改）编译并复制游戏素材。请选择源工程之外的保存位置。'
        : '选择含 gameconfig.txt 和 src/*.ykm 的模板根目录，再选择源工程之外的保存位置。Studio 使用内置 ykmc 和 libpymo.ykm 编译剧本，并复制游戏素材。',
    ),
    div(
      'tools-note',
      '编辑编译结果不会改写 .ykm 源文件。使用自定义 .pipe 步骤时，请在外部构建后用「打开工程」载入 build 目录。',
    ),
    projectLink('template', '查看 CPyMO-YukimiScript-Template'),
  );
  m.cancel();
  m.add(
    current ? '选择输出目录' : '选择模板目录',
    async () => {
      const result = await progress('正在编译 YukimiScript', () =>
        invoke('compileYukimi', current ? { root: project.root, doc: doc() } : undefined),
      );
      if (!result) return;
      m.close();
      cpymoResult(result);
    },
    true,
    'FolderOpen',
  );
  m.show();
}
function cpymoPlayer() {
  const m = panel('使用 CPyMO 试玩', 'MonitorPlay', 520);
  m.body.append(
    el('strong', '', '使用本机的 cpymo.exe 运行游戏'),
    div(
      'tools-note',
      '选择 CPyMO 播放器，再为试玩副本选择保存位置。副本包含当前未保存的编辑，存档会保留在副本中。',
    ),
    projectLink('releases', '获取 CPyMO Windows 播放器'),
  );
  m.cancel();
  m.add(
    '选择播放器',
    async () => {
      const result = await progress('正在准备试玩副本', () =>
        invoke('cpymoPlay', { root: project.root, doc: doc() }),
      );
      if (!result) return;
      m.close();
      record('CPyMO 试玩副本：' + result.path);
      toast('已启动 CPyMO，试玩副本路径已记入日志');
    },
    true,
    'Play',
  );
  m.show();
}
