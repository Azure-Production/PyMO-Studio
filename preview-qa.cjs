'use strict';
const {app, BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const base=fs.mkdtempSync(path.join(__dirname,'viewer-check-'));
app.setPath('userData',base);app.disableHardwareAcceleration();app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.maximize=function(){};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
console.log('QA',base);
const project=require('./studio/project').create(base,'预览样例');
const dst=(folder,name)=>path.join(project.root,folder,name);
for(const n of ['demo-1','demo-2'])fs.copyFileSync(path.join(__dirname,'studio','defaults',n.endsWith('1')?'canvas.png':'guide.png'),dst('bg',n+'.png'));
const ff=(...argv)=>execFileSync('ffmpeg.exe',['-hide_banner','-v','error','-nostdin',...argv],{windowsHide:true});
ff('-f','lavfi','-i','anullsrc=r=44100:cl=mono','-t','9',dst('se','test.wav'));
ff('-f','lavfi','-i','testsrc2=size=320x240:rate=15','-t','9','-c:v','libx264','-pix_fmt','yuv420p',dst('video','sample.mp4'));
ff('-f','lavfi','-i','testsrc2=size=160x120:rate=12','-t','9','-c:v','wmv2',dst('video','legacy.wmv'));
ff('-f','lavfi','-i','anullsrc=r=44100:cl=mono','-t','9','-c:a','wmav2',dst('bgm','legacy.wma'));
ff('-i',dst('bg','demo-1.png'),'-frames:v','1','-update','1',dst('bg','legacy.tiff'));
fs.writeFileSync(path.join(base,'recent-projects.json'),JSON.stringify([project.root]));
const timeout=setTimeout(()=>{console.error('Timeout');app.exit(2)},25000);
app.on('browser-window-created',(_,win)=>{
 const wc=win.webContents, errors=[];wc.setBackgroundThrottling(false);
 wc.on('console-message',(_ev,info)=>{if(info.level==='error')errors.push(info.message)});
 wc.once('did-finish-load',async()=>{
  const run=(s)=>wc.executeJavaScript(s,true);
  async function until(check){for(let i=0;i<60;i++){if(await run(check))return;await wait(60)}throw Error(check+' timed out')}
  const shot=async(name)=>{await wait(210);await wc.capturePage();await wait(180);const png=(await wc.capturePage()).toPNG();fs.writeFileSync(path.join(base,name+'.png'),png)};
  try{
   await until('document.getElementById("boot").hidden');win.setSize(1112,710);await wait(260);
   await run('window.qa_find=sel=>document.querySelector(sel);window.qa_key=k=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:k,cancelable:true,bubbles:true}));$("resourceFilter").value="demo-";tree();qa_find(".treeAsset").click();void 0');
   await until('qa_find(".av-photo")?.naturalWidth===1280 && qa_find(".av-message").hidden');
   assert.equal(await run('qa_find(".av-page").textContent'),'1 / 2');
   await run('qa_key("f");void 0');
   await until('document.fullscreenElement===qa_find(".av-frame")||qa_find(".assetViewer").classList.contains("av-expanded")');
   await until('!qa_find(".av-window").hidden&&qa_find(".av-window").querySelectorAll("button").length===3&&qa_find(".av-close").hidden');
   assert(await run('[...qa_find(".av-window").children].every(b=>b.offsetWidth>0&&b.offsetHeight>0)'));
   await shot('fullscreen');
   await run('qa_find(".av-window .pms-win-max").click();void 0');await until('!document.fullscreenElement&&!qa_find(".assetViewer").classList.contains("av-expanded")');
   await shot('picture');
   const metrics=await run('[qa_find(".av-photo").getBoundingClientRect().width,qa_find(".av-photo").getBoundingClientRect().height,qa_find(".av-viewport").clientWidth,qa_find(".av-viewport").clientHeight]');
   console.log('fit',metrics);assert(metrics[0]<=metrics[2]+1&&metrics[1]<=metrics[3]+1);
   await run('qa_key("1");qa_key("r");void 0');assert.equal(await run('qa_find(".av-percent").textContent'),'100%');
   assert(await run('qa_find(".av-photo").style.transform.includes("90deg")'));
   await run('qa_key("ArrowRight");void 0');await until('qa_find(".av-photo")?.naturalHeight===702');
   assert.equal(await run('qa_find(".av-title").textContent'),'demo-2.png');
   await run('qa_key("ArrowLeft");void 0');await until('qa_find(".av-photo")?.naturalWidth===1280');
   await run('qa_find(".av-use").click();void 0');assert(await run('project.scripts[file].includes("#bg demo-1")'));
   await run('$("resourceFilter").value="legacy.tiff";tree();qa_find(".treeAsset").click();void 0');
   await until('qa_find(".av-photo")?.naturalWidth===1280 && qa_find(".av-message").hidden');
   await run('qa_key("F11");void 0');await until('!qa_find(".av-window").hidden');
   await run('qa_find(".av-window .pms-win-close").click();void 0');await until('!document.fullscreenElement&&!qa_find(".assetViewer")');
   for(const [filename,kind]of [['test.wav','audio'],['sample.mp4','video'],['legacy.wmv','video'],['legacy.wma','audio']]){
    await run('$("resourceFilter").value="'+filename+'";tree();qa_find(".treeAsset").click();void 0');
    await until('!qa_find(".av-message").innerText.includes("无法") && qa_find(".av-message").hidden');
    const result=await run('(async()=>{const p=window.qa_media=qa_find(".av-media");await p.play();p.currentTime=1;return [p.tagName.toLowerCase(),p.controls,p.duration,p.paused]})()');
    console.log('test',filename,result);assert.equal(result[0],kind);assert(result[1]&&result[2]>2&&!result[3]);
    if(filename.startsWith('legacy'))assert(await run('qa_media.src.startsWith("pymo://preview/")'));
    await wait(280);console.log('media playback',await run('[qa_media.currentTime,qa_media.duration,qa_media.readyState,qa_media.seekable.length,qa_media.paused,qa_media.error?.message]'));await shot(kind);
    const positions=await run('(()=>{qa_media.pause();qa_media.currentTime=1;qa_find(".av-forward").click();const t=qa_media.currentTime;qa_find(".av-back").click();return [t,qa_media.currentTime]})()');
    assert(Math.abs(positions[0]-6)<.1&&Math.abs(positions[1]-1)<.1);
    await run('qa_find(".assetViewer").requestClose();void 0');assert(await run('qa_media.paused && !qa_media.hasAttribute("src")'));
   }
   await run('$("resourceFilter").value="";tree();qa_find(".treeDoc .iconBtn").click();void 0');assert(await run('qa_find(".av-text").textContent.includes("demo-1")'));await shot('script');
   await run('AssetPreview.close();library("system");qa_find(".av-grid button").click();void 0');await until('qa_find(".av-photo")?.naturalWidth>0');assert(await run('qa_find(".av-use").hidden'));
   await run('AssetPreview.close();void 0');assert.equal(await run('document.querySelectorAll("dialog[open]").length'),1);
   console.log('errors',errors);assert.deepEqual(errors,[]);clearTimeout(timeout);app.exit(0);
  }catch(e){console.error(e.stack,errors);console.log(await run('document.body.innerText.slice(-450)'));await shot('error');app.exit(1)}
 });
});
if(fs.existsSync(path.join(__dirname,'studio','preview-media.js')))require('./studio/main');
else {
 const {protocol,net,ipcMain}=require('electron');
 protocol.registerSchemesAsPrivileged([{scheme:'pymo',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}]);
 const proj=require('./studio/project').open(project.root);
 app.whenReady().then(async()=>{
  const w=new BrowserWindow({show:false,width:1112,height:710,frame:false,webPreferences:{preload:path.join(__dirname,'studio','preload.js'),backgroundThrottling:false}});
  protocol.handle('pymo',req=>net.fetch(require('node:url').pathToFileURL(proj.sources.get(req.url).path).href,{headers:req.headers}));
  ipcMain.handle('studio:request',(_e,key)=>({ok:true,data:key==='boot'?require('./studio/project').view(proj):false}));
  await w.loadFile(path.join(__dirname,'studio','index.html'));
 });
}
