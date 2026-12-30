'use strict';
// Run: electron qa-project.cjs <game folder or data.xp3> [--packaged] [--open]
const {app,BrowserWindow,dialog}=require('electron');
const fs=require('fs'),p=require('path'),assert=require('node:assert/strict');
const folder=p.resolve(process.argv[2]),openExisting=process.argv.includes('--open');
const base=fs.mkdtempSync(p.join(__dirname,'real-check-'));
const log=(...x)=>{const line=[new Date().toISOString(),...x].join(' ');fs.appendFileSync(p.join(base,'qa.log'),line+'\n')};
app.setPath('userData',base);app.setPath('documents',base);app.disableHardwareAcceleration();app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.maximize=function(){};
if(openExisting)fs.writeFileSync(p.join(base,'recent-projects.json'),JSON.stringify([folder]));
const isFolder=fs.statSync(folder).isDirectory();
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let last='',lastTime=0;
log('TEST',base);
const timeout=setTimeout(()=>{log('timeout');app.exit(2)},1800000);
app.on('browser-window-created',(_,win)=>{
 const wc=win.webContents;wc.setBackgroundThrottling(false);
 const send=wc.send.bind(wc);wc.send=(key,...args)=>{if(key==='studio:progress'){const {phase,done,total}=args[0];if(phase!==last || done===total || Date.now()-lastTime>8000){log(phase,done,total);last=phase;lastTime=Date.now()}}return send(key,...args)};
 wc.on('console-message',(_e,o)=>{if(o.level==='error')log('renderer',o.message.slice(0,350))});
 wc.on('render-process-gone',(_e,o)=>log('gone',JSON.stringify(o)));
 wc.once('did-finish-load',async()=>{
  const r=s=>wc.executeJavaScript(s,true);
  async function until(query,timeout=12000){const start=Date.now();while(Date.now()-start<timeout){if(await r(query))return;await sleep(110)}throw Error('timeout: '+query)}
  try{
   win.setSize(1350,850);await until('$("boot").hidden',60000);
   if(!openExisting){
    await r('ribbon("转译");document.querySelector("[data-action=autoImport]").click();void 0');
    await until('!!document.querySelector(".ingest-actions button")');await sleep(350);
    fs.writeFileSync(p.join(base,'import.png'),(await wc.capturePage()).toPNG());
    await r('document.querySelectorAll(".ingest-actions button")['+(isFolder?1:0)+'].click();void 0');await sleep(280);
    await until('!busy',1650000);
    log('RESULT',await r('document.querySelector("dialog[open]")?.innerText.slice(0,590)'));
    await r('document.querySelector("dialog[open] .fill")?.click();void 0');
   }
   const stats=await r('({root:project.root,start:project.config.startscript,chapters:Object.keys(project.scripts).length,assets:project.assets.length,errors:issues.filter(d=>d.level==="error").length,first:issues.slice(0,4),image:project.config.imagesize})');
   log(JSON.stringify(stats));assert(stats.chapters>100);assert.equal(stats.errors,0);
   await until('document.querySelector("#canvas .pms-bg")?.naturalWidth>0');
   for(const folder of ['bg','chara','system','voice','se','bgm','video']){
    await r('showAsset(filtered("'+folder+'")[0]);void 0');
    const image=['bg','chara','system'].includes(folder);
    if(image)await until('document.querySelector(".av-photo")?.naturalWidth>0');
    else {
     await until('document.querySelector(".av-media")?.readyState>=1');
     const result=await r('(async()=>{const m=document.querySelector(".av-media");m.muted=true;await m.play();m.currentTime=m.duration*.6;return {duration:m.duration,width:m.videoWidth||0,seek:m.seekable.length}})()');
     await until('(()=>{const m=document.querySelector(".av-media");return !m.seeking&&m.currentTime>=m.duration*.55&&m.readyState>=2})()');log('play',folder,JSON.stringify(result));
    }
    await r('AssetPreview.close();void 0');
   }
   await r('play(true);void 0');await until('!!document.querySelector("#player .pms-line")?.textContent');
   log('playtest OK');await r('stopPlaying();void 0');
   log('PASS');clearTimeout(timeout);app.exit(0);
  }catch(e){log('FAIL',e.stack);app.exit(1)}
 });
});
if(process.argv.includes('--packaged')){
 const dist=p.resolve(__dirname,'../outputs/PyMO Studio/resources');Object.defineProperty(process,'resourcesPath',{value:dist});process.env.PATH=p.join(process.env.SystemRoot,'System32');require(p.join(dist,'app.asar','main.js'));
}else require('./studio/main');
