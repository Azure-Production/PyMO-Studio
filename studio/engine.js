// PyMO 1.2 scenario grammar, diagnostics and side-effect-free preview interpreter.
// Compatibility reference: pymo/pymo 703ba45, pc/main.py, ScriptParsePYMO.
(function (root) {
  'use strict';

  // The command palette and the validator use a single source for examples and arity.
  const commands = Object.create(null);
  const arities = Object.create(null);
  function command(cmd, title, example, help, arity) {
    commands[cmd] = { title, example: '#' + cmd + (example ? ' ' + example : ''), help };
    arities[cmd] = arity;
  }
  command('say', '对白 / 旁白', '向导,欢迎来到你的第一个场景！', '角色名,正文 或 仅正文；不填内容是可继续的空白页。用全角逗号，\\r 换行，\\n 等待后换行。', [0, 1, 2]);
  command('bg', '切换背景', 'canvas,BG_ALPHA,450', '背景名[,转场,毫秒[,横向偏移%,纵向偏移%]]。切换时清空立绘。转场可用 BG_NOFADE、BG_ALPHA、BG_FADE 或遮罩名。CPyMO 可省略后续参数，另支持 BG_FAST、BG_VERYSLOW。', [1, 2, 3, 4, 5]);
  command('chara', '显示立绘', '0,guide,50,1,300', '编号,立绘名,横坐标%,图层[,下一组…],毫秒。底部居中定位；NULL 隐藏该编号。', n => n >= 5 && n % 4 === 1);
  command('chara_y', '定位立绘', '5,0,guide,50,0,1,300', '锚点,编号,立绘名,横坐标%,纵坐标%,图层[,下一组…],毫秒。锚点 0–6：左上、顶中、右上、中心、左下、底中、右下。', n => n >= 7 && n % 5 === 2);
  command('chara_pos', '移动立绘', '0,70', '编号,横坐标%[,纵坐标%[,锚点]]。省略锚点时按底部中心定位。', [2, 3, 4]);
  command('chara_scroll', '立绘滑动', '5,0,guide,0,0,50,0,0,1,500', '锚点,编号,立绘名,起始X%,起始Y%,结束X%,结束Y%,初始透明度,图层,毫秒；已有立绘可用 锚点,编号,结束X%,结束Y%,毫秒。', [5, 10]);
  command('chara_cls', '清除立绘', 'a,300', '编号[,毫秒]。小写 a 清除所有角色。', [1, 2]);
  command('chara_quake', '立绘震动', '0', '编号[,更多编号…]。让指定的立绘短暂震动。', n => n > 0);
  command('chara_down', '立绘下沉', '0', '编号[,更多编号…]。让指定的立绘向下弹动。', n => n > 0);
  command('chara_up', '立绘跳动', '0', '编号[,更多编号…]。让指定的立绘向上弹动。', n => n > 0);
  command('chara_anime', '立绘轨迹', '0,80,2,0,-8,0,0', '编号,每帧毫秒,重复次数,横向偏移,纵向偏移[,更多偏移对…]。', n => n >= 5 && n % 2 === 1);
  command('sel', '分支选项', '2\n修改选项文字\n修改分支标签', '数量[,提示图前缀]。后接对应行数的选项原文。选择结果保存至 FSEL，第一项为 0。', [1, 2]);
  command('if', '条件跳转', 'FSEL=0,goto ROUTE_A', '变量 比较符 数字或变量,goto 标签。CPyMO 还可执行单行指令，例如 #if FSEL=1,add F1,2。两种引擎通用的比较符：=、<>、!=、>、>=、<、<=。', [2]);
  command('label', '剧情标签', 'ROUTE_A', '标签名。供本脚本内的 #goto 或 #if 跳转，区分大小写。', [1]);
  command('goto', '跳转标签', 'ROUTE_A', '本脚本内的标签名，不加星号或 #label。', [1]);
  command('change', '切换脚本', 'epilogue', '目标脚本名，不带 .txt。跳回入口时重置非全局变量。', [1]);
  command('call', '调用脚本', 'epilogue', '调用 script 目录下的脚本，不带 .txt；在被调用脚本中用 #ret 返回。', [1]);
  command('ret', '返回调用处', '', '返回上一层 #call 的下一行；脚本自然结束不自动返回。', [0]);
  command('set', '变量赋值', 'F1,0', '变量,非负整数或变量。CPyMO 也可用负整数。以 S 开头的变量为全局变量。', [2]);
  command('add', '变量相加', 'F1,1', '变量,非负整数或变量。CPyMO 也可用负整数。未定义的目标值按 0 处理。', [2]);
  command('sub', '变量相减', 'F1,1', '变量,非负整数或变量。CPyMO 也可用负整数。', [2]);
  command('rand', '随机整数', 'F1,0,3', '变量,最小值,最大值。两个端点均可取到。', [3]);
  command('title', '设置章节标题', '第一章 · 相遇', '章节标题。用于存档和 #title_dsp。', [1]);
  command('title_dsp', '显示章节标题', '', '显示最近一次设置的标题并等待按键。', [0]);
  command('vo', '播放语音', 'line001', 'voice 目录中的资源名，不带扩展名。通常放在对应的 #say 前。', [1]);
  command('bgm', '背景音乐', 'theme,1', 'bgm 目录的资源名[,循环]。1 或省略表示循环，0 只播一次。', [1, 2]);
  command('bgm_stop', '停止音乐', '', '停止当前背景音乐。', [0]);
  command('se', '播放音效', 'bell,0', 'se 目录的资源名[,循环]。0 或省略只播一次，1 循环。', [1, 2]);
  command('se_stop', '停止音效', '', '停止当前音效。', [0]);
  command('wait_se', '等待音效', '', '等待音效播完或收到按键。', [0]);
  command('wait', '定时等待', '500', '等待时长，单位为毫秒。兼容 CPyMO 的旧脚本写法，例如 500２ 按 500 毫秒播放。', [1]);
  command('waitkey', '等待按键', '', '停在当前画面，直到按键或单击。', [0]);
  command('scroll', '背景滚动', 'canvas,0,0,20,0,1400', '背景名,起始X%,起始Y%,结束X%,结束Y%,毫秒。适用于尺寸大于画布的背景。', [6]);
  command('fade_out', '淡出', '#000000,600', '颜色[,毫秒]。渐变至指定的 #RRGGBB 颜色，默认 1000 毫秒。', [1, 2]);
  command('fade_in', '淡入', '600', '毫秒。从上一次淡出的纯色恢复场景。', [1]);
  command('flash', '闪光', '#FFFFFF,100', '颜色[,毫秒]。短暂闪现指定的 #RRGGBB 颜色。', [1, 2]);
  command('quake', '画面震动', '', '短暂震动整个画面。', [0]);
  command('text', '叠加文字', '序章,35,28,#FFFFFF,12', '文字或变量,X%,Y%,颜色,字号。也可写 文字,左%,上%,右%,下%,颜色,字号,即时显示(0/1)。', [5, 8]);
  command('text_off', '清空叠字', '', '清除 #text 产生的文字图层。', [0]);
  command('textbox', '更换对话框', 'message,name', '对话框图名,姓名框图名。均为 system 目录下不带扩展名的 PNG 文件名。', [2]);
  command('date', '显示日期', 'calendar,65,42,#FFFFFF', '系统背景图名,X%,Y%,颜色。日期由 FMONTH、FDATE 指定。', [4]);
  command('select_text', '文字菜单', '2,出发,等待,20,20,80,80,#FFFFFF,0', '数量,各项文字…,左%,上%,右%,下%,文字色,初始选中序号。结果写入 FSEL。', n => n >= 8);
  command('select_var', '条件菜单', '2,出发,F1,等待,1,20,20,80,80,#FFFFFF,0', '数量,文字,显示条件[,更多文字和条件…],左%,上%,右%,下%,文字色,初始序号。条件为 0 时隐藏，FSEL 保留原序号。', n => n >= 9);
  command('select_img', '图集菜单', '2,buttons,30,30,1,30,55,1,0', '数量,系统按钮图集名,中心X%,中心Y%,可用条件[,更多位置和条件…],初始序号。每行一个按钮，左侧常态、右侧高亮。', n => n >= 6);
  command('select_imgs', '图片菜单', '2,go,30,30,1,stay,30,55,1,0', '数量,系统按钮图名,中心X%,中心Y%,可用条件[,更多按钮…],初始序号。每张图左侧常态、右侧高亮。', n => n >= 6);
  command('anime_on', '开启帧动画', '3,rain,10,10,300,1', '帧数,系统图名,X%,Y%,帧间隔毫秒,循环(0/1)。', [6]);
  command('anime_off', '关闭帧动画', 'rain', '关闭当前系统动画，填写动画图名。CPyMO 可省略图名。', [0, 1]);
  command('movie', '播放视频', 'opening', 'video 目录下不带扩展名的 MP4 文件名。原版仅 Android 支持。', [1]);
  command('load', '读档界面', '', '打开读档菜单，或指定存档编号。预览只发出界面事件。', [0, 1]);
  command('config', '游戏设置', '', '打开引擎设置菜单。预览只发出界面事件。', [0]);
  command('album', 'CG 鉴赏', '', '默认读取 script/album_list.txt、system/albumbg.png 和 cvthumb.png，也可指定列表名。预览只发出界面事件。', [0, 1]);
  command('music', '音乐鉴赏', '', '按 script/music_list.txt 中的资源名和曲名显示菜单。预览只发出界面事件。', [0]);

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const natural = s => /^\d+$/.test(s) && Number.isSafeInteger(+s);
  const constant = s => /^-?\d+$/.test(s) && Number.isSafeInteger(+s);
  const integer = s => /^[+-]?\d+$/.test(s) && Number.isSafeInteger(+s);
  const numeric = s => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s) && Number.isFinite(+s);
  // Match CPyMO's integer prefix for this legacy notation while keeping other typos visible.
  const waitMilliseconds = s => numeric(s) ? Number(s) : Number(/^([+-]?\d+)[０-９]+$/.exec(s)?.[1]);
  const color = s => /^#[a-f\d]{6}$/i.test(s);
  const anchor = s => /^[0-6]$/.test(s);
  const variable = s => /^[^\s,=!<>]+$/u.test(s) && !numeric(s);
  const comparison = /^([^\s!=<>]+)\s*(==|!=|<>|<=|>=|=|!|<|>)\s*([^\s!=<>]+)$/u;
  const newlines = s => s.replace(/\\[rn]/g, '\n');
  const maxOptions = 4096;
  const maxInstructions = 10000;
  const maxCalls = 128;
  const isLegacySoundStop = (folder, name) => folder === 'se' && String(name).toLowerCase() === 'stop';
  const isLegacyMobile = config => /^s60v[35]$/i.test(String(config?.platform || ''));
  const choiceCommands = new Set(['sel', 'select_text', 'select_var', 'select_img', 'select_imgs']);
  const listFiles = /^(?:album_list|music_list|title_list)$/i;
  const events = new Set(['bg', 'scroll', 'chara', 'chara_y', 'chara_scroll', 'chara_pos', 'chara_cls',
    'chara_up', 'chara_down', 'chara_anime', 'chara_quake', 'flash', 'quake', 'fade_out', 'fade_in',
    'bgm', 'bgm_stop', 'vo', 'se', 'se_stop', 'wait', 'wait_se', 'waitkey', 'anime_on', 'anime_off',
    'movie', 'load', 'config', 'music', 'album', 'date', 'textbox', 'text', 'text_off', 'title_dsp']);

  // The editor mutates a scripts object one chapter at a time. VM state is
  // private to create(); parsed rows and labels are immutable across runs.
  const parseCache = new WeakMap();
  function instruction(cmd, rest, line, raw) {
    let args = rest ? (cmd === 'title' ? [rest] : rest.split(',').map(a => a.trim())) : [];
    const row = { line, cmd, args, end: line, raw };
    // CPyMO dispatches the whole remainder after the first comma. Keep the
    // parent line for diagnostics and bound expansion to one inline command.
    if (cmd === 'if' && args.length >= 2) {
      const tail = rest.slice(rest.indexOf(',') + 1).trim();
      row.args = [args[0], tail];
      // Original PyMO also accepts the legacy inline form ",#goto LABEL".
      const sub = /^(\w+)(?:[ \t]+(.*))?$/.exec(tail) || /^#(goto)[ \t]+(.*)$/.exec(tail);
      if (sub && has(commands, sub[1]) && !['if', 'label', 'sel'].includes(sub[1]))
        row.action = instruction(sub[1], sub[2] || '', line, raw);
    }
    return row;
  }
  function parse(scripts, config) {
    const files = new Map(), names = new Map();
    const cacheable = scripts && typeof scripts === 'object';
    const previous = cacheable && parseCache.get(scripts);
    for (const [file, source] of Object.entries(scripts || {})) {
      if (!names.has(file.toLowerCase())) names.set(file.toLowerCase(), file);
      const cached = previous && previous.get(file);
      if (cached && typeof source === 'string' && cached.source === source) {
        files.set(file, cached);
        continue;
      }
      const lines = String(source).replace(/^\uFEFF/, '').split(/\r\n?|\n/).map(line => line.trim());
      const rows = new Array(lines.length), labels = new Map();
      for (let i = 0; i < lines.length; i++) {
        const s = lines[i];
        if (!s || /^(?:;|\/\/|#(?:\s|#|$))/.test(s)) continue;
        const match = /^#([^\s]+)(?:\s+([\s\S]*))?$/.exec(s);
        const cmd = match ? match[1] : '';
        const rest = match ? match[2] || '' : s;
        const row = instruction(cmd, rest, i + 1, s), args = row.args;
        rows[i] = row;
        if (cmd === 'label' && args[0] && !labels.has(args[0])) labels.set(args[0], i + 1);
        if (cmd === 'sel' && natural(args[0]) && +args[0] <= maxOptions) {
          row.options = lines.slice(i + 1, i + 1 + Number(args[0]));
          row.end += row.options.length;
          i += row.options.length;
        }
      }
      files.set(file, { rows, labels, source });
    }
    if (cacheable) parseCache.set(scripts, files);
    const resolve = name => names.get(String(name).toLowerCase());
    const start = String(config?.startscript || 'start').trim();
    return { files, resolve, start: resolve(start) || start };
  }

  function* characterGroups(row) {
    const a = row.args, withY = row.cmd === 'chara_y';
    for (let i = withY ? 1 : 0; i < a.length - 1; i += withY ? 5 : 4) {
      yield { id: a[i], name: a[i + 1], x: a[i + 2], y: withY ? a[i + 3] : '0',
        layer: a[i + (withY ? 4 : 3)], mode: withY ? a[0] : '5' };
    }
  }

  function syntax(row) {
    const { cmd, args: a } = row, n = a.length;
    const allowed = arities[cmd];
    if (!allowed) return '';
    if (!(Array.isArray(allowed) ? allowed.includes(n) : allowed(n))) {
      if (cmd === 'say' && n > 2) return '正文含有半角逗号，原引擎会截断后续文字，请改用全角逗号「，」。';
      return '参数数量不正确。' + commands[cmd].help;
    }
    if (a.some((v, i) => !v && cmd !== 'say' && !(cmd === 'bg' && i > 0) && !((cmd === 'se' || cmd === 'bgm') && i === 1))) return '参数不能为空。';
    const duration = i => i >= n || natural(a[i]);
    const coords = (...indices) => indices.every(i => numeric(a[i]));
    const locationError = '请检查位置参数，坐标需为数字，锚点需为 0–6 的整数。';
    const durationError = '时长应为非负整数（毫秒）。';
    if (choiceCommands.has(cmd)) {
      const count = +a[0];
      if (!natural(a[0]) || count < 1 || count > maxOptions) return '选项数量应为 1–' + maxOptions + ' 的整数。';
      if (cmd === 'sel') {
        if (!row.options || row.options.length < count || row.options.some(s => !s || s.startsWith('#'))) {
          return '#sel 后需要紧接 ' + count + ' 行非空选项文字，不能夹杂空行或指令。';
        }
        return '';
      }
      const expected = { select_text: count + 7, select_var: 2 * count + 7,
        select_img: 3 * count + 3, select_imgs: 4 * count + 2 }[cmd];
      if (n !== expected) return '声明了 ' + count + ' 个选项，应有 ' + expected + ' 个参数。';
      if (!integer(a[n - 1]) || +a[n - 1] < -1 || +a[n - 1] >= count) return '初始选项序号超出范围，首项为 0。';
      if (cmd === 'select_var' || cmd === 'select_text') {
        if (!coords(n - 6, n - 5, n - 4, n - 3)) return locationError;
        if (!color(a[n - 2])) return '文字颜色需为 #RRGGBB。';
      } else {
        for (let i = 2; i < n - 1; i += cmd === 'select_img' ? 3 : 4) if (!coords(i, i + 1)) return locationError;
      }
      return '';
    }
    switch (cmd) {
      case 'if': {
        const m = comparison.exec(a[0]);
        if (!m || ![m[1],m[3]].every(v => variable(v) || constant(v)) || !row.action) {
          return '请使用 #if FSEL=0,goto ROUTE_A 或 CPyMO 单行条件指令。暂不支持嵌套条件、条件标签或多行 #sel。';
        }
        return syntax(row.action);
      }
      case 'add': case 'sub': case 'set':
        if (!variable(a[0]) || !(constant(a[1]) || variable(a[1]))) return '赋值应使用变量和整数或另一变量。';
        break;
      case 'rand':
        if (!variable(a[0]) || !integer(a[1]) || !integer(a[2]) || +a[1] > +a[2]) return '请填写变量名和从小到大的两个整数。';
        break;
      case 'bg':
        if (a[2] && !duration(2) && !/^BG_(?:VERYFAST|FAST|NORMAL|SLOW|VERYSLOW)$/.test(a[2])) return '转场速度应为毫秒、BG_VERYFAST、BG_FAST、BG_NORMAL、BG_SLOW 或 BG_VERYSLOW。';
        if (a.slice(3).some(v => v && !numeric(v))) return locationError;
        break;
      case 'scroll':
        if (!coords(1, 2, 3, 4)) return locationError;
        if (!duration(5)) return durationError;
        break;
      case 'chara': case 'chara_y':
        for (const ch of characterGroups(row)) {
          if (!anchor(ch.mode) || !numeric(ch.x) || !numeric(ch.y)) return locationError;
          if (!integer(ch.layer)) return '立绘图层应为整数。';
        }
        if (!duration(n - 1)) return durationError;
        break;
      case 'chara_pos':
        if (!numeric(a[1]) || (n >= 3 && !numeric(a[2])) || (n === 4 && !anchor(a[3]))) return locationError;
        break;
      case 'chara_scroll':
        if (!anchor(a[0]) || !(n === 5 ? coords(2, 3) : coords(3, 4, 5, 6))) return locationError;
        if (n === 10 && (!integer(a[7]) || !integer(a[8]))) return '透明度和图层应为整数。';
        if (!duration(n - 1)) return durationError;
        break;
      case 'chara_cls': if (!duration(1)) return durationError; break;
      case 'chara_anime':
        if (!duration(1) || !natural(a[2]) || +a[2] === 0 || !a.slice(3).every(numeric)) return '请检查帧时长、重复次数及成对的偏移坐标。';
        break;
      case 'flash': case 'fade_out':
        if (!color(a[0])) return '颜色应为 #RRGGBB，例如 #000000。';
        if (!duration(1)) return durationError;
        break;
      case 'wait': if (!Number.isFinite(waitMilliseconds(a[0])) || waitMilliseconds(a[0]) < 0) return '等待时长应为非负数（毫秒）。'; break;
      case 'fade_in': if (!duration(0)) return durationError; break;
      case 'load': if (n && !natural(a[0])) return '存档编号需为非负整数。'; break;
      case 'date': if (!coords(1, 2) || !color(a[3])) return '请检查日期坐标和 #RRGGBB 文字颜色。'; break;
      case 'text': {
        const i = n === 5 ? 3 : 5;
        if (!a.slice(1, i).every(numeric) || !color(a[i]) || !natural(a[i + 1]) || +a[i + 1] < 1 || (n === 8 && !/^[01]$/.test(a[7]))) return '请检查叠字坐标、颜色、字号和即时显示开关。';
        break;
      }
      case 'anime_on':
        if (!natural(a[0]) || +a[0] < 1 || !coords(2, 3) || !duration(4) || !/^[01]$/.test(a[5])) return '请检查帧数、动画位置、间隔及循环参数。';
        break;
    }
    return '';
  }

  // Diagnostics and the usage list must agree on which arguments are assets.
  function visitAssets(row, asset) {
    if (row.action) return visitAssets(row.action, asset);
    const {cmd, args:a} = row;
    switch (cmd) {
      case 'bg':
        asset('bg', a[0]);
        if (a[1] && !/^BG_(ALPHA|FADE|NOFADE)$/.test(a[1])) asset('system', a[1], true);
        break;
      case 'scroll': asset('bg', a[0]); break;
      case 'chara': case 'chara_y': for (const ch of characterGroups(row)) if (ch.name && ch.name.toUpperCase() !== 'NULL') asset('chara', ch.name); break;
      case 'chara_scroll': if (a.length === 10) asset('chara', a[2]); break;
      case 'bgm': case 'se': asset(cmd, a[0]); break;
      case 'vo': asset('voice', a[0]); break;
      case 'movie': asset('video', a[0]); break;
      case 'textbox': asset('system', a[0]); asset('system', a[1]); break;
      case 'anime_on': case 'select_img': asset('system', a[1]); break;
      case 'date': asset('system', a[0]); break;
      case 'select_imgs': for (let i = 1; i < a.length - 1; i += 4) asset('system', a[i]); break;
      case 'sel': if (a[1] && !['HINT_NONE', 'HINT_NULL'].includes(a[1])) for (let i = 0; i < 4; i++) asset('system', a[1] + i); break;
    }
  }

  function listNames(files) {
    const lists = new Set(['music_list', 'title_list', 'album_list']);
    for (const { rows } of files.values()) for (const row of rows) {
      const target = row?.action || row;
      if (target && target.cmd === 'album' && target.args[0]) lists.add(target.args[0].toLowerCase());
    }
    return lists;
  }

  function visitScriptRows(scripts, config, visit) {
    const { files, start } = parse(scripts, config);
    const lists = listNames(files);
    for (const [file, { rows }] of files) {
      const isList = file !== start && lists.has(file.toLowerCase());
      for (const row of rows) if (row) visit(file, row, isList);
    }
  }

  function check(scripts = {}, config = {}, assets, configText) {
    const { files, start, resolve } = parse(scripts, config);
    const legacyMobile = isLegacyMobile(config);
    const issues = [], media = new Map();
    const issue = (file, line, code, message, level = 'error', fields = {}) => {
      const { path, ...details } = fields;
      issues.push({ level, file, path: path || 'script/' + file + '.txt', line, code, message, ...details });
    };
    const configLines = new Map();
    if (typeof configText === 'string') configText.split(/\r\n?|\n/).forEach((line, n) => {
      const key = /^\s*([a-z][a-z0-9_]*)\s*,/i.exec(line)?.[1].toLowerCase();
      if (key) configLines.set(key, n + 1);
    });
    const setting = (key, code, message, level, details) =>
      issue(start, configLines.get(key) || 1, code, message, level, { path: 'gameconfig.txt', key, ...details });
    if (!files.has(start)) setting('startscript', 'MISSING_START_SCRIPT', '找不到入口脚本「' + start + '」，请检查工程设置中的 startscript。', 'error', { target: start });
    if (config.imagesize != null && (!/^\d+\s*,\s*\d+$/.test(String(config.imagesize).trim()) ||
        String(config.imagesize).split(',').some(item => !Number.isSafeInteger(+item) || +item < 1))) {
      setting('imagesize', 'INVALID_CONFIG_VALUE', '工程分辨率应为两个正整数，例如 1280,720。');
    }
    if (config.scripttype && config.scripttype !== 'pymo') setting('scripttype', 'UNSUPPORTED_SCRIPT_TYPE', '预览支持 scripttype,pymo。当前脚本类型：' + config.scripttype, 'warning');
    if (config.textcolor && !color(config.textcolor)) setting('textcolor', 'INVALID_CONFIG_VALUE', '工程文字颜色 textcolor 需为 #RRGGBB。');
    if (config.textspeed != null && !/^[0-5]$/.test(String(config.textspeed))) setting('textspeed', 'INVALID_CONFIG_VALUE', '文字速度 textspeed 范围为 0–5。');
    if (config.fontsize != null && (!natural(config.fontsize) || +config.fontsize < 1)) setting('fontsize', 'INVALID_CONFIG_VALUE', '文字大小 fontsize 必须是正整数。');
    if (config.gametitle && /[,\r\n]/.test(config.gametitle)) setting('gametitle', 'INVALID_CONFIG_VALUE', '游戏标题不能含有半角逗号或换行符。');
    if (Array.isArray(assets)) for (const asset of assets) {
      if (!asset?.folder || !asset.name) continue;
      const key = (asset.folder + '/' + asset.name).toLowerCase();
      if (!media.has(key)) media.set(key, []);
      media.get(key).push(asset);
    }
    const lists = listNames(files);
    for (const [file, { rows, labels }] of files) {
      if (lists.has(file.toLowerCase()) && file !== start) continue;
      if (resolve(file) !== file) issue(file, 1, 'DUPLICATE_SCRIPT', 'Windows 下存在同名脚本「' + resolve(file) + '」。', 'error', { target: resolve(file) });
      if (file === start && !rows.some(row => row && has(commands, row.cmd))) issue(file, 1, 'EMPTY_START_SCRIPT', '入口脚本没有可执行的 PyMO 指令。', 'warning');
      for (const row of rows) {
        if (!row) continue;
        const { line, cmd } = row;
        const report = (code, message, level, fields) => issue(file, line, code, message, level, { ...(cmd ? { command: cmd } : {}), ...fields });
        const error = (code, message, fields) => report(code, message, 'error', fields);
        const warn = (code, message, fields) => report(code, message, 'warning', fields);
        // Common leftovers from ONS conversions: line breaks, label markers and
        // bare color codes have no effect once the scenario uses PyMO commands.
        // Limit this filter to old mobile games so new work still gets feedback.
        if (legacyMobile && /^(?:br|[*][A-Za-z0-9_]+|#[A-Fa-f0-9]{6})$/.test(row.raw)) continue;
        if (!cmd) { warn('IGNORED_TEXT', '这行普通文字会被原引擎忽略。如需显示，请在行首加 #say 。'); continue; }
        if (!has(commands, cmd)) {
          warn('UNKNOWN_COMMAND', '原版 PyMO 1.2 不识别 #' + cmd + '。' + (has(commands, cmd.toLowerCase()) ? '请使用小写 #' + cmd.toLowerCase() + '。' : ''));
          continue;
        }
        if (row.raw[cmd.length + 1] === '\t') warn('COMMAND_TAB', '原版指令和参数间应使用半角空格，不能使用制表符。');
        const problem = syntax(row);
        if (problem) { error('INVALID_COMMAND_ARGUMENTS', problem); continue; }
        function asset(folder, name, optional) {
          if (!name) return;
          const details = { folder, name };
          if (/[/\\:*?"<>|\x00-\x1f]/.test(name) || /^\.+$/.test(name)) { error('INVALID_ASSET_NAME', '无效的资源名「' + name + '」，请只填写文件名，不带路径。', details); return; }
          if (!Array.isArray(assets)) return;
          const key = (folder + '/' + name).toLowerCase();
          const matches = media.get(key);
          const format = { system: '.png', video: '.mp4' }[folder] || config[folder + 'format'];
          const suffix = String(format || '').toLowerCase();
          if (!matches) {
            // Both engines stop the current effect before trying to load the next one.
            if (isLegacySoundStop(folder, name)) return;
            const tip = suffix && name.toLowerCase().endsWith(suffix) ? ' 指令中请去掉扩展名。' : '';
            const silent = legacyMobile && (folder === 'bgm' || folder === 'se');
            (optional || silent ? warn : error)('MISSING_ASSET', '找不到资源 ' + folder + '/' + name + (tip ? '' : suffix) + '。' + tip + (silent ? '试玩时将跳过这段音频。' : ''), { ...details, expectedExtension: suffix });
          } else if (suffix && matches.every(x => x.file && !x.file.toLowerCase().endsWith(suffix))) {
            warn('ASSET_FORMAT_MISMATCH', '资源 ' + folder + '/' + name + ' 的文件格式与引擎设置 ' + suffix + ' 不一致。', { ...details, expectedExtension: suffix });
          }
        }
        const {cmd: action, args: a} = row.action || row;
        switch (action) {
          case 'label': if (labels.get(a[0]) !== line) error('DUPLICATE_LABEL', '标签「' + a[0] + '」重复，首次定义在第 ' + labels.get(a[0]) + ' 行。', { target: a[0], targetLine: labels.get(a[0]) }); break;
          case 'goto': {
            const target = a[0];
            if (!labels.has(target)) (legacyMobile ? warn : error)('MISSING_LABEL', '当前脚本中找不到标签「' + target + '」。' + (legacyMobile ? '按 S60 规则从下一行继续。' : ''), { target });
            else if (cmd === 'goto' && labels.get(target) === line - 1) error('JUMP_LOOP', '跳转将反复回到上一行，没有可停顿的指令。', { target, targetLine: labels.get(target) });
            break;
          }
          case 'call': case 'change':
            if (!resolve(a[0])) {
              const target = a[0];
              const matches = new Set();
              // A single extra character is a common typo in converted scripts.
              // Offer a unique match for review, never redirect gameplay to it.
              if (target.length >= 5 && target.length <= 181) {
                for (let i = 0; i < target.length; i++) {
                  const candidate = resolve(target.slice(0, i) + target.slice(i + 1));
                  if (candidate) matches.add(candidate);
                }
              }
              const suggestion = matches.size === 1 ? [...matches][0] : '';
              const hint = suggestion ? '请核对是否应为「' + suggestion + '」。' : '请使用不带 .txt 的脚本名。';
              error('MISSING_SCRIPT', '找不到目标脚本「' + target + '」。' + hint, { target });
            }
            break;
          case 'music': case 'album': {
            const list = a[0] || action + '_list';
            if (!resolve(list)) warn('MISSING_GALLERY_LIST', '缺少鉴赏列表 script/' + list + '.txt。', { target: list });
            break;
          }
          default: visitAssets(row, asset); break;
        }
      }
    }
    return issues;
  }

  function passes(expression, vars) {
    const [, lhs, op, rhs] = comparison.exec(expression);
    const left = constant(lhs) ? +lhs : vars[lhs] ?? 0, right = constant(rhs) ? +rhs : vars[rhs];
    if (right === undefined) return false;
    switch (op) {
      case '=': case '==': return left === right;
      case '!': case '<>': case '!=': return left !== right;
      case '<': return left < right;
      case '<=': return left <= right;
      case '>': return left > right;
      case '>=': return left >= right;
      default: return false;
    }
  }

  function menu(row, state) {
    const { cmd, args: a } = row;
    state.choices = [];
    state.choiceMap = [];
    const layout = state.menu = { cmd, line: row.line, count: +a[0], initial: cmd === 'sel' ? -1 : +a.at(-1) };
    if (cmd === 'select_img' || cmd === 'select_imgs') {
      const atlas = cmd === 'select_img', items = [];
      for (let i = 0; i < layout.count; i++) {
        const j = (atlas ? 3 : 4) * i + 2, flag = a[j + 2];
        const enabled = natural(flag) ? +flag !== 0 : !!state.vars[flag];
        items.push({ name: atlas ? a[1] : a[j - 1], x: +a[j], y: +a[j + 1], enabled });
      }
      // SelectImg enables the whole set when every flag is false. Hidden
      // buttons still occupy a row in the atlas and retain their FSEL index.
      const allOff = !items.some(item => item.enabled);
      layout.images = [];
      items.forEach(({ name, x, y, enabled }, i) => {
        if (!enabled && !allOff) return;
        layout.images.push({ name, x, y });
        state.choices.push(atlas ? name + ' · ' + (i + 1) : name);
        state.choiceMap.push(i);
      });
      layout.initial = state.choiceMap.indexOf(layout.initial);
      return;
    }
    if (cmd !== 'sel') {
      layout.rect = a.slice(-6, -2).map(Number);
      layout.color = a.at(-2);
    } else if (a[1] && !['HINT_NONE', 'HINT_NULL'].includes(a[1])) {
      layout.hint = a[1];
      layout.circles = [];
    }
    for (let i = 0; i < layout.count; i++) {
      if (cmd === 'select_var') {
        const flag = a[2 * i + 2];
        if (flag === '0' || (state.vars[flag] ?? 1) === 0) continue;
      }
      let label = cmd === 'sel' ? row.options[i] : a[(cmd === 'select_var' ? 2 : 1) * i + 1];
      if (layout.hint) {
        layout.circles.push(label.startsWith('○'));
        label = Array.from(label).slice(1).join('');
      }
      state.choices.push(label);
      state.choiceMap.push(i);
    }
    // SelectText applies its initial highlight after filtering.
    if (layout.initial >= state.choices.length) layout.initial = -1;
  }

  function initial(file) {
    return { file, line: 1, pc: 0, bg: '', bgX: 0, bgY: 0, chars: [], hidden: [], speaker: '', text: '',
      title: '', choices: [], choiceMap: [], ended: false, vars: Object.create(null), events: [], stack: [],
      bgm: '', bgmLoop: false, textbox: ['message', 'name'], overlays: [], fade: '', animation: null };
  }
  const copy = value => JSON.parse(JSON.stringify(value));

  function create(scripts = {}, config = {}, { onVisit, onLabel, random = Math.random } = {}) {
    const { files, resolve, start } = parse(scripts, config);
    let state = initial(start);
    const snapshot = () => copy(state);
    const fail = (message, code = 'VM_RUNTIME_ERROR') => {
      state.error = message; state.errorCode = code; state.ended = true;
      return snapshot();
    };
    const fault = (code, message) => { throw Object.assign(new Error(message), { code }); };
    function clearText() { state.text = ''; state.sayRaw = ''; state.speaker = ''; delete state.promptEvent; }
    function clearMenu() { state.choices = []; state.choiceMap = []; delete state.menu; }
    function hide(id) {
      if (id === 'a') { state.chars = []; state.hidden = []; state.overlays = []; return; }
      const i = state.chars.findIndex(ch => ch.id === id);
      if (i >= 0) {
        const ch = state.chars.splice(i, 1)[0];
        ch.x = 50;
        state.hidden.push(ch);
      }
    }
    function show(ch) {
      const { id, name, x, y, layer, mode } = ch;
      if (name.toUpperCase() === 'NULL') return hide(id);
      const next = { id, name, x: +x, y: +y, mode: +mode, layer: +layer };
      state.hidden = state.hidden.filter(item => item.id !== id);
      const i = state.chars.findIndex(item => item.id === id);
      if (i < 0) state.chars.push(next);
      else state.chars[i] = next;
    }
    function move(id, x, y, mode, reveal) {
      const shown = state.chars.find(ch => ch.id === id);
      const ch = shown || state.hidden.find(ch => ch.id === id);
      if (!ch) return;
      Object.assign(ch, { x: +x, y: +(y ?? 0), mode: +(mode ?? 5) });
      if (reveal && !shown) show(ch);
    }
    function jump(label) {
      const target = files.get(state.file).labels.get(label);
      // The S60 interpreter scans back to the original line on a failed jump,
      // so the next readline advances normally. The checker still reports it.
      if (!target && isLegacyMobile(config)) return;
      if (!target) fault('MISSING_LABEL', '找不到标签「' + label + '」。');
      onLabel?.(state.file, target, label, 'jump');
      state.pc = target;
    }
    function change(name, pc = 0) {
      const target = resolve(name);
      if (!target) fault('MISSING_SCRIPT', '找不到脚本「' + name + '」。');
      if (target === start) for (const k of Object.keys(state.vars)) if (!k.startsWith('S')) delete state.vars[k];
      state.file = target;
      state.pc = pc;
      state.line = pc || 1;
    }

    // Returns true when the host must wait for user input. A seek is a linear
    // inspection of the current source file; it never runs branches or media.
    function execute(row, inspecting) {
      const { cmd, args: a } = row, { vars } = state;
      if (!has(commands, cmd)) return false;
      const problem = syntax(row);
      if (problem) {
        if (inspecting) return false;
        fault('INVALID_COMMAND_ARGUMENTS', '#' + cmd + '：' + problem);
      }
      if (!inspecting && events.has(cmd)) {
        let args = a;
        // CPyMO uses atoi for #wait, so legacy tokens such as 500２ mean 500 ms.
        if (cmd === 'wait') args = [String(waitMilliseconds(a[0]))];
        // CPyMO compares the loop argument exactly, rather than parsing it as a number.
        if (cmd === 'se' && a.length > 1) args = [a[0], a[1] === '1' ? '1' : '0'];
        if (cmd === 'bgm' && a.length > 1) args = [a[0], a[1] === '0' ? '0' : '1'];
        if (cmd === 'bg') {
          args = a.slice();
          if (args.length > 1 && !args[1]) args[1] = 'BG_ALPHA';
          if (args.length > 2) args[2] = args[2] === 'BG_FAST' ? '175' : args[2] === 'BG_VERYSLOW' ? '1000' : args[2] || '300';
        }
        state.events.push({ cmd, args });
      }
      switch (cmd) {
        case 'say':
          clearText();
          state.speaker = a[1] ? a[0] : '';
          state.sayRaw = a[1] || a[0] || ' ';
          state.text = newlines(state.sayRaw);
          return true;
        case 'title': state.title = a[0]; break;
        case 'title_dsp':
        case 'date':
          clearText();
          state.promptEvent = { cmd, args: a };
          if (cmd === 'title_dsp') { state.text = state.title; return true; }
          state.text = vars.FMONTH && vars.FDATE ? vars.FMONTH + '月' + vars.FDATE + '日' : '';
          return true;
        case 'waitkey': return true;
        case 'bg': case 'scroll': {
          if (cmd === 'bg' || state.bg !== a[0]) hide('a');
          state.bg = a[0];
          state.bgScroll = cmd === 'scroll';
          state.bgX = +(a[3] || 0);
          state.bgY = +(a[4] || 0);
          clearText();
          break;
        }
        case 'chara': case 'chara_y': for (const ch of characterGroups(row)) show(ch); break;
        case 'chara_cls': hide(a[0]); break;
        case 'chara_pos': move(a[0], a[1], a[2], a[3], false); break;
        case 'chara_scroll':
          if (a.length === 10) show({ id: a[1], name: a[2], x: a[5], y: a[6], mode: a[0], layer: a[8] });
          else move(a[1], a[2], a[3], a[0], true);
          break;
        case 'textbox': state.textbox = a; break;
        case 'fade_in': state.fade = ''; break;
        case 'fade_out': state.fade = a[0]; break;
        case 'bgm': state.bgm = a[0]; state.bgmLoop = a[1] !== '0'; break;
        case 'bgm_stop': state.bgm = ''; state.bgmLoop = false; break;
        case 'anime_on': state.animation = { name: a[1], frames: +a[0], x: +a[2], y: +a[3], delay: +a[4], loop: a[5] === '1' }; break;
        case 'anime_off': state.animation = null; break;
        case 'text': {
          const long = a.length === 8;
          state.overlays.push({ text: newlines(String(vars[a[0]] ?? a[0])), x: +a[1], y: +a[2],
            right: long ? +a[3] : 100, bottom: long ? +a[4] : 100, color: a[long ? 5 : 3],
            size: +a[long ? 6 : 4], instant: !long || a[7] !== '0' });
          return long && a[7] === '0';
        }
        case 'text_off': state.overlays = []; break;
        case 'sel': case 'select_text': case 'select_var': case 'select_img': case 'select_imgs':
          clearText();
          menu(row, state);
          if (!state.choices.length && !inspecting) fault('EMPTY_MENU', '菜单没有可以选择的项目，请检查条件变量。');
          return true;
        case 'set': case 'add': case 'sub': {
          const value = constant(a[1]) ? +a[1] : vars[a[1]] ?? 0;
          const updated = cmd === 'set' ? value : (vars[a[0]] ?? 0) + (cmd === 'add' ? value : -value);
          if (!Number.isSafeInteger(updated)) fault('VARIABLE_OVERFLOW', '变量「' + a[0] + '」超出预览器的整数范围。');
          vars[a[0]] = updated;
          break;
        }
        case 'rand': vars[a[0]] = +a[1] + (inspecting ? 0 : Math.floor(random() * (+a[2] - +a[1] + 1))); break;
        case 'label': if (!inspecting) onLabel?.(state.file, row.line, a[0], 'fallthrough'); break;
        case 'goto': if (!inspecting) jump(a[0]); break;
        case 'if': if (passes(a[0], vars)) return execute(row.action, inspecting); break;
        case 'change': case 'call':
          if (inspecting) break;
          if (cmd === 'call') {
            if (state.stack.length >= maxCalls) fault('CALL_DEPTH_LIMIT', '脚本调用层数已超过 ' + maxCalls + '，请检查递归调用。');
            state.stack.push({ file: state.file, pc: state.pc });
          }
          change(a[0]);
          break;
        case 'ret':
          if (!inspecting && state.stack.length) {
            const prev = state.stack.pop();
            change(prev.file, prev.pc);
          }
          break;
      }
      return false;
    }

    function finishFrame() {
      state.chars.sort((a, b) => a.layer - b.layer);
      return snapshot();
    }
    // Debugger positions refer to the next executable source row, before its
    // effects have happened. Looking ahead must not advance the interpreter.
    function location() {
      if (state.ended) return null;
      const rows = files.get(state.file)?.rows;
      if (!rows) return { file: state.file, line: 1, cmd: '', raw: '' };
      for (let i = state.pc; i < rows.length; i++) {
        const row = rows[i];
        if (row) return { file: state.file, line: row.line, cmd: row.cmd, raw: row.raw };
      }
      return null;
    }
    function choose(choiceIndex) {
      if (!state.choices.length) return snapshot();
      if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= state.choices.length) {
        return { ...snapshot(), error: '请选择列表中的有效选项。' };
      }
      state.vars.FSEL = state.choiceMap[choiceIndex];
      clearMenu();
      return finishFrame();
    }
    function step(choiceIndex) {
      state.events = [];
      if (state.ended) return snapshot();
      if (state.choices.length) {
        if (choiceIndex == null) return snapshot();
        const selected = choose(choiceIndex);
        if (selected.error) return selected;
      }
      try {
        const script = files.get(state.file);
        if (!script) return fail('找不到入口脚本「' + state.file + '」。', 'MISSING_START_SCRIPT');
        while (state.pc < script.rows.length) {
          const row = script.rows[state.pc++];
          if (!row) continue;
          state.line = row.line;
          state.pc = row.end;
          onVisit?.(state.file, row);
          execute(row, false);
          if (!state.choices.length && !location()) state.ended = true;
          return finishFrame();
        }
        state.ended = true;
        return finishFrame();
      } catch (e) { return fail(e.message, e.code); }
    }
    function next(choiceIndex) {
      state.events = [];
      if (state.ended) return snapshot();
      if (state.choices.length) {
        if (choiceIndex == null) return snapshot();
        if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= state.choices.length) {
          return { ...snapshot(), error: '请选择列表中的有效选项。' };
        }
        state.vars.FSEL = state.choiceMap[choiceIndex];
        clearMenu();
      }
      clearText();
      try {
        let executed = 0;
        for (;;) {
          const script = files.get(state.file);
          if (!script) return fail('找不到入口脚本「' + state.file + '」。', 'MISSING_START_SCRIPT');
          if (state.pc >= script.rows.length) { state.ended = true; return finishFrame(); }
          const row = script.rows[state.pc++];
          if (!row) continue;
          state.line = row.line;
          state.pc = row.end;
          if (++executed > maxInstructions) return fail('连续运行超过 ' + maxInstructions + ' 条指令，已停止预览。请检查循环或插入 #waitkey。', 'VM_INSTRUCTION_LIMIT');
          onVisit?.(state.file, row);
          if (execute(row, false)) return finishFrame();
        }
      } catch (e) { return fail(e.message, e.code); }
    }
    function seek(file, line) {
      const name = resolve(file || start);
      state = initial(name || file || start);
      if (!name) return fail('找不到脚本「' + state.file + '」。');
      const { rows } = files.get(name);
      const to = Math.min(rows.length, Math.max(1, Math.trunc(+line) || 1));
      try {
        while (state.pc < to) {
          const row = rows[state.pc++];
          if (state.menu) clearMenu();
          if (!row) continue;
          state.line = row.line;
          state.pc = row.end;
          execute(row, true);
        }
        state.line = to;
        return finishFrame();
      } catch (e) { return fail(e.message); }
    }
    function restore(saved) {
      const position = frame => frame && files.has(frame.file) && Number.isInteger(frame.pc) &&
        frame.pc >= 0 && frame.pc <= files.get(frame.file).rows.length;
      if (!position(saved) || !Array.isArray(saved.stack) || saved.stack.length > maxCalls || !saved.stack.every(position) ||
          !Array.isArray(saved.chars) || !Array.isArray(saved.hidden) || !Array.isArray(saved.choices) || !Array.isArray(saved.overlays) ||
          !Array.isArray(saved.choiceMap) || saved.choiceMap.length !== saved.choices.length || !saved.vars ||
          typeof saved.vars !== 'object' || !Object.values(saved.vars).every(Number.isSafeInteger)) {
        throw new Error('存档损坏，或对应的脚本及行号已不存在。');
      }
      const loaded = copy(saved);
      loaded.vars = Object.assign(Object.create(null), loaded.vars);
      loaded.events = [];
      if (!loaded.choices.length) delete loaded.menu;
      else if (!loaded.menu) {
        // Older save slots only contain labels and original FSEL indices.
        // Recover placement if the script still describes those choices.
        const source = files.get(loaded.file).rows[loaded.line - 1];
        const row = source?.action || source;
        if (row && choiceCommands.has(row.cmd) && row.end === loaded.pc && !syntax(row)) {
          const candidate = { vars: loaded.vars };
          menu(row, candidate);
          if (candidate.choices.length === loaded.choices.length && candidate.choices.every((label, i) =>
            label === loaded.choices[i] && candidate.choiceMap[i] === loaded.choiceMap[i])) loaded.menu = candidate.menu;
        }
      }
      state = loaded;
      return finishFrame();
    }
    return { next, step, choose, location, seek, restore, snapshot };
  }

  const api = { commands, check, create, visitAssets, visitScriptRows, waitMilliseconds, isLegacySoundStop, parse, listNames, syntax };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Pymo = api;
})(globalThis);
