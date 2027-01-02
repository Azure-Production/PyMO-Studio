'use strict';

// The debugger owns a separate stage, so browsing source never seeks its VM.
const DebugUI = (() => {
  let session = null,
    last = null,
    stage = null,
    owner = null,
    signature = '',
    root = null;
  let breakpoints = [],
    generation = 0,
    timer = null,
    compiling = false,
    note = '';
  let lastPaint = 0;
  const key = () => 'pymo.studio.debug.breakpoints:' + project.root;
  const documentSignature = () => JSON.stringify([project.scripts, project.config]);
  const integerValue = (value) => {
    if (!/^[+-]?\d+$/.test(value.trim())) throw Error('变量值必须是整数。');
    return Number(value);
  };
  function ensureProject() {
    if (!project || root === project.root) return;
    root = project.root;
    try {
      const saved = JSON.parse(localStorage.getItem(key()) || '[]');
      breakpoints = Array.isArray(saved)
        ? saved
            .filter(
              (b) =>
                b &&
                typeof b.file === 'string' &&
                Number.isSafeInteger(b.line) &&
                b.line > 0 &&
                Object.hasOwn(project.scripts, b.file),
            )
            .slice(0, 500)
        : [];
    } catch {
      breakpoints = [];
    }
  }
  function persist() {
    try {
      localStorage.setItem(key(), JSON.stringify(breakpoints));
    } catch {}
  }
  function current() {
    return session ? session.snapshot() : last;
  }
  function active() {
    return !!session || compiling;
  }
  function removeStage() {
    stage?.destroy();
    stage = null;
    $('debugCanvas')?.remove();
    $('shell').classList.remove('debug-active');
    if (project) $('previewTitle').textContent = isYukimi() ? '实时预览' : '场景预览';
  }
  function stop(message = '调试已停止。可重新开始。') {
    generation++;
    clearTimeout(timer);
    timer = null;
    compiling = false;
    if (session) {
      session.pause();
      last = session.snapshot();
    }
    session = null;
    owner = null;
    note = message;
    removeStage();
    markEditor();
    refresh();
  }
  function reset() {
    stop('');
    root = null;
    breakpoints = [];
    last = null;
    note = '';
  }
  function invalidate() {
    // CodeMirror invokes this during its update; defer marker transactions.
    if (active()) {
      generation++;
      clearTimeout(timer);
      timer = null;
      session?.pause();
      setTimeout(() => stop('剧本或工程设置已改变，请重新开始调试以使用最新内容。'), 0);
    } else setTimeout(markEditor, 0);
  }
  function valid() {
    if (!session) return false;
    if (owner !== project || signature !== documentSignature()) {
      invalidate();
      return false;
    }
    return true;
  }
  function markEditor() {
    if (typeof editor === 'undefined' || !editor || !project || !file) return;
    ensureProject();
    const location = session?.snapshot().location;
    editor.debugMarkers?.({
      breakpoints: breakpoints.filter((b) => b.file === file).map((b) => b.line),
      line: location?.file === file ? location.line : null,
    });
  }
  function toggleBreakpoint(name = file, line = rowNo()) {
    ensureProject();
    const index = breakpoints.findIndex((b) => b.file === name && b.line === line);
    if (index < 0) {
      if (!Object.hasOwn(project.scripts, name)) return;
      if (breakpoints.length >= 500) return toast('最多设置 500 个断点。', true);
      breakpoints.push({ file: name, line });
    } else breakpoints.splice(index, 1);
    session?.setBreakpoints(breakpoints);
    persist();
    markEditor();
    refresh();
  }
  function open() {
    ensureProject();
    ribbon('Debug');
    selectDock('debug');
  }
  function mountStage(runtime) {
    removeStage();
    const canvas = div('debug-canvas');
    canvas.id = 'debugCanvas';
    canvas.style.aspectRatio = $('canvas').style.aspectRatio;
    $('canvasBox').append(canvas);
    stage = Stage.mount(canvas, { ...project, scripts: runtime.scripts, config: runtime.config });
    $('shell').classList.add('debug-active');
    $('previewTitle').textContent = 'Debug · 调试画面';
  }
  async function start() {
    if (compiling) return false;
    ensureProject();
    stop('');
    const request = ++generation,
      pr = project,
      document = doc();
    const original = documentSignature();
    compiling = true;
    note = isYukimi() ? '正在编译全部 YukimiScript 源文件…' : '正在准备调试…';
    refresh();
    try {
      const runtime = isYukimi()
        ? await invoke('debugSource', { root: pr.root, doc: document })
        : { scripts: { ...pr.scripts }, config: { ...pr.config } };
      if (request !== generation || project !== pr || original !== documentSignature())
        return false;
      if (!runtime.scripts) {
        const diagnostics = runtime.issues || [];
        if (diagnostics.length) setSourceDiagnostics(diagnostics);
        note = diagnostics[0]?.message || '编译失败。请查看问题列表并修正后重试。';
        last = null;
        return false;
      }
      session = DebugSession.create(runtime);
      session.setBreakpoints(breakpoints);
      owner = pr;
      signature = original;
      last = null;
      note = '';
      mountStage(runtime);
      paint(true);
      return true;
    } catch (e) {
      if (request === generation) {
        note = e.message;
        last = null;
      }
      return false;
    } finally {
      if (request === generation) {
        compiling = false;
        refresh();
      }
    }
  }
  function locate(location = current()?.location) {
    if (!location) return;
    if (Object.hasOwn(project.scripts, location.file)) {
      if (board) setMode(false);
      jump(location.file, location.line, false);
    }
  }
  function paint(follow = false) {
    const snapshot = current();
    if (snapshot && stage) {
      stage.paint(snapshot.state);
      lastPaint = Date.now();
    }
    if (follow) locate(snapshot?.location);
    markEditor();
    refresh();
  }
  function tick(request) {
    if (request !== generation || !valid()) return;
    const snapshot = session.tick(200);
    if (snapshot.status === 'running') {
      if (Date.now() - lastPaint > 90) paint(false);
      timer = setTimeout(() => tick(request), 12);
    } else {
      timer = null;
      paint(true);
    }
  }
  async function resume() {
    open();
    if (!session && !(await start())) return;
    if (!valid()) return;
    if (['ended', 'error'].includes(session.snapshot().status)) return;
    session.resume();
    clearTimeout(timer);
    tick(generation);
  }
  async function step() {
    open();
    if (!session && !(await start())) return;
    if (!valid()) return;
    clearTimeout(timer);
    timer = null;
    session.pause();
    session.step();
    paint(true);
  }
  function pause() {
    if (!session) return;
    clearTimeout(timer);
    timer = null;
    session.pause();
    paint(true);
  }
  function choose(index) {
    if (!valid()) return;
    session.choose(index);
    paint(true);
  }
  function refresh() {
    if (typeof deck === 'undefined' || deck !== 'debug' || fold) return;
    const host = $('dockBody');
    if (host) {
      host.replaceChildren();
      render(host);
    }
  }
  const statusText = (s) =>
    ({
      paused: '已暂停',
      running: '正在运行',
      choice: '等待选择分支',
      ended: '运行结束',
      error: '运行错误',
    })[s] || '尚未开始';
  function locationText(at) {
    if (!at) return '入口 · ' + (project.config.startscript || 'start');
    const source = Object.hasOwn(project.scripts, at.file);
    return at.file + (source ? scriptExtension() : '.txt') + ':' + at.line;
  }
  function section(title, count) {
    const area = el('section', 'debug-section');
    area.append(
      put(
        div('debug-section-head'),
        el('strong', '', title),
        count == null ? null : span('debug-count', String(count)),
      ),
    );
    return area;
  }
  function render(host) {
    ensureProject();
    const snapshot = current(),
      running = snapshot?.status === 'running' && !!session;
    const editable = !!session && !running && !['ended', 'error'].includes(snapshot?.status);
    const controls = div('debug-controls');
    const control = (label, icon, callback, action, disabled = false) => {
      const button = btn(label, icon, callback, 'debug-button');
      button.dataset.debug = action;
      button.disabled = disabled;
      return button;
    };
    controls.append(
      control('开始 / 重启', 'RotateCcw', start, 'start', compiling),
      control(
        '继续 F8',
        'Play',
        resume,
        'continue',
        compiling ||
          running ||
          (['choice', 'ended', 'error'].includes(snapshot?.status) && !!session),
      ),
      control('暂停', 'Pause', pause, 'pause', !running),
      control(
        '单步 F10',
        'StepForward',
        step,
        'step',
        compiling ||
          running ||
          (['choice', 'ended', 'error'].includes(snapshot?.status) && !!session),
      ),
      control('停止', 'Square', () => stop(), 'stop', !active()),
      control('断点 F9', 'CircleDot', () => toggleBreakpoint(), 'breakpoint'),
      div('spacer'),
      span(
        'debug-state' + (running ? ' running' : ''),
        compiling ? '正在编译' : session ? statusText(snapshot.status) : '已停止',
      ),
    );
    const position = btn(
      locationText(snapshot?.location),
      'MapPin',
      () => locate(),
      'debug-position',
    );
    position.disabled = !snapshot?.location;
    const reason = {
      breakpoint: '已在断点前暂停',
      step: '已执行一条指令',
      pause: '已暂停运行',
      entry: '已准备好，从入口开始逐条执行',
      limit: '已达到运行指令上限，可继续或检查循环',
      end: '剧本运行结束',
      'choice-selected': '已选择分支，可单步或继续',
    }[snapshot?.reason];
    const detail =
      note ||
      snapshot?.state?.error ||
      reason ||
      '按 F9 设置当前行断点，开始后可单步或继续至断点。调试变量只影响本次运行。';
    const summary = put(div('debug-summary'), position, span('debug-message', detail));
    const grid = div('debug-grid');
    const vars = Object.entries(snapshot?.state?.vars || {});
    const variables = section('变量', vars.length);
    const values = div('debug-scroll');
    for (const [name, value] of vars) {
      const input = el('input', 'debug-value');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.value = String(value);
      input.setAttribute('aria-label', '变量 ' + name);
      input.disabled = !editable;
      const apply = control(
        '应用',
        'Check',
        () => {
          if (!valid()) return;
          session.setVariable(name, integerValue(input.value));
          paint();
        },
        'set-variable',
        !editable,
      );
      values.append(put(div('debug-variable'), el('code', '', name), input, apply));
      input.onkeydown = (e) => {
        if (e.key === 'Enter') apply.click();
      };
    }
    if (!vars.length) values.append(div('debug-empty', '执行赋值指令后在此查看变量。'));
    const add = control(
      '设置变量…',
      'Plus',
      () => {
        if (!valid()) return;
        const box = panel('设置调试变量', 'Variable', 380);
        const name = field(box.body, '变量名', '', 'text', true);
        const value = field(box.body, '整数值', '0', 'text', true);
        box.body.append(div('hint', '只修改当前调试会话；不会写入剧本或游戏存档。'));
        box.cancel();
        box.add(
          '应用',
          () => {
            if (!valid()) {
              box.close();
              return;
            }
            session.setVariable(name.value.trim(), integerValue(value.value));
            box.close();
            paint();
          },
          true,
        );
        box.show();
      },
      'add-variable',
      !editable,
    );
    variables.append(values, add);
    const positions = section('断点与调用栈', breakpoints.length);
    const points = div('debug-scroll');
    for (const breakpoint of breakpoints) {
      const row = div('debug-breakpoint');
      const verified = snapshot?.breakpoints?.find(
        (b) => b.file === breakpoint.file && b.line === breakpoint.line,
      );
      if (verified?.verified === false) row.classList.add('debug-breakpoint-invalid');
      const resolved = verified?.resolvedLine;
      const label =
        locationText(breakpoint) +
        (verified?.verified === false ? '（未绑定）' : '') +
        (resolved && resolved !== breakpoint.line ? ' → ' + resolved : '');
      row.title =
        verified?.message ||
        (resolved && resolved !== breakpoint.line
          ? '命中该行之后的第一条可执行指令'
          : '在执行前暂停');
      row.append(
        btn(label, 'CircleDot', () => locate(breakpoint), 'debug-breakpoint-link'),
        ib('X', '删除断点', () => toggleBreakpoint(breakpoint.file, breakpoint.line)),
      );
      points.append(row);
    }
    if (!breakpoints.length) points.append(div('debug-empty', '在行号左侧单击或按 F9 设置断点。'));
    points.append(div('debug-stack-title', '调用栈'));
    if (snapshot?.location)
      points.append(
        btn(
          '当前 · ' + locationText(snapshot.location),
          'ArrowRight',
          () => locate(),
          'debug-stack-row',
        ),
      );
    for (const at of [...(snapshot?.stack || [])].reverse())
      points.append(btn(locationText(at), 'CornerDownRight', () => locate(at), 'debug-stack-row'));
    if (!snapshot?.stack?.length) points.append(div('debug-empty', '当前没有嵌套脚本调用。'));
    positions.append(points);
    const log = section('运行日志', snapshot?.logs?.length || 0);
    const rows = div('debug-scroll debug-logs');
    for (const entry of [...(snapshot?.logs || [])].slice(-150).reverse()) {
      const line = div('debug-log');
      if (entry.file)
        line.append(
          btn(entry.file + ':' + entry.line, null, () => locate(entry), 'debug-log-link'),
        );
      line.append(el('code', '', entry.message || entry.raw || entry.command || entry.kind));
      if (entry.changes && Object.keys(entry.changes).length)
        line.append(span('debug-change', JSON.stringify(entry.changes)));
      rows.append(line);
    }
    if (!rows.children.length) rows.append(div('debug-empty', '逐条记录已执行的指令和变量变化。'));
    log.append(rows);
    grid.append(variables, positions, log);
    host.append(controls, summary);
    if (session && snapshot?.status === 'choice') {
      const choices = put(div('debug-choices'), span('', '选择分支：'));
      snapshot.state.choices.forEach((label, index) =>
        choices.append(
          control(index + 1 + '. ' + label, 'GitBranch', () => choose(index), 'choice-' + index),
        ),
      );
      host.append(choices);
    }
    host.append(grid);
  }
  async function action(id) {
    if (id === 'debugOpen') return open();
    if (id === 'debugBreakpoint') {
      toggleBreakpoint();
      return open();
    }
    if (id === 'debugContinue') return resume();
    if (id === 'debugStep') return step();
    if (id === 'debugPause') return pause();
    if (id === 'debugStop') return stop();
    if (id === 'debugStart') {
      open();
      return start();
    }
  }
  Object.assign(defActions, {
    debugOpen: ['Debug 平台', 'Bug', 'F6'],
    debugStart: ['开始 / 重启', 'RotateCcw'],
    debugContinue: ['继续调试', 'Play', 'F8'],
    debugStep: ['逐指令执行', 'StepForward', 'F10'],
    debugPause: ['暂停调试', 'Pause'],
    debugStop: ['停止调试', 'Square', 'Shift+F5'],
    debugBreakpoint: ['切换断点', 'CircleDot', 'F9'],
  });
  ribbons.Debug = [
    ['调试平台', 'debugOpen', 'debugStart'],
    ['执行', 'debugContinue', 'debugStep', 'debugPause', 'debugStop'],
    ['断点', 'debugBreakpoint'],
  ];
  ribbons['开始'].push(['Debug', 'debugOpen']);
  yukimiRibbons['开始'].push(['Debug', 'debugOpen']);
  return {
    action,
    open,
    start,
    stop,
    reset,
    invalidate,
    markEditor,
    toggleBreakpoint,
    render,
    active,
    snapshot: current,
  };
})();
window.DebugUI = DebugUI;
