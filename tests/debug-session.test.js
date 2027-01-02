'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Pymo = require('../studio/engine');
const DebugSession = require('../studio/debug-session');

test('VM single instruction execution reports next executable row without consuming menus or comments', () => {
  const machine = Pymo.create({ start: '; note\n\n#set F1,2\n#sel 2\n左\n右\n#add F1,FSEL\n#say 完成' });
  assert.deepEqual(machine.location(), { file: 'start', line: 3, cmd: 'set', raw: '#set F1,2' });
  assert.equal(machine.snapshot().pc, 0);
  assert.equal(machine.step().vars.F1, 2);
  assert.equal(machine.location().line, 4);
  assert.equal(machine.step().choices.length, 2);
  assert.equal(machine.location().line, 7);
  assert.equal(machine.step().choices.length, 2);
  assert.equal(machine.choose(9).error, '请选择列表中的有效选项。');
  assert.equal(machine.snapshot().choices.length, 2);
  assert.equal(machine.step(1).vars.F1, 3);
  const ended = machine.step();
  assert.equal(ended.text, '完成');
  assert.equal(ended.ended, true);
  assert.equal(machine.location(), null);
});

test('continue stops before each visit to a loop breakpoint and honors paused variable changes', () => {
  const debug = DebugSession.create({ scripts: { start: '#set F1,0\n#label LOOP\n#add F1,1\n#if F1<3,goto LOOP\n#say 完成' } });
  debug.setBreakpoints([{ file: 'START', line: 3 }]);
  let view = debug.run();
  assert.equal(view.reason, 'breakpoint');
  assert.equal(view.location.line, 3);
  assert.equal(view.state.vars.F1, 0);
  view = debug.run();
  assert.equal(view.reason, 'breakpoint');
  assert.equal(view.state.vars.F1, 1);
  debug.setVariable('F1', 10);
  view = debug.run();
  assert.equal(view.status, 'ended');
  assert.equal(view.state.vars.F1, 11);
  assert.ok(view.logs.some((row) => row.kind === 'variable'));
  assert.ok(view.logs.some((row) => row.changes?.F1?.after === 11));
  assert.equal(debug.restart().state.vars.F1, undefined);
  assert.equal(debug.run().reason, 'breakpoint');
});

test('label, comment and blank breakpoints resolve to executable rows and still hit backward jumps', () => {
  const debug = DebugSession.create({ scripts: { start: '#set F1,0\n#label LOOP\n; note\n\n#add F1,1\n#if F1<3,goto LOOP\n#say 完成' } });
  const configured = debug.setBreakpoints([{ file: 'start', line: 2 }, { file: 'start', line: 3 }, { file: 'start', line: 4 }]);
  for (const breakpoint of configured.breakpoints) {
    assert.equal(breakpoint.verified, true);
    assert.equal(breakpoint.resolvedLine, 5);
    assert.match(breakpoint.message, /第 5 行/);
  }
  for (let value = 0; value < 3; value++) {
    const hit = debug.run();
    assert.equal(hit.reason, 'breakpoint');
    assert.equal(hit.location.line, 5);
    assert.equal(hit.state.vars.F1, value);
  }
  assert.equal(debug.run().status, 'ended');
});

test('option-text breakpoints pause after branch selection and stale markers are reported without preventing a run', () => {
  const debug = DebugSession.create({ scripts: { start: '#sel 2\n左\n右\n#say 完成\n; trailing' } });
  const configured = debug.setBreakpoints([{ file: 'start', line: 2 }, { file: 'start', line: 5 }, { file: 'removed', line: 1 }]);
  assert.equal(configured.breakpoints[0].resolvedLine, 4);
  assert.equal(configured.breakpoints[1].verified, false);
  assert.match(configured.breakpoints[1].message, /没有可执行/);
  assert.equal(configured.breakpoints[2].verified, false);
  assert.match(configured.breakpoints[2].message, /不存在/);
  assert.equal(debug.run().status, 'choice');
  assert.equal(debug.run({ choice: 1 }).reason, 'breakpoint');
  assert.equal(debug.snapshot().location.line, 4);
  assert.equal(debug.run().status, 'ended');
});

test('CPyMO breakpoint resolution skips generated labels and retains requested source lines', () => {
  const debug = DebugSession.create({
    scripts: { start: '#label SCENE\n#set F1,4\n#label GENERATED\n#say 完成' },
    maps: { start: [0, 1, 3, 6, 6] },
  });
  const configured = debug.setBreakpoints([{ file: 'start', line: 1 }, { file: 'start', line: 5 }]);
  assert.deepEqual(configured.breakpoints.map((at) => [at.line, at.resolvedLine]), [[1, 3], [5, 6]]);
  assert.equal(debug.run().location.compiledLine, 2);
  const next = debug.run();
  assert.equal(next.location.line, 6);
  assert.equal(next.location.compiledLine, 4);
  assert.equal(next.state.vars.F1, 4);
  assert.equal(debug.run().status, 'ended');
});

