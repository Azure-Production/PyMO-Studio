'use strict';
function newProject() {
  const m = panel('新建工程', 'FolderPlus', 510),
    form = div('fields');
  m.body.append(form);
  const formats = field(form, '工程格式', 'pymo', 'select', true, [
      ['pymo', 'PyMO · 原版剧本（.txt）'],
      ['cpymo', 'CPyMO · YukimiScript（.ykm）'],
    ]),
    formatHint = div('hint project-format-note'),
    title = field(form, '游戏名称', '我的故事', 'text', true),
    templates = [
      ['sample', '入门教程 · 对话与分支'],
      ...(project.edenTemplateAvailable ? [['eden', 'Eden樂園 · 简体中文示例']] : []),
      ['branch', '双分支故事'],
      ['phone', '菜单教程 · 320 × 240'],
      ['blank', '空白剧本'],
    ],
    type = field(form, '起始模板', 'sample', 'select', false, templates),
    size = field(
      form,
      '画布尺寸',
      '1280,720',
      'select',
      false,
      [
        '1280,720',
        '1920,1080',
        '960,544',
        '960,540',
        '800,600',
        '640,480',
        '540,360',
        '320,240',
      ].map((x) => [x, x.replace(',', ' × ') + (x === '320,240' ? ' · 诺基亚横屏' : '')]),
    );
  const eden = gameBadge('eden/icon.png', project.eden.title, project.eden.author);
  const selectEden = btn(
    '使用示例',
    null,
    () => {
      type.value = 'eden';
      type.dispatchEvent(new Event('change'));
    },
    'borderBtn',
  );
  const selected = put(span('eden-selected'), ico('Check'), '已选择');
  selected.hidden = true;
  const details = btn(
    '汉化成员',
    null,
    () => {
      const credits = panel('示例游戏署名', 'BookImage', 610);
      credits.body.append(edenCredits(true));
      credits.add('关闭', credits.close, true);
      credits.show();
    },
    'eden-link',
  );
  eden
    .querySelector('.game-credit')
    .append(put(div('eden-links'), el('small', '', '简体中文 · 960 × 544'), details));
  formats.closest('label').after(formatHint);
  const edenTemplate = put(div('eden-template'), eden, selectEden, selected);
  m.body.append(
    edenTemplate,
    div('hint', '将在所选位置创建独立的可编辑工程。同名文件夹会自动编号。'),
  );
  let regularTitle = title.value,
    edenTitle = 'Eden樂園',
    regularSize = size.value;
  type.addEventListener('change', () => {
    const isEden = type.value === 'eden';
    if (selected.hidden) regularTitle = title.value;
    else edenTitle = title.value;
    if (!size.disabled) regularSize = size.value;
    title.value = isEden ? edenTitle : regularTitle;
    size.disabled = isEden || type.value === 'phone';
    size.value = isEden ? '960,544' : type.value === 'phone' ? '320,240' : regularSize;
    selected.hidden = !isEden;
    selectEden.hidden = isEden;
  });
  formats.onchange = () => {
    const source = formats.value === 'cpymo';
    const selectedKind = type.value;
    const choices = source
      ? [
          ['sample', 'YukimiScript 入门示例'],
          ['blank', '空白剧本'],
        ]
      : templates;
    type.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
    type.value = choices.some(([value]) => value === selectedKind) ? selectedKind : 'sample';
    edenTemplate.hidden = source || !project.edenTemplateAvailable;
    formatHint.textContent = source
      ? '编辑 src 文件夹中的 .ykm 文件。保存保留源文件，按 F5 编译当前内容并试玩。'
      : '直接编辑 script 文件夹中的 .txt 剧本，可使用分镜、指令插入和逐行场景预览。';
    type.dispatchEvent(new Event('change'));
  };
  formats.onchange();
  m.cancel();
  const b = m.add(
    '选择位置并创建',
    async () => {
      const name = title.value.trim();
      await invoke('validateName', { name });
      if (!(await guard())) return;
      const pr = await invoke('new', {
        name,
        kind: type.value,
        size: size.value,
        projectType: formats.value,
      });
      if (pr) {
        m.close();
        await setProject(pr);
      }
    },
    true,
    'FolderPlus',
  );
  title.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) b.click();
  };
  m.show();
  title.select();
}
async function loadProject(index) {
  if (!(await guard())) return;
  const pr = await invoke('open', { recent: index });
  if (pr) await setProject(pr);
}
function recent() {
  const m = panel('最近打开的工程', 'History', 620);
  for (const [i, root] of project.recents.entries()) {
    const type = project.recentTypes?.[i];
    const label = type === 'cpymo' ? 'CPyMO（YukimiScript）' : type === 'pymo' ? 'PyMO' : '';
    const name = root.split(/[\\/]/).pop();
    m.body.append(
      option(label ? name + ' · ' + label : name, root, 'FolderOpen', async () => {
        m.close();
        await loadProject(i);
      }),
    );
  }
  m.add(
    '浏览其他目录',
    () => {
      m.close();
      return loadProject();
    },
    true,
    'FolderSearch',
  );
  m.show();
}
function addScript(name, text, asStart = false, { copyFrom, label } = {}) {
  requireWritable();
  if (
    !name ||
    ['__proto__', 'constructor', 'prototype'].includes(name.toLowerCase()) ||
    Object.keys(project.scripts).some((k) => k.toLowerCase() === name.toLowerCase())
  )
    throw Error('脚本名重复或不可用。');
  const source = text.replace(/\r\n?/g, '\n');
  expanded.add('script');
  $('resourceFilter').value = '';
  inspect = 0;
  changeScripts(
    label || (copyFrom ? '复制脚本' : '新建脚本'),
    {
      chapters: [[name, source]],
      start: asStart ? name : project.config.startscript,
      active: name,
      row: firstLine(name, source),
      tabs: [...tabs, name],
    },
    copyFrom ? scriptName(copyFrom) + ' → ' + scriptName(name) : scriptName(name),
  );
  record('新脚本 ' + scriptName(name) + ' 已加入，请保存工程。');
}
function newScript(copyFrom) {
  requireWritable();
  const m = panel(copyFrom ? '创建脚本副本' : '添加脚本', 'FilePlus2', 445);
  const name = field(
    m.body,
    '文件名（不含 ' + scriptExtension() + '）',
    copyFrom
      ? copyFrom + '_copy'
      : 'scene_' + String(Object.keys(project.scripts).length + 1).padStart(2, '0'),
  );
  const entryBox = el('input');
  entryBox.type = 'checkbox';
  m.body.append(
    div(
      'hint',
      isYukimi()
        ? '保存后写入工程的 src 文件夹。按 F7 编译检查，按 F5 从入口试玩。'
        : '保存后写入工程的 script 文件夹。可用 #change 或 #call 进入这个脚本。',
    ),
    put(el('label', 'checkline'), entryBox, '设为游戏入口'),
  );
  m.cancel();
  const b = m.add(
    '添加脚本',
    async () => {
      const n = trimScriptExtension(name.value);
      await invoke('validateName', { name: n });
      addScript(
        n,
        copyFrom
          ? isYukimi()
            ? renameSourceScene(copyFrom, n)
            : project.scripts[copyFrom]
          : isYukimi()
            ? '- scene ' + JSON.stringify(n) + '\n新章节开始了。\n'
            : '#title ' + n + '\n#say 新章节开始了。\n',
        entryBox.checked,
        { copyFrom },
      );
      m.close();
    },
    true,
  );
  m.show();
  name.select();
  name.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) b.click();
  };
}
function settings() {
  requireWritable();
  const m = panel('工程设置', 'Settings2', 580);
  const c = project.config;
  const form = div('fields');
  m.body.append(form);
  const title = field(form, '游戏名称', c.gametitle, 'text', true),
    start = field(form, '入口脚本', c.startscript, 'select', false, Object.keys(project.scripts)),
    fontButton = btn('字体编辑…', 'Type', () => fontEditor(), 'borderBtn');
  form.append(put(el('div', 'field'), span('', '游戏文字'), fontButton));
  const [w, h] = c.imagesize.split(',');
  const width = field(form, '画布宽度（像素）', w, 'number'),
    height = field(form, '画布高度（像素）', h, 'number'),
    speed = field(form, '文字速度', c.textspeed, 'select', false, ['0', '1', '2', '3', '4', '5']);
  const margins = {};
  for (const [k, l, r] of [
    ['msglr', '对白左边距', '对白右边距'],
    ['msgtb', '对白上边距', '对白下边距'],
    ['nameboxorig', '姓名框左侧位置', '姓名框与对白间距'],
  ]) {
    const v = c[k].split(',');
    margins[k] = [l, r].map((label, i) => field(form, label, v[i] ?? '0', 'number'));
  }
  const fmt = {};
  for (const f of ['bg', 'chara', 'bgm', 'se', 'voice']) {
    fmt[f] = field(
      form,
      assetGroups[f][0] + '格式',
      c[f + 'format'],
      'select',
      false,
      ['bg', 'chara'].includes(f) ? ['.png', '.jpg'] : ['.ogg', '.wav', '.mp3', '.flac'],
    );
    fmt[f].disabled = project.packed.includes(f);
  }
  m.body.append(
    div(
      'hint',
      '尺寸和格式用于后续导入。已有素材不会自动转换。320 × 240 和 S60 工程按原始像素排版，高清 pygame 工程按 540 × 360 换算字号和边距。',
    ),
    el('p', 'note', project.root),
  );
  m.cancel();
  m.add(
    '应用设置',
    async () => {
      const name = title.value.trim();
      if (!name || /[,\n\r]/.test(name)) throw Error('请填写有效的游戏名称，不能包含半角逗号。');
      if (/\\[rn]/.test(name)) throw Error(shortcutText('请按 Ctrl+I 在「游戏信息」中分别填写标题和署名。'));
      if (
        ![width, height].every(
          (n) => Number.isInteger(+n.value) && +n.value >= 100 && +n.value <= 16384,
        ) ||
        width.value * height.value > 40000000
      )
        throw Error('画布尺寸无效或超过 4000 万像素。');
      requireWritable();
      const positions = {};
      for (const [k, inputs] of Object.entries(margins)) {
        const values = inputs.map((n) => n.valueAsNumber);
        if (!values.every((v) => Number.isInteger(v) && Math.abs(v) <= 16384))
          throw Error('对话框和姓名框位置应为有效整数。');
        if (values.some((v, i) => +c[k].split(',')[i] !== v)) positions[k] = values.join(',');
      }
      const patch = {
        ...positions,
        gametitle: name,
        startscript: start.value,
        imagesize: width.value + ',' + height.value,
        textspeed: speed.value,
      };
      for (const [f, n] of Object.entries(fmt)) patch[f + 'format'] = n.value;
      applyConfig(patch);
      m.close();
      toast(shortcutText('设置已应用，按 Ctrl+S 写入工程。'));
    },
    true,
  );
  m.show();
}
async function versions() {
  const name = file;
  const items = await invoke('history', { name });
  const m = panel('历史版本 · ' + scriptName(name), 'History', 625);
  if (!items.length) {
    m.body.append(
      div(
        'note',
        '保存脚本变更时，工作台会把上一版保存在工程的 .pymo-history 目录。此脚本还没有历史版本。',
      ),
    );
    m.add('关闭', m.close, true);
    m.show();
    return;
  }
  const list = field(
    m.body,
    '保存前的版本',
    items[0],
    'select',
    true,
    items.map((t) => [
      t,
      t
        .slice(0, 19)
        .replace('T', ' ')
        .replace(/(\d\d)-(\d\d)-(\d\d)$/, '$1:$2:$3') + ' UTC',
    ]),
  );
  const view = el('pre');
  m.body.append(view);
  let val;
  async function load() {
    const version = list.value;
    val = null;
    const read = await invoke('history', { name, version });
    if (version === list.value) {
      val = read;
      view.textContent = read;
    }
  }
  list.onchange = safe(load);
  m.cancel();
  m.add(
    '恢复到编辑器',
    () => {
      if (val == null) return;
      requireWritable();
      editor.replaceAll(val, { kind: 'structure', label: '恢复脚本版本' });
      m.close();
      jump(name, 1);
      toast('历史文本已载入，可撤销或保存。');
    },
    true,
    'RotateCcw',
  );
  m.show();
  await load();
}
function talk(narrate = false) {
  const m = panel(narrate ? '插入旁白' : '插入对白', 'MessageSquareText', 500);
  const who = narrate ? null : field(m.body, '说话人', '');
  if (who) {
    who.dataset.gameText = 'speaker';
    const list = el('datalist');
    list.id = 'speakers';
    const names = new Set(
      Object.values(project.scripts).flatMap((s) =>
        [...s.matchAll(/^#say +([^,\n]+),/gm)].map((x) => x[1]),
      ),
    );
    for (const v of names) list.append(new Option(v, v));
    who.setAttribute('list', list.id);
    who.placeholder = '可留空作为旁白';
    m.body.append(list);
  }
  const text = field(m.body, '正文', '', 'textarea');
  text.dataset.gameText = 'body';
  text.rows = 4;
  text.placeholder = '输入要显示的文字…';
  m.body.append(div('hint', shortcutText('半角逗号将转为全角；换行写成 PyMO 的 \\r。Ctrl+Enter 插入。')));
  m.cancel();
  const b = m.add(
    '插入到当前行后',
    () => {
      const body = cleanField(text.value);
      if (!body) throw Error('请填写正文。');
      const name = who ? cleanField(who.value) : '';
      m.close();
      insert('#say ' + (name ? name + ',' : '') + body);
    },
    true,
    'Plus',
  );
  m.d.onkeydown = (e) => {
    if (shortcutMod(e) && e.key === 'Enter') b.click();
  };
  m.show();
}
function branch() {
  const m = panel('插入选项分支', 'ListTree', 510);
  const options = field(m.body, '每行一个选项', '追上去\n留在原地', 'textarea');
  options.rows = 5;
  let index = 1;
  while (project.scripts[file].includes('PATH_' + index + '_')) index++;
  const prefix = field(m.body, '自动生成标签的前缀', 'PATH_' + index);
  const layout = field(m.body, '选项位置', 'sel', 'select', true, [
    ['sel', '原版固定底图 · #sel'],
    ['select_text', '自定区域 · #select_text'],
  ]);
  m.body.append(
    div('hint', '自定区域可在场景预览中开启「定位」后整组拖动。两种模式均生成路线和汇合标签。'),
  );
  m.cancel();
  m.add(
    '生成分支',
    () => {
      const items = options.value
          .trim()
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean),
        key = prefix.value.trim();
      if (items.length < 2 || items.length > 20 || items.some((x) => x.startsWith('#')))
        throw Error('请输入 2 至 20 个独立选项，选项不能以 # 开头。');
      if (!/^[\p{L}\p{N}_-]+$/u.test(key) || project.scripts[file].includes('#label ' + key + '_'))
        throw Error('请换一个不重复的标签前缀。');
      const custom = layout.value === 'select_text';
      if (custom && items.some((t) => t.includes(',')))
        throw Error('自定区域的选项文字不能包含半角逗号。');
      const out = [
        ...(custom
          ? [
              '#select_text ' +
                [items.length, ...items, 20, 20, 80, 80, project.config.textcolor, 0].join(','),
            ]
          : ['#sel ' + items.length, ...items]),
        ...items.map((_, i) => '#if FSEL=' + i + ',goto ' + key + '_' + (i + 1)),
      ];
      items.forEach((v, i) =>
        out.push(
          '',
          '#label ' + key + '_' + (i + 1),
          '#say ' + cleanField(v),
          '#goto ' + key + '_END',
        ),
      );
      out.push('', '#label ' + key + '_END');
      m.close();
      insert(out.join('\n'), { kind: 'structure', label: '生成选项分支 ' + key });
    },
    true,
    'GitBranch',
  );
  m.show();
}
function commandPalette(filter = '') {
  const m = panel('指令参考 · PyMO 1.2', 'BookOpen', 685);
  const input = query(m.body, '按指令、中文名称或用途搜索');
  const list = div('cmdList');
  m.body.append(
    list,
    div(
      'hint',
      '点击插入示例参数，再到右侧指令属性调整。原版专用菜单在工作台播放器内可能呈现不同。',
    ),
  );
  input.value = filter;
  function render() {
    list.replaceChildren();
    const q = input.value.trim().toLowerCase();
    for (const [key, d] of Object.entries(Pymo.commands)) {
      if (q && !('#' + key + d.title + d.help).toLowerCase().includes(q)) continue;
      const b = option(d.title, d.help, IconMap[key] || 'Hash', () => {
        m.close();
        insert(d.example, key === 'label' ? { kind: 'structure', label: '插入标签' } : undefined);
      });
      b.querySelector('b').prepend(el('code', '', '#' + key + '  '));
      list.append(b);
    }
    if (!list.children.length) list.append(div('empty', '没有匹配的指令。'));
  }
  input.oninput = render;
  render();
  m.add('使用手册', () => invoke('manual'), false, 'BookOpenText');
  m.add('关闭', m.close);
  m.show();
}
function insertSimple(id) {
  const key = id === 'condition' ? 'if' : id;
  const d = Pymo.commands[key],
    m = panel('插入' + d.title, IconMap[key] || 'Code2');
  let initial = d.example.slice(key.length + 2),
    type = 'text',
    opts;
  if (key === 'change') {
    opts = Object.keys(project.scripts);
    type = 'select';
    initial = opts.find((x) => x !== file) || file;
  }
  if (key === 'goto' || key === 'if') {
    opts = lines()
      .map(parseLine)
      .filter((v) => v.key === 'label')
      .map((v) => v.args[0]);
    if (key === 'goto' && opts.length) {
      type = 'select';
      initial = opts[0];
    }
    if (key === 'if' && opts.length) initial = 'FSEL=0,goto ' + opts[0];
  }
  if (key === 'label')
    initial = 'SCENE_' + (lines().filter((x) => x.startsWith('#label ')).length + 1);
  const a = field(m.body, '#' + key + ' 参数', initial, type, true, opts);
  m.body.append(div('hint', d.help));
  m.cancel();
  m.add(
    '插入',
    () => {
      if (!a.value.trim()) throw Error('请输入指令参数。');
      m.close();
      const value = a.value.trim();
      const label =
        key === 'label'
          ? '插入标签 ' + value
          : ['goto', 'change', 'if'].includes(key)
            ? '插入跳转'
            : undefined;
      insert('#' + key + ' ' + value, label && { kind: 'structure', label });
    },
    true,
  );
  m.show();
}
