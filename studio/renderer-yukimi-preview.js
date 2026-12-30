'use strict';

// Preview compiles only the active buffer. F7 and F5 still compile the entire project.
const YukimiPreview = (() => {
  function firstLine(source) {
    const lines = source.split('\n');
    const dialogue = lines.findIndex((line) => /^\s*[^\s@#-]/.test(line));
    if (dialogue !== -1) return dialogue + 1;
    return Math.max(1, lines.findIndex((line) => /^\s*@(bg|chara|text|sel_do)\b/.test(line)) + 1);
  }

  function index(name, { text, map }, config) {
    const rows = text.split('\n');
    const bySource = [];
    const scenes = [];
    let scene;
    // ykmc can emit branches in a different order than the source. Preserve the
    // first command for each line; seek() itself consumes the entire menu.
    for (let i = 1; i < map.length; i++) {
      const row = rows[i - 1];
      if (row.startsWith('#label SCN_')) {
        scene = { name: row.slice(11), start: i };
      } else if (scene && /^#(?:bg|chara|chara_y|text|say|sel|select_\w+)\s/.test(row)) {
        scene.opening ??= i;
      }
      scenes[i] = scene;
      if (row.startsWith('#')) bySource[map[i]] ??= i;
    }
    const engine = Pymo.create({ [name]: text }, { ...config, startscript: name });
    return (line) => {
      let at = Math.min(line, bySource.length - 1);
      while (at > 0 && !bySource[at]) at--;
      let target = bySource[at] || 1;
      const scene = scenes[target];
      if (target === scene?.start && scene.opening) target = scene.opening;
      return { snapshot: engine.seek(name, target), command: rows[target - 1], target, scene };
    };
  }

  function attach(stage, pr) {
    const status = div('source-status');
    status.setAttribute('role', 'status');
    const command = el('code', 'source-command');
    const details = div('source-output');
    put($('sourcePreview'), status, command, details);
    const prev = ib('ChevronLeft', '上一行', () => jump(file, Math.max(1, rowNo() - 1)));
    const next = ib('ChevronRight', '下一行', () =>
      jump(file, Math.min(editor.view.state.doc.lines, rowNo() + 1)),
    );
    const position = span('source-line');
    put(
      $('transport'),
      prev,
      position,
      next,
      div('spacer'),
      btn('检查', 'ListChecks', () => act('check'), '', '编译检查全部脚本  F7'),
      btn('试玩', 'Play', () => act('run'), 'run', '编译并从头试玩  F5'),
    );
    const destroy = stage.destroy;
    let current,
      timer,
      pending,
      running = false;
    stage.destroy = () => {
      current = pending = null;
      clearTimeout(timer);
      destroy();
    };
    function valid(job) {
      return (
        job === current && project === pr && file === job.name && pr.scripts[file] === job.source
      );
    }
    function show(job) {
      const { snapshot, target, command: text, scene } = job.seek(rowNo());
      if (snapshot.error) throw Error(snapshot.error);
      stage.paint(snapshot);
      frame = snapshot;
      status.classList.remove('failed');
      const prefix = scene ? '场景 ' + scene.name + '　·　' : '';
      put(
        status,
        ico('FileCode2'),
        span('ellipsis', prefix + job.name + '.txt · 第 ' + target + ' 行'),
      );
      command.hidden = false;
      command.textContent = text;
    }
    function fail(issue) {
      status.classList.add('failed');
      const title = frame ? '预览暂停，保留上次画面' : '暂时无法预览';
      const reason = div('source-error', issue.message);
      put(
        status,
        ico('CircleAlert'),
        span('', title),
        issue.line && btn('第 ' + issue.line + ' 行', null, () => jump(file, issue.line)),
        reason,
      );
      command.hidden = true;
    }
    // Keep at most one compiler process and one replacement request. A stale
    // success or error may not overwrite the selected tab or its latest edit.
    async function compile() {
      if (running || !pending) return;
      const job = pending;
      pending = null;
      running = true;
      try {
        const result = await invoke('previewSource', {
          root: pr.root,
          file: job.name,
          source: job.source,
        });
        if (!valid(job)) return;
        if (result.issue) return fail(result.issue);
        job.seek = index(job.name, result, pr.config);
        show(job);
      } catch (e) {
        if (valid(job)) fail(e);
      } finally {
        running = false;
        if (pending) compile();
      }
    }
    stage.position = (line) => {
      prev.disabled = line <= 1;
      next.disabled = line >= editor.view.state.doc.lines;
      position.textContent = '第 ' + line + ' 行';
      if (current && valid(current)) {
        if (current.seek) {
          try {
            show(current);
          } catch (e) {
            fail(e);
          }
        }
        return;
      }
      const switched = current?.name !== file;
      if (switched) {
        frame = null;
        stage.paint({});
      }
      current = { name: file, source: pr.scripts[file] };
      clearTimeout(timer);
      pending = null;
      status.classList.remove('failed');
      put(status, span('spin'), span('', '正在编译 ' + scriptName(file) + '…'));
      command.hidden = true;
      timer = setTimeout(
        () => {
          pending = current;
          compile();
        },
        switched ? 0 : 210,
      );
    };
  }

  return { firstLine, attach };
})();
