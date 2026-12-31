'use strict';

function compressionDialog() {
  const m = panel('压缩素材', 'FileArchive', 580);
  m.d.classList.add('compression-dialog');
  m.d.setAttribute('aria-label', '压缩素材');
  const settings = div('compression-settings');
  settings.append(
    el('p', '', (macStudio ? '使用 FFmpeg（可通过 Homebrew 安装）' : '使用内置 FFmpeg') +
      '创建一份压缩工程，包含当前编辑内容，原工程保持不变。'),
  );
  const picks = el('fieldset', 'compression-picks');
  picks.append(el('legend', '', '素材类型'));
  const types = [
    ['image', '图片', 'Image'],
    ['audio', '音频', 'AudioLines'],
    ['video', '视频', 'Film'],
  ].map(([key, name, icon]) => {
    const input = el('input');
    input.type = 'checkbox';
    input.value = key;
    input.checked = true;
    picks.append(put(el('label', 'compression-choice'), input, ico(icon), span('', name)));
    return input;
  });
  settings.append(picks);
  const preset = field(settings, '压缩预设', 'balanced', 'select', true, [
    ['quality', '优先画质和音质'],
    ['balanced', '均衡（推荐）'],
    ['small', '优先减小体积'],
  ]);
  settings.append(
    el(
      'p',
      'hint',
      '保留文件名、格式和像素尺寸。PNG、FLAC 无损压缩；JPEG 背景、MP3、Ogg Vorbis、MP4 按预设压缩。WAV、其他不支持的格式及 PAK 资源包保持原样。',
    ),
  );
  const running = div('compression-running');
  const phase = el('strong');
  const count = span('small');
  const bar = el('progress');
  bar.setAttribute('aria-label', '素材压缩进度');
  const detail = div('hint ellipsis');
  running.append(put(div('row'), phase, div('spacer'), count), bar, detail);
  phase.setAttribute('role', 'status');
  running.hidden = true;
  m.body.append(settings, running);
  let pending = false;
  let cancelling = false;
  const close = m.h.querySelector('button');
  const cancel = m.add('取消', async () => {
    if (!pending) return m.close();
    cancelling = true;
    cancel.disabled = true;
    cancel.textContent = '正在取消…';
    try {
      await invoke('cancelCompression');
    } catch (e) {
      cancelling = false;
      cancel.disabled = false;
      cancel.textContent = '取消压缩';
      throw e;
    }
  });
  const start = m.add(
    '选择输出目录',
    async () => {
      const selected = types.filter((x) => x.checked).map((x) => x.value);
      if (busy || !selected.length) return;
      pending = busy = true;
      cancelling = false;
      close.hidden = start.hidden = settings.hidden = m.err.hidden = true;
      cancel.disabled = true;
      running.hidden = false;
      phase.textContent = '等待选择输出目录';
      count.textContent = '';
      detail.title = detail.textContent = '请选择原工程之外的位置。';
      bar.removeAttribute('value');
      let started = false;
      const off = studio.onProgress((status) => {
        if (status.task !== 'compression') return;
        if (!started) {
          started = true;
          cancel.textContent = cancel.title = '取消压缩';
          cancel.setAttribute('aria-label', cancel.title);
          cancel.disabled = false;
          cancel.focus();
        }
        const label = status.phase === 'copy' ? '正在复制工程' : '正在压缩素材';
        if (phase.textContent !== label) phase.textContent = label;
        count.textContent = status.total > 0 ? status.done + ' / ' + status.total : '';
        if (status.total > 0) {
          bar.max = status.total;
          bar.value = status.done;
        } else bar.removeAttribute('value');
        detail.title = detail.textContent = status.file || '正在处理…';
      });
      let result;
      try {
        result = await invoke('compressAssets', {
          root: project.root,
          doc: doc(),
          options: { preset: preset.value, types: selected },
        });
      } finally {
        off();
        pending = busy = false;
        close.hidden = start.hidden = settings.hidden = false;
        cancel.disabled = false;
        cancel.textContent = cancel.title = '取消';
        cancel.setAttribute('aria-label', cancel.title);
        running.hidden = true;
        start.focus();
      }
      if (!result) {
        if (cancelling) toast('已取消压缩。');
        return;
      }
      m.close();
      compressionResult(result);
    },
    true,
    'FolderOpen',
  );
  for (const x of types) {
    x.onchange = () => {
      start.disabled = !types.some((item) => item.checked);
      start.title = start.disabled ? '请至少选择一种素材类型' : '选择输出目录';
    };
  }
  m.d.oncancel = (e) => {
    if (pending) e.preventDefault();
  };
  m.show();
  preset.focus();
}

function compressionBytes(n) {
  if (n < 1024) return n.toLocaleString('zh-CN') + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = 0;
  n /= 1024;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' ' + units[i];
}

function compressionResult(result) {
  const bytesSaved = result.beforeBytes - result.afterBytes;
  const title = result.failed ? '压缩完成，请核对提示' : '素材压缩完成';
  record(
    '素材压缩 · 已缩小 ' +
      result.compressed +
      ' 个 · 节省 ' +
      compressionBytes(bytesSaved) +
      ' · ' +
      result.path,
  );
  const m = panel(title, 'FolderCheck', 580);
  m.d.classList.add('compression-dialog', 'compression-result');
  m.d.setAttribute('aria-label', title);
  const summary = put(
    div('note compression-summary'),
    ico('FileArchive'),
    put(
      div(''),
      el('strong', '', '节省 ' + compressionBytes(bytesSaved)),
      div(
        'small',
        '已尝试压缩的散装素材：' +
          compressionBytes(result.beforeBytes) +
          ' → ' +
          compressionBytes(result.afterBytes),
      ),
    ),
  );
  const stats = div('compression-stats');
  for (const [n, label] of [
    [result.compressed, '已缩小'],
    [result.unchanged, '未缩小'],
    [result.failed, '失败并保留原文件'],
    [result.unsupported, '不支持的散装素材'],
    [result.packed, '原样保留的 PAK 包'],
  ]) {
    if (n || label === '已缩小') stats.append(span('', label + '：' + n));
  }
  m.body.append(
    summary,
    stats,
    el(
      'p',
      'hint',
      result.attempted
        ? '建议先打开副本试玩，再用它发布游戏。'
        : '没有找到可压缩的所选类型素材，副本仍可打开。',
    ),
    el('pre', 'compression-path', result.path),
  );
  if (result.issues.length) {
    const messages = result.issues.map(({ file, message }) => file + '：' + message);
    if (result.omittedIssues) messages.push('另有 ' + result.omittedIssues + ' 条提示未显示。');
    m.body.append(
      put(
        el('details', 'tools-detail'),
        el('summary', '', '查看未能压缩的文件'),
        el('pre', '', messages.join('\n')),
      ),
    );
  }
  m.add('完成', m.close);
  m.add('打开输出目录', () => invoke('showCompressedOutput'), false, 'FolderOpen');
  m.add(
    '在 Studio 中打开',
    async () => {
      if (!(await guard())) return;
      const pr = await invoke('openCompressedOutput');
      m.close();
      await setProject(pr);
    },
    true,
    'FolderInput',
  );
  m.show();
}
