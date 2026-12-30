'use strict';
const { parse, quoted } = require('./renpy-parse');
const { expressions } = require('./renpy-expr');
const { createMedia } = require('./renpy-media');
const clean = (s) =>
  String(s)
    .replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ')
    .trim();
const field = (s) => clean(s).replace(/,/g, '，');
const label = /^label\s+([.\p{L}_][.\p{L}\p{N}_]*)(?:\s*\((.*)\))?(?:\s+hide)?\s*:$/u;
const namedMenu = /^menu\s+([.\p{L}_][.\p{L}\p{N}_]*)\s*:$/u;
function compile(text, opts) {
  const project = Array.isArray(opts.sources);
  const docs = parse(text, opts.sources || [{ line: 1, name: 'start' }]);
  const issues = [],
    scripts = Object.create(null),
    defaults = [],
    labels = new Map(),
    actors = new Map([['narrator', '']]);
  const stats = { files: docs.length, labels: 0, dialogue: 0, choices: 0, voices: 0 };
  let current,
    serial = 0,
    out = defaults;
  const at = (n) => {
    current = n;
    opts.onLine(n.line);
  };
  const emit = (s) => {
    out.push(s);
    if (s.startsWith('#vo ')) stats.voices++;
  };
  function report(message) {
    const { line, source, doc } = current;
    issues.push({ line, source, message });
    emit(
      '; [第 ' +
        ((opts.sourceLine?.(line) ?? line) - (doc.originalLine ?? doc.line) + 1) +
        ' 行] ' +
        clean(message) +
        '：' +
        clean(source).slice(0, 240),
    );
  }
  const media = createMedia({ ...opts, emit, report });
  function fresh() {
    let id;
    do {
      id = '__rp_' + ++serial;
    } while (labels.has(id));
    return id;
  }
  const { assign, guard } = expressions({ emit, fresh, report });
  function declaration(n) {
    const { s } = n;
    if (media.define(s)) return true;
    const def = /^(define|default)\s+(?:-?\d+\s+)?([\p{L}_][\p{L}\p{N}_.]*)\s*=\s*(.+)$/u.exec(s);
    if (!def) return false;
    const [, type, key, value] = def;
    const actor =
      /^(?:Character|DynamicCharacter|ADVCharacter|NVLCharacter)\(\s*(?:name\s*=\s*)?(.*)\)$/.exec(
        value,
      );
    if (actor) {
      const arg = quoted(actor[1]);
      if (
        arg &&
        (!arg.tail || arg.tail.startsWith(',')) &&
        !value.startsWith('Dynamic') &&
        !/\bdynamic\s*=\s*True/.test(value)
      )
        actors.set(key, arg.value);
      else if (/^None(?:,|$)/.test(actor[1])) actors.set(key, '');
      else {
        actors.set(key, key);
        report('动态角色名需手动填写，暂用角色标识');
      }
    } else if (!/^(config|gui|build|style|preferences)\./.test(key)) {
      const arg = quoted(value);
      if (type === 'define' && arg && !arg.tail) actors.set(key, arg.value);
      else if (!assign(key + ' = ' + value)) report('无法转换的变量声明，仅支持静态整数和布尔值');
    }
    return true;
  }
  // Global labels, local scopes and definitions may appear after the first use.
  function scan(nodes, doc, scope, top = false) {
    for (const n of nodes) {
      at(n);
      const s = n.s;
      if (top && /^init(?:\s+-?\d+)?\s*:$/u.test(s)) {
        n.skip = true;
        scan(n.children, doc, scope, true);
        continue;
      }
      if (top && declaration(n)) {
        n.skip = true;
        continue;
      }
      if (
        top &&
        /^(?:screen|style|transform|layeredimage|translate|init\b.*\bpython|python|init\s+offset)\b/.test(
          s,
        )
      ) {
        n.skip = true;
        if (!/^(?:gui|screens|options)\.rpy$/i.test(doc.file || '') && !/^init\s+offset/.test(s))
          report('未导入界面、样式、翻译块或 Python/动画定义');
        continue;
      }
      const m = label.exec(s) || namedMenu.exec(s);
      if (m) {
        const name = m[1].startsWith('.') ? scope.name + m[1] : m[1];
        if (!name.includes('.')) scope.name = name;
        if (labels.has(name)) {
          report('重复标签，保留首次定义：' + name);
          n.skip = true;
          continue;
        }
        n.name = name;
        labels.set(name, { doc, id: labels.size + 1, name });
        doc.names.push(name);
        if (m[2]?.trim()) report('标签参数未转换，请手动核对');
      }
      n.scope = scope.name;
      if (m || /^(?:if|elif|else|while|menu)\b/.test(s) || (/^['"_]/.test(s) && s.endsWith(':')))
        scan(n.children, doc, scope);
    }
  }
  for (const doc of docs) {
    doc.names = [];
    scan(doc.children, doc, { name: '' }, true);
  }
  stats.labels = labels.size;
  const entry = labels.get('start') || labels.values().next().value;
  const end = fresh(),
    ret = fresh(),
    returns = [];
  function textField(value) {
    let review = false;
    const plain = value.replace(/\{\{|\[\[|\{[^{}]*\}|\[[^\]]*\]/g, (tag) => {
      if (tag === '{{' || tag === '[[') return tag[0];
      if (tag.startsWith('[')) {
        review = true;
        return tag;
      }
      if (/^\{(?:p|w)(?:=.+)?\}$/.test(tag)) return '\\r';
      if (
        !/^\{(?:\/?(?:b|i|u|s|size|font|color|alpha|cps|outlinecolor|a)(?:=[^}]*)?|#.*)\}$/.test(
          tag,
        )
      )
        review = true;
      return '';
    });
    if (review) report('插值保留为文字，特殊文本标签需手动核对');
    if (plain.includes(',')) report('半角逗号已转换为全角');
    return field(plain);
  }
  function say(s) {
    let who = '',
      arg = quoted(s);
    if (arg) {
      const second = quoted(arg.tail);
      if (second) {
        who = arg.value;
        arg = second;
      }
    } else {
      const m =
        /^([\p{L}_][\p{L}\p{N}_.]*)(?:\s+[@\p{L}\p{N}_-]+)*?\s+((?:_\()?['"][\s\S]*)$/u.exec(s);
      if (!m || !(arg = quoted(m[2]))) return false;
      who = actors.get(m[1]) ?? m[1];
      if (!actors.has(m[1])) report('未找到角色定义，暂用标识 ' + m[1]);
      if (s.slice(m[1].length, -m[2].length).trim()) report('对白表情属性需核对立绘');
    }
    if (arg.tail && !/^(?:with\s+|nointeract\b|id\s+|\()/.test(arg.tail)) return false;
    if (arg.tail && !arg.tail.startsWith('id ')) report('对白附加效果已略过');
    const actor = textField(who);
    for (const part of arg.triple ? arg.value.split(/\n\s*\n/) : [arg.value]) {
      const body = textField(part);
      if (!body) continue;
      emit('#say ' + (actor ? actor + ',' : '') + body);
      stats.dialogue++;
    }
    return true;
  }
  function menu(n) {
    const items = [],
      done = fresh();
    for (const child of n.children) {
      at(child);
      const q = quoted(child.s);
      const match = q && /^(?:if\s+(.+?))?\s*:$/.exec(q.tail);
      if (match) {
        const title = textField(q.value).replace(/^#/, '＃');
        if (!title) {
          report('选项缺少文字');
          continue;
        }
        items.push({ title, test: match[1], child, dest: fresh(), flag: '1' });
      } else if (!say(child.s)) report('菜单附加设置或选项格式需要手动处理');
    }
    at(n);
    if (!items.length || items.length > 4096) return report('菜单选项数量不在 1–4096 内');
    stats.choices++;
    if (items.some((x) => x.test)) {
      for (const x of items) {
        if (!x.test) continue;
        at(x.child);
        const skip = fresh();
        x.flag = 'F_RMENU' + ++serial;
        emit('#set ' + x.flag + ',0');
        guard(x.test, skip);
        emit('#set ' + x.flag + ',1');
        emit('#label ' + skip);
      }
      if (items.every((x) => x.test)) {
        const show = fresh();
        for (const x of items) emit('#if ' + x.flag + '!=0,goto ' + show);
        emit('#goto ' + done);
        emit('#label ' + show);
      }
      emit(
        '#select_var ' +
          [
            items.length,
            ...items.flatMap((x) => [x.title, x.flag]),
            10,
            10,
            90,
            85,
            '#FFFFFF',
            -1,
          ].join(','),
      );
    } else {
      emit('#sel ' + items.length);
      for (const x of items) emit(x.title);
    }
    items.forEach((x, i) => emit('#if FSEL=' + i + ',goto ' + x.dest));
    for (const x of items) {
      emit('#label ' + x.dest);
      block(x.child.children);
      emit('#goto ' + done);
    }
    emit('#label ' + done);
  }
  function transfer(target, call) {
    if (!target) return report('未找到静态目标标签，请检查来源文件');
    if (!call && current.doc === target.doc) return emit('#goto ' + target.name);
    if (project) {
      emit('#set F_RROUTE,' + target.id);
      if (call) emit('#add F_RDEPTH,1');
      emit((call ? '#call ' : '#change ') + target.doc.name);
    } else {
      // Single-script mode has no sibling script to #call. Keep a bounded stack
      // of continuation ids and dispatch only at the shared return block.
      const back = fresh();
      returns.push(back);
      emit('#if F_RDEPTH>=16,goto ' + end);
      for (let i = 15; i > 0; i--) emit('#set F_RS' + i + ',F_RS' + (i - 1));
      emit('#set F_RS0,' + returns.length);
      emit('#add F_RDEPTH,1');
      emit('#goto ' + target.name);
      emit('#label ' + back);
    }
  }
  function block(nodes) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.skip) continue;
      at(n);
      const { s, children } = n;
      if (n.error) {
        report(n.error);
        if (n.name) emit('#label ' + n.name);
        continue;
      }
      if (n.name) {
        emit('#label ' + n.name);
        if (s.startsWith('label ')) {
          block(children);
          continue;
        }
      }
      if (/^menu(?:\s+[^:]*)?\s*:$/.test(s)) {
        menu(n);
        continue;
      }
      if (/^if\s+.+:$/.test(s)) {
        const done = fresh();
        let branch = n;
        for (;;) {
          at(branch);
          const skip = fresh();
          guard(branch.s.replace(/^(?:if|elif)\s+|:$/g, ''), skip);
          block(branch.children);
          emit('#goto ' + done);
          emit('#label ' + skip);
          if (!/^elif\s+.+:$/.test(nodes[i + 1]?.s || '')) break;
          branch = nodes[++i];
        }
        if (/^else\s*:$/.test(nodes[i + 1]?.s || '')) block(nodes[++i].children);
        emit('#label ' + done);
        continue;
      }
      const loop = /^while\s+(.+):$/.exec(s);
      if (loop) {
        const begin = fresh(),
          done = fresh();
        emit('#label ' + begin);
        guard(loop[1], done);
        block(children);
        emit('#goto ' + begin);
        emit('#label ' + done);
        continue;
      }
      if (/^return(?:\s|$)/.test(s)) {
        if (s !== 'return' && !assign('_return = ' + s.slice(7))) report('返回值需手动处理');
        emit('#goto ' + ret);
        continue;
      }
      if (/^(?:jump|call)\b/.test(s)) {
        const m =
          /^(jump|call)\s+([.\p{L}_][.\p{L}\p{N}_]*)(?:\s*\(\s*\))?(?:\s+from\s+[.\p{L}\p{N}_]+)?$/u.exec(
            s,
          );
        if (!m) report('动态跳转、带参数调用或自定义界面需手动处理');
        else {
          const target = m[2].startsWith('.') ? n.scope + m[2] : m[2];
          if (!labels.has(target)) report('未找到标签 ' + target);
          else transfer(labels.get(target), m[1] === 'call');
        }
        if (/^jump\b/.test(s) && (!m || !labels.has(m[2].startsWith('.') ? n.scope + m[2] : m[2])))
          emit('#goto ' + end);
        continue;
      }
      if (s === 'pass' || s === 'window auto') continue;
      if (/^(?:show|scene|hide)\b.*:$/.test(s)) {
        report('ATL 动画仅保留静态图像');
        media.run(s.slice(0, -1).trim(), nodes[i + 1]?.s);
        continue;
      }
      if (children.length || s.endsWith(':')) {
        report('未转换的代码块（Python、界面或演出逻辑）');
        continue;
      }
      if (media.run(s, nodes[i + 1]?.s)) continue;
      if (s.startsWith('$')) {
        if (!assign(s.slice(1).trim())) report('未执行 Python 表达式，请手动转换');
        continue;
      }
      if (!say(s)) report('暂不支持这条 Ren’Py 语句');
    }
  }
  const story = docs.filter((doc) => doc.children.some((n) => !n.skip));
  if (project && story.length && !labels.has('start')) {
    at(story[0].children.find((n) => !n.skip));
    report('未找到 label start，暂从第一个剧情标签或脚本开始');
  }
  const serialize = (lines) => (lines.length ? lines.join('\n') + '\n' : '');
  if (project && story.length) {
    emit('#set F_RDEPTH,0');
    emit('#set F_RROUTE,' + (entry?.id || 0));
    emit('#change ' + (entry?.doc.name || story[0].name));
    scripts.start = serialize(defaults);
  }
  for (const doc of story) {
    out = project ? [] : defaults;
    if (project) {
      emit('; Ren’Py · ' + clean(doc.file));
      for (const name of doc.names) emit('#if F_RROUTE=' + labels.get(name).id + ',goto ' + name);
    } else {
      if (/^\s*call\s+/m.test(text)) emit('#set F_RDEPTH,0');
      if (entry && doc.children.find((n) => !n.skip)?.name !== entry.name)
        emit('#goto ' + entry.name);
    }
    block(doc.children);
    if (project) {
      emit('#label ' + ret);
      emit('#if F_RDEPTH=0,goto ' + end);
      emit('#sub F_RDEPTH,1');
      emit('#ret');
    } else if (returns.length) {
      emit('#label ' + ret);
      emit('#if F_RDEPTH=0,goto ' + end);
      emit('#sub F_RDEPTH,1');
      emit('#set F_RCONT,F_RS0');
      for (let i = 0; i < 15; i++) emit('#set F_RS' + i + ',F_RS' + (i + 1));
      returns.forEach((name, i) => emit('#if F_RCONT=' + (i + 1) + ',goto ' + name));
    } else emit('#label ' + ret);
    emit('#label ' + end);
    scripts[doc.name] = serialize(out);
  }
  if (!scripts.start) scripts.start = serialize(defaults);
  return { script: scripts.start, scripts, issues, stats };
}
module.exports = { compile };
