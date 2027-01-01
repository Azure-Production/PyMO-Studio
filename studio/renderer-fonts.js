'use strict';

function fontEditor({ tour = false, onClose, sampleText = '', sampleSpeaker = '' } = {}) {
  const m = panel('字体编辑', 'Type', 850);
  m.d.classList.add('font-editor');
  const { config } = project;
  const readonly = project.readOnly || tour;
  let font = project.font,
    current,
    loading = false;
  const color = StageFonts.hex(config.textcolor) || '#FFFFFF';
  const controls = div('font-controls');
  const family = fontPicker(controls, config.pymostudio_font, readonly && !tour, () =>
    updateFace(),
  );
  const note = div('hint');
  const pick = el('input');
  pick.type = 'file';
  pick.hidden = true;
  pick.accept = '.ttf,font/ttf';
  const load = btn('导入 TTF…', 'FileUp', () => pick.click(), 'borderBtn');
  const remove = btn(
    '移除工程字体',
    'X',
    () => {
      font = null;
      updateFace();
    },
    'borderBtn',
  );
  const fontLabel = span('hint');
  const familyButtons = put(div('font-file'), load, remove, fontLabel, pick);
  const sizes = div('font-size-row');
  const size = field(sizes, '基准字号（6–96）', config.fontsize, 'number');
  Object.assign(size, { id: 'font-size', min: '6', max: '96', step: '1' });
  const slider = field(sizes, '拖动调整字号', config.fontsize, 'range');
  Object.assign(slider, { min: '6', max: '96', step: '1' });
  slider.value = size.value;
  function colors(label, raw, id) {
    const group = el('fieldset', 'font-colors');
    const row = div('font-color-row');
    const value = field(row, label + '色号', raw);
    Object.assign(value, { id, maxLength: 7, placeholder: '#RRGGBB' });
    const picker = field(row, label + '拾色器', StageFonts.hex(raw) || color, 'color');
    const palette = div('font-palette');
    const set = (next) => {
      value.value = next;
      redraw();
    };
    for (const hex of [
      '#FFFFFF',
      '#20263A',
      '#FFC8D6',
      '#FF9E7A',
      '#FFDD86',
      '#B5EDC5',
      '#9BE9FF',
      '#BACBFF',
      '#D8BCFF',
    ]) {
      const swatch = btn('', null, () => set(hex), 'font-swatch', label + ' ' + hex);
      swatch.style.setProperty('--swatch', hex);
      palette.append(swatch);
    }
    group.append(el('legend', '', label), row, palette);
    value.oninput = redraw;
    picker.oninput = () => set(picker.value.toUpperCase());
    if (readonly && !tour)
      for (const node of group.querySelectorAll('input,button')) node.disabled = true;
    return { group, value, picker };
  }
  const dialogue = colors('对白颜色', color, 'font-text-color');
  const name = colors('姓名颜色', StageFonts.hex(config.pymostudio_namecolor), 'font-name-color');
  name.value.placeholder = '留空跟随对白';
  const inherit = btn(
    '跟随对白',
    null,
    () => {
      name.value.value = '';
      redraw();
    },
    'borderBtn',
  );
  name.group.append(inherit);
  const preview = el('section', 'font-preview-column');
  const defaultSample = '今天的故事，从这里开始。 Aa 123';
  const sample = field(
    preview,
    '试排文字',
    sampleText
      .slice(0, 500)
      .replace(/\\[rn]/g, '\n')
      .trim() || defaultSample,
    'textarea',
    true,
  );
  sample.id = 'font-sample';
  sample.rows = 2;
  sample.maxLength = 500;
  const previewName = div('font-preview-name', sampleSpeaker.slice(0, 40).trim() || '说话人');
  const previewText = div('font-preview-text');
  const demo = put(div('font-preview'), previewName, previewText);
  const sampleField = sample.parentElement;
  m.body.append(controls, preview);
  controls.append(
    familyButtons,
    note,
    sizes,
    put(div('font-colors-grid'), dialogue.group, name.group),
  );
  preview.prepend(el('strong', '', '实时预览'), demo);
  sampleField.classList.add('font-sample-field');
  function redraw() {
    const textHex = StageFonts.hex(dialogue.value.value),
      nameHex = StageFonts.hex(name.value.value);
    dialogue.value.setAttribute('aria-invalid', String(!textHex));
    name.value.setAttribute('aria-invalid', String(!!name.value.value.trim() && !nameHex));
    if (textHex) dialogue.picker.value = textHex;
    name.picker.value = nameHex || textHex || color;
    demo.style.fontSize = Math.min(96, Math.max(6, size.valueAsNumber || 16)) + 'px';
    previewName.style.color = nameHex || textHex || color;
    previewText.style.color = textHex || color;
    previewText.textContent = sample.value || defaultSample;
  }
  function updateFace(preloaded) {
    current?.release();
    current = preloaded || StageFonts.acquire(family.value, font);
    const selected = current;
    demo.style.fontFamily = selected.family;
    fontLabel.textContent = font ? '工程内：system/default.ttf' : '尚未导入工程字体';
    remove.disabled = !font || loading || readonly;
    note.textContent =
      family.value === 'auto'
        ? '优先使用工程 TTF；未导入时使用微软雅黑。'
        : '此选项使用本机字体，不会随工程复制；玩家未安装时会使用备用字体。';
    selected.ready?.then((ok) => {
      if (!ok && selected === current) note.textContent = '工程字体无法加载，预览已使用备用字体。';
    });
  }
  const writable = !readonly;
  const primary = m.add(
    writable ? '应用字体' : tour ? '返回向导' : '关闭',
    () => {
      if (!writable) return m.close();
      requireWritable();
      const n = size.valueAsNumber,
        textHex = StageFonts.hex(dialogue.value.value);
      const nameHex = StageFonts.hex(name.value.value);
      if (!Number.isInteger(n) || n < 6 || n > 96)
        throw Error('请输入 6 至 96 之间的整数作为字号。');
      if (!textHex || (!nameHex && name.value.value.trim()))
        throw Error('颜色请输入 #RRGGBB（如 #F8DDA0）或三位简写。');
      const patch = { fontsize: String(n), textcolor: textHex };
      if (family.value !== 'auto' || config.pymostudio_font !== undefined)
        patch.pymostudio_font = family.value;
      if (nameHex || config.pymostudio_namecolor !== undefined)
        patch.pymostudio_namecolor = nameHex;
      const after = { config: { ...config, ...patch }, font };
      if (font !== project.font || Object.keys(patch).some((key) => patch[key] !== config[key])) {
        commitStructure('编辑字体', { config, font: project.font }, after, (state) => {
          project.config = { ...state.config };
          project.font = state.font;
          refreshConfig({ keepInspector: true });
        });
        toast(shortcutText('字体设置已应用，按 Ctrl+S 保存工程。'));
      }
      m.close();
    },
    true,
  );
  if (writable) m.foot.prepend(btn('取消', null, m.close, 'borderBtn'));
  if (tour) {
    m.body.prepend(
      div(
        'note font-tour-note',
        '试试切换字体、拖动字号或选一个颜色。此向导中的试排不会改动工程。',
      ),
    );
    load.hidden = remove.hidden = true;
  } else {
    const scope = div(
      'note font-scope-note',
      '字体、字号和颜色应用于整个游戏工程。选中的文字仅用于试排。',
    );
    scope.id = 'font-scope';
    m.d.setAttribute('aria-describedby', scope.id);
    m.body.prepend(scope);
    if (!writable) {
      for (const node of [size, slider, load, remove, inherit]) node.disabled = true;
    }
  }
  size.oninput = () => {
    slider.value = size.value;
    redraw();
  };
  slider.oninput = () => {
    size.value = slider.value;
    redraw();
  };
  sample.oninput = redraw;
  pick.onchange = safe(async () => {
    const file = pick.files[0];
    pick.value = '';
    if (!file) return;
    if (!/\.ttf$/i.test(file.name) || file.size > 32 * 1024 * 1024 || file.size < 12)
      throw Error('请选择不超过 32 MB 的 TTF 字体。');
    primary.disabled = load.disabled = remove.disabled = loading = true;
    m.err.hidden = true;
    let candidate;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (new DataView(bytes.buffer).getUint32(0) !== 0x00010000)
        throw Error('请选择 TrueType (.ttf) 字体。');
      const encoded = bytes.toBase64();
      candidate = StageFonts.acquire('auto', encoded);
      if (candidate.ready && !(await candidate.ready))
        throw Error('字体无法读取，请换一个 TTF 文件。');
      if (!m.d.open) return;
      font = encoded;
      family.value = 'auto';
      updateFace(candidate);
      candidate = null;
    } finally {
      candidate?.release();
      primary.disabled = load.disabled = loading = false;
      remove.disabled = !font;
    }
  });
  m.d.addEventListener('close', () => {
    current?.release();
    current = null;
    onClose?.();
  });
  redraw();
  updateFace();
  if (!writable && !tour) remove.disabled = true;
  m.show();
}
