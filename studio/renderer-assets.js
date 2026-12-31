'use strict';
function assetScript(a) {
  if (isYukimi()) {
    const command = assetCmd[a.folder];
    if (!command) return;
    const name = JSON.stringify(a.name);
    if (a.folder === 'chara') return '@chara 1 ' + name + ' 50 0 300';
    return '@' + command + ' ' + name;
  }
  switch (a.folder) {
    case 'bg':
      return '#bg ' + a.name + ',BG_ALPHA,350';
    case 'chara': {
      let id = 0;
      while (frame.chars?.some((x) => x.id === String(id))) id++;
      return '#chara ' + id + ',' + a.name + ',50,' + (1 + id) + ',300';
    }
    case 'bgm':
      return '#bgm ' + a.name + ',1';
    case 'se':
      return '#se ' + a.name + ',0';
    case 'voice':
      return '#vo ' + a.name;
    case 'video':
      return '#movie ' + a.name;
  }
}
function showAsset(a, parent, collection = filtered(a.folder), index = collection.indexOf(a)) {
  if (index < 0) {
    collection = [a];
    index = 0;
  }
  return AssetPreview.open(collection, index, {
    label: '插入剧本',
    canUse: (item) => !project.readOnly && !!assetCmd[item.folder],
    use: (item) => {
      const command = assetScript(item);
      if (command) {
        parent?.close();
        insert(command);
      }
    },
  });
}
function library(folder = 'bg') {
  if (!assetGroups[folder]) folder = 'bg';
  const m = panel('素材库', 'Images', 820),
    top = div('row'),
    groups = el('select');
  groups.setAttribute('aria-label', '素材分类');
  for (const [k, [label]] of Object.entries(assetGroups))
    groups.add(new Option(label + '  (' + filtered(k).length + ')', k));
  groups.value = folder;
  top.append(groups);
  const q = query(top, '搜索素材名称');
  q.style.cssText = 'flex:1;width:auto';
  const list = div('thumbgrid av-grid');
  m.body.append(
    top,
    div(
      'hint',
      '单击预览，Page Up / Page Down 翻页。' +
        (isYukimi() ? '' : '右键 → 交叉引用与管理，可查看引用、改名或删除。'),
    ),
    list,
  );
  function show() {
    const k = groups.value,
      needle = q.value.trim().toLowerCase();
    const arr = filtered(k).filter((x) => x.file.toLowerCase().includes(needle));
    list.replaceChildren();
    list.scrollTop = 0;
    if (!arr.length) {
      const empty = div('empty', '暂无匹配素材');
      empty.style.gridColumn = '1/-1';
      list.append(empty);
      return;
    }
    let shown = 0;
    function more() {
      const limit = Math.min(shown + 120, arr.length),
        frag = document.createDocumentFragment();
      for (; shown < limit; shown++) {
        const i = shown,
          a = arr[i];
        const b = btn('', null, () => showAsset(a, m, arr, i), '', a.file);
        ObjectMenus.bind(b, () => ObjectMenus.asset(a, () => showAsset(a, m, arr, i), m));
        b.append(AssetPreview.thumbnail(a), span('ellipsis', a.file), span('small', human(a.size)));
        frag.append(b);
      }
      if (shown < arr.length) {
        const load = btn(
          '显示更多（' + shown + ' / ' + arr.length + '）',
          'ChevronDown',
          () => {
            load.remove();
            more();
          },
          'av-load',
        );
        frag.append(load);
      }
      list.append(frag);
    }
    more();
  }
  groups.onchange = show;
  q.oninput = show;
  show();
  m.add('关闭', m.close);
  m.add(
    '导入到此分类',
    async () => {
      m.close();
      await doImport(groups.value);
    },
    true,
    'Import',
  );
  m.show();
}
function importDialog(which = 'bg') {
  requireWritable();
  const m = panel('导入素材', 'Import', 455);
  const cat = field(
    m.body,
    '目标分类',
    which,
    'select',
    true,
    Object.entries(assetGroups).map(([k, [label]]) => [k, label + '  /  ' + k]),
  );
  const explain = div('note');
  m.body.append(div('hint', '源文件保留原样，同名素材会跳过。也可以一次选择多个文件。'), explain);
  cat.onchange = () => {
    const k = cat.value;
    explain.textContent = project.packed.includes(k)
      ? '当前分类使用 PAK，请先从“文件”另存工程副本。'
      : k === 'video'
        ? '支持 MP4、AVI、WMV、MPG、WebM、MKV 等，自动转换为 MP4。'
        : ['bg', 'chara', 'system'].includes(k)
          ? '支持 PNG、JPEG、BMP、WebP、TLG 等。' +
            (k === 'bg'
              ? '背景缩放到 ' + project.config.imagesize.replace(',', ' × ') + '。'
              : '立绘或界面素材保留原尺寸。')
          : '目标格式为 ' + project.config[k + 'format'] + (macStudio
            ? '，音频转换需要 FFmpeg，可通过 Homebrew 安装。'
            : '，内置 FFmpeg 将自动转换音频。');
  };
  cat.onchange();
  m.cancel();
  m.add(
    '选择文件',
    async () => {
      m.close();
      await doImport(cat.value);
    },
    true,
    'FolderOpen',
  );
  m.show();
}
async function doImport(folder) {
  requireWritable();
  if (project.packed.includes(folder))
    throw Error('此分类使用 PAK，请先另存为散文件工程并打开副本。');
  if (
    project.config[folder + 'format'] !== saved.config[folder + 'format'] ||
    project.config.imagesize !== saved.config.imagesize
  )
    await save();
  const res = await progress('导入素材', () => invoke('import', { folder }));
  if (!res) return;
  expanded.add(folder);
  studioHistory.asset(res, '导入素材', assetGroups[folder][0] + ' · ' + res.added.length + ' 个');
  syncAssets(res);
  const summary = '已添加 ' + res.added.length + ' 个素材，跳过 ' + res.issues.length + ' 个。';
  record([summary, ...res.issues].join('\n'));
  if (res.issues.length) info('导入结果', summary + ' ' + res.issues.slice(0, 8).join('；'));
  else toast(summary);
}
function syncAssets(res) {
  AssetPreview.close();
  project.assets = res.assets;
  project.packed = res.packed;
  tree();
  check();
  renderPosition();
}
function translate(format) {
  Translate.open({
    project,
    invoke,
    format,
    onMigrate: (res) => {
      studioHistory.asset(res, '迁移素材', res.added.length + ' 个');
      syncAssets(res);
    },
    onImport: (n, s, start) => {
      addScript(n, s, start, { label: '导入转译脚本' });
      toast('已添加 ' + n + '.txt，请检查后保存。');
    },
  });
}
function publishMenu() {
  const m = panel('发布与导出', 'PackageOpen', 585);
  const count = isYukimi() ? null : check();
  m.body.append(
    put(
      div('publish-info'),
      gameBadge(project.cover, project.config.gametitle, project.config.gameauthor),
      span(
        'small',
        Object.keys(project.scripts).length +
          ' 个脚本  ·  ' +
          project.assets.length +
          ' 个素材  ·  ' +
          (isYukimi() ? '发布时编译 .ykm' : count ? count + ' 个错误' : '检查通过'),
      ),
      ib('Pencil', '编辑游戏信息', () => {
        m.close();
        gameInfo();
      }),
    ),
  );
  for (const [key, name, desc, icon] of [
    [
      'win',
      'Windows 游戏 · x64',
      '生成自带播放器的游戏目录。发送给玩家时请保留整个文件夹。',
      'MonitorPlay',
    ],
    [
      'copy',
      '可编辑工程',
      isYukimi()
        ? '另存 .ykm 源文件和素材，继续用 Studio 编辑。'
        : '另存当前内容，展开 PAK 资源，继续用工作台或 PyMO 编辑。',
      'FolderOpen',
    ],
    ['zip', 'PyMO 工程 ZIP', '把脚本、设置与素材存入标准 ZIP，不包含存档和历史。', 'FileArchive'],
    ['pak', 'PyMO 1.2 资源包', '打包背景、立绘、音效和语音，保留原版需要的散文件。', 'Package'],
    [
      'android',
      'PyMO 1.2 安卓工程',
      '补齐启动图并打包安卓引擎需要的资源，导出后可复制到手机运行目录。',
      'Smartphone',
    ],
  ]) {
    if (hasAction(key)) m.body.append(option(name, desc, icon, () => {
      m.close();
      return publish(key);
    }));
  }
  if (macStudio) m.body.append(div('hint', 'Windows 游戏导出需使用 Windows 版 PyMO Studio。'));
  m.body.append(
    (!isYukimi() || hasAction('cpymo')) ? option(
      isYukimi() ? 'CPyMO 平台转换' : '转为 CPyMO 工程',
      isYukimi() ? '转换平台、精简资源或生成相册缓存。' : '生成可编辑的 YukimiScript 源工程。',
      'ArrowRightLeft',
      () => {
        m.close();
        return isYukimi() ? cpymoPanel() : toCpymoPanel();
      },
    ) : div('hint', '此 macOS 版本未包含 CPyMO 平台转换工具，可在「转译」编译当前工程。'),
    div(
      'hint',
      '安卓导出会补齐 LOGO1/LOGO2 启动图，并检查背景格式。复制整个工程目录到 PyMO 安卓版的游戏目录后再启动。',
    ),
  );
  m.add('取消', m.close);
  m.show();
}
async function publish(kind) {
  if (!isYukimi() && check() && kind !== 'copy') {
    selectDock('issues');
    throw Error('请先修复问题列表中的错误，或另存为工程副本。');
  }
  const result = await progress('选择目录并导出', () => invoke('publish', { kind, doc: doc() }));
  if (!result) return;
  record('输出：' + result.path);
  const m = panel('导出完成', 'CircleCheck', 550);
  m.body.append(
    el(
      'p',
      '',
      result.exe
        ? '请将整个游戏目录交给玩家，双击其中的 EXE 启动。'
        : kind === 'copy'
          ? '工程副本已创建。当前编辑窗口仍使用原工程。'
          : kind === 'android'
            ? '安卓工程已准备好。请将整个目录复制到 PyMO 安卓版的游戏目录，再从安卓端启动。'
            : '文件已经写入所选位置。',
    ),
    el('pre', '', result.exe || result.path),
  );
  m.add('完成', m.close);
  m.add(
    '打开输出位置',
    async () => {
      await invoke('show', { output: true });
      m.close();
    },
    true,
    'FolderOpen',
  );
  m.show();
}
async function exportCSV() {
  const csv = (v) => {
    let s = String(v);
    if (/^\s*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  let rows = [['脚本', '行号', '角色', '正文', '语音']];
  for (const [name, text] of Object.entries(project.scripts)) {
    let voice = '';
    text.split('\n').forEach((s, i) => {
      const { key, args } = parseLine(s);
      if (key === 'vo') voice = args[0];
      if (key === 'say') {
        rows.push([
          name,
          i + 1,
          args.length > 1 ? args[0] : '',
          args.length > 1 ? args.slice(1).join(',') : args[0] || '',
          voice,
        ]);
        voice = '';
      }
    });
  }
  const target = await invoke('report', {
    csv: true,
    text: rows.map((row) => row.map(csv).join(',')).join('\r\n'),
  });
  if (target) {
    toast('已导出 ' + (rows.length - 1) + ' 句对白');
    record(target);
  }
}
