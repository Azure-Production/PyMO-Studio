'use strict';
// Run with Electron. No real file associations, UI or registry changes required.
const { app, BrowserWindow } = require('electron');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pymo-explorer-ui-'));
const bundle = process.argv.includes('--packaged')
  ? path.resolve(process.env.PYMO_OUTPUT_ROOT || '../outputs', 'PyMO Studio/resources/app.asar')
  : path.resolve(__dirname, 'studio');
const profile = path.join(temp, 'profile');
fs.mkdirSync(profile);
app.setPath('userData', profile);
app.setPath('documents', temp);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
const entry = path.join(temp, '第一 本.cpymo');
const other = path.join(temp, '第二 本.pymo');
for (const f of [entry, other]) fs.writeFileSync(f, '');
process.argv.push('--studio-open', entry);
const run = (file, args) => {
  const res = spawnSync(file, args, { cwd: __dirname, encoding: 'utf8', windowsHide: true });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  if (res.stdout.trim()) console.log(res.stdout.trim());
};
const csc = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const test = path.join(temp, 'test.exe');
run(csc, ['/nologo', '/utf8output', '/codepage:65001', '/out:' + test,
  path.resolve(__dirname,'tools/ExplorerRegistration.cs'), path.resolve(__dirname,'tests/ExplorerRegistrationTest.cs')]);
run(test, []);
const watchdog = setTimeout(() => app.exit(2), 30000);
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  const js = code => wc.executeJavaScript(code, true);
  const until = async condition => {
    for (let i = 0; i < 160; i++) {
      if (await js(condition)) return;
      await delay(45);
    }
    throw Error(condition + ': ' + await js('document.body.innerText.slice(-800)'));
  };
  const select = file => app.emit('second-instance', {}, [], temp, { launchPath: file });
  wc.once('did-finish-load', async () => {
    try {
      await until('project && $("boot").hidden && isYukimi() && !openingFromShell');
      const root = await js('project.root');
      assert.equal(root, path.join(temp, '第一 本'));
      await js('editor.replaceAll(\'- scene "start"\\n未保存的段落。\\n\'); void 0');
      await until('dirty()');
      select(path.join(root, 'src/start.ykm'));
      await delay(260);
      assert(await js('dirty() && !document.querySelector("dialog[open]")'));
      select(other);
      await until('document.querySelector("dialog[open]")?.innerText.includes("保存工程更改")');
      await js('document.querySelector("dialog[open] footer button").click()');
      await until('!openingFromShell');
      assert.equal(fs.statSync(other).size, 0);
      assert(await js('dirty() && isYukimi()'));
      select(other);
      await until('document.querySelector("dialog[open] footer .fill") != null');
      await js('document.querySelector("dialog[open] footer .fill").click()');
      await until('!openingFromShell && !isYukimi()');
      assert.match(fs.readFileSync(path.join(root, 'src/start.ykm'), 'utf8'), /未保存的段落/);
      fs.writeFileSync(path.join(root, 'src/next.ykm'), '- scene "next"\n第二幕。');
      select(path.join(root, 'src/next.ykm'));
      await until('isYukimi() && file === "next"');
      select(path.join(root, 'src/start.ykm'));
      await until('file === "start"');
      console.log('Passed: startup, second instance, unsaved guard/cancel/save, script focus.');
      clearTimeout(watchdog);
      app.exit(0);
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
  });
});
require(path.join(bundle, 'main.js'));
