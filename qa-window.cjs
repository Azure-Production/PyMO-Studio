'use strict';
// Run with Electron. Keep test windows hidden; substitute just the native window actions.
const {app,BrowserWindow,nativeTheme}=require('electron');
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict');
const base=fs.mkdtempSync(p.join(__dirname,'window-check-'));
app.setPath('userData',base);app.disableHardwareAcceleration();app.commandLine.appendSwitch('mute-audio');
console.log('QA',base);
const delay=ms=>new Promise(res=>setTimeout(res,ms));
let full=false,max=false,min=false,started=false;
Object.assign(BrowserWindow.prototype,{
 show(){},minimize(){min=true},maximize(){if(started){max=true;this.emit('maximize')}},
 unmaximize(){max=false;this.emit('unmaximize')},isMaximized(){return max},
 setFullScreen(on){full=on;this.emit(on?'enter-full-screen':'leave-full-screen')},isFullScreen(){return full}
});
setTimeout(()=>app.exit(2),30000);
app.on('browser-window-created',(_,win)=>{
 const wc=win.webContents,errors=[];wc.setBackgroundThrottling(false);
 wc.on('console-message',(_ev,info)=>{if(info.level==='error')errors.push(info.message)});
 wc.once('did-finish-load',async()=>{
  const run=s=>wc.executeJavaScript(s,true);
  async function until(query){for(let n=0;n<200;n++){if(await run(query))return;await delay(50)}throw Error('Timed out: '+query)}
  const shot=async name=>{await wc.capturePage();await delay(290);fs.writeFileSync(p.join(base,name+'.png'),(await wc.capturePage()).toPNG())};
  try{
   await until('$("boot").hidden');started=true;win.setSize(1280,820);
   await run('window.q=s=>document.querySelector(s);window.key=(key,type="keydown")=>window.dispatchEvent(new KeyboardEvent(type,{key,bubbles:true,cancelable:true}));void 0');
   for(const valid of ['light','dark','light']){
    nativeTheme.themeSource=valid;
    await until('getComputedStyle(q("#ribbon")).backgroundColor==="'+(valid==='dark'?'rgb(28, 36, 51)':'rgb(255, 255, 255)')+'"');
    if(valid==='dark'){
      await until('q("#canvas .pms-actor")?.naturalWidth>0&&q("#canvas .pms-bg")?.naturalWidth>0');
      await shot('dark');
    }
   }
   console.log('Live theme OK');nativeTheme.themeSource='system';
   await run('play(false);void 0');await until('!!q("#player .pms-line")');
   assert.equal(await run('q("#player .pms-window").children.length'),3);
   await run('key("Control");void 0');assert.equal(await run('q(".pms-fast").ariaPressed'),'true');
   await run('key("Control","keyup");void 0');assert.equal(await run('q(".pms-fast").ariaPressed'),'false');
   await run('key("k");void 0');await until('!!q("#player .pms-choice")');
   assert.equal(await run('q(".pms-fast").ariaPressed'),'false');
   await run('key("F11");void 0');await until('q(".pms-win-full").title.includes("退出")');assert(full);
   await shot('full');
   await run('q(".pms-win-min").click();q(".pms-win-max").click();void 0');
   await until('q(".pms-win-max").title.includes("还原")');assert(min&&max&&!full);
   await run('q(".pms-win-max").click();q(".pms-win-full").click();void 0');
   await until('q(".pms-win-full").title.includes("退出")');assert(!max&&full);
   await run('q(".pms-win-close").click();void 0');await until('!playing&&!q("#shell").inert');
   assert(!full);console.log('Fast-forward, stop at choices, controls and F11 IPC OK');
   await run('play(true);q(".pms-fast").click();void 0');await until('!!q("#player .pms-choice")');
   await run('key("Escape");void 0');await until('!playing');
   assert.deepEqual(errors,[]);console.log('PASS');app.exit(0);
  }catch(e){console.error(e.stack,errors);await shot('failure');app.exit(1)}
 });
});
require('./studio/main');
