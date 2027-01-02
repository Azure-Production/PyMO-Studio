'use strict';
// node node_modules/electron/cli.js qa-debug-ui.cjs [--packaged]
const { app, BrowserWindow, dialog, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const bundle = process.argv.includes('--packaged')
  ? path.resolve(process.env.PYMO_OUTPUT_ROOT || '../outputs', 'PyMO Studio/resources/app.asar')
  : path.resolve(__dirname, 'studio');
const temp = fs.mkdtempSync(path.join(__dirname, 'debug-ui-qa-'));
const profile = path.join(temp, 'profile');
fs.mkdirSync(profile);
fs.writeFileSync(path.join(profile, 'welcome-complete'), '1');
app.setPath('userData', profile);
app.setPath('documents', temp);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [temp] });
nativeTheme.themeSource = 'light';
const watchdog = setTimeout(() => app.exit(2), 70000);
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents,
    errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  const run = (code) => wc.executeJavaScript(code, true);
  const until = async (condition) => {
    for (let attempt = 0; attempt < 250; attempt++) {
      if (await run(condition)) return;
      await wait(40);
    }
    throw Error(
      'Timeout: ' + condition + '\n' + (await run('document.body.innerText.slice(-1500)')),
    );
  };
  const click = (selector) =>
    run('document.querySelector(' + JSON.stringify(selector) + ').click();void 0');
  const key = async (keyCode) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
    await wait(35);
  };
  const shot = async (name) => {
    await wc.capturePage();
    await wait(200);
    fs.writeFileSync(path.join(temp, name + '.png'), (await wc.capturePage()).toPNG());
  };
  wc.once('did-finish-load', async () => {
    try {
      win.setContentSize(1440, 960);
      await until('project && $("boot").hidden');
      const scripts = {
        start:
          '#set S1,1\n#call side\n#add S1,2\n#sel 2\n出发\n等待\n#if FSEL=0,goto END\n#set S1,99\n#label END\n#say 向导,完成',
        side: '#add S1,4\n#ret',
      };
      await run(
        'setProject({...project,scripts:' +
          JSON.stringify(scripts) +
          ',config:{...project.config,startscript:"start"}})',
      );
      await key('F6');
      assert.equal(await run('deck'), 'debug');
      assert(await run('[...$("categories").children].some(b=>b.textContent==="Debug")'));
      await run('jump("start",3,false);void 0');
      await key('F9');
      assert.equal(await run('document.querySelectorAll(".debug-breakpoint").length'), 1);
      assert(await run('!!document.querySelector(".debug-gutter-dot.breakpoint")'));
      await click('[data-debug=start]');
      await until('DebugUI.active() && DebugUI.snapshot()?.location?.line===1');
      await key('F10');
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 1);
      await key('F10');
      assert.equal(await run('DebugUI.snapshot().location.file'), 'side');
      assert.equal(await run('DebugUI.snapshot().stack.length'), 1);
      await key('F10');
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 5);
      await run('document.querySelector(".debug-value").value="10";void 0');
      await click('[data-debug=set-variable]');
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 10);
      await key('F8');
      await until('DebugUI.snapshot().reason==="breakpoint"');
      assert.equal(await run('DebugUI.snapshot().location.line'), 3);
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 10);
      assert.equal(await run('file'), 'start');
      assert(await run('!!document.querySelector(".cm-debug-execution")'));
      await key('F10');
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 12);
      await key('F8');
      await until('DebugUI.snapshot().status==="choice"');
      assert.equal(await run('document.querySelectorAll(".debug-choices button").length'), 2);
      await shot('debug-pymo-light');
      nativeTheme.themeSource = 'dark';
      await shot('debug-pymo-dark');
      nativeTheme.themeSource = 'light';
      win.setContentSize(960, 650);
      await shot('debug-small-window');
      assert(
        await run('getComputedStyle(document.querySelector(".debug-grid")).overflowX==="auto"'),
      );
      win.setContentSize(1440, 960);
      await click('[data-debug=choice-0]');
      await key('F8');
      await until('DebugUI.snapshot().status==="ended"');
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 12);
      assert.equal(await run('DebugUI.snapshot().state.vars.FSEL'), 0);
      assert(await run('DebugUI.snapshot().logs.length>8'));
      await click('[data-debug=start]');
      await until('DebugUI.snapshot()?.reason==="entry"');
      await run('editor.insert("; 改变调试源文件");void 0');
      await until('!DebugUI.active()');
      assert(await run('$("dockBody").textContent.includes("已改变")'));
      assert.equal(await run('$("shell").classList.contains("debug-active")'), false);
      await run(
        'invoke("new",{name:"Debug CPyMO",kind:"blank",size:"1280,720",projectType:"cpymo"}).then(setProject)',
      );
      const sourceName = await run('file');
      const source =
        '- scene "' + sourceName + '"\n@set S1 7\n第一句对白。\n@add S1 2\n第二句对白。\n';
      await run('editor.replaceAll(' + JSON.stringify(source) + ');void 0');
      await wait(100);
      await run('jump(file,4,false);void 0');
      await key('F9');
      await click('[data-debug=start]');
      await until('DebugUI.active() && !document.querySelector("[data-debug=start]").disabled');
      await key('F8');
      await until('DebugUI.snapshot()?.reason==="breakpoint"');
      assert.equal(await run('DebugUI.snapshot().location.line'), 4);
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 7);
      assert.equal(await run('rowNo()'), 4);
      assert.equal(await run('DebugUI.snapshot().location.file'), sourceName);
      assert(await run('$("debugCanvas").textContent.includes("第一句对白")'));
      await shot('debug-cpymo');
      await key('F10');
      assert.equal(await run('DebugUI.snapshot().state.vars.S1'), 9);
      await run('act("debugStop");void 0');
      assert.equal(await run('DebugUI.active()'), false);
      assert.equal(await run('!!$("debugCanvas")'), false);
      await run('window.lateDebug=DebugUI.start();editor.insert("# 编译期间的编辑");void 0');
      await run('window.lateDebug');
      await wait(150);
      assert.equal(await run('DebugUI.active()'), false);
      assert.equal(await run('!!$("debugCanvas")'), false);
      assert.deepEqual(errors, []);
      clearTimeout(watchdog);
      console.log(
        'PASS: Debug entry, F6/F8/F9/F10, gutter markers, breakpoints, instruction stepping, variable edit, call stack, choices, logs, edit invalidation, CPyMO unsaved compilation/source mapping, preview restoration.',
      );
      console.log(temp);
      app.exit(0);
    } catch (error) {
      console.error(error.stack, errors, temp);
      await shot('failure');
      app.exit(1);
    }
  });
});
require(path.join(bundle, 'main.js'));
