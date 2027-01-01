'use strict';

function openReferences(initialAsset) {
  if (busy || playing || !project) return;
  const index = ProjectReferences.build(project);
  let savedIndex;
  const currentLine = rowNo();
  const m = panel('交叉引用', 'ListTree', 1010);
  m.d.classList.add('xref');
  const toolbar = div('xref-bar');
  const tabs = div('segments');
  const groups = el('select');
  groups.setAttribute('aria-label', '素材分类');
  groups.add(new Option('全部分类', ''));
  for (const [id, [name]] of Object.entries(assetGroups)) groups.add(new Option(name, id));
  const usage = el('select');
  usage.setAttribute('aria-label', '使用情况');
  usage.add(new Option('全部素材', ''));
  usage.add(new Option('有引用', 'used'));
  usage.add(new Option('无引用', 'free'));
  usage.add(new Option('缺失', 'missing'));
  toolbar.append(tabs, div('spacer'), groups, usage);
  const left = div('xref-pane'),
    right = div('xref-pane');
  const names = query(left, '查找名称或分类');
  const search = query(right, '筛选剧本、行号、指令或正文');
  const list = div('xref-list'),
    results = div('xref-list');
  const counts = div('xref-label'),
    summary = div('xref-label');
  left.append(counts, list);
  right.append(summary, results);
  m.body.append(toolbar, put(div('xref-columns'), left, right));
  const note = span('small');
  note.setAttribute('role', 'status');
  m.foot.append(note, div('spacer'));
  const rename = m.add('改名', () => modify(false), false, 'Pencil');
  const remove = m.add('删除素材', () => modify(true), false, 'Trash2');
  remove.classList.add('bad');
  const jumpButton = m.add('跳转到该行', navigate, true, 'CornerDownRight');
  let category,
    selected,
    target,
    objects = [];
  const categories = [
    ['media', '素材'],
    ['labels', '标签'],
    ['speakers', '说话人'],
  ];
  for (const [id, text] of categories) {
    const button = btn(text, null, () => chooseCategory(id));
    button.dataset.type = id;
    tabs.append(button);
  }

  // Keep DOM size bounded even when a voice archive has tens of thousands of files.
  function populate(host, rows, render, empty) {
    host.replaceChildren();
    host.scrollTop = 0;
    if (!rows.length) {
      host.append(div('empty', empty));
      return;
    }
    let cursor = 0;
    function more() {
      const part = document.createDocumentFragment();
      const end = Math.min(cursor + 100, rows.length);
      for (; cursor < end; cursor++) part.append(render(rows[cursor]));
      if (cursor < rows.length) {
        const next = btn(
          '显示更多 · ' + cursor + ' / ' + rows.length,
          'ChevronDown',
          () => {
            next.remove();
            more();
          },
          'xref-next',
        );
        part.append(next);
      }
      host.append(part);
    }
    more();
  }

  function navigate() {
    if (!target) return;
    m.close();
    if (board) setMode(false);
    jump(target.file, target.line);
  }
  function highlight(host, b) {
    host.querySelector('.active')?.classList.remove('active');
    b.classList.add('active');
  }
  function showRows() {
    const needle = search.value.trim().toLowerCase();
    const rows = (selected?.rows || []).filter(
      (row) =>
        !needle ||
        (row.file + '.txt:' + row.line + ' ' + row.role + ' ' + row.raw)
          .toLowerCase()
          .includes(needle),
    );
    target = rows[0];
    jumpButton.disabled = !target;
    const label = selected ? selected.title + ' · ' + rows.length + ' 行' : '引用位置';
    summary.replaceChildren(span('ellipsis', label), span('small', '双击或按 Enter 跳转'));
    summary.title = label;
    populate(
      results,
      rows,
      (row) => {
        const loc = row.file + '.txt:' + row.line;
        const b = btn(
          '',
          null,
          () => {
            target = row;
            highlight(results, b);
          },
          'xref-hit',
          loc + '  ' + row.raw,
        );
        b.append(
          span('ellipsis', loc),
          span('ellipsis xref-role', row.role),
          span('ellipsis', row.raw),
        );
        b.ondblclick = navigate;
        ObjectMenus.bind(b, () => ObjectMenus.location(row.file, row.line, row.raw, m.close));
        b.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            target = row;
            navigate();
          }
        };
        if (target === row) b.classList.add('active');
        return b;
      },
      needle ? '没有符合筛选条件的行。' : selected ? '当前剧本中没有引用。' : '请从左侧选择一项。',
    );
  }
  function select(row) {
    selected = row;
    const isMedia = category === 'media';
    let reason = isMedia && row ? ProjectReferences.blockReason(project, row.asset, index) : '';
    if (isMedia && row && !reason && dirty()) {
      savedIndex ??= ProjectReferences.build({ ...project, ...saved });
      if (ProjectReferences.blockReason(project, row.asset, savedIndex)) {
        reason = '已保存的剧本仍有引用，请先保存修改。';
      }
    }
    rename.hidden = remove.hidden = !isMedia;
    rename.disabled = remove.disabled = !row || !!reason;
    note.textContent =
      reason ||
      (isMedia && row ? '改名或删除后可按 Ctrl+Z 撤销。' : '包含所有剧本中尚未保存的修改。');
    search.value = '';
    showRows();
  }
  function filterObjects() {
    const needle = names.value.trim().toLowerCase();
    const matches = objects.filter((row) => {
      if (needle && !row.title.toLowerCase().includes(needle)) return false;
      if (category !== 'media') return true;
      if (groups.value && row.folder !== groups.value) return false;
      if (usage.value === 'missing') return !row.asset;
      if (usage.value === 'free') return !row.rows.length;
      return usage.value !== 'used' || row.rows.length > 0;
    });
    counts.replaceChildren(span('', '名称 · ' + matches.length), span('', '行数'));
    select(matches[0]);
    populate(
      list,
      matches,
      (row) => {
        const b = btn(
          '',
          null,
          () => {
            highlight(list, b);
            select(row);
          },
          'xref-item',
          row.title,
        );
        b.append(span('ellipsis', row.title), span('xref-count', row.rows.length));
        ObjectMenus.bind(b, () => {
          const { item, copyItem } = ObjectMenus;
          const results = [
            item('查看引用', () => b.click()),
            copyItem('复制名称', row.name),
            item(
              '复制全部引用',
              () =>
                StudioContext.copy(
                  row.rows.map((hit) => hit.file + '.txt:' + hit.line + '　' + hit.raw).join('\n'),
                ),
              !row.rows.length,
            ),
          ];
          if (row.asset) {
            const blocked =
              !!ProjectReferences.blockReason(project, row.asset, index) ||
              (dirty() &&
                !!ProjectReferences.blockReason(
                  project,
                  row.asset,
                  (savedIndex ??= ProjectReferences.build({ ...project, ...saved })),
                ));
            results.push(
              null,
              item('预览素材', () => showAsset(row.asset, m)),
              item(
                '素材改名…',
                () => {
                  b.click();
                  rename.click();
                },
                blocked,
              ),
              item(
                '删除素材…',
                () => {
                  b.click();
                  remove.click();
                },
                blocked,
              ),
            );
          }
          return results;
        });
        if (row === selected) b.classList.add('active');
        return b;
      },
      '没有匹配项。',
    );
  }
  function chooseCategory(id, initial) {
    category = id;
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.type === id);
    groups.hidden = usage.hidden = id !== 'media';
    names.value = groups.value = usage.value = '';
    objects = [];
    for (const obj of index[id].values()) {
      if (id !== 'media') {
        objects.push({ ...obj, title: obj.file ? obj.file + ' / ' + obj.name : obj.name });
        continue;
      }
      const prefix = assetGroups[obj.folder][0] + ' / ';
      if (!obj.files.length) objects.push({ ...obj, title: prefix + obj.name + '（缺失）' });
      for (const asset of obj.files) objects.push({ ...obj, asset, title: prefix + asset.file });
    }
    const pos = initial
      ? objects.findIndex((o) => o.asset === initial)
      : objects.findIndex((o) =>
          o.rows.some((row) => row.file === file && row.line === currentLine),
        );
    if (pos > 0) objects.unshift(...objects.splice(pos, 1));
    filterObjects();
  }
  async function modify(deleting) {
    const asset = selected?.asset;
    const reason = ProjectReferences.blockReason(project, asset, index);
    if (reason) throw Error(reason);
    const popup = panel(deleting ? '删除素材' : '素材改名', deleting ? 'Trash2' : 'Pencil', 460);
    const path = asset.folder + '/' + asset.file;
    popup.body.append(el('p', '', path + ' · 当前剧本中无引用。'));
    const name = deleting ? null : field(popup.body, '新名称（不含扩展名）', asset.name);
    popup.body.append(
      div(
        'hint',
        deleting
          ? '仅移除工程内的文件，保留导入来源。可按 Ctrl+Z 撤销。'
          : '扩展名保持不变。可按 Ctrl+Z 撤销。',
      ),
    );
    popup.cancel();
    const confirm = popup.add(
      deleting ? '确认删除' : '确认改名',
      async () => {
        confirm.disabled = true;
        try {
          if (deleting) await deleteAsset(asset);
          else await renameAsset(asset, name.value.trim());
          popup.close();
          m.close();
        } finally {
          confirm.disabled = false;
        }
      },
      true,
    );
    popup.show();
    name?.select();
  }
  names.oninput = groups.onchange = usage.onchange = filterObjects;
  search.oninput = showRows;
  chooseCategory('media', initialAsset);
  m.show();
}

window.addEventListener(
  'keydown',
  (e) => {
    if (
      e.isComposing ||
      !shortcutMod(e) ||
      !e.shiftKey ||
      e.key.toLowerCase() !== 'f' ||
      document.querySelector('dialog[open]') ||
      playing
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) safe(() => act('references'))();
  },
  true,
);
