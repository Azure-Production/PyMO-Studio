'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const Project = require('../studio/project'),
  Engine = require('../studio/engine');
const Y = require('../studio/yukimi'),
  { convert } = require('../studio/pymo-to-yukimi');
const nativeCompiler = process.platform === 'darwin' && process.env.PYMO_YKMC;
if (nativeCompiler) {
  assert(path.isAbsolute(nativeCompiler), 'PYMO_YKMC must be an absolute executable path');
  assert(fs.existsSync(nativeCompiler), 'PYMO_YKMC must exist');
  assert(fs.statSync(nativeCompiler).isFile(), 'PYMO_YKMC must be a file');
  fs.accessSync(nativeCompiler, fs.constants.X_OK);
}
const compilerTest = { skip: !((process.platform === 'win32' && process.arch === 'x64') || nativeCompiler) };
function sample(t) {
  const parent = fs.mkdtempSync(path.join(__dirname, 'migration-'));
  t.after(() => {
    if (
      path.dirname(fs.realpathSync(parent)) === fs.realpathSync(__dirname) &&
      /^migration-\w{6}$/.test(path.basename(parent))
    )
      fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  });
  return { parent, pr: Project.create(parent, '初雪') };
}
function play(scripts, config, choice) {
  const vm = Engine.create(scripts, config),
    frames = [];
  let frame = vm.next();
  for (let i = 0; i < 32; i++) {
    assert(!frame.error, frame.error);
    if (frame.ended) return frames;
    frames.push([
      frame.speaker,
      frame.text,
      frame.choices,
      frame.bg,
      frame.chars.map((c) => c.name),
    ]);
    frame = vm.next(frame.choices.length ? choice : undefined);
  }
  assert.fail('route never ended');
}
test(
  'Migration preserves unsaved prose, special characters, both routes, cast, assets and other chapters',
  compilerTest,
  async (t) => {
    const { parent, pr } = sample(t);
    const source =
      '#say 我和你,测试#号[方括号]"引号"\\r第二行\\n下一句\n#say\n#label start\n' +
      pr.scripts.start;
    const doc = { ...pr, scripts: { ...pr.scripts, start: source, music_list: 'm1,序章' } };
    const out = await convert(pr, doc, parent);
    assert.deepEqual(out.warnings, []);
    const cp = Project.open(out.path);
    assert.equal(cp.projectType, 'cpymo');
    assert.match(cp.scripts.start, /@sel_do\s+@if_goto/);
    assert(cp.assets.some((a) => a.name === 'guide'));
    const runtime = await Y.compileScripts(cp, cp, parent);
    assert.equal(runtime.music_list, 'm1,序章');
    for (const i of [0, 1])
      assert.deepEqual(play(runtime, cp.config, i), play(doc.scripts, doc.config, i));
    assert.deepEqual(Project.open(pr.root).scripts, pr.scripts);
    assert(!fs.existsSync(path.join(pr.root, 'src')));
  },
);
test(
  'Mixed project retains unknown commands, does not overwrite output or leave an empty source project',
  compilerTest,
  async (t) => {
    const { parent, pr } = sample(t);
    const other = '#custom_method x\n#say 旧章';
    const doc = { ...pr, scripts: { ...pr.scripts, epilogue: other } };
    const out = await convert(pr, doc, parent);
    assert.match(out.warnings[0], /epilogue.*custom_method/);
    const cp = Project.open(out.path);
    assert.equal((await Y.compileScripts(cp, cp, parent)).epilogue, other);
    assert.notEqual((await convert(pr, doc, parent)).path, out.path);
    await assert.rejects(convert(pr, doc, pr.root), /之外/);
    const before = fs.readdirSync(parent);
    await assert.rejects(
      convert(pr, { ...doc, scripts: { start: other } }, parent),
      /custom_method/,
    );
    assert.deepEqual(fs.readdirSync(parent), before);
  },
);
test('Every CPyMO palette example compiles with the shipped library', compilerTest, async (t) => {
  const { parent } = sample(t);
  const examples = require('../studio/yukimi-reference');
  const scripts = Object.fromEntries(
    examples.map(({ example }, i) => ['ex' + i, '- scene "ex' + i + '"\n' + example + '\n']),
  );
  const result = await Y.compileScripts(
    { projectType: 'cpymo', root: parent },
    { scripts, config: { ...Project.defaults, startscript: 'ex0' } },
    parent,
  );
  assert.equal(Object.keys(result).length, examples.length);
});
