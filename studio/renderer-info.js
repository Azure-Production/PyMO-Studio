'use strict';

function edenCredits(withCover = false) {
  const data = project.eden;
  const card = el('section', 'eden-credits');
  if (withCover) {
    const heading = gameBadge(
      'eden/icon.png',
      '内置示例 · ' + data.title,
      data.original + '　' + data.copyright,
    );
    card.append(heading);
  }
  card.append(el('strong', 'eden-translation', data.translation));
  const roles = el('dl');
  for (const [job, members] of data.roles) roles.append(el('dt', '', job), el('dd', '', members));
  card.append(roles, div('eden-notice', data.notice), div('eden-release', data.release));
  const links = div('eden-links');
  for (const [label, url] of data.sources) {
    const link = btn(label, 'ExternalLink', () => invoke('edenSource', { label }), 'eden-link');
    link.title = url;
    links.append(link);
  }
  card.append(links);
  return card;
}

function gameBadge(cover, name, author, empty = '') {
  const badge = div('game-badge');
  const image = el('img');
  image.src = cover || 'icon.png';
  image.alt = cover ? '游戏封面' : '暂无封面';
  image.onerror = () => {
    image.onerror = null;
    image.src = 'icon.png';
    image.alt = '暂无封面';
  };
  badge.append(image);
  const text = div('game-credit');
  text.append(el('strong', 'ellipsis', name || '未命名游戏'));
  if (author || empty) {
    const byline = el('small', 'ellipsis', author || empty);
    byline.title = byline.textContent;
    text.append(byline);
  }
  badge.append(text);
  return badge;
}

// Decode locally, apply camera orientation, keep alpha and fit the original ratio.
async function makeCover(file) {
  if (!file || !/^image\/(png|jpeg|webp|bmp)$/i.test(file.type))
    throw Error('请选择 PNG、JPG、WebP 或 BMP 图片。');
  if (file.size > 32 * 1024 * 1024) throw Error('图片超过 32 MB，请先缩小图片。');
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw Error('图片损坏或无法识别，请换一张图片。');
  }
  try {
    const scale = Math.min(1, 256 / Math.max(image.width, image.height));
    const canvas = el('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    image.close();
  }
}

