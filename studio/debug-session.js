// Script debugger shared by the editor and its Node tests. It executes the
// preview VM, so debugging never writes a game's variables or save slots.
(function (root) {
  'use strict';
  const Pymo = typeof module !== 'undefined' && module.exports ? require('./engine') : root.Pymo;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const ownValue = (vars, name) => Object.hasOwn(vars, name) ? vars[name] : undefined;
  const key = (at) => at && at.file + '\0' + at.line;
  const signature = (at) => at && at.file + '\0' + at.compiledLine;

  function create({ scripts = {}, config = {}, maps = {}, maxLogs = 400, random } = {}) {
    // Keep the active run stable while the author edits the project buffer.
    scripts = { ...scripts };
    config = { ...config };
    maps = Object.fromEntries(Object.entries(maps).map(([file, lines]) => [file, [...lines]]));
    const names = new Map(Object.keys(scripts).map((name) => [name.toLowerCase(), name]));
    const rows = Object.fromEntries(Object.entries(scripts).map(([name, source]) => [name, String(source).split(/\r\n?|\n/)]));
    const executable = new Map([...Pymo.parse(scripts, config).files].map(([file, script]) => [file,
      script.rows.filter((row) => row && row.cmd !== 'label' && Object.hasOwn(Pymo.commands, row.cmd))
        .map((row) => mapped({ file, line: row.line, cmd: row.cmd, raw: row.raw }))]));
    maxLogs = Math.max(20, Math.min(2000, Math.trunc(maxLogs) || 400));
    let vm, state, status, reason, logs = [], serial = 0, breakpoints = new Map(), resolvedBreakpoints = new Set();
    let previous = null, skipBreak = null, runSteps = 0;

    function mapped(at) {
      if (!at) return null;
      const compiledLine = at.line;
      const sourceLine = maps[at.file]?.[compiledLine];
      return { ...at, compiledLine, line: Number.isInteger(sourceLine) && sourceLine > 0 ? sourceLine : compiledLine };
    }
    function currentPosition() {
      const raw = rows[state.file]?.[state.line - 1] || '';
      return mapped({ file: state.file, line: state.line, raw, cmd: /^#([^\s]+)/.exec(raw)?.[1] || '' });
    }
    function append(kind, message, at, extra) {
      logs.push({ id: ++serial, kind, message, ...(at || {}), ...extra });
      if (logs.length > maxLogs) logs.splice(0, logs.length - maxLogs);
    }
    function settle() {
      state = vm.snapshot();
      if (state.error) { status = 'error'; reason = state.errorCode || 'runtime'; }
      else if (state.ended) { status = 'ended'; reason = 'end'; }
      else if (state.choices.length) { status = 'choice'; reason = 'choice'; }
    }
    function snapshot() {
      const nextLocation = mapped(vm.location());
      return {
        state: clone(state),
        location: status === 'choice' || status === 'error' ? currentPosition() : nextLocation,
        nextLocation, status, reason, logs: clone(logs),
        breakpoints: [...breakpoints.values()].map((at) => ({ ...at })),
        stack: state.stack.map((frame) => mapped({ file: frame.file, line: frame.pc + 1 })),
      };
    }
    function restart() {
      vm = Pymo.create(scripts, config, { ...(random ? { random } : {}) });
      state = vm.snapshot();
      status = 'paused'; reason = 'entry'; logs = []; serial = 0;
      previous = skipBreak = null; runSteps = 0;
      append('system', '调试会话已启动');
      return snapshot();
    }
    function choose(index) {
      if (!state.choices.length) throw Error('当前没有等待选择的分支。');
      const at = currentPosition(), label = state.choices[index];
      const selected = vm.choose(index);
      if (selected.error) throw Error(selected.error);
      state = selected; status = 'paused'; reason = 'choice-selected';
      append('choice', '选择：' + label, at, { choice: index, value: state.vars.FSEL });
      return snapshot();
    }
    function performStep() {
      const at = mapped(vm.location()), before = state.vars;
      state = vm.step();
      if (at) {
        const changes = Object.create(null);
        for (const name of new Set([...Object.keys(before), ...Object.keys(state.vars)])) {
          const from = ownValue(before, name), to = ownValue(state.vars, name);
          if (from !== to) changes[name] = { before: from ?? null, after: to ?? null };
        }
        append(state.error ? 'error' : 'step', state.error || at.raw, at, { command: at.cmd, changes });
        if (at.cmd !== 'label' && Object.hasOwn(Pymo.commands, at.cmd)) previous = at;
      }
      settle();
      if (status === 'ended') append('system', '剧本执行结束');
    }
    function step(choiceIndex) {
      if (status === 'error' || status === 'ended') return snapshot();
      if (state.choices.length) {
        if (choiceIndex == null) return snapshot();
        choose(choiceIndex);
      }
      status = 'paused'; reason = 'step'; skipBreak = null;
      performStep();
      return snapshot();
    }
    function resume() {
      if (status === 'error' || status === 'ended' || state.choices.length) return snapshot();
      if (status !== 'running') {
        skipBreak = reason === 'breakpoint' ? signature(mapped(vm.location())) : null;
        runSteps = 0;
      }
      status = 'running'; reason = 'continue';
      return snapshot();
    }
    function pause() {
      if (status === 'running') { status = 'paused'; reason = 'pause'; }
      return snapshot();
    }
    function tick(limit = 200) {
      limit = Math.max(1, Math.min(1000, Math.trunc(limit) || 200));
      for (let i = 0; i < limit && status === 'running'; i++) {
        const at = mapped(vm.location()), here = signature(at);
        // Several generated CPyMO instructions can share one source row. Stop
        // once on entering that row; a backward jump must hit it again.
        const enters = at && (key(at) !== key(previous) || at.compiledLine <= previous.compiledLine);
        if (at && at.cmd !== 'label' && Object.hasOwn(Pymo.commands, at.cmd) && resolvedBreakpoints.has(key(at)) && enters && skipBreak !== here) {
          status = 'paused'; reason = 'breakpoint';
          append('system', '命中断点', at);
          break;
        }
        skipBreak = null;
        performStep();
        if (++runSteps >= 10000 && status === 'running') {
          status = 'paused'; reason = 'limit';
          append('system', '连续执行 10000 条指令，已暂停。可继续运行或检查循环。', mapped(vm.location()));
        }
      }
      return snapshot();
    }
    function run({ budget = 200, choice } = {}) {
      if (choice != null && state.choices.length) choose(choice);
      resume();
      return tick(budget);
    }
    function normalizeBreakpoint(file, line) {
      const name = names.get(String(file).toLowerCase());
      const requested = { file: name || String(file), line };
      if (!name) return { ...requested, verified: false, message: '脚本已不存在，断点未启用。' };
      if (!Number.isSafeInteger(line) || line < 1)
        return { ...requested, verified: false, message: '行号无效，断点未启用。' };
      // Labels are jump destinations, not instructions: the VM jumps directly
      // after them. Move a label, blank, comment or option-text breakpoint to
      // the following executable source row and retain the requested marker.
      const following = executable.get(name).filter((at) => at.line >= line);
      const resolvedLine = following.reduce((min, at) => Math.min(min, at.line), Infinity);
      const resolved = following.find((at) => at.line === resolvedLine);
      if (!resolved) return { ...requested, verified: false, message: '此行后没有可执行指令，断点未启用。' };
      return { ...requested, verified: true, resolvedLine, compiledLine: resolved.compiledLine,
        ...(resolvedLine !== line ? { message: '断点将在第 ' + resolvedLine + ' 行暂停。' } : {}) };
    }
    function indexBreakpoints() {
      resolvedBreakpoints = new Set([...breakpoints.values()].filter((at) => at.verified)
        .map((at) => key({ file: at.file, line: at.resolvedLine })));
    }
    function setBreakpoints(items = []) {
      const next = new Map();
      for (const item of items) {
        const at = normalizeBreakpoint(item.file, item.line);
        next.set(key(at), at);
      }
      breakpoints = next;
      indexBreakpoints();
      return snapshot();
    }
    function toggleBreakpoint(file, line) {
      const at = normalizeBreakpoint(file, line), id = key(at);
      if (breakpoints.has(id)) breakpoints.delete(id);
      else breakpoints.set(id, at);
      indexBreakpoints();
      return snapshot();
    }
    function setVariable(name, value) {
      if (status === 'running') throw Error('请先暂停调试再修改变量。');
      if (status === 'error' || status === 'ended') throw Error('请重新开始调试后修改变量。');
      if (typeof name !== 'string' || name.length > 128 || !/^[^\s,=!<>]+$/u.test(name) ||
          /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(name)) throw Error('变量名无效。');
      if (!Number.isSafeInteger(value)) throw Error('变量值必须是安全范围内的整数。');
      const before = ownValue(state.vars, name) ?? null;
      Object.defineProperty(state.vars, name, { value, enumerable: true, writable: true, configurable: true });
      state = vm.restore(state);
      append('variable', name + ' = ' + value, null, { name, before, value });
      return snapshot();
    }
    restart();
    return { step, choose, resume, pause, tick, run, restart, setBreakpoints, toggleBreakpoint, setVariable, snapshot };
  }
  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DebugSession = api;
})(globalThis);