test('debugger preserves call stack and branch selection while crossing script files', () => {
  const debug = DebugSession.create({ scripts: {
    start: '#set SScore,0\n#call child\n#say 回来',
    child: '#sel 2\n出发\n留下\n#add SScore,FSEL\n#ret',
  } });
  const choice = debug.run();
  assert.equal(choice.status, 'choice');
  assert.equal(choice.location.file, 'child');
  assert.equal(choice.location.line, 1);
  assert.deepEqual(choice.stack, [{ file: 'start', line: 3, compiledLine: 3 }]);
  assert.throws(() => debug.choose(-1), /有效选项/);
  assert.equal(debug.snapshot().status, 'choice');
  debug.choose(1);
  const ended = debug.run();
  assert.equal(ended.status, 'ended');
  assert.equal(ended.state.vars.SScore, 1);
  assert.equal(ended.state.text, '回来');
  assert.deepEqual(ended.stack, []);
});

test('CPyMO generated instructions share a source breakpoint without repeatedly stopping on the same source row', () => {
  const debug = DebugSession.create({
    scripts: { start: '#set F1,0\n#add F1,1\n#add F1,1\n#say 完成' },
    maps: { start: [0, 2, 5, 5, 8] },
  });
  debug.toggleBreakpoint('start', 5);
  let view = debug.run();
  assert.equal(view.reason, 'breakpoint');
  assert.equal(view.location.line, 5);
  assert.equal(view.location.compiledLine, 2);
  view = debug.run();
  assert.equal(view.status, 'ended');
  assert.equal(view.state.vars.F1, 2);
  assert.deepEqual(view.logs.filter((row) => row.command === 'add').map((row) => row.line), [5, 5]);
});

test('bounded continuation remains pausable and suspends a tight loop at its instruction guard', () => {
  const debug = DebugSession.create({ scripts: { start: '#label LOOP\n#goto LOOP' }, maxLogs: 20 });
  assert.equal(debug.run({ budget: 15 }).status, 'running');
  assert.equal(debug.pause().reason, 'pause');
  const count = debug.snapshot().logs.at(-1).id;
  debug.tick(100);
  assert.equal(debug.snapshot().logs.at(-1).id, count);
  debug.resume();
  let view;
  for (let i = 0; i < 10; i++) view = debug.tick(1000);
  assert.equal(view.status, 'paused');
  assert.equal(view.reason, 'limit');
  assert.equal(view.logs.length, 20);
});

test('runtime errors retain the failing source location and require restart', () => {
  const debug = DebugSession.create({ scripts: { start: '#set F1,0\n#change missing' }, maps: { start: [0, 1, 10] } });
  const view = debug.run();
  assert.equal(view.status, 'error');
  assert.equal(view.location.line, 10);
  assert.equal(view.location.compiledLine, 2);
  assert.equal(view.state.errorCode, 'MISSING_SCRIPT');
  assert.equal(debug.step().status, 'error');
  assert.equal(debug.restart().status, 'paused');
});

test('debug edits validate variables, detach snapshots and retain a stable script buffer', () => {
  const scripts = { start: '#set F1,1\n#say 原始版本' };
  const debug = DebugSession.create({ scripts });
  scripts.start = '#say 改写版本';
  assert.throws(() => debug.setVariable('F1', 1.5), /整数/);
  assert.throws(() => debug.setVariable('F 1', 1), /变量名/);
  assert.throws(() => debug.setVariable('1', 1), /变量名/);
  debug.setVariable('__proto__', 7);
  assert.equal(debug.snapshot().state.vars.__proto__, 7);
  const snapshot = debug.snapshot();
  snapshot.state.vars.F1 = 99;
  snapshot.logs.length = 0;
  assert.equal(debug.snapshot().state.vars.F1, undefined);
  assert.ok(debug.snapshot().logs.length);
  debug.run({ budget: 1 });
  assert.throws(() => debug.setVariable('F1', 3), /暂停/);
  assert.equal(debug.run().state.text, '原始版本');
});

test('browser and Node use the same debugger implementation', () => {
  const context = {};
  for (const file of ['engine.js', 'debug-session.js'])
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../studio', file), 'utf8'), context);
  const debug = context.DebugSession.create({ scripts: { start: '#set F1,4\n#say 浏览器' } });
  assert.equal(debug.step().state.vars.F1, 4);
  assert.equal(debug.run().state.text, '浏览器');
  assert.equal(debug.snapshot().status, 'ended');
});
