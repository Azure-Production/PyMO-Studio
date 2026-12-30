'use strict';
// node qa-recovery.cjs [--packaged] uses only processes and profiles created below.
const fs = require('node:fs'),
  p = require('node:path'),
  assert = require('node:assert/strict');
const cp = require('node:child_process');
const wait = (n) => new Promise((r) => setTimeout(r, n));
async function until(fn, label) {
  for (let i = 0; i < 350; i++) {
    if (await fn()) return;
    await wait(50);
  }
  throw Error('timeout: ' + label);
}
async function parent() {
  const base = fs.mkdtempSync(p.join(__dirname, 'recovery-qa-'));
  const root = require('./studio/project').create(base, '工程', 'sample').root;
  fs.unlinkSync(p.join(root, '.pymo-studio.json'));
  fs.appendFileSync(p.join(root, 'gameconfig.txt'), 'gametitle,pymo\\n移植:Shana\n');
  const file = (n) => p.join(base, n),
    children = [];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const profile of ['one', 'two']) {
    fs.mkdirSync(file(profile));
    fs.writeFileSync(file(profile + '/recent-projects.json'), JSON.stringify([root]));
  }
  function launch(mode, profile = 'one') {
    const child = cp.spawn(
      require('electron'),
      [__filename, base, profile, mode, ...process.argv.slice(2)],
      { env, stdio: 'ignore', windowsHide: true },
    );
    children.push(child);
    return child;
  }
  async function event(name) {
    await until(() => {
      if (fs.existsSync(file('error'))) throw Error(fs.readFileSync(file('error'), 'utf8'));
      return fs.existsSync(file(name));
    }, name);
  }
  try {
    const main = launch('write');
    await event('ready');
    const duplicate = launch('duplicate');
    await until(() => duplicate.exitCode !== null, 'secondary exit');
    assert.equal(duplicate.exitCode, 0);
    await event('woken');
    const second = launch('readonly', 'two');
    await event('blocked');
    await until(() => second.exitCode === 0, 'readonly exit');
    fs.writeFileSync(file('edit'), '');
    await event('edited');
    const res = cp.spawnSync('taskkill.exe', ['/F', '/PID', String(main.pid)], {
      windowsHide: true,
    });
    assert.equal(res.status, 0);
    await until(() => main.exitCode !== null, 'forced termination');
    const restarted = launch('recover');
    await event('saved');
    await until(() => restarted.exitCode === 0, 'normal exit');
    const pr = require('./studio/project').open(root);
    assert.match(pr.scripts.start, /第一处/);
    assert.match(pr.scripts.epilogue, /最后一笔/);
    assert.equal(pr.scripts.branch, '#say 新脚本');
    assert.equal(pr.config.fontsize, '22');
    assert(!pr.needsUpgrade);
    assert(!fs.existsSync(p.join(root, '.pymo-studio.lock')));
    assert.equal(fs.readdirSync(file('one/autosave')).length, 0);
    console.log(
      'PASS: one window, second profile read-only, upgrade, clean title, taskkill /F, recovery + save and lock release.',
    );
  } finally {
    for (const child of children) if (child.exitCode === null && !child.killed) child.kill();
    if (
      p.dirname(fs.realpathSync(base)) === fs.realpathSync(__dirname) &&
      /^recovery-qa-[a-z0-9]{6}$/i.test(p.basename(base))
    )
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  }
}
if (!process.versions.electron)
  parent().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
else {
  const { app, BrowserWindow, dialog } = require('electron');
  const [base, profile, mode] = process.argv.slice(2),
    file = (n) => p.join(base, n);
  const mark = (n, v = '') => fs.writeFileSync(file(n), v);
  const error = (e) => {
    mark('error', mode + ': ' + (e.stack || e));
    app.exit(1);
  };
  app.setPath('userData', file(profile));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('mute-audio');
  BrowserWindow.prototype.maximize =
    BrowserWindow.prototype.show =
    BrowserWindow.prototype.focus =
      function () {};
  dialog.showErrorBox = (a, b) => error(a + ': ' + b);
  app.on('second-instance', () => mark('woken'));
  app.on('browser-window-created', (_, win) => {
    if (mode === 'duplicate') return error('duplicate window');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const run = (expr) => wc.executeJavaScript(expr, true);
    wc.once('did-finish-load', async () => {
      try {
        if (mode === 'recover') {
          await until(
            () => run('!!document.querySelector("dialog[open] footer .fill")'),
            'recovery prompt',
          );
          assert.match(await run('document.querySelector("dialog[open]").innerText'), /恢复未保存/);
          await run('document.querySelector("dialog[open] footer .fill").click()');
        }
        await until(() => run('$("boot").hidden'), 'boot');
        assert.match(await run('document.title'), /pymo - PyMO Studio/);
        assert.equal(await run('project.config.gameauthor'), '移植:Shana');
        if (mode === 'readonly') {
          assert(await run('project.readOnly && document.title.includes("只读")'));
          await assert.rejects(run('invoke("save",doc())'));
          await assert.rejects(run('invoke("import",{folder:"bg"})'));
          mark('blocked');
          return app.quit();
        }
        assert(await run('!project.readOnly && project.needsUpgrade'));
        if (mode === 'write') {
          mark('ready');
          await until(() => fs.existsSync(file('edit')), 'edit command');
          await run(
            'editor.insert("#say 第一处");addScript("branch","#say 新脚本");project.config.fontsize="22";jump("epilogue",1);editor.insert("#say 最后一笔");void 0',
          );
          mark('edited');
          return;
        }
        assert(await run('dirty()&&project.scripts.epilogue.includes("最后一笔")'));
        await run('save()');
        mark('saved');
        await run('invoke("quit")').catch(() => {});
      } catch (e) {
        error(e);
      }
    });
  });
  require(
    process.argv.includes('--packaged')
      ? '../outputs/PyMO Studio/resources/app.asar/main.js'
      : './studio/main',
  );
}
