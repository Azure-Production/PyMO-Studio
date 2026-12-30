'use strict';
// node qa-history.cjs : exercise commands, renderer shortcuts and the real IPC
// boundary in a private profile without showing an editor or a system picker.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
if(!process.versions.electron){
  const base=fs.mkdtempSync(path.join(__dirname,'history-qa-'));
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=require('node:child_process').spawnSync(require('electron'),[__filename,base,...process.argv.slice(2)],{
    env,windowsHide:true,timeout:35000,encoding:'utf8'
  });
  const file=path.join(base,'result.txt');
  const result=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
  assert.equal(child.status,0,result+'\n'+[child.error,child.stdout,child.stderr,base].join('\n'));
  assert.match(result,/PASS/);
  console.log(result.trim());
  if(path.dirname(base)===__dirname&&/^history-qa-\w{6}$/.test(path.basename(base))) {
    fs.rmSync(base,{recursive:true,force:true,maxRetries:4,retryDelay:250});
  }
} else {
  const {app,BrowserWindow,dialog}=require('electron');
  const base=path.resolve(process.argv[2]);
  const log=msg=>fs.appendFileSync(path.join(base,'result.txt'),msg+'\n');
  app.setPath('userData',base);app.setPath('documents',base);
  app.disableHardwareAcceleration();app.commandLine.appendSwitch('mute-audio');
  BrowserWindow.prototype.show=BrowserWindow.prototype.maximize=function(){};
  const media=['rain.wav','wind.wav'].map(name=>{
    const file=path.join(base,name);fs.writeFileSync(file,name);return file;
  });
  dialog.showOpenDialog=async()=>({filePaths:media,canceled:false});
  dialog.showErrorBox=(title,message)=>{log(title+': '+message);app.exit(3)};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  app.on('browser-window-created',(_,win)=>{
    const wc=win.webContents;
    wc.setBackgroundThrottling(false);
    wc.on('console-message',(_e,o)=>{if(o.level==='error')log(o.message+' '+o.lineNumber)});
    wc.once('did-finish-load',async()=>{
      let expr;
      const evalUI=code=>wc.executeJavaScript(expr=code,true);
      async function until(query){
        const end=Date.now()+6000;
        do {if(await evalUI(query))return;await wait(35)}while(Date.now()<end);
        throw Error('timeout: '+query);
      }
      try {
        await until('$("boot").hidden');
        const root=await evalUI('project.root');
        assert(path.relative(base,root).startsWith('Examples'));
        await evalUI(String.raw`window.historyTest={
          open(){document.querySelector('[data-action=operationHistory]').click()},
          dialog(){return document.querySelector('dialog.operationHistory[open]')},
          button(label){return [...this.dialog().querySelectorAll('button')].find(b=>b.textContent.trim()===label)},
          filter(kind){const menu=this.dialog().querySelector('select');menu.value=kind;menu.dispatchEvent(new Event('change',{bubbles:true}))},
          rows(){return [...this.dialog().querySelectorAll('li.historyEntry')].map(li=>({kind:li.dataset.kind,applied:li.dataset.applied,text:li.textContent}))},
        };void 0`);
        await evalUI('historyTest.open()');
        await until('!!historyTest.dialog()');
        assert.equal(await evalUI('historyTest.button("撤销一步").disabled && historyTest.button("重做一步").disabled'),true);
        await evalUI('historyTest.button("关闭").click()');
        const chapterPath=name=>path.join(root,'script',name+'.txt');
        const readText=file=>fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
        const selectEntry=()=>evalUI('ObjectMenus.script(file).find(item=>item?.label==="设为入口脚本").run()');
        async function renameChapter(from,to){
          await evalUI('jump('+JSON.stringify(from)+',1);renameScript();document.querySelector("dialog[open] input").value='+JSON.stringify(to)+';document.querySelector("dialog[open] .fill").click()');
          await until('file==='+JSON.stringify(to));
        }
        const original=await evalUI('project.scripts.start');
        await evalUI('moveActor("0",33)');
        assert.match(await evalUI('project.scripts.start'),/#chara 0,guide,33,/);
        await evalUI('addScript("loop","#call epilogue",true)');
        await evalUI('editor.insert("#say 甲")');
        await evalUI('jump("start",1); void 0');
        await evalUI('act("undo")');
        assert.equal(await evalUI('file'), 'loop');
        assert.equal(await evalUI('project.scripts.loop'),'#call epilogue');
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.config.startscript'),'start');
        assert.equal(await evalUI('Object.hasOwn(project.scripts,"loop")'),false);
        assert.equal(await evalUI('tabs.includes("loop")'),false);
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.scripts.start'),original);
        await evalUI('act("redo")');await evalUI('act("redo")');
        await evalUI('save()');
        assert(fs.existsSync(path.join(root,'script','loop.txt')));
        await evalUI('act("undo")');await evalUI('save()');
        assert(!fs.existsSync(path.join(root,'script','loop.txt')));
        const probe='#call   EPILOGUE  , anchor\n#sel 1,HINT_NONE\n#change epilogue\n#album gallery';
        const afterProbe=probe.replace('EPILOGUE','after');
        const albumSource='#call epilogue\nnight,测试图';
        await evalUI('addScript("gallery",'+JSON.stringify(albumSource)+');addScript("reference_probe",'+JSON.stringify(probe)+');jump("epilogue",1)');
        await selectEntry();
        assert.equal(await evalUI('entry()'),'epilogue');
        await evalUI('act("undo")');
        assert.equal(await evalUI('entry()'),'start');
        await evalUI('act("redo")');
        assert.equal(await evalUI('entry()'),'epilogue');
        await evalUI('save()');
        await renameChapter('epilogue','after');
        assert.match(await evalUI('project.scripts.start'),/#change after/);
        assert.equal(await evalUI('project.scripts.reference_probe'),afterProbe);
        assert.equal(await evalUI('project.scripts.gallery'),albumSource);
        assert.equal(await evalUI('entry()'),'after');
        assert.equal(await evalUI('tabs.includes("after") && !tabs.includes("epilogue")'),true);
        await evalUI('save()');
        assert(fs.existsSync(chapterPath('after')) && !fs.existsSync(chapterPath('epilogue')));
        assert.match(readText(path.join(root,'gameconfig.txt')), /^startscript,after$/m);
        assert.equal(readText(chapterPath('reference_probe')),afterProbe);
        await evalUI('historyTest.open()');
        await until('!!historyTest.dialog()');
        await evalUI('historyTest.filter("structure")');
        const visibleHistory=await evalUI('historyTest.rows()');
        assert(visibleHistory.length>1 && visibleHistory.every(item=>item.kind==='structure'));
        assert(visibleHistory.some(item=>item.text.includes('重命名脚本') && item.text.includes('epilogue') && item.text.includes('after')));
        await evalUI('historyTest.button("撤销一步").click()');
        await until('file==="epilogue" && !historyTest.button("重做一步").disabled');
        const undoneHistory=await evalUI('historyTest.rows()');
        assert.notEqual(visibleHistory.find(item=>item.text.includes('重命名脚本')).applied,undoneHistory.find(item=>item.text.includes('重命名脚本')).applied);
        await evalUI('historyTest.button("关闭").click()');
        assert.match(await evalUI('project.scripts.start'),/#change epilogue/);
        assert.equal(await evalUI('project.scripts.reference_probe'),probe);
        assert.equal(await evalUI('entry()'),'epilogue');
        assert.equal(await evalUI('file==="epilogue" && !tabs.includes("after")'),true);
        await evalUI('save()');
        assert(fs.existsSync(chapterPath('epilogue')) && !fs.existsSync(chapterPath('after')));
        assert.match(readText(path.join(root,'gameconfig.txt')), /^startscript,epilogue$/m);
        assert.equal(readText(chapterPath('reference_probe')),probe);
        await evalUI('act("redo")');
        assert.equal(await evalUI('entry()'),'after');
        assert.equal(await evalUI('project.scripts.reference_probe'),afterProbe);

        await renameChapter('gallery','screens');
        assert.equal(await evalUI('project.scripts.reference_probe'),afterProbe.replace('gallery','screens'));
        assert.equal(await evalUI('project.scripts.screens'),albumSource);
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.scripts.reference_probe'),afterProbe);
        assert.equal(await evalUI('project.scripts.gallery'),albumSource);
        await evalUI('act("redo")');
        assert.equal(await evalUI('project.scripts.reference_probe'),afterProbe.replace('gallery','screens'));
        assert.equal(await evalUI('project.scripts.screens'),albumSource);

        await evalUI('jump("after",1);newScript("after");document.querySelector("dialog[open] .fill").click()');
        await until('file==="after_copy" && !document.querySelector("dialog[open]")');
        const copy=await evalUI('project.scripts.after_copy');
        assert.equal(copy,await evalUI('project.scripts.after'));
        await evalUI('act("undo")');
        assert.equal(await evalUI('Object.hasOwn(project.scripts,"after_copy")'),false);
        await evalUI('act("redo")');
        assert.equal(await evalUI('project.scripts.after_copy'),copy);
        await evalUI('save()');
        assert.equal(readText(chapterPath('after_copy')),copy);
        await evalUI(
          'document.querySelector(".fileTab.active").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));'+
          '[...document.querySelectorAll("#studioContext button")].find(button=>button.ariaLabel==="从工程移除脚本…").click();'+
          'document.querySelector("dialog[open] .fill").click()'
        );
        await until('!Object.hasOwn(project.scripts,"after_copy") && !tabs.includes("after_copy")');
        assert(fs.existsSync(chapterPath('after_copy')));
        await evalUI('save()');
        assert(!fs.existsSync(chapterPath('after_copy')));
        const beforeText=await evalUI('project.scripts.start');
        await evalUI('jump("start",1);editor.insert("#say 结构操作后的编辑")');
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.scripts.start'),beforeText);
        assert.equal(await evalUI('Object.hasOwn(project.scripts,"after_copy")'),false);
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.scripts.after_copy'),copy);
        assert.equal(await evalUI('file==="after_copy" && tabs.includes("after_copy")'),true);
        await evalUI('save()');
        assert.equal(readText(chapterPath('after_copy')),copy);
        await evalUI('act("redo")');
        assert.equal(await evalUI('file!=="after_copy" && !tabs.includes("after_copy") && !Object.hasOwn(project.scripts,"after_copy")'),true);
        await evalUI('save()');
        assert(!fs.existsSync(chapterPath('after_copy')));
        await evalUI('act("undo")');
        await evalUI('jump("start",1);editor.insert("#say 新修改使旧的重做记录失效")');
        assert.equal(await evalUI('studioHistory.canStep(true)'),false);
        await evalUI('act("redo")');
        assert.equal(await evalUI('project.scripts.after_copy'),copy);
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.scripts.start'),beforeText);

        await evalUI('settings();document.querySelector("dialog[open] input[type=number]").value="960";document.querySelector("dialog[open] .fill").click()');
        assert.equal(await evalUI('project.config.imagesize'),'960,720');
        await evalUI('act("undo")');
        assert.equal(await evalUI('project.config.imagesize'),'1280,720');
        await evalUI('doImport("se")');
        assert.equal(await evalUI('filtered("se").length'),2);
        await evalUI('editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))');
        await until('!busy && filtered("se").length===0');
        assert.deepEqual(fs.readdirSync(path.join(root,'se')),[]);
        for(const file of media)assert.equal(fs.readFileSync(file,'utf8'),path.basename(file));
        const conflict=path.join(root,'se','wind.wav');
        fs.writeFileSync(conflict,'external file');
        await assert.rejects(evalUI('act("redo")'),/目标重名/);
        assert.equal(fs.readFileSync(conflict,'utf8'),'external file');
        assert.equal(await evalUI('studioHistory.canStep(true)'),true);
        fs.unlinkSync(conflict);
        await evalUI('act("redo")');
        assert.equal(await evalUI('filtered("se").length'),2);
        await evalUI('editor.setReadOnly(true); editor.view.dispatch({changes:{from:0,insert:"xx"}})');
        assert.equal(await evalUI('editor.view.state.doc.toString()===project.scripts[file] && !project.scripts[file].startsWith("xx")'),true);
        await evalUI('save();');
        await until('!saving');
        await evalUI('act("reload")');
        assert.deepEqual(await evalUI('studioHistory.entries()'),[]);
        log('PASS: global history — history panel and filter, text interleaved with create/duplicate/rename/remove, entry and call/change/album references, redo invalidation, saves and disk state, config, asset batch, read-only editor.');
        app.exit(0);
      } catch(error) {log(expr+'\n'+error.stack);app.exit(1)}
    });
  });
  require(process.argv.includes('--packaged') ? '../outputs/PyMO Studio/resources/app.asar/main.js' : './studio/main');
}
