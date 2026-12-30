'use strict';
// Exercise real Chromium mouse gestures without accessing the Windows clipboard.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:path');
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(
    require('electron'),
    [__filename, ...process.argv.slice(2)],
    { windowsHide: true, timeout: 35000, env, encoding: 'utf8' },
  );
  console.log(child.stdout);
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  return;
}
const { app, BrowserWindow, clipboard, dialog } = require('electron');
const base = fs.mkdtempSync(p.join(__dirname, 'text-menu-qa-'));
app.setPath('userData', base);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
dialog.showErrorBox = (title, message) => {
  console.error(title, message);
  app.exit(2);
};
let copied;
clipboard.writeText = (text) => {
  copied = text;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
setTimeout(() => app.exit(3), 29000);
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents,
    errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  wc.once('did-finish-load', async () => {
    const js = (code) => wc.executeJavaScript(code, true).catch((error) => { throw new Error(code, { cause: error }); });
    const until = async (code) => {
      for (let i = 0; i < 80; i++) {
        if (await js(code)) return;
        await sleep(40);
      }
      throw Error('Timeout: ' + code);
    };
    async function mouse(type, x, y, button = 'left') {
      // sendInputEvent(mouseMove) drops the pressed-button bit on Windows.
      const kind = { mouseDown: 'mousePressed', mouseMove: 'mouseMoved', mouseUp: 'mouseReleased' };
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: kind[type],
        x: Math.round(x),
        y: Math.round(y),
        button,
        buttons: type === 'mouseUp' ? 0 : button === 'right' ? 2 : 1,
        clickCount: 1,
      });
      await sleep(30);
    }
    async function drag(selector) {
      const [x, y, w] = await js(
        '(()=>{const n=q(' +
          JSON.stringify(selector) +
          '); const r=document.createRange(); r.selectNodeContents(n);const a=r.getClientRects()[0]; return [a.left+1, a.top+a.height/2, Math.min(55,a.width-3)]})()',
      );
      await mouse('mouseDown', x, y);
      await mouse('mouseMove', x + w / 2, y);
      await mouse('mouseMove', x + w, y);
      await mouse('mouseUp', x + w, y);
      const selected = await js(
        selector === '.cm-activeLine'
          ? 'editor.view.state.sliceDoc(editor.view.state.selection.main.from,editor.view.state.selection.main.to)'
          : 'getSelection().toString()',
      );
      assert(selected.trim(), 'Drag selection failed: ' + selector);
      await mouse('mouseDown', x + w / 2, y, 'right');
      await mouse('mouseUp', x + w / 2, y, 'right');
      await until('!!item("复制")');
      await js('item("复制").click()');
      assert.equal(copied, selected);
    }
    try {
      await until('$("boot").hidden');
      wc.debugger.attach('1.3');
      win.setSize(1250, 815);
      await sleep(160);
      await js(
        'window.q=s=>document.querySelector(s);window.item=name=>Array.from(document.querySelectorAll("#studioContext button")).find(b=>b.ariaLabel===name);window.ctx=n=>n.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));window.key=(key,shiftKey=false)=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key,shiftKey}));void 0',
      );
      await drag('.treeDoc .treeItem:not(.active) .ellipsis');
      assert.equal(await js('file'), 'start');
      await drag('.cm-activeLine');
      await js('act("story");$("story").scrollTop=0;void 0');
      await sleep(90);
      const line = await js('rowNo()');
      await drag('.shot:not(.active) p');
      assert.equal(await js('rowNo()'), line);
      await js('act("source");editor.view.dispatch({selection:{anchor:0,head:5}});void 0');
      await sleep(110);
      const before = await js('project.scripts[file]');
      await js('key("F10",true);item("复制").click()');
      assert.equal(copied, before.slice(0, 5));
      await js('ctx(q(".cm-content"));item("字体编辑").click()');
      assert.equal(await js('$("font-sample").value'), before.slice(0, 5).trim());
      assert(await js('$("font-scope").textContent.includes("整个游戏工程")'));
      await js('q(".font-editor").close();void 0');
      await js('ctx(q(".cm-content"));item("删除").click()');
      assert.equal(await js('project.scripts[file]'), before.slice(5));
      await js('ctx(q(".cm-content"));item("撤销").click()');
      assert.equal(await js('project.scripts[file]'), before);
      await js('ctx(q(".cm-content"));item("重做").click()');
      assert.equal(await js('project.scripts[file]'), before.slice(5));
      await js('editor.setReadOnly(true);ctx(q(".cm-content"))');
      assert(await js('["粘贴","删除行","撤销","剪切","删除"].every(k=>item(k).disabled)'));
      await js(
        'key("Escape");editor.setReadOnly(false);talk(true);window.fieldQA=q("dialog[open] textarea");fieldQA.value="中文输入框";fieldQA.select();ctx(fieldQA)',
      );
      assert(await js('q("dialog #studioContext").matches(":popover-open")'));
      await js('item("复制").click()');
      for (let i = 0; copied !== '中文输入框' && i < 40; i++) await sleep(30);
      assert.equal(copied, '中文输入框');
      wc.paste = () => wc.insertText('测试');
      await js('ctx(fieldQA);item("粘贴").click()');
      await until('fieldQA.value==="测试"');
      await js('ctx(fieldQA);item("撤销").click()');
      await until('fieldQA.value==="中文输入框"');
      await js('ctx(fieldQA);key("End");key("Enter");void 0');
      assert.equal(await js('fieldQA.selectionEnd-fieldQA.selectionStart'), 5);
      await js('ctx(fieldQA);item("字体编辑").click()');
      assert.equal(await js('q(".font-editor[open] #font-sample").value'), '中文输入框');
      await js('q(".font-editor[open] #font-size").value="23"; q(".font-editor[open] .fill").click(); void 0');
      assert(
        await js(
          'fieldQA.isConnected && fieldQA.value==="中文输入框" && project.config.fontsize==="23"',
        ),
      );
      await js('ctx(fieldQA);key("Escape");void 0');
      assert(await js('!q("#studioContext") && !!q("dialog[open]")'));
      await js('q("dialog[open]").close();act("about");void 0');
      await sleep(90);
      await drag('.eden-credits dd');
      await js(
        'q("dialog[open]").close();project.isEden=true;editor.replaceAll("#say 试玩菜单测试");play(false);void 0',
      );
      await sleep(140);
      await js(
        'Array.from(document.querySelectorAll("#player .pms-action")).find(b=>b.textContent==="设置").click();void 0',
      );
      await until('!!q(".pms-translation")');
      await js('q(".pms-translation").open=true;void 0');
      await sleep(80);
      await drag('.pms-credits strong');
      await drag('.pms-translation .pms-credit-line');
      await js('ctx(q(".pms-credit-line"));key("Escape");void 0');
      assert(await js('!q("#studioContext") && !!q(".pms-sheet")'));
      await js('key("Escape");ctx(q("#player .pms-view"));void 0');
      assert(await js('q(".pms-panel-title").textContent==="回看剧情" && !q("#studioContext")'));
      assert.deepEqual(errors, []);
      console.log(
        'PASS: drag/copy, script history, read-only guards, keyboard, dialogs, About, play settings and history.',
      );
      app.exit(0);
    } catch (e) {
      console.error(
        e.stack,
        errors,
        base,
        await js('document.querySelector("#studioContext")?.innerText'),
      );
      app.exit(1);
    }
  });
});
const packed = process.argv.includes('--packaged');
if (packed)
  Object.defineProperty(process, 'resourcesPath', {
    value: p.resolve(__dirname, '../outputs/PyMO Studio/resources'),
  });
require(packed ? p.join(process.resourcesPath, 'app.asar/main.js') : './studio/main');
