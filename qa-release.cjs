'use strict';
// Run with Electron after building. Intercept only the OS file opener.
const {app,BrowserWindow,nativeTheme,shell} = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const release = require('./studio/release-version');
const root = fs.mkdtempSync(path.join(__dirname,'release-check-'));
const res = path.resolve(process.env.PYMO_OUTPUT_ROOT || '../outputs', 'PyMO Studio/resources');
const files = [], errors = [];
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
app.setPath('userData',root);
fs.writeFileSync(path.join(root,'welcome-complete'),'1');
app.commandLine.appendSwitch('studio-startup');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.disableHardwareAcceleration();
nativeTheme.themeSource = 'light';
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function(){};
let fallback = false;
shell.openPath = async file => {
  assert.equal(path.dirname(file),path.join(res,'help'));
  assert(fs.statSync(file).size>10000);
  files.push(path.basename(file));
  return fallback && file.endsWith('.chm') ? 'No association' : '';
};
const nextSplash = () => new Promise((resolve,reject)=>{
  app.once('browser-window-created',(_,splash)=>{
    const wc = splash.webContents;
    wc.once('did-fail-load',(_,code,message)=>reject(Error('Splash load '+code+': '+message)));
    wc.once('did-finish-load',()=>{
      wc.executeJavaScript('document.getElementById("boot-status").textContent').then(
        status=>resolve({splash,status}), reject,
      );
    });
  });
});
setTimeout(()=>app.exit(2),30000);
app.once('browser-window-created',(_,win)=>{
  const wc = win.webContents;
  const startup = nextSplash();
  wc.setBackgroundThrottling(false);
  wc.on('console-message',(_,m)=>{if(m.level==='error')errors.push(m.message)});
  const run = s=>wc.executeJavaScript(s,true);
  const shot = async name=>{await wc.capturePage();await wait(320);fs.writeFileSync(path.join(root,name+'.png'),(await wc.capturePage()).toPNG())};
  wc.once('did-finish-load',async()=>{
    try {
      console.log(root);
      win.setSize(1260,820);
      for(let i=0;i<100 && !await run('$("boot").hidden');i++)await wait(60);
      assert.equal(await run('project.config.gametitle'),'入门教程');
      assert.equal(await run('project.version'),release.display);
      assert.equal((await startup).status,'正在启动  ·  '+release.display);
      await run('ribbon("帮助");void 0');
      await shot('help');
      assert(await run('document.querySelector(".brand img").naturalWidth>0'));
      await run('document.querySelector("[data-action=manual]").click();void 0');
      await wait(100);
      await run('document.querySelector("[data-action=htmlHelp]").click();void 0');
      await wait(100);
      fallback = true;
      await run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"F1",shiftKey:true}))');
      await wait(100);
      assert.deepEqual(files,['PyMO-Studio.chm','index.html','PyMO-Studio.chm','index.html']);
      await run('ribbon("转译");jump("start",1);void 0');
      assert(await run('$("ribbon").clientWidth >= $("ribbon").scrollWidth'));
      nativeTheme.themeSource='dark';win.setSize(960,610);
      await shot('dark');
      assert.equal(await run('document.querySelectorAll(".experimental").length'),4);
      assert(await run('(()=>{const r=$("ribbon"),b=r.querySelector("[data-action=copy]");'
        +'r.scrollLeft=r.scrollWidth;const visible=b.getBoundingClientRect().right<=r.getBoundingClientRect().right;'
        +'r.scrollLeft=0;return visible})()'),'Last translation command is inaccessible');
      await run('act("about");void 0');await shot('about');
      assert.equal(await run('document.querySelector("dialog[open] .about-product strong").textContent'),
        'PyMO Studio '+release.display+' · Windows x64');
      const preview = nextSplash();
      await run('[...document.querySelectorAll("dialog[open] button")].find(b=>b.textContent==="查看启动页").click();void 0');
      const {splash,status} = await preview;
      assert.equal(status,'PyMO Studio '+release.display+'  ·  单击或按 Esc 返回');
      splash.destroy();
      assert.deepEqual(errors,[]);
      const web = new BrowserWindow({show:false,width:1250,height:820});
      await web.loadFile(path.join(res,'help','index.html'));
      const results=await web.webContents.executeJavaScript('search.value="修改标签"; searchTopics(); [links.length,document.querySelectorAll(".chapter a:not([hidden])").length]');
      assert(results[0]>=50 && results[1]>0 && results[1]<results[0]);
      console.log('Packaged help, fallback, search, dark and light UI, About and startup version OK',results);app.exit(0);
    }catch(e){console.error(e.stack,errors);app.exit(1)}
  });
});
require(path.join(res,'app.asar','main.js'));
