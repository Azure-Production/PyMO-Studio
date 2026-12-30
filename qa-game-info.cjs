'use strict';
// Run with Electron. Isolate the project, preferences and backups from real data.
const {app, BrowserWindow, nativeTheme} = require('electron');
const fs = require('node:fs'), p = require('node:path'), assert = require('node:assert/strict');
const temp = fs.mkdtempSync(p.join(__dirname, 'info-qa-'));
app.setPath('userData',temp);
app.disableHardwareAcceleration();
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function() {};
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
console.log(temp);
setTimeout(()=>app.exit(2),45000);
nativeTheme.themeSource='light';
const bundle=process.argv.includes('--packaged') ? p.resolve('../outputs/PyMO Studio/resources/app.asar') : p.resolve('studio');
app.on('browser-window-created',(_,win)=>{
  const wc=win.webContents, errors=[];
  wc.setBackgroundThrottling(false);
  wc.on('console-message',(_,m)=>{if(m.level==='error') errors.push(m.message)});
  wc.once('did-finish-load',async()=>{
    const run=s=>wc.executeJavaScript(s,true);
    async function until(q){for(let i=0;i<140;i++){if(await run(q))return;await delay(50)}throw Error('timeout: '+q)}
    async function shot(name){await wc.capturePage();await delay(400);fs.writeFileSync(p.join(temp,name+'.png'),(await wc.capturePage()).toPNG())}
    try {
      win.setSize(1260,800);
      await until('$(' + JSON.stringify('boot') + ').hidden');
      await run('window.q=s=>document.querySelector(s);window.menu=()=>q("[data-action=gameInfo]").click();window.infoKey=()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"i",ctrlKey:true,bubbles:true})); menu()');
      const root=await run('project.root');
      const old=await run('project.cover');
      await run('q(".cover-clear").click(); q(".game-info footer button").click();void 0');
      assert(await run('!dirty() && project.cover!==null'));
      await until('!q(".game-info")');
      await run('infoKey();void 0');
      const pic = fs.readFileSync(p.join(bundle,'defaults/canvas.png')).toString('base64');
      await run('window.fillTest=(name,author)=>{for(const [n,v] of [[q(".credit-col input"),name],[q(".credit-col label:nth-child(2) input"),author]]){n.value=v;n.dispatchEvent(new Event("input"))}};fillTest("创作入门 · 第二课","蓝湾制作组");const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob("'+pic+'"),s=>s.charCodeAt(0))],"封面.png",{type:"image/png"}));q(".cover-tile").dispatchEvent(new DragEvent("drop",{dataTransfer:dt,bubbles:true}));void 0');
      await until('q(".cover-tile img")?.naturalHeight===144');
      await shot('info');
      nativeTheme.themeSource='dark';
      win.setSize(960,610);
      await shot('compact');
      await run('q(".game-info footer button:nth-child(2)").click();void 0');
      assert(await run('dirty() && q(".treeItem.root").innerText.includes("蓝湾制作组")'));
      await run('act("undo")');assert.equal(await run('project.cover'),old);assert(await run('!dirty()'));
      await run('act("redo")');assert(await run('dirty()'));
      await until('!q(".game-info")');
      nativeTheme.themeSource='light';win.setSize(1260,800);
      await run('q(".treeItem.root").click();q(".game-info .fill").click();void 0');
      await until('!saving && !dirty()');
      const Project=require(p.join(bundle,'project.js'));
      const pr=Project.open(root);
      assert.equal(pr.config.gameauthor,'蓝湾制作组');assert.equal(pr.config.gametitle,'创作入门 · 第二课');
      assert.equal(pr.cover,await run('project.cover'));
      await run('publishMenu();void 0');assert(await run('q(".publish-info").innerText.includes("蓝湾制作组")'));
      await run('q("dialog[open]").close();play(false);void 0');
      await until('!!q("#player .pms-line")');
      await run('Array.from(document.querySelectorAll("#player .pms-action")).find(b=>b.textContent==="设置").click();void 0');
      await until('q(".pms-cover")?.naturalWidth===256');
      assert(await run('q(".pms-credits").innerText.includes("蓝湾制作组")'));
      await shot('play');
      await run('stopPlaying();menu();q(".cover-clear").click();q(".game-info .fill").click();void 0');
      await until('!saving && !dirty()');
      assert.equal(Project.open(root).cover,null);
      await run('act("undo")');await run('save()');
      assert.equal(Project.open(root).cover,pr.cover);
      if(process.argv.includes('--packaged')) {
        const result=await require(p.join(bundle,'publish.js'))({project:pr,doc:Project.view(pr),kind:'win',runtime:p.resolve('../outputs/PyMO Studio/PyMO Studio.exe'),parent:temp});
        console.log(result.exe);
        assert.equal(Project.open(p.join(result.path,'resources/game')).cover,pr.cover);
      }
      assert.deepEqual(errors,[]);console.log('Game metadata editor, cancel, drop, undo/redo, save, publish and player settings OK');app.exit(0);
    }catch(e){console.error(e.stack,errors);await shot('failure');app.exit(1)}
  });
});
require(p.join(bundle,'main.js'));
