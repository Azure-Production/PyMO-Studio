'use strict';
// node node_modules/electron/cli.js qa-project-formats.cjs [--packaged]
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const bundle = process.argv.includes('--packaged')
  ? path.resolve(process.env.PYMO_OUTPUT_ROOT || '../outputs', 'PyMO Studio/resources/app.asar')
  : path.resolve(__dirname, 'studio');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pymo-formats-ui-'));
const shots = path.join(__dirname, 'format-ui-shots');
fs.mkdirSync(shots, { recursive: true });
const profile = path.join(temp, 'profile');
fs.mkdirSync(profile);
fs.writeFileSync(path.join(profile, 'welcome-complete'), '1');
app.setPath('userData', profile);
app.setPath('documents', temp);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
const inputs = [];
dialog.showOpenDialog = async () => {
  assert(inputs.length, 'Unexpected folder picker');
  return { canceled: false, filePaths: [inputs.shift()] };
};
const watchdog = setTimeout(() => app.exit(2), 55000);
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents;
  const errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  const run = (code) => wc.executeJavaScript(code, true);
  const until = async (condition) => {
    for (let attempts = 0; attempts < 220; attempts++) {
      if (await run(condition)) return;
      await wait(45);
    }
    throw Error(condition + ': ' + (await run('document.body.innerText.slice(-900)')));
  };
  const shot = async (name) => {
    await wait(100);
    await wc.capturePage();
    await wait(180);
    fs.writeFileSync(path.join(shots, name + '.png'), (await wc.capturePage()).toPNG());
  };
  const key = async (name) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: name });
    wc.sendInputEvent({ type: 'keyUp', keyCode: name });
  };
  wc.once('did-finish-load', async () => {
    try {
      win.setContentSize(1320, 860);
      await until('project && $("boot").hidden');
      await run(
        'window.q=sel=>document.querySelector(sel);window.click=sel=>q(sel).click();window.chooseFormat=v=>{const f=q("select[aria-label=工程格式]");f.value=v;f.dispatchEvent(new Event("change"))};void 0',
      );
      await run(
        'act("new");chooseFormat("cpymo");q("input[aria-label=游戏名称]").value="初雪物语";void 0',
      );
      assert(
        await run(
          'q("select[aria-label=起始模板]").options.length===2 && q(".eden-template").hidden',
        ),
      );
      await shot('new-cpymo');
      inputs.push(temp);
      await run('click("dialog[open] footer .fill")');
      await until('!q("dialog[open]") && project.config.gametitle==="初雪物语"');
      const source = await run('project.root');
      const entry = await run('file');
      const original = path.join(source, 'src', entry + '.ykm');
      assert(fs.existsSync(original));
      assert.equal(await run('project.projectType'), 'cpymo');
      assert(
        await run(
          '$("projectFormat").innerText.includes("CPyMO") && $("tree").innerText.includes(".ykm") && $("crumb").textContent.includes("src") && $("modes").lastElementChild.hidden',
        ),
      );
      assert(
        await run('!q("[data-action=say]") && q(".cm-content").ariaLabel.includes("YukimiScript")'),
      );
      await until(
        'q("#canvas .pms-actor")?.naturalWidth && q("#canvas .pms-bg")?.naturalWidth && q("#canvas").textContent.includes("欢迎来到你的第一幕")',
      );
      assert(
        await run('!sourceChecked && q("#canvasBox").offsetHeight > 0 && !q("#canvas .pms-grab")'),
      );
      await shot('live-yukimi');
      await run('jump(file, 2)');
      assert(await run('frame.bg === "canvas" && !frame.chars.length && !frame.text'));
      await run('jump(file, 3)');
      assert(await run('frame.chars.length===1 && !frame.text'));
      await run('jump(file, 4)');
      await run('act("check")');
      assert(
        await run(
          'sourceChecked && !issues.length && q(".source-output pre").textContent.includes("#say")',
        ),
      );
      await shot('source-editor');
      const header = '- scene ' + JSON.stringify(entry) + '\n';
      const replace = async (text) =>
        run('editor.replaceAll(' + JSON.stringify(header + text + '\n') + ');void 0');
      // A slow compile must not replace a newer buffer, even if it fails.
      const ykm = require(path.join(bundle, 'yukimi.js'));
      const liveCompile = ykm.previewSource;
      let release;
      const started = new Promise((resolve) => {
        ykm.previewSource = async () => {
          await new Promise((resume) => {
            release = resume;
            resolve();
          });
          throw Error('过期的错误');
        };
      });
      await replace('较早的修订');
      await started;
      ykm.previewSource = liveCompile;
      await replace('磁盘上的对白');
      await wait(340);
      await run(
        'window.qaStale = new MutationObserver(() => { if ($("sourcePreview").textContent.includes("过期的错误")) window.sawStale = true; }); qaStale.observe($("sourcePreview"),{childList:true,subtree:true})',
      );
      release();
      await until('q("#canvas").textContent.includes("磁盘上的对白")');
      assert(await run('qaStale.disconnect(); !window.sawStale'));
      await run('act("save")');
      assert.match(fs.readFileSync(original, 'utf8'), /磁盘上的对白/);
      await replace('@invalid_command_that_does_not_exist');
      await until('q(".source-status.failed")?.textContent.includes("第 2 行")');
      assert(await run('q("#canvas").textContent.includes("磁盘上的对白") && !q("dialog[open]")'));
      await key('F7');
      await until('!busy && sourceChecked && issues.length > 0 && deck==="issues"');
      assert(await run('!playing && $("dockBody").textContent.includes(".ykm")'));
      await replace('未保存的对白');
      await until('!sourceChecked && !issues.length');
      await until(
        'q("#canvas").textContent.includes("未保存的对白") && !q(".source-status.failed")',
      );
      await run('jump("ending",2)');
      await until('q("#canvas").textContent.includes("下一幕，由你来写")');
      await run('jump(entry(),2)');
      await until('q("#canvas").textContent.includes("未保存的对白")');
      await key('F5');
      await until('!!playing && $("player").textContent.includes("未保存的对白")');
      assert.doesNotMatch(fs.readFileSync(original, 'utf8'), /未保存的对白/);
      await run('stopPlaying();ribbon("转译");click("[data-action=yukimi]")');
      inputs.push(temp);
      await run('click("dialog[open] .fill")');
      await until('!!q("dialog[open] pre")');
      const output = await run('q("dialog[open] pre").textContent');
      assert.match(
        fs.readFileSync(path.join(output, 'script', entry + '.txt'), 'utf8'),
        /未保存的对白/,
      );
      assert.doesNotMatch(fs.readFileSync(original, 'utf8'), /未保存的对白/);
      await run('q("dialog[open]").close();void 0');
      await run('act("save")');
      await run(
        'act("new");chooseFormat("cpymo");chooseFormat("pymo");q("input[aria-label=游戏名称]").value="原版格式测试";void 0',
      );
      assert(
        await run(
          'q("select[aria-label=起始模板]").options.length===5 && !q(".eden-template").hidden',
        ),
      );
      inputs.push(temp);
      await run('click("dialog[open] .fill")');
      await until('!q("dialog[open]") && project.config.gametitle==="原版格式测试"');
      const classic = await run('project.root');
      assert.equal(await run('project.projectType'), 'pymo');
      assert(
        await run(
          'q("#canvas .pms-view") && !$("modes").lastElementChild.hidden && $("caption").textContent.includes(".txt")',
        ),
      );
      for (const [root, format] of [
        [source, 'cpymo'],
        [classic, 'pymo'],
      ]) {
        inputs.push(root);
        await run('act("open")');
        assert.equal(await run('project.projectType'), format);
        assert.equal(await run('project.root'), root);
      }
      await run(
        'issues=[...Array.from({length:320},(_,i)=>({file,line:1,level:"warning",message:"warn"+i})),{file,line:1,level:"error",message:"error A"},{file,line:2,level:"error",message:"error B"}];selectDock("issues");void 0',
      );
      assert.deepEqual(
        await run(
          '[...document.querySelectorAll("#dockBody .issue span")].slice(0,3).map(n=>n.textContent)',
        ),
        ['error A', 'error B', 'warn0'],
      );
      assert.equal(await run('issues[0].message'), 'warn0');
      assert.deepEqual(inputs, []);
      await run('act("recent");void 0');
      const recentLabels = await run(
        '[...document.querySelectorAll("dialog[open] .optionBtn b")].map(b=>b.textContent)',
      );
      assert.match(recentLabels[0], /原版格式测试 · PyMO/);
      assert.match(recentLabels[1], /初雪物语 · CPyMO（YukimiScript）/);
      assert.deepEqual(errors, []);
      console.log(
        'PASS: New/Open formats, .ykm live preview, source navigation, stale results, error recovery, save, F7 errors, unsaved F5 and build, PyMO recovery, issue ordering',
        temp,
      );
      clearTimeout(watchdog);
      app.exit(0);
    } catch (e) {
      console.error(e.stack, errors, temp);
      await shot('failure');
      app.exit(1);
    }
  });
});
require(path.join(bundle, 'main.js'));
