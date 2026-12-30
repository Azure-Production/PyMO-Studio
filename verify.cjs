const {app,BrowserWindow,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=fs.mkdtempSync(path.join(__dirname,'verify-'));app.setPath('userData',base);console.log('QA',base);const fail=[];
app.setPath('documents',base);app.disableHardwareAcceleration();app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show=BrowserWindow.prototype.maximize=function(){};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const fallback=setTimeout(()=>{console.error('Timeout');app.exit(2)},29000);
const picks=[];dialog.showOpenDialog=async()=>({canceled:false,filePaths:[picks.shift()||base]});dialog.showSaveDialog=async()=>({canceled:false,filePath:path.join(base,'test.csv')});
app.on('browser-window-created',(_ev,win)=>{const wc=win.webContents;wc.setBackgroundThrottling(false);wc.on('console-message',(_event,info)=>{if(info.level==='error')fail.push(info.message)});wc.once('did-finish-load',async()=>{
 try{
 const run=s=>wc.executeJavaScript(s);await wait(850);if(win.isMaximized()){win.unmaximize();await wait(220)}win.setSize(1440,910);await wait(350);
 const shot=async name=>fs.writeFileSync(path.join(base,name+'.png'),(await wc.capturePage()).toPNG());
 await shot('workspace');console.log('boot:',await run('document.title+" | "+document.querySelector("#boot").innerText+" | "+document.querySelector("#health").innerText'),fail);
 assert.equal(await run('document.getElementById("boot").hidden'),true);assert.equal(await run('document.querySelector(".pms-bg").naturalWidth'),1280);assert.equal(await run('document.querySelector(".pms-actor").naturalHeight'),702);
 console.log(await run('Object.keys(ribbons).map(x=>{ribbon(x); return [x,$("ribbon").scrollWidth,$("ribbon").clientWidth]})'));
 await run('ribbon("开始");jump("start",4);document.querySelector("#inspector textarea").value="台词检查,换行";document.querySelector("#inspector .fill").click();void 0');await wait(200);
 assert.match(await run('project.scripts.start'),/台词检查，换行/);assert.equal(await run('dirty()'),true);await run('save()');await run('act("reload")');await wait(120);assert.match(await run('project.scripts.start'),/台词检查，换行/);
 const hist=await run('invoke("history",{name:"start"})');assert.equal(hist.length,1);console.log('save and reload with version OK');
 await run('moveActor("0",34);setMode(true);void 0');await wait(120);assert.match(await run('project.scripts.start'),/guide,34,/);await run('setMode(false);void 0');
 await run('for(let n=1;n<=editor.view.state.doc.lines;n++){jump("start",n,false);for (inspect=0;inspect<3;inspect++)renderInspector();inspect=0}jump("start",4,false);void 0');
 await run('for(const id of ["new","script","config","library","sel","bg","commands","publish","map","help","recent","history","license"]){void id}');
 for(const id of ['new','script','config','library','sel','bg','commands','publish','map','help','recent','history','license']){await run('act("'+id+'").then(()=>true)');await wait(35);assert.equal(await run('!!document.querySelector("dialog[open]")'),true,id);await run('document.querySelector("dialog[open]").close()')}
 await run('act("csv")');assert(fs.statSync(path.join(base,'test.csv')).size>100);
 for(const kind of ['ons','kag']){await run('act("'+kind+'").then(()=>true)');await wait(65);const push=s=>run('Array.from(document.querySelectorAll("dialog[open] button")).find(b=>b.textContent.includes("'+s+'")).click()');await push('载入示例');await wait(80);await push('转译为');await wait(190);if(kind==='kag')await shot('translate');await push('导入工程');await wait(100);assert.equal(await run('!!document.querySelector("dialog[open]")'),false);console.log(kind,await run('file'))}
 assert.equal(await run('Object.keys(project.scripts).length'),4);await run('save()');await run('jump("start",4);play(false);void 0');
 const played='$("player").querySelector(".pms-line")?.textContent.includes("台词检查")';
 // A hidden window can stop compositing after capture. Request frames while the stage animates.
 for(let i=0;i<65&&!await run(played);i++){
   await wc.capturePage({x:0,y:0,width:1,height:1},{stayHidden:true,stayAwake:true});
   await wait(60);
 }
 assert(await run(played),await run('JSON.stringify({visibility:document.visibilityState, animations:document.getAnimations().map(a=>[a.playState,a.currentTime]),player:$("player").innerText})'));await run('stopPlaying();void 0');
 await run('act("pak")');await wait(100);assert(fs.readdirSync(base).some(x=>x.endsWith('PAK')));console.log('exports, play, palettes, inspector, converter OK');
 await run('document.querySelector("dialog[open]").close()');await run('invoke("new",{name:"第二工程",kind:"sample",size:"960,540"}).then(p=>setProject(p))');await wait(180);assert.equal(await run('document.querySelector(".pms-bg").naturalWidth'),960);console.log('new project resize OK');
 win.setSize(1024,680);await wait(260);await shot('compact');console.log('errors',fail);assert.deepEqual(fail,[]);app.exit(0);
 }catch(e){console.error(e.stack,fail);try{console.log(await wc.executeJavaScript('document.body.innerText.slice(-550)'))}catch{}app.exit(1)}
})});require('./studio/main.js');