function gameInfo() {
  const m = panel('游戏信息', 'BookImage', 646);
  m.d.classList.add('game-info');
  const { gametitle, gameauthor } = project.config;
  let cover = project.cover,
    loading = false;
  const grid = div('game-info-grid'),
    art = div('cover-col'),
    form = div('credit-col');
  const picker = el('input');
  picker.type = 'file';
  picker.accept = 'image/png,image/jpeg,image/webp,image/bmp';
  picker.hidden = true;
  const choose = () => picker.click();
  const tile = btn('', null, choose, 'cover-tile', '选择游戏封面');
  const pick = btn('选择图片', 'ImagePlus', choose, 'borderBtn');
  const remove = btn(
    '移除',
    'Trash2',
    () => {
      cover = null;
      update();
    },
    'cover-clear',
    '移除封面',
  );
  art.append(tile, put(div('cover-actions'), pick, remove));
  const title = field(form, '游戏标题', gametitle);
  const author = field(form, '署名', gameauthor || '');
  title.placeholder = '请输入游戏标题';
  author.placeholder = '作者、制作组或发行方（可选）';
  const preview = div('credit-preview');
  form.append(preview);
  grid.append(art, form);
  m.body.append(grid, picker);
  if (project.isEden) m.body.append(edenCredits());
  const readonly = project.readOnly;
  m.body.append(
    div(
      'game-tip',
      readonly
        ? '当前工程为只读。如需修改，请先另存可编辑副本。'
        : '可拖入或粘贴 PNG、JPG、WebP、BMP 图片。封面按原比例缩放，最长边 256 像素。',
    ),
  );
  function renderText() {
    put(preview, gameBadge(cover, title.value.trim(), author.value.trim(), '未署名'));
  }
  function update() {
    m.err.hidden = true;
    if (cover) {
      const img = el('img');
      img.alt = '游戏封面';
      img.onerror = () => put(tile, ico('ImageOff'), span('', '无法预览封面'));
      img.src = cover;
      put(tile, img);
    } else put(tile, ico('ImagePlus'), span('', readonly ? '暂无封面' : '点击或拖入封面'));
    pick.lastChild.textContent = cover ? '更换图片' : '选择图片';
    remove.disabled = !cover;
    renderText();
  }
  title.oninput = author.oninput = renderText;
  update();
  if (readonly) {
    title.readOnly = author.readOnly = tile.disabled = true;
    pick.hidden = remove.hidden = true;
    m.add('关闭', m.close, true);
    m.show();
    return;
  }
  const apply = async (saveAll) => {
    if (loading) return;
    requireWritable();
    const name = title.value.trim(),
      credit = author.value.trim();
    if (!name) {
      title.focus();
      throw Error('请填写游戏标题。');
    }
    if ([name, credit].some((s) => /[,\r\n]/.test(s)))
      throw Error('标题和署名中请使用中文逗号「，」。');
    if (/\\[rn]/.test(name)) throw Error('游戏标题不能包含换行标记，请把第二行内容填入署名。');
    const before = { config: { ...project.config }, cover: project.cover };
    const after = { config: { ...project.config, gametitle: name, gameauthor: credit }, cover };
    const restore = (state) => {
      project.config = { ...state.config };
      project.cover = state.cover;
      tree();
      caption();
      check();
    };
    const edited = name !== gametitle || credit !== gameauthor || cover !== before.cover;
    if (edited) {
      commitStructure('游戏信息', before, after, restore, name);
    }
    m.close();
    if (saveAll) await save();
    else if (edited) toast(shortcutText('游戏信息已应用，按 Ctrl+S 保存工程。'));
  };
  m.cancel();
  const applyBtn = m.add('应用', () => apply(false));
  const saveBtn = m.add('保存全部', () => apply(true), true, 'Save');
  const load = async (file) => {
    if (!file || loading) return;
    loading =
      tile.disabled =
      pick.disabled =
      remove.disabled =
      applyBtn.disabled =
      saveBtn.disabled =
        true;
    try {
      cover = await makeCover(file);
      if (m.d.open) update();
    } catch (e) {
      if (m.d.open) problem(e);
    } finally {
      loading = tile.disabled = pick.disabled = applyBtn.disabled = saveBtn.disabled = false;
      remove.disabled = !cover;
      picker.value = '';
    }
  };
  picker.onchange = () => load(picker.files[0]);
  ObjectMenus.bind(tile, () => [
    ObjectMenus.item(cover ? '更换图片…' : '选择图片…', choose, loading),
    ObjectMenus.item(
      '粘贴封面',
      () => {
        tile.focus();
        return invoke('editCommand', { command: 'paste' });
      },
      loading,
    ),
    ObjectMenus.item('移除封面', () => remove.click(), !cover || loading),
  ]);
  m.d.ondragover = (e) => {
    e.preventDefault();
    tile.classList.add('dragging');
  };
  m.d.ondragleave = (e) => {
    if (!m.d.contains(e.relatedTarget)) tile.classList.remove('dragging');
  };
  m.d.ondrop = (e) => {
    e.preventDefault();
    tile.classList.remove('dragging');
    load(e.dataTransfer.files[0]);
  };
  m.d.onpaste = (e) => {
    const file = e.clipboardData.files[0];
    if (file) {
      e.preventDefault();
      load(file);
    }
  };
  m.d.onkeydown = (e) => {
    if (e.isComposing || e.repeat) return;
    if (shortcutMod(e) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveBtn.click();
    } else if (e.key === 'Enter' && [title, author].includes(e.target)) applyBtn.click();
  };
  m.show();
  title.select();
}
