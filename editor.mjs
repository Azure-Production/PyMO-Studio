import { Annotation, EditorState, Compartment, Facet, Transaction } from '@codemirror/state';
import {
  EditorView,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  drawSelection,
  highlightSpecialChars,
  Decoration,
  ViewPlugin,
  gutter,
  GutterMarker,
} from '@codemirror/view';
import {
  defaultKeymap,
  indentWithTab,
  moveLineUp,
  moveLineDown,
  copyLineDown,
  deleteLine,
} from '@codemirror/commands';
import {
  search,
  openSearchPanel,
  searchKeymap,
  highlightSelectionMatches,
  gotoLine,
} from '@codemirror/search';
import { autocompletion, completionKeymap, startCompletion } from '@codemirror/autocomplete';
import { setDiagnostics, lintGutter } from '@codemirror/lint';
const historyAction = Annotation.define();
const sourceSyntax = Facet.define({ combine: (values) => !!values[0] });
const lineActions = {
  'move.line': '移动脚本行',
  'input.copyline': '复制脚本行',
  'delete.line': '删除脚本行',
};
const palette = {
  say: 'dialog',
  bg: 'picture',
  scroll: 'picture',
  chara: 'picture',
  sel: 'branch',
  label: 'branch',
  if: 'branch',
  goto: 'branch',
  change: 'branch',
  call: 'branch',
  ret: 'branch',
  title: 'title',
  se: 'audio',
  bgm: 'audio',
  vo: 'audio',
  movie: 'audio',
};
const local = {
  Find: '查找',
  Replace: '替换',
  next: '下一个',
  previous: '上一个',
  all: '全选',
  replace: '替换',
  'replace all': '全部替换',
  'match case': '区分大小写',
  'by word': '全字匹配',
  regexp: '正则表达式',
  'Go to line': '跳转到行',
  go: '跳转',
  close: '关闭',
  'current match': '当前匹配',
  'replaced $ matches': '已替换 $ 处',
  'No diagnostics': '没有问题',
  'No results': '没有结果',
  'Replace all': '全部替换',
  Search: '查找',
  'Toggle replace': '展开替换',
  'Go to line:': '跳转行号：',
  'whole word': '全词匹配',
};
function decorations(view) {
  const marks = [];
  const yukimi = view.state.facet(sourceSyntax);
  let prev = -1;
  function add(from, to, kind) {
    if (to > from) marks.push(Decoration.mark({ class: 'tok-' + kind }).range(from, to));
  }
  for (const area of view.visibleRanges) {
    let pos = area.from;
    while (pos <= area.to) {
      const l = view.state.doc.lineAt(pos);
      pos = l.to + 1;
      if (l.from === prev) continue;
      prev = l.from;
      if (yukimi) {
        if (/^\s*#/.test(l.text)) add(l.from, l.to, 'comment');
        else if (/^\s*[-@]/.test(l.text)) {
          for (const token of l.text.matchAll(/"(?:[^"\\]|\\.)*"|@[\w]+|-\s*\w+|\b\d+\b/g)) {
            const value = token[0];
            add(
              l.from + token.index,
              l.from + token.index + value.length,
              value.startsWith('"') ? 'speaker' : /^\d/.test(value) ? 'number' : 'branch',
            );
          }
        }
        continue;
      }
      const m = /^(\s*)(#[a-zA-Z_]+)(\s*)(.*)$/.exec(l.text);
      if (!m) {
        if (l.text.trim()) add(l.from, l.to, /^\s*(;|\/\/|#)/.test(l.text) ? 'comment' : 'choice');
        continue;
      }
      const k = m[2].slice(1),
        start = l.from + m[1].length,
        b = start + m[2].length + m[3].length;
      add(
        start,
        start + m[2].length,
        !window.Pymo.commands[k]
          ? 'unknown'
          : palette[k] || (k.startsWith('chara') ? 'picture' : 'other'),
      );
      if (k === 'say') {
        let i = m[4].indexOf(',');
        if (i >= 0) {
          add(b, b + i, 'speaker');
          add(b + i, b + i + 1, 'sep');
        }
        continue;
      }
      if (k === 'title') {
        add(b, l.to, 'heading');
        continue;
      }
      const re = /[^,]+|,/g;
      let x;
      while ((x = re.exec(m[4])))
        add(
          b + x.index,
          b + x.index + x[0].length,
          x[0] === ','
            ? 'sep'
            : /^[+-]?\d+(?:\.\d+)?$/.test(x[0].trim())
              ? 'number'
              : k === 'label'
                ? 'label'
                : 'value',
        );
    }
  }
  return Decoration.set(marks, true);
}
const color = ViewPlugin.fromClass(
  class {
    constructor(v) {
      this.marks = decorations(v);
    }
    update(u) {
      if (u.docChanged || u.viewportChanged) this.marks = decorations(u.view);
    }
  },
  { decorations: (v) => v.marks },
);
window.createEditor = function (parent, onUpdate, project, onHistory) {
  let view,
    buffer = new Map(),
    file,
    wrap = new Compartment(),
    wrapped = true,
    readOnly = false;
  const lock = new Compartment();
  const debug = new Compartment();
  class DebugMarker extends GutterMarker {
    constructor(breakpoint, execution) {
      super();
      this.breakpoint = breakpoint;
      this.execution = execution;
    }
    eq(other) {
      return this.breakpoint === other.breakpoint && this.execution === other.execution;
    }
    toDOM() {
      const marker = document.createElement('span');
      marker.className =
        'debug-gutter-dot' +
        (this.breakpoint ? ' breakpoint' : '') +
        (this.execution ? ' execution' : '');
      marker.textContent = this.execution ? '▶' : '●';
      marker.title = this.execution
        ? '下一条执行指令 · 单击切换断点'
        : this.breakpoint
          ? '删除断点'
          : '设置断点';
      return marker;
    }
  }
  let debugState = { breakpoints: [], line: null };
  function debugExtensions() {
    const marks = [],
      points = new Set(debugState.breakpoints);
    if (view)
      for (const n of [...new Set([...points, debugState.line])]
        .filter((n) => n > 0 && n <= view.state.doc.lines)
        .sort((a, b) => a - b)) {
        const current = n === debugState.line;
        if (current || points.has(n))
          marks.push(
            Decoration.line({
              class: current ? 'cm-debug-execution' : 'cm-debug-breakpoint',
            }).range(view.state.doc.line(n).from),
          );
      }
    return [
      gutter({
        class: 'cm-debug-gutter',
        initialSpacer: () => new DebugMarker(false, false),
        lineMarker: (v, line) => {
          const n = v.state.doc.lineAt(line.from).number;
          return new DebugMarker(points.has(n), n === debugState.line);
        },
        domEventHandlers: {
          mousedown: (v, line, event) => {
            if (event.button !== 0) return false;
            window.DebugUI?.toggleBreakpoint(file, v.state.doc.lineAt(line.from).number);
            event.preventDefault();
            return true;
          },
        },
      }),
      EditorView.decorations.of(Decoration.set(marks)),
    ];
  }
  const permission = () => [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorState.changeFilter.of(() => !readOnly),
  ];
  function setReadOnly(value) {
    readOnly = value;
    view.dispatch({ effects: lock.reconfigure(permission()) });
  }
  function update(u) {
    if (u.docChanged) {
      const transaction = u.transactions.find((tr) => tr.docChanged);
      const type = transaction.annotation(Transaction.userEvent) || '';
      const history =
        transaction.annotation(historyAction) ||
        (lineActions[type] && { kind: 'structure', label: lineActions[type] });
      if (type !== 'studio.replay')
        onHistory?.({
          ...history,
          file,
          type,
          forward: u.changes,
          backward: u.changes.invert(u.startState.doc),
          before: u.startState.selection,
          after: u.state.selection,
        });
    }
    if (u.docChanged || u.selectionSet) onUpdate(u.docChanged ? u.state.doc.toString() : null);
  }
  function replay(action, redo) {
    if (readOnly || action.file !== file) throw Error('当前脚本无法撤销。');
    view.dispatch({
      changes: redo ? action.forward : action.backward,
      selection: redo ? action.after : action.before,
      scrollIntoView: true,
      userEvent: 'studio.replay',
    });
  }
  const hint = (ctx) => {
    if (ctx.state.facet(sourceSyntax)) {
      const start = ctx.state.doc.lineAt(ctx.pos).from;
      const raw = ctx.state.sliceDoc(start, ctx.pos);
      const token = /^\s*(@\w*|-\s*\w*)$/.exec(raw);
      if (!token && !(ctx.explicit && !raw.trim())) return null;
      return {
        from: ctx.pos - (token?.[1].length || 0),
        options: yukimiReference.map(({ label, title, example, help }) => ({
          label,
          detail: title,
          apply: example,
          info: help,
          type: 'keyword',
        })),
      };
    }
    let word = ctx.matchBefore(/#[a-z_]*$/i);
    if (word || (ctx.explicit && !ctx.matchBefore(/\S\s+[^\s]*$/)))
      return {
        from: word?.from ?? ctx.pos,
        options: Object.entries(window.Pymo.commands).map(([k, d]) => ({
          label: '#' + k,
          detail: d.title,
          info: d.help,
          apply: d.example,
          type: 'keyword',
        })),
      };
    const raw = ctx.state.sliceDoc(ctx.state.doc.lineAt(ctx.pos).from, ctx.pos),
      m = raw.match(/^\s*#(\w+)\s+([^\s]*)$/);
    if (!m) return null;
    const pr = project(),
      arg = m[2].split(','),
      folder = { bg: 'bg', chara: 'chara', bgm: 'bgm', se: 'se', vo: 'voice', movie: 'video' }[
        m[1]
      ];
    let names = [];
    if (folder && arg.length === (folder === 'chara' ? 2 : 1))
      names = pr.assets.filter((x) => x.folder === folder).map((x) => x.name);
    if (['call', 'change'].includes(m[1])) names = Object.keys(pr.scripts);
    if (m[1] === 'goto')
      names = [...ctx.state.doc.toString().matchAll(/^\s*#label\s+(.+)$/gm)].map((m) =>
        m[1].trim(),
      );
    return names.length
      ? {
          from: ctx.pos - arg.at(-1).length,
          options: names.map((label) => ({ label, type: 'variable' })),
        }
      : null;
  };
  const extensions = [
    debug.of(debugExtensions()),
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    drawSelection(),
    highlightSpecialChars(),
    color,
    lock.of(permission()),
    lintGutter(),
    search({ top: true }),
    highlightSelectionMatches(),
    EditorState.phrases.of(local),
    EditorState.tabSize.of(2),
    wrap.of(EditorView.lineWrapping),
    autocompletion({ override: [hint], maxRenderedOptions: 18 }),
    keymap.of([...completionKeymap, ...searchKeymap, ...defaultKeymap, indentWithTab]),
    EditorView.updateListener.of(update),
  ];
  view = new EditorView({ parent, state: EditorState.create({ extensions }) });
  const line = () => view.state.doc.lineAt(view.state.selection.main.head);
  function at(n) {
    return view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
  }
  function jump(n, focus = true) {
    const l = at(n);
    view.dispatch({
      selection: { anchor: l.from },
      effects: EditorView.scrollIntoView(l.from, { y: 'nearest', yMargin: 50 }),
    });
    if (focus) view.focus();
  }
  function change(from, to, insert, anchor, history) {
    if (readOnly) throw Error('当前工程只读。');
    if (view.state.sliceDoc(from, to) === insert) return;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: anchor ?? from + insert.length },
      scrollIntoView: true,
      userEvent: 'input.studio',
      annotations: history && historyAction.of(history),
    });
  }
  function replaceRows(n, end, value, stay = false, history) {
    const l = at(n),
      last = at(end),
      current = line();
    const offset =
      stay && current.from > last.to
        ? current.from + value.length - (last.to - l.from)
        : stay && current.from < l.from
          ? current.from
          : l.from;
    change(l.from, last.to, value, offset, history);
  }
  function insert(text, history) {
    let l = line();
    if (l.text.trim() === '') change(l.from, l.to, text, l.from, history);
    else change(l.to, l.to, '\n' + text, l.to + 1, history);
    view.focus();
  }
  function open(key, text, n) {
    if (file !== key) {
      if (file) buffer.set(file, { state: view.state, top: view.scrollDOM.scrollTop });
      file = key;
      const cached = buffer.get(key);
      const isSource = project()?.projectType === 'cpymo';
      view.setState(
        cached?.state ||
          EditorState.create({
            doc: text,
            extensions: [
              extensions,
              sourceSyntax.of(isSource),
              EditorView.contentAttributes.of({
                'aria-label': isSource ? 'YukimiScript 源文件编辑器' : 'PyMO 脚本编辑器',
                spellcheck: 'false',
              }),
            ],
          }),
      );
      view.dispatch({
        effects: [
          wrap.reconfigure(wrapped ? EditorView.lineWrapping : []),
          lock.reconfigure(permission()),
        ],
      });
      view.scrollDOM.scrollTop = cached?.top || 0;
    }
    if (n) jump(n, false);
    view.requestMeasure();
  }
  function diagnostics(items) {
    const marks = items.map((item) => {
      const l = at(item.line);
      return { from: l.from, to: l.to, severity: item.level, message: item.message };
    });
    view.dispatch(setDiagnostics(view.state, marks));
  }
  function run(cmd) {
    const f = {
      find: openSearchPanel,
      go: gotoLine,
      up: moveLineUp,
      down: moveLineDown,
      duplicate: copyLineDown,
      remove: deleteLine,
      hint: startCompletion,
    }[cmd];
    if (f) {
      view.focus();
      f(view);
    }
  }
  return {
    view,
    open,
    run,
    line,
    at,
    jump,
    insert,
    replaceRows,
    diagnostics,
    setReadOnly,
    debugMarkers(value) {
      debugState = value;
      view.dispatch({ effects: debug.reconfigure(debugExtensions()) });
    },
    replay,
    reset() {
      file = null;
      buffer.clear();
    },
    wrap(value) {
      wrapped = value;
      view.dispatch({ effects: wrap.reconfigure(value ? EditorView.lineWrapping : []) });
    },
    refresh() {
      view.requestMeasure();
    },
    column() {
      return view.state.selection.main.head - line().from + 1;
    },
    replaceAll(text, history) {
      change(0, view.state.doc.length, text, 0, history);
    },
  };
};
