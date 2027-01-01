// PyMO Studio · command, scene and variable inspectors. UI helpers are in ui.js.
(function () {
  'use strict';
  const anchors = ['左上', '顶中', '右上', '中心', '左下', '底中', '右下'].map((s, i) => [String(i), s]);
  const loops = [['0', '仅一次'], ['1', '循环播放']];
  const system = { bg: 'bg', movie: 'video', bgm: 'bgm', se: 'se', vo: 'voice' };
  const value = control => control.value.trim();
  const plain = control => {
    const s = value(control);
    if (s.includes(',') || /[\r\n]/.test(s)) {
      control.focus();
      throw Error('参数不能包含半角逗号或换行。');
    }
    return s;
  };
  const text = s => document.createTextNode(s);
  const group = () => div('fields');
  const lineButton = (file, no, jump, hint) => {
    const button = btn('L' + no, 'CornerUpLeft', () => jump(file, no), 'small', hint || '转到第 ' + no + ' 行');
    button.style.cssText = 'padding:4px 5px;color:var(--blue);font-variant-numeric:tabular-nums';
    return button;
  };
  const title = (host, icon, label, tag) => {
    const h = put(div('commandTitle'), ico(icon), span('ellipsis', label));
    if (tag) h.append(span('cmdTag ellipsis', tag));
    host.append(h);
    return h;
  };
  const hint = (host, message) => {
    const h = div('hint', message);
    h.style.overflowWrap = 'anywhere';
    host.append(h);
    return h;
  };
  const row = () => {
    const r = div('insActions');
    r.style.flexWrap = 'wrap';
    return r;
  };
  function number(box, label, initial, min, max, step = 'any') {
    const control = field(box, label, initial, 'number');
    if (min != null) control.min = min;
    if (max != null) control.max = max;
    control.step = step;
    control.required = true;
    return control;
  }
  function nameField(box, label, initial, wide = false) {
    const control = field(box, label, initial, 'text', wide);
    control.required = true;
    control.pattern = '.*\\S.*';
    return control;
  }
  function select(box, label, initial, options, wide = false) {
    const control = field(box, label, initial, 'select', wide, options);
    control.required = true;
    return control;
  }
  let sequence = 0;
  function suggest(control, names) {
    if (!names.length) return control;
    const data = el('datalist');
    data.id = 'inspector-items-' + ++sequence;
    const add = prefix => {
      const q = String(prefix || '').toLowerCase();
      const frag = document.createDocumentFragment();
      let count = 0;
      for (const item of names) {
        if (q && !item.toLowerCase().includes(q)) continue;
        const op = el('option');
        op.value = item;
        frag.append(op);
        if (++count === 180) break;
      }
      data.replaceChildren(frag);
    };
    add('');
    if (names.length > 180) control.addEventListener('input', () => add(control.value));
    control.parentElement.append(data);
    control.setAttribute('list', data.id);
    control.autocomplete = 'off';
    return control;
  }
  function asset(box, folder, initial, ctx, wide = true, label) {
    const items = ctx.project.assets.filter(item => item.folder === folder).map(item => item.name);
    if (folder === 'chara') items.push('NULL');
    const control = suggest(nameField(box, label || assetGroups[folder][0] + '素材', initial || '', wide), items);
    control.placeholder = '输入或选择资源名';
    return control;
  }
  function applyAction(box, area, action, label = '应用') {
    const apply = btn(label, 'Check', () => {
      for (const input of box.querySelectorAll('input,textarea,select')) {
        if (!input.reportValidity()) return;
      }
      return action();
    }, 'fill', shortcutText(label + '  Ctrl+Enter'));
    apply.setAttribute('aria-label', label);
    area.append(apply);
    box.addEventListener('keydown', event => {
      if (event.key === 'Enter' && shortcutMod(event) && !event.isComposing && !event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        apply.click();
      }
    });
    return apply;
  }

  // When the caret is on an option, edit the owning #sel. Don't swallow a
  // subsequent command if an incomplete menu declares too many lines.
  function selectedMenu(lines, line) {
    for (let i = line - 1; i >= 0 && i >= line - 4097; i--) {
      if (!lines[i].trim().startsWith('#')) continue;
      const { key, args } = parseLine(lines[i]);
      if (key !== 'sel') break;
      const count = /^\d+$/.test(args[0]) ? Math.min(+args[0], 4096) : 0;
      if (i + count < line - 1) break;
      let end = i;
      while (end < i + count && end + 1 < lines.length && !lines[end + 1].trim().startsWith('#')) end++;
      return { from: i + 1, to: end + 1, options: lines.slice(i + 1, end + 1).map(s => s.trim()) };
    }
    return null;
  }
  function validateChange(ctx, from, to, str, label) {
    const { lines, file, project } = ctx;
    const now = project.scripts[file]?.split(/\r?\n/);
    if (!now || now.slice(from - 1, to).join('\n') !== lines.slice(from - 1, to).join('\n')) {
      throw Error('原文已更改，请重新选择目标行。');
    }
    if (!str || str.includes('\0')) throw Error('请输入有效内容。');
    return ctx.replace(from, to, str, label ? { kind: 'structure', label } : undefined);
  }
  function editDialogue(ctx, fields, heading, args) {
    const speaker = field(fields, '说话人', args.length > 1 ? args[0] : '', 'text', true);
    speaker.dataset.gameText = 'speaker';
    speaker.placeholder = '留空表示旁白';
    const names = new Set();
    for (const line of ctx.lines) {
      const m = /^\s*#say\s+([^,]+),/.exec(line);
      if (m) names.add(m[1].trim());
      if (names.size >= 150) break;
    }
    suggest(speaker, [...names]);
    const content = field(fields, '正文', (args.length > 1 ? args.slice(1).join('，') : args[0] || '').replace(/\\r/g, '\n'), 'textarea', true);
    content.dataset.gameText = 'body';
    content.rows = 3;
    content.required = true;
    content.placeholder = '输入对白或旁白';
    const status = span('small');
    status.style.cssText = 'font-weight:400;white-space:nowrap;margin-left:auto';
    heading.append(status);
    const update = () => { status.textContent = Array.from(content.value.replace(/\s|\\[rn]/g, '')).length + ' 字'; };
    content.oninput = update;
    update();
    return () => {
      const actor = cleanField(speaker.value), body = cleanField(content.value);
      if (!body) throw Error('对白正文不能为空。');
      return '#say ' + (actor ? actor + ',' : '') + body;
    };
  }
  function editMenu(ctx, fields, heading, args) {
    const { menu } = ctx;
    const content = field(fields, '选项文字 · 每行一项', menu.options.join('\n'), 'textarea', true);
    content.rows = Math.max(3, Math.min(7, menu.options.length));
    content.required = true;
    const images = field(fields, '提示图前缀（可选）', args[1] || '', 'text', true);
    images.placeholder = 'HINT_NONE';
    const status = span('small');
    status.style.cssText = 'margin-left:auto;font-weight:400;white-space:nowrap';
    heading.append(status);
    const items = () => content.value.trim().split(/\r?\n/).map(s => s.trim());
    const update = () => { status.textContent = items().filter(Boolean).length + ' 项'; };
    content.oninput = update;
    update();
    return () => {
      const choices = items();
      if (choices.length > 4096 || choices.some(s => !s || s[0] === '#')) throw Error('每行请输入一个选项，不能有空行或以 # 开头。');
      const img = plain(images);
      if (choices.length !== +args[0]) toast('选项数量已改变，请核对后续 FSEL 跳转。');
      return ['#sel ' + choices.length + (img ? ',' + img : ''), ...choices].join('\n');
    };
  }
  function editPositioned(ctx, fields, key, args) {
    const count=+args[0], values=args.slice(), controls=new Map();
    const textMenu=key==='select_text'||key==='select_var';
    if(textMenu) {
      const start=args.length-6;
      ['左边界 %','上边界 %','右边界 %','下边界 %'].forEach((label,i)=>{
        controls.set(start+i,number(fields,label,args[start+i]));
      });
      const color=field(fields,'文字颜色',args.at(-2),'color');color.style.height='34px';
      controls.set(args.length-2,color);
    } else if(key==='select_img') controls.set(1,asset(fields,'system',args[1],ctx,true,'按钮图集'));
    controls.set(args.length-1,number(fields,'初选序号（从 0 起）',args.at(-1),-1,count-1,'1'));
    for(let i=0;i<count;i++) {
      const label='第 '+(i+1)+' 项';
      if(textMenu){
        const conditional=key==='select_var', j=1+i*(conditional?2:1);
        controls.set(j,nameField(fields,label,args[j],!conditional));
        if(conditional)controls.set(j+1,nameField(fields,'显示条件',args[j+1]));
      } else {
        const atlas=key==='select_img', j=2+i*(atlas?3:4);
        if(!atlas)controls.set(j-1,asset(fields,'system',args[j-1],ctx,true,label+' · 图片'));
        controls.set(j,number(fields,label+' X %',args[j]));
        controls.set(j+1,number(fields,label+' Y %',args[j+1]));
        controls.set(j+2,nameField(fields,'可用条件',args[j+2],true));
      }
    }
    return ()=>{
      for(const [i,input] of controls)values[i]=plain(input);
      if(textMenu && (+values.at(-6)>=+values.at(-4)||+values.at(-5)>=+values.at(-3)))throw Error('请让右、下边界分别大于左、上边界。');
      return '#'+key+' '+values.join(',');
    };
  }
  function editBackground(ctx, fields, args) {
    const bg = asset(fields, 'bg', args[0], ctx);
    const transitions = [['BG_ALPHA', '交叉淡化'], ['BG_FADE', '淡出 / 淡入'], ['BG_NOFADE', '直接切换']];
    for (const item of ctx.project.assets.filter(a => a.folder === 'system').slice(0, 180)) transitions.push([item.name, '遮罩 · ' + item.name]);
    const transition = select(fields, '转场方式', args[1] || 'BG_ALPHA', transitions);
    const duration = suggest(nameField(fields, '时长（毫秒）', args[2] || '300'), ['0', '300', '500', '1000', 'BG_VERYFAST', 'BG_NORMAL', 'BG_SLOW']);
    const x = number(fields, '横向偏移（%）', args[3] ?? 0);
    const y = number(fields, '纵向偏移（%）', args[4] ?? 0);
    return () => {
      if (!/^(?:\d+|BG_(?:VERYFAST|NORMAL|SLOW))$/.test(value(duration))) throw Error('时长请使用非负整数或原版转场速度。');
      const values = [plain(bg), plain(transition), plain(duration)];
      if (args.length > 3 || +x.value || +y.value) values.push(x.value, y.value);
      return '#bg ' + values.join(',');
    };
  }
  function editCharacters(ctx, fields, key, args) {
    const vertical = key === 'chara_y', stride = vertical ? 5 : 4, first = vertical ? 1 : 0;
    const count = Math.max(1, Math.floor((args.length - first - 1) / stride));
    const controls = [];
    const anchor = vertical ? select(fields, '定位锚点', args[0] || '5', anchors) : null;
    const duration = number(fields, '时长（毫秒）', args.length >= first + stride + 1 ? args.at(-1) : 300, 0, null, '1');
    if (!vertical) duration.parentElement.classList.add('wide');
    for (let i = 0; i < count; i++) {
      const offset = first + stride * i;
      if (count > 1) fields.append(div('wide small', '立绘 ' + (i + 1) + ' / ' + count));
      const image = asset(fields, 'chara', args[offset + 1], ctx, true, '立绘素材');
      const id = nameField(fields, '编号', args[offset] || String(i));
      const layer = number(fields, '图层', args[offset + stride - 1] ?? i + 1, null, null, '1');
      const x = number(fields, '横坐标（%）', args[offset + 2] ?? 50);
      if (vertical) {
        const y = number(fields, '纵坐标（%）', args[offset + 3] ?? 0);
        controls.push([id, image, x, y, layer]);
      } else {
        const slide = field(fields, '水平位置', x.value, 'range');
        slide.min = 0; slide.max = 100; slide.step = 1;
        slide.style.cssText = 'padding:0;height:32px;margin:0';
        x.oninput = () => { slide.value = x.value; };
        slide.oninput = () => { x.value = slide.value; };
        controls.push([id, image, x, layer]);
      }
    }
    return () => {
      const ids = controls.map(items => plain(items[0]));
      if (new Set(ids).size !== ids.length) throw Error('同一条指令中的立绘编号不能重复。');
      const values = controls.flat().map(plain);
      if (anchor) values.unshift(value(anchor));
      values.push(value(duration));
      return '#' + key + ' ' + values.join(',');
    };
  }
  function properties(ctx) {
    const { host, project, lines, line, file, browse, jump, menu } = ctx;
    const from = menu?.from || line, to = menu?.to || line;
    const source = lines[from - 1] || '';
    const { key, args: a, raw } = parseLine(source);
    const definition = Pymo.commands[key];
    const label = key === 'say' ? (a.length > 1 && a[0] ? '角色对白' : '旁白') : definition?.title || (source.trim() ? '原文编辑' : '空白行');
    const heading = title(host, Object.hasOwn(IconMap, key) ? IconMap[key] : 'Code2', label, key ? '#' + key : '');
    const area = div(''), fields = group(), actions = row();
    host.append(area);
    area.append(fields);
    const cmd = values => '#' + key + ' ' + values.map(plain).join(',');
    let read, extra, historyLabel, help = definition?.help;
    let folder = Object.hasOwn(system, key) ? system[key] : key.startsWith('chara') ? 'chara' : null;
    if (key === 'say') {
      read = editDialogue(ctx, fields, heading, a);
      help = '换行会写为 \\r；半角逗号自动换成全角。';
    } else if (key === 'sel' && menu) {
      read = editMenu(ctx, fields, heading, a);
      historyLabel = '编辑选项菜单';
      help = '固定底图 option.png，顶边 40 px。改为自定区域后可拖动，原有跳转顺序不变。';
      if(!a[1] || ['HINT_NONE','HINT_NULL'].includes(a[1]))extra=btn('改为自定区域','ScanLine',()=>{
        const [cmd,...items]=read().split('\n');
        if(cmd.includes(',')&&!/,(HINT_NONE|HINT_NULL)$/.test(cmd))throw Error('自定区域不支持提示图。');
        if(items.some(t=>t.includes(',')))throw Error('请先把选项中的半角逗号改为全角。');
        validateChange(ctx,from,to,'#select_text '+[items.length,...items,20,20,80,80,project.config.textcolor,0].join(','),'转换选项布局');
        if(!$('canvasBox').classList.contains('showGuides'))$('previewKeys').firstElementChild.click();
      },'borderBtn');
    } else if (key.startsWith('select_') && ctx.snapshot.menu?.cmd===key && ctx.snapshot.menu.line===line && +a[0]<=64) {
      read=editPositioned(ctx,fields,key,a);
      historyLabel = '编辑选项菜单';
      help='打开「定位」可直接拖动。'+help;
    } else if (key === 'bg' && [0, 1, 2, 3, 4, 5].includes(a.length)) {
      read = editBackground(ctx, fields, a);
      historyLabel = '编辑场景背景';
    } else if ((key === 'chara' || key === 'chara_y') && a.length < 90 &&
      (!a.length || (key === 'chara' ? a.length >= 5 && a.length % 4 === 1 : a.length >= 7 && a.length % 5 === 2))) {
      read = editCharacters(ctx, fields, key, a);
      historyLabel = '编辑场景立绘';
    } else if (key === 'chara_pos' && a.length <= 4) {
      const id = nameField(fields, '立绘编号', a[0] || '0'), anchor = select(fields, '定位锚点', a[3] || '5', anchors);
      const x = number(fields, '横坐标（%）', a[1] ?? 50), y = number(fields, '纵坐标（%）', a[2] ?? 0);
      read = () => cmd([id, x, y, anchor]);
      historyLabel = '调整立绘位置';
    } else if (key === 'chara_cls' && a.length <= 2) {
      const id = nameField(fields, '编号（a 为全部）', a[0] || 'a');
      const duration = number(fields, '时长（毫秒）', a[1] || '300', 0, null, '1');
      read = () => cmd([id, duration]);
      historyLabel = '编辑立绘清除';
    } else if (['bgm', 'se', 'vo', 'movie'].includes(key) && a.length <= (['bgm', 'se'].includes(key) ? 2 : 1)) {
      const controls = [asset(fields, folder, a[0], ctx)];
      if (key === 'bgm' || key === 'se') controls.push(select(fields, '播放模式', a[1] ?? (key === 'bgm' ? '1' : '0'), loops, true));
      read = () => cmd(controls);
    } else if (['if','goto','label','call','change'].includes(key) && a.length <= (key === 'if' ? 2 : 1)) {
      const external = key === 'change' || key === 'call';
      const choices = external ? Object.keys(project.scripts) : lines.filter(s => /^\s*#label\s+/.test(s)).map(s => s.trim().slice(7).trim());
      const condition = key === 'if' && nameField(fields, '判断条件', a[0] || 'FSEL=0', true);
      const initial = condition ? (a[1] || '').replace(/^goto\s+/, '') : a[0] || '';
      const target = nameField(fields, external ? '目标脚本' : key === 'label' ? '标签名称' : '跳转标签', initial, true);
      if (key !== 'label') {
        suggest(target, choices);
        extra = btn('定位目标', 'CornerUpRight', () => {
          const selected = plain(target);
          if (external) {
            const dest = choices.find(k => k.toLowerCase() === selected.toLowerCase());
            if (dest) return jump(dest, 1);
          } else {
            const n = lines.findIndex(s => /^\s*#label\s+/.test(s) && s.trim().slice(7).trim() === selected);
            if (n >= 0) return jump(file, n + 1);
          }
          throw Error('找不到目标「' + selected + '」。');
        }, 'borderBtn');
      } else help = '标签名区分大小写。重命名后，请同步修改指向它的跳转。';
      historyLabel = key === 'label' ? '编辑标签' : '编辑跳转';
      read = () => condition ? '#if ' + plain(condition) + ',goto ' + plain(target) : cmd([target]);
    } else if (key === 'title') {
      const name = nameField(fields, '章节标题', raw, true);
      read = () => '#title ' + value(name);
    } else if (['set','sub','add','rand'].includes(key) && a.length <= (key === 'rand' ? 3 : 2)) {
      const inputs = [suggest(nameField(fields, '变量名', a[0] || '', key === 'rand'), Object.keys(ctx.snapshot.vars || {}))];
      if (key === 'rand') inputs.push(number(fields, '最小值', a[1] || 0, null, null, '1'), number(fields, '最大值', a[2] || 1, null, null, '1'));
      else inputs.push(suggest(nameField(fields, '整数或变量', a[1] || '0'), Object.keys(ctx.snapshot.vars || {})));
      read = () => cmd(inputs);
    } else if (['fade_out','flash','fade_in','wait'].includes(key) && a.length <= (['fade_out','flash'].includes(key) ? 2 : 1)) {
      const inputs = [];
      if (key === 'fade_out' || key === 'flash') {
        const color = field(fields, '颜色', a[0] || (key === 'flash' ? '#ffffff' : '#000000'), 'color');
        color.style.cssText = 'height:33px;padding:3px';
        inputs.push(color);
      }
      const wait = key === 'wait' ? Pymo.waitMilliseconds(a[0]) : NaN;
      const compatibleWait = Number.isFinite(wait) && wait >= 0;
      const duration = number(fields, '时长（毫秒）', compatibleWait ? wait : a[inputs.length] || (key === 'flash' ? 0 : 1000), 0, null, key === 'wait' ? 'any' : '1');
      inputs.push(duration);
      read = () => compatibleWait && duration.value === String(wait) ? source : cmd(inputs);
    } else if (definition && !raw && !definition.example.includes(' ') && key !== 'album' && key !== 'load') {
      host.append(div('note', help));
      return;
    } else {
      const input = field(fields, definition ? '参数 · 以半角逗号分隔' : '当前脚本行', definition ? raw : source, 'textarea', true);
      input.rows = 3;
      if (!definition) {
        input.placeholder = '例如 #say 这是我的第一行文字。';
        help = '可以直接输入一行指令，也可以插入对白或从素材库选择图片。';
        extra = btn('转为旁白', 'MessageSquareText', () => {
          const txt = cleanField(value(input).replace(/^(?:;|\/\/)\s*/, ''));
          return validateChange(ctx, from, to, '#say ' + (txt || '故事从这里开始。'));
        }, 'borderBtn');
      }
      read = () => {
        const s = value(input);
        if (/[\r\n]/.test(s)) throw Error('请在此处填写单行指令。');
        return definition ? '#' + key + (s ? ' ' + s : '') : s;
      };
    }
    applyAction(area, actions, () => validateChange(ctx, from, to, read(), historyLabel));
    if (extra) actions.append(extra);
    if (folder) actions.append(btn('素材库', 'Images', () => browse(folder), 'borderBtn'));
    const shortcut = span('small', shortcutText('Ctrl + Enter'));
    shortcut.style.marginLeft = 'auto';
    if (!folder && !extra) actions.append(shortcut);
    area.append(actions);
    if (help) hint(area, help);
  }

  // Find the latest position assignment for each visible character. Editing it
  // in place keeps earlier shots and other groups in the command intact.
  function locate(ctx) {
    const positions = new Map(), variables = new Map();
    let bg = 0;
    for (let i = 0; i < ctx.line; i++) {
      if (!/^\s*#/.test(ctx.lines[i])) continue;
      const { key, args } = parseLine(ctx.lines[i]);
      const save = (id, x, y) => positions.set(id, { key, args, x, y, line: i + 1 });
      if (key === 'bg' || key === 'scroll') { bg = i + 1; if (key === 'bg') positions.clear(); }
      if (key === 'chara' || key === 'chara_y') {
        const hasY = key === 'chara_y';
        for (let j = hasY ? 1 : 0; j < args.length - 1; j += hasY ? 5 : 4) save(args[j], j + 2, hasY ? j + 3 : null);
      }
      if (key === 'chara_pos') save(args[0], 1, args.length >= 4 ? 2 : null);
      if (key === 'chara_scroll') save(args[1], args.length === 5 ? 2 : 5, args.length === 5 ? 3 : 6);
      if (['set','sub','add','rand'].includes(key)) variables.set(args[0], i + 1);
    }
    return { positions, variables, bg };
  }
  function layers(ctx) {
    const { host, project, snapshot, file, jump, browse } = ctx;
    const { positions, bg } = locate(ctx);
    const chars = [...(snapshot.chars || [])].reverse();
    const h = title(host, 'Layers', '场景图层');
    h.append(div('spacer'), btn('立绘库', 'Images', () => browse('chara'), 'small'));
    function layer(folder, name, desc, no) {
      const item = div('layerRow');
      const found = project.assets.find(a => a.folder === folder && a.name.toLowerCase() === name.toLowerCase());
      const thumb = btn('', found ? null : assetGroups[folder][1], () => browse(folder), '', '浏览' + assetGroups[folder][0]);
      thumb.style.cssText = 'width:48px;height:42px;overflow:hidden;background:var(--base);color:var(--muted)';
      if (found) thumb.append(mediaEl(found));
      const caption = put(div(''), div('ellipsis', name), div('small ellipsis', desc));
      caption.title = name + ' · ' + desc;
      item.append(thumb, caption);
      ObjectMenus.bind(item,()=>[
        ...(no ? [ObjectMenus.item('跳转到该行',()=>jump(file,no))] : []),
        ...(found ? ObjectMenus.asset(found,()=>showAsset(found)) : [ObjectMenus.copyItem('复制素材名',name)]),
      ]);
      if (no) item.append(lineButton(file, no, jump));
      host.append(item);
      return item;
    }
    for (const actor of chars) {
      const ref = positions.get(actor.id);
      const item = layer('chara', actor.name, '编号 ' + actor.id + ' · 图层 ' + actor.layer, ref?.line);
      if (!ref) continue;
      const controls = group();
      controls.style.cssText = 'grid-template-columns:repeat(2,minmax(0,1fr)) auto;align-items:end;gap:8px;padding:8px 0 13px';
      item.style.borderBottom = 'none';
      const x = number(controls, '横坐标 %', actor.x), y = number(controls, '纵坐标 %', actor.y || 0);
      const action = div('row');
      controls.append(action);
      applyAction(controls, action, () => {
        const args = [...ref.args];
        args[ref.x] = x.value;
        let key = ref.key;
        if (ref.y != null) args[ref.y] = y.value;
        else if (+y.value && key === 'chara_pos') args.push(y.value, '5');
        else if (+y.value && key === 'chara') {
          key = 'chara_y';
          for (let i = args.length - 2; i >= 3; i -= 4) args.splice(i, 0, ref.x === i - 1 ? y.value : '0');
          args.unshift('5');
        }
        return validateChange(ctx, ref.line, ref.line, '#' + key + ' ' + args.join(','), '调整立绘位置');
      });
      host.append(controls);
    }
    if (snapshot.bg) layer('bg', snapshot.bg, '背景', bg);
    if (snapshot.animation) layer('system', snapshot.animation.name, '系统动画 · ' + snapshot.animation.frames + ' 帧');
    if (!chars.length && !snapshot.bg) host.append(option('选择背景', '从素材库插入第一张背景。', 'Image', () => browse('bg')));
    if (chars.length) hint(host, '坐标是相对画布的百分比。应用会修改角色最近一次定位的指令。');
    else hint(host, '场景中还没有立绘。选择立绘素材后可调整位置。');
  }
  function variables(ctx) {
    const { host, snapshot, file, jump, insert, menu } = ctx;
    const vars = Object.entries(snapshot.vars || {}), source = locate(ctx).variables;
    title(host, 'Variable', '当前变量', String(vars.length));
    const area = div(''), fields = group(), actions = row();
    host.append(area);
    area.append(fields, actions);
    const key = suggest(nameField(fields, '变量名', ''), vars.map(([k]) => k));
    key.placeholder = '例如 F1';
    const num = number(fields, '赋值', 0, 0, Number.MAX_SAFE_INTEGER, '1');
    applyAction(area, actions, () => {
      const name = plain(key);
      if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) throw Error('变量名应以字母或下划线开始。');
      if (menu) throw Error('请先选择选项组之外的一行，以免拆开分支。');
      return insert('#set ' + name + ',' + Number(num.value));
    }, '插入赋值');
    hint(host, '按当前脚本顺序推算，忽略跳转。随机数取下限，选择结果以实际试玩为准。');
    for (const [name, v] of vars) {
      const r = div('layerRow');
      const edit = btn('', 'Variable', () => { key.value = name; num.value = Math.max(0, v); num.focus(); num.select(); }, '', '将 ' + name + ' 填入上方');
      edit.style.cssText = 'flex:1;min-width:0;justify-content:flex-start;padding:4px';
      edit.append(span('ellipsis', name));
      const result = span('cmdTag ellipsis', String(v));
      result.title = String(v);
      r.append(edit, result);
      ObjectMenus.bind(r,()=>[
        ObjectMenus.item('填入变量',()=>edit.click()),ObjectMenus.copyItem('复制变量名',name),
        ObjectMenus.copyItem('复制变量值',String(v)),
        ObjectMenus.item('跳转到赋值行',()=>jump(file,source.get(name)),!source.has(name)),
      ]);
      if (source.has(name)) r.append(lineButton(file, source.get(name), jump));
      host.append(r);
    }
  }
  function draw(ctx) {
    const lines = (ctx.project.scripts[ctx.file] || '').split(/\r?\n/);
    const state = { ...ctx, lines, menu: selectedMenu(lines, ctx.line) };
    ctx.host.replaceChildren();
    ctx.host.scrollTop = 0;
    if (ctx.tab === 1) layers(state);
    else if (ctx.tab === 2) variables(state);
    else properties(state);
  }
  window.Inspector = { draw };
})();
