'use strict';
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict');
const {importGame}=require('./studio/auto-import'),engine=require('./studio/engine');
const base=p.resolve('混合转译示例');
const cases={
 'ONS/0.txt':[
 ';mode1280','*define','game','*start','selnum %1,"看画布","看标志"',
 'if %1=0 mov $0,"canvas"','if %1=1 mov $0,"splash"',
 'bg "bg/"+$0+".png",1','【向导】这是你刚才选择的画面。\\','end'],
 'KAG/first.ks':[
 '[macro name=hello][name text=%who][endmacro]',
 '[link target=*day]看画布[endlink][link target=*night]看标志[endlink][s]',
 '*day','[eval exp="f.flag=1"][jump target=*join]','*night','[eval exp="f.flag=0"]','*join',
 '[if exp="f.flag"]',"[eval exp=\"f.path='bg/canvas.png'\"]",'[else]',
 "[eval exp=\"f.path='bg/splash.png'\"]",'[endif]',
 '@image layer=base storage=&f.path','[hello who=向导]这是你刚才选择的画面。[p]','[end]'],
 'RenPy/game/script.rpy':[
 'define r = Character("向导")','label start:','    menu:','        "看画布":',
 '            $ place = "canvas"','        "看标志":','            $ place = "splash"',
 '    scene expression ("bg/" + place + ".png")','    jump expression ("end_" + place)',
 'label end_canvas:','    r "我们到了画布。"','    return','label end_splash:','    r "这是工作台的标志。"','    return'],
};
(async()=>{
 fs.mkdirSync(base,{recursive:true});
 fs.writeFileSync(p.join(base,'先读我.txt'),'转译和自动导入均为实验性功能，正在开发中，不保证稳定性。\r\n\r\n解压后，打开「转译 → 自动导入」，保留「混合转译」，选择 ONS、KAG 或 RenPy 中的一个子文件夹。按 F5 选第一项应看到画布，第二项应看到标志。可以改用「静态转译」另导入一次作比较。这些是转译练习脚本，不含原引擎。');
 for(const [file,lines] of Object.entries(cases)){
   const dest=p.join(base,file),dir=p.dirname(dest);
   fs.mkdirSync(p.join(dir,'bg'),{recursive:true});
   for(const img of ['canvas.png','splash.png'])fs.copyFileSync(p.resolve('studio/defaults',img),p.join(dir,'bg',img));
   fs.writeFileSync(dest,lines.join('\n'));
   for(const mode of ['static','hybrid']){
     const {project,summary}=await importGame({mode,paths:[p.join(base,file.split('/')[0])],directory:true,extras:false,parent:p.resolve('sample-check')});
     console.log(file,mode,summary.issueCount,summary.counts,summary.hybrid);
     if(mode==='static')continue;
     assert.deepEqual(summary.issues,[]);
     for(const [i,name] of ['canvas','splash'].entries()){
       const vm=engine.create(project.scripts,project.config);
       assert.deepEqual(vm.next().choices,['看画布','看标志']);
       const f=vm.next(i); assert.equal(f.bg,name); assert.ok(f.text); assert.ok(vm.next().ended);
     }
   }
 }
})().catch(e=>{console.error(e);process.exitCode=1});
