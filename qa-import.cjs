const {app,dialog,BrowserWindow}=require('electron');
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.maximize=function(){};
app.commandLine.appendSwitch('mute-audio');
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict');
const base=fs.mkdtempSync(p.join(__dirname,'check-'));app.setPath('userData',base);app.setPath('documents',base);
const dist=p.resolve(__dirname,'../outputs/PyMO Studio/resources');
Object.defineProperty(process,'resourcesPath',{value:dist});process.env.PATH=p.join(process.env.SystemRoot,'System32');
const files=['画室/0.txt','课堂/data.xp3'].map(x=>p.join(__dirname,'qa-data',x));
dialog.showOpenDialog=async()=>({filePaths:[files.shift()],canceled:false});
const log=(...x)=>fs.appendFileSync(p.join(__dirname,'qa-log.txt'),x.join(' ')+'\n');
const delay=n=>new Promise(r=>setTimeout(r,n));
setTimeout(()=>{log('timeout');app.exit(3)},55000);
app.on('browser-window-created',(_e,w)=>{
 w.webContents.on('console-message',(_e,l)=>{if(l.level==='error')log('ERR',l.message)});
 w.webContents.once('did-finish-load',async()=>{
  const r=s=>w.webContents.executeJavaScript(s),shot=async file=>fs.writeFileSync(p.join(__dirname,file+'.png'),(await w.webContents.capturePage()).toPNG());
  try{
   await delay(850);if(w.isMaximized()){w.unmaximize();await delay(250)}w.setSize(1430,900);await delay(250);
   for(const type of ['ons','kag']){
    await r('ribbon("转译");document.querySelector("[data-action=autoImport]").click()');await delay(350);
    if(type==='ons')await shot('auto-ui');
    await r('document.querySelector(".ingest-actions button").click()');await delay(400);
    for(let i=0;i<80&&await r('busy');i++)await delay(250);await delay(350);
    log(type,await r('document.querySelector("dialog[open]")?.innerText'),await r('JSON.stringify(project.scripts)'));
    await shot('result-'+type);
    assert.equal(await r('document.querySelector("dialog[open] .note")?.textContent.includes("检查通过")'),true);
    await r('document.querySelector("dialog[open] .fill").click()');await delay(350);
    assert.equal(await r('project.config.imagesize'),'1280,720');
    if(type==='ons'){
     assert.equal(await r('document.querySelector(".pms-bg").naturalWidth'),1280);
     const playable=await r('Promise.all(project.assets.filter(a=>["video","bgm","voice","se"].includes(a.folder)).map(a=>new Promise(done=>{const v=document.createElement(a.folder==="video"?"video":"audio");v.onloadeddata=()=>done(a.folder+":ok");v.onerror=()=>done(a.folder+":"+v.error.message);v.src=a.url;v.load()})))');
     log('media',JSON.stringify(playable));assert.equal(playable.filter(x=>x.endsWith(':ok')).length,4);
     await shot('after-import');
    }
    await r('play(false);void 0');await delay(1000);
    log('preview',await r('$("player").innerText.slice(-200)'));
    assert(await r('$("player").innerText.includes("'+(type==='ons'?'画布已经准备':'下一课开始了')+'")'));
    await r('stopPlaying();void 0');
   }
   log('PASS');app.exit(0);
  }catch(e){log(e.stack,await r('document.body.innerText.slice(-500)'));app.exit(1)}
 });
});require(p.join(dist,'app.asar','main.js'));
