'use strict';
async function offerResumeImport() {
  const jobs = await invoke('pendingImport');
  if (!jobs.length) return;
  if (dirty() || busy || playing || document.querySelector('dialog[open]')) {
    toast('存在中断的导入。请在「转译 → 自动导入」中继续。');
    return;
  }
  await openImport(jobs.length === 1 ? jobs[0].id : null, jobs);
}
async function openImport(resumeId = null, jobs = null) {
  if (!(await guard())) return;
  const m = panel('自动导入  ·  ONS / KRKR / Ren’Py', 'FolderInput', 630);
  m.d.classList.add('ingest');
  const notice = span('ingest-notice', '实验性功能 · 正在开发中，不保证稳定性');
  notice.id = 'import-notice';
  m.d.setAttribute('aria-describedby', notice.id);
  m.h.querySelector('.spacer').after(notice);
  const source = div('ingest-source');
  const previous = div('ingest-previous');
  source.append(previous);
  function refresh(list) {
    previous.replaceChildren(
      ...list.map((job) =>
        option(
          '继续导入 · ' + job.source.split(/[\\/]/).pop(),
          job.source + ' → ' + job.parent,
          'History',
          () => start(false, job.id),
        ),
      ),
    );
  }
  refresh(jobs || (await invoke('pendingImport')));
  const buttons = div('ingest-actions');
  buttons.append(
    option('选择文件', 'ONS 游戏 ZIP、入口脚本或资源包', 'Files', () => start(false)),
    option('选择游戏文件夹', '扫描子目录及未引用的素材', 'FolderOpen', () => start(true)),
  );
  const guidance = div('hint');
  guidance.setAttribute('aria-live', 'polite');
  source.append(buttons, guidance);
  const opts = div('fields');
  source.append(opts);
  const format = field(opts, '脚本类型', 'auto', 'select', false, [
    ['auto', '自动识别'],
    ['ons', 'ONScripter'],
    ['kag', 'KRKR / KAG'],
    ['renpy', 'Ren’Py'],
  ]);
  const encoding = field(opts, '文本编码', 'auto', 'select', false, [
    ['auto', '自动识别'],
    ['gb18030', 'GB18030 / GBK'],
    ['shift_jis', 'Shift JIS'],
    ['utf8', 'UTF-8'],
    ['big5', 'Big5'],
    ['utf16-le', 'UTF-16 LE'],
    ['utf16-be', 'UTF-16 BE'],
  ]);
  const size = field(opts, '原作画布', 'auto', 'select', false, [
    ['auto', '自动 · 脚本声明或背景尺寸'],
    ...[
      '640,480',
      '800,600',
      '960,540',
      '1024,576',
      '1024,768',
      '1280,720',
      '1280,960',
      '1366,768',
      '1600,900',
      '1920,1080',
    ].map((v) => [v, v.replace(',', ' × ')]),
  ]);
  const voice = field(opts, '语音通道（可选）', '', 'number');
  voice.placeholder = '自动按路径识别';
  voice.min = 0;
  voice.max = 9999;
  const language = field(opts, '多语言场景 / 章节', 'cn', 'select', false, [
    ['cn', '简体中文'],
    ['jp', '日本語'],
    ['tw', '繁體中文'],
    ['en', 'English'],
  ]);
  const hint = div('ingest-language', '适用于 SCN 及可识别的多译本 ONS 章节表。普通剧本保留原文。');
  opts.append(hint);
  const mode = field(opts, '转译方式', 'hybrid', 'select', true, [
    ['hybrid', '混合转译 · 静态解析 + 变量与宏推演'],
    ['static', '静态转译 · 不推演变量与宏'],
    ['trace', '混合转译 + Ren’Py 实机记录'],
  ]);
  const observer = div('ingest-observer');
  const observerHint = div('hint', '选用可信项目的副本，将记录器放进 game。用原引擎试玩后，再选项目文件夹导入。仅补入记录值唯一的图片和音频，详见报告。');
  observer.append(observerHint, btn('导出记录器…', null, async () => {
    const saved = await invoke('exportObserver');
    if (saved) observerHint.textContent = '已导出至 ' + saved + '。试玩后确认 game 中出现 pymo-trace.jsonl，再导入项目。';
  }, 'borderBtn'));
  source.append(observer);
  mode.onchange = () => { observer.hidden = mode.value !== 'trace'; };
  format.onchange = () => {
    const kind = format.value;
    const canTrace = kind === 'auto' || kind === 'renpy';
    mode.options[2].disabled = !canTrace;
    if (!canTrace && mode.value === 'trace') mode.value = 'hybrid';
    mode.onchange();
    guidance.textContent = {
      auto: '可直接选一个 ONS 游戏 ZIP，或选择 0.utf、0.txt、first.ks、.ks.scn、.rpy 和资源包。Ren’Py 建议选项目根目录或 game 文件夹。',
      ons: '选择单个游戏 ZIP、游戏目录、0.utf、0.txt 或 NSA、SAR、NS2 包。自动合并同目录、同扩展名的编号剧本。EXE、DAT 仅用于定位目录。',
      kag: '选择 first.ks、.ks.scn 场景或 XP3 资源包。选 data.xp3 或游戏目录会同时扫描补丁包。EXE、TJS 仅用于定位目录。',
      renpy:
        '选择项目根目录、game 文件夹、.rpy 或标准未加密 RPA 2 / 3 资源包。会一并扫描 game 下的其他脚本。需要明文 .rpy，不反编译 .rpyc。',
    }[kind];
    voice.disabled = voice.parentElement.hidden = kind !== 'auto' && kind !== 'ons';
    language.parentElement.hidden = hint.hidden = kind === 'renpy';
    size.parentElement.classList.toggle('wide', kind === 'renpy');
  };
  format.onchange();
  const extra = el('input');
  extra.type = 'checkbox';
  extra.checked = true;
  source.append(
    put(
      el('label', 'checkline ingest-all'),
      extra,
      '一并导入素材目录和资源包里未被脚本引用的图片、音频、视频',
    ),
  );
  const dest = span('ellipsis', await invoke('importBase'));
  dest.title = dest.textContent;
  source.append(
    put(
      div('ingest-dest'),
      ico('FolderPlus'),
      put(div(''), el('b', '', '新建独立工程'), dest),
      btn(
        '更改位置',
        null,
        async () => {
          dest.title = dest.textContent = await invoke('importBase', { change: true });
        },
        'borderBtn',
      ),
    ),
  );
  const running = div('ingest-running'),
    phase = el('strong'),
    n = span('small'),
    bar = el('progress'),
    detail = div('hint ellipsis');
  running.append(put(div('row'), phase, div('spacer'), n), bar, detail);
  running.hidden = true;
  const cancel = m.add('取消', async () => {
    if (!busy) return m.close();
    cancel.disabled = true;
    cancel.textContent = '正在取消…';
    await invoke('cancelImport');
  });
  m.body.append(source, running);
  m.show();
  buttons.firstElementChild.focus();
  m.d.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  if (resumeId) await safe(() => start(false, resumeId))();
  async function start(directory, id) {
    if (busy) return;
    if (!voice.checkValidity()) throw Error('语音通道必须是 0 到 9999 的整数。');
    m.err.hidden = true;
    busy = true;
    source.hidden = true;
    running.hidden = false;
    m.h.lastElementChild.hidden = true;
    phase.textContent = id ? '正在继续上次导入' : '等待选择来源';
    detail.textContent = '导入完成后会自动打开新工程。';
    n.textContent = '';
    bar.removeAttribute('value');
    cancel.textContent = '取消并清除断点';
    const off = studio.onProgress((x) => {
      phase.textContent = x.phase;
      n.textContent = x.total ? x.done + ' / ' + x.total : '';
      if (x.total) {
        bar.max = x.total;
        bar.value = x.done;
      } else bar.removeAttribute('value');
      detail.title = detail.textContent = x.file || '正在处理…';
    });
    try {
      const res = await invoke(
        'autoImport',
        id
          ? { resumeId: id }
          : {
              directory,
              format: format.value,
              mode: mode.value,
              language: language.value,
              encoding: encoding.value,
              extras: extra.checked,
              size: size.value,
              voiceChannel: voice.disabled || voice.value === '' ? undefined : Number(voice.value),
            },
      );
      if (!res || res.cancelled) {
        if (res?.cancelled) toast('已取消导入。');
        return;
      }
      m.close();
      await setProject(res.project);
      importResult(res.summary);
    } finally {
      off();
      busy = false;
      cancel.disabled = false;
      cancel.textContent = '取消';
      source.hidden = false;
      running.hidden = true;
      m.h.lastElementChild.hidden = false;
      if (m.d.open) refresh(await invoke('pendingImport'));
    }
  }
}
function importResult(s) {
  const m = panel(s.scripts ? '已打开导入的工程' : '已打开素材工程', 'CircleCheck', 620);
  m.d.classList.add('ingest');
  const summary =
    s.kind +
    '  ·  ' +
    s.size.replace(',', ' × ') +
    '  ·  ' +
    s.scripts +
    ' 个剧本  ·  ' +
    s.added +
    ' 个素材';
  record(summary);
  m.body.append(el('b', '', summary), el('p', 'hint', project.root));
  if (s.reused) m.body.append(div('note', '断点续传：复用 ' + s.reused + ' 个已解包文件。'));
  const counts = div('ingest-counts');
  for (const [folder, [label, symbol]] of Object.entries(assetGroups))
    if (s.counts[folder])
      counts.append(put(span('row'), ico(symbol), label + ' ' + s.counts[folder]));
  m.body.append(counts);
  if (s.hybrid) {
    const h = s.hybrid;
    m.body.append(div('hint', '混合转译 · 求值 ' + h.resolved + ' 次 · 展开 ' + h.expanded + ' 次 · 未求值 ' + h.skipped + ' 次 · 实机补入 ' + h.observed + ' 处'));
  }
  if (s.pons) {
    const { chapters, dialogue, voices, language } = s.pons;
    const locale = {cn:'简体中文',en:'English',jp:'日本語',tw:'繁體中文'}[language] || language;
    m.body.append(
      div('hint', locale + ' · ' + chapters + ' 章 · ' + dialogue + ' 句对白 · ' + voices + ' 次语音'),
      div('hint', '按 F5 从主菜单连续阅读或选择章节。原版图形菜单改用文字选项，滤镜、音效通道及转场有简化。'),
    );
  }
  if (s.renpy) {
    const { files, labels, dialogue, voices, choices } = s.renpy;
    m.body.append(
      div(
        'hint',
        `${files} 个源文件 · ${labels} 个标签 · ${dialogue} 句对白 · ${voices} 句配音 · ${choices} 组选项`,
      ),
      div('hint', '请试玩核对分支、角色位置和转场。Python 代码、自定义界面和复杂动画需手工处理。'),
    );
  }
  if (s.stats) {
    const { scenes, dialogue, voices, choices, layerSets } = s.stats;
    m.body.append(
      div(
        'hint',
        scenes +
          ' 个场景 · ' +
          dialogue +
          ' 句对白 · ' +
          voices +
          ' 句配音 · ' +
          choices +
          ' 组选项 · ' +
          layerSets +
          ' 套立绘图层',
      ),
      div(
        'hint',
        '请试玩核对选项和角色位置。地图转为文字选项，立绘使用静态图层；自定义菜单、TJS 和镜头动画需要手工处理。',
      ),
    );
  }
  if (s.issueCount) {
    m.body.append(
      el(
        'b',
        'warn',
        '待核对 ' +
          s.issueCount +
          ' 项' +
          (s.issueCount > s.issues.length ? '（显示前 ' + s.issues.length + ' 项）' : ''),
      ),
      el('pre', '', s.issues.join('\n')),
    );
  } else if (s.scripts) m.body.append(div('note', '脚本与素材引用检查通过。按 F5 试玩，核对分支、画面和声音。'));
  else m.body.append(div('note', '已导入素材。请先在入口脚本中编写剧情，再按 F5 试玩。'));
  m.add('定位完整报告', () => invoke('showReport'), false, 'FileText');
  m.add('开始编辑', m.close, true, 'Pencil');
  m.show();
}
