'use strict';
// Run with Electron in an isolated profile. No display, OS dialogs, or user projects.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const dir = fs.mkdtempSync(path.join(__dirname, 'xref-qa-'));
app.setPath('userData', dir);
app.disableHardwareAcceleration();
BrowserWindow.prototype.show = function () {};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const project = require('./studio/project').create(dir, '示例');
const extra = path.join(project.root, 'bg', 'unused.png');
fs.copyFileSync(path.join(project.root, 'bg', 'canvas.png'), extra);
fs.writeFileSync(path.join(dir, 'recent-projects.json'), JSON.stringify([project.root]));
setTimeout(() => app.exit(2), 25000);
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents,
    errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_event, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  wc.once('did-finish-load', async () => {
    const run = (expr) => wc.executeJavaScript(expr, true);
    async function until(condition) {
      for (let i = 0; i < 100; i++) {
        if (await run(condition)) return;
        await delay(50);
      }
      throw Error(
        'Timeout: ' + condition + ' ' + (await run('document.body.innerText.slice(-200)')),
      );
    }
    try {
      await until('document.getElementById("boot").hidden');
      await run(
        `window.q=s=>document.querySelector(s);
        window.qaTree=n=>{
          const asset=[...document.querySelectorAll('.treeAsset')].find(b=>b.textContent===n);
          asset.dispatchEvent(new MouseEvent('contextmenu',{cancelable:true,bubbles:true}));
          q('#studioContext [aria-label="交叉引用与管理"]').click();
        }; void 0`,
      );
      await run('qaTree("canvas.png")');
      await until('q(".xref[open]")');
      assert.equal(await run('q(".xref .bad").disabled'), true);
      assert.equal(await run('document.querySelectorAll(".xref-hit").length'), 2);
      await run('q(".xref [data-type=labels]").click()');
      assert.equal(await run('document.querySelectorAll(".xref-item").length'), 3);
      await run('q(".xref [data-type=speakers]").click()');
      assert.equal(await run('document.querySelectorAll(".xref-item").length'), 2);
      await run('q(".xref-hit[title^=epilogue]").dispatchEvent(new MouseEvent("dblclick"))');
      await until('!q(".xref") && file==="epilogue" && rowNo()===5');
      await run(
        'window.dispatchEvent(new KeyboardEvent("keydown",{key:"F",ctrlKey:true,shiftKey:true,cancelable:true}));void 0',
      );
      await until('q(".xref[open]")');
      await run('q(".xref").close()');
      await until('!q(".xref")');
      await run('qaTree("unused.png")');
      await until('q(".xref[open]")');
      assert.equal(await run('q(".xref .bad").disabled'), false);
      await run('q(".xref .bad").click();q("dialog[open]:last-of-type .fill").click()');
      await until('!q("dialog[open]")');
      assert.equal(fs.existsSync(extra), false);
      await run('act("undo")');
      assert.equal(fs.existsSync(extra), true);
      assert.deepEqual(errors, []);
      console.log('PASS: references, contextual navigation, shortcut, deletion gate, undo');
      app.quit();
    } catch (e) {
      console.error(e, errors);
      app.exit(1);
    }
  });
});
require('./studio/main');
