'use strict';
// Run with Electron in an isolated profile; do not touch any user project or clipboard.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const dir = fs.mkdtempSync(path.join(__dirname, 'object-menu-qa-'));
app.setPath('userData', dir);
app.disableHardwareAcceleration();
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
const bundle = process.argv.includes('--packaged')
  ? path.resolve('../outputs/PyMO Studio/resources/app.asar')
  : path.resolve('studio');
const project = require(path.join(bundle, 'project')).create(dir, '右键菜单测试');
fs.writeFileSync(path.join(dir, 'recent-projects.json'), JSON.stringify([project.root]));
setTimeout(() => app.exit(2), 25000);
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents,
    errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  wc.once('did-finish-load', async () => {
    const run = (expr) => wc.executeJavaScript(expr, true);
    async function until(condition) {
      for (let n = 0; n < 100; n++) {
        if (await run(condition)) return;
        await new Promise((r) => setTimeout(r, 40));
      }
      throw Error(
        'Timeout: ' + condition + ' ' + (await run('document.body.innerText.slice(-300)')),
      );
    }
    try {
      await until('document.getElementById("boot").hidden');
      await run(`window.q=s=>document.querySelector(s);
        window.ctx=(sel,action)=>{
          const target=q(sel); if(!target)throw Error('No target '+sel);
          target.dispatchEvent(new MouseEvent('contextmenu',{cancelable:true,bubbles:true}));
          const menu=q('#studioContext'); if(!menu)throw Error('No menu '+sel);
          const choices=[...menu.querySelectorAll('button')];
          if(!action)return choices.filter(x=>!x.disabled).map(x=>x.ariaLabel);
          const item=choices.find(x=>x.ariaLabel===action);
          if(!item||item.disabled)throw Error('Unavailable: '+action+' / '+menu.innerText);
          item.click();
        };void 0`);
      assert((await run('ctx(".treeItem.root")')).includes('游戏信息'));
      assert((await run('ctx(".treeItem.folder")')).includes('新建脚本'));
      assert(!(await run('ctx(".treeItem.active")')).includes('从工程移除脚本…'));
      await run('ctx(".treeItem[title^=epilogue]", "创建脚本副本…")');
      assert.equal(await run('file'), 'start');
      await run('q("dialog[open] .fill").click()');
      await until('file==="epilogue_copy" && !q("dialog[open]")');
      assert(await run('project.scripts[file] === project.scripts.epilogue'));
      await run('ctx(".fileTab.active","设为入口脚本")');
      assert.equal(await run('entry()'), 'epilogue_copy');
      await run('act("undo")');
      await run('ctx(".fileTab.active","关闭其他标签页")');
      assert.deepEqual(await run('tabs'), ['epilogue_copy']);
      await run('ctx(".fileTab.active","从工程移除脚本…");q("dialog[open] .fill").click()');
      await until('file==="start" && !("epilogue_copy" in project.scripts)');
      await run('act("undo")');
      assert(
        await run('file==="epilogue_copy" && project.scripts[file]===project.scripts.epilogue'),
      );
      await run('jump("start",4);setMode(true);ctx(".shot[data-line=\\\"5\\\"]", "复制行")');
      assert(await run('lines()[4]===lines()[5]'));
      await run('act("undo")');
      assert(await run('lines()[4]!==lines()[5]'));
      await run('setMode(false);ctx(".treeAsset", "预览素材")');
      await until('q(".av-photo")?.naturalWidth');
      await run('ctx(".av-viewport", "顺时针旋转")');
      assert(await run('q(".av-photo").style.transform.includes("90deg")'));
      await run('ctx(".av-viewport", "关闭预览");library()');
      await run('ctx(".thumbgrid button", "交叉引用与管理")');
      assert(!(await run('ctx(".xref-item.active")')).includes('删除素材…'));
      await run('ctx(".xref-hit","跳转到该行")');
      await until('!q("dialog[open]") && rowNo()===2');
      await run('act("map")');
      await run('ctx(".pymap-node","跳转到该行")');
      await until('!q("dialog[open]")');
      await run('ctx("#canvasBox", "显示定位辅助线")');
      assert(await run('q("#canvasBox").classList.contains("showGuides")'));
      await run('gameInfo();ctx(".cover-tile","移除封面")');
      assert(await run('!q(".cover-tile img")'));
      await run('q("dialog[open]").close();selectDock("log")');
      assert((await run('ctx(".log")')).includes('复制全部输出'));
      await run('project.readOnly=true;tree()');
      assert(!(await run('ctx(".treeAsset")')).includes('插入剧本'));
      assert(!(await run('ctx(".fileTab.active")')).includes('重命名脚本…'));
      assert.deepEqual(errors, []);
      console.log(
        'PASS: project, tabs, scripts, undo, storyboard, preview, assets, references, map, scene, cover, log and read-only menus',
      );
      app.exit(0);
    } catch (e) {
      console.error(e.stack, errors);
      app.exit(1);
    }
  });
});
require(path.join(bundle, 'main.js'));
