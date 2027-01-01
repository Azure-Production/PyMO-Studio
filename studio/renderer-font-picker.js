'use strict';

let windowsFontRequest;
function installedFamilies(refresh) {
  if (!windowsFontRequest || refresh) {
    windowsFontRequest = invoke('windowsFonts').then((fonts) => {
      const result = new Map();
      for (const { name, aliases } of fonts) {
        if (!name || name.startsWith('@') || StageFonts.systemName('win:' + name) !== name)
          continue;
        const all = [...new Set([name, ...aliases])];
        const zh = all.find((s) => /[\u3400-\u9fff]/.test(s));
        const label = zh && zh !== name ? zh + ' · ' + name : name;
        result.set('win:' + name, { label, names: all.map((s) => s.toLowerCase()) });
      }
      return new Map([...result].sort((a, b) => a[1].label.localeCompare(b[1].label, 'zh-CN')));
    });
  }
  return windowsFontRequest;
}

function fontPicker(parent, initial, disabled, onChange) {
  const root = div('font-picker');
  const input = el('input');
  input.id = 'font-family';
  input.type = 'text';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.placeholder = macStudio ? '搜索常用字体' : '搜索字体中文名或英文名';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'font-results');
  input.setAttribute('aria-expanded', 'false');
  const label = el('label', '', '字体');
  label.htmlFor = input.id;
  const status = span('small');
  status.setAttribute('role', 'status');
  const list = div('font-results');
  list.id = 'font-results';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', '字体列表');
  list.hidden = true;
  const presets = new Map(StageFonts.presets);
  let installed = new Map(),
    ready = false,
    loading = false,
    typed = false,
    active;
  let value = presets.has(initial) || StageFonts.systemName(initial) ? initial : 'auto';
  const toggle = ib('ChevronDown', '展开或收起字体列表', () => {
    input.focus();
    if (list.hidden) open();
    else close();
  });
  const reload = ib('RefreshCw', '刷新 Windows 已安装字体', () => load(true));
  input.disabled = toggle.disabled = disabled;
  reload.hidden = disabled || macStudio;
  root.append(
    put(div('row'), label, div('spacer'), status, reload),
    put(div('font-combo'), input, toggle, list),
  );
  parent.append(root);

  function sync() {
    if (!typed)
      input.value =
        presets.get(value) || installed.get(value)?.label || StageFonts.systemName(value);
    input.title = input.value;
    status.textContent = macStudio ? 'macOS 常用字体' : loading
      ? '正在读取 Windows 字体…'
      : !ready
        ? '无法读取本机字体，可刷新重试'
        : StageFonts.systemName(value) && !installed.has(value)
          ? '本机未安装，将使用备用字体'
          : 'Windows 已安装 ' + installed.size + ' 种字体';
  }
  function close() {
    typed = false;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    sync();
  }
  function choose(id) {
    value = id;
    close();
    onChange();
  }
  function highlight(row, scroll = true) {
    active?.classList.remove('active');
    active = row;
    if (!row) return input.removeAttribute('aria-activedescendant');
    row.classList.add('active');
    input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }
  function render() {
    const term = typed ? input.value.trim().toLowerCase() : '';
    list.replaceChildren();
    let selected,
      exact,
      count = 0;
    function section(title, entries) {
      let heading = false;
      for (const [id, data] of entries) {
        const text = data.label || data;
        const names = data.names || [text.toLowerCase()];
        if (term && !names.some((name) => name.includes(term))) continue;
        if (!heading) list.append(div('font-heading', title));
        heading = true;
        const row = div('font-option');
        row.id = 'font-result-' + count++;
        row.dataset.font = id;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(value === id));
        const name = span('ellipsis', text);
        name.style.fontFamily = StageFonts.acquire(id).family;
        row.append(name);
        if (value === id) {
          selected = row;
          row.append(ico('Check'));
        }
        row.onpointermove = () => highlight(row, false);
        row.onclick = () => choose(id);
        list.append(row);
        if (term && !exact && names.includes(term)) exact = row;
      }
    }
    if (term) section('Windows 已安装', installed);
    section('常用预设', presets);
    if (!term) section('Windows 已安装', installed);
    if (!count) list.append(div('font-heading', loading ? '正在读取字体…' : '没有匹配的字体'));
    highlight(exact || (!term && selected) || list.querySelector('[role=option]'));
  }
  function open() {
    if (!typed) input.select();
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    render();
  }
  async function load(refresh) {
    reload.disabled = loading = true;
    sync();
    try {
      installed = await installedFamilies(refresh);
      ready = true;
    } catch {
      ready = false;
    } finally {
      reload.disabled = loading = false;
      sync();
      if (root.isConnected && !list.hidden) render();
    }
  }
  list.onmousedown = toggle.onmousedown = (event) => event.preventDefault();
  input.onfocus = () => input.select();
  input.onclick = () => {
    if (list.hidden) open();
  };
  input.oninput = () => {
    typed = true;
    open();
  };
  input.onblur = close;
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) return open();
      const rows = [...list.querySelectorAll('[role=option]')];
      const index = rows.indexOf(active) + (event.key === 'ArrowDown' ? 1 : -1);
      if (rows[index]) highlight(rows[index]);
    } else if (!list.hidden && ['Escape', 'Enter'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Enter' && active) choose(active.dataset.font);
      else close();
    }
  };
  if (macStudio) sync();
  else load(false);
  return {
    get value() {
      return value;
    },
    set value(id) {
      value = id;
      close();
    },
  };
}
