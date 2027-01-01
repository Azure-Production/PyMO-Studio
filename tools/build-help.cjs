'use strict';
// node tools/build-help.cjs [--html-only]. PYMO_HHC = path to HTML Help Workshop hhc.exe.
const fs = require('node:fs'), path = require('node:path');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const iconv = require('iconv-lite');
const root = path.resolve(__dirname,'..');
const target = path.join(root,'studio','help');
const title = 'PyMO Studio 使用手册', chm = 'PyMO-Studio.chm';
const read = name => fs.readFileSync(path.join(root,'manual', name),'utf8').replace(/\r\n?/g,'\n');
const esc = str => str.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const rich = str => esc(str).replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
const pages=[], chapters=[];
// The source uses two levels of headings, single-line paragraphs, lists and fenced examples.
for (const name of ['guide.md','reference.md','yukimi.md']) {
  let chapter,page,block=null,list;
  function closeList(){ if(list) page.body+='</'+list+'>\n'; list=null; }
  for(const line of read(name).split('\n')){
    if(/^\x60{3}$/.test(line)){
      closeList();
      if(block){ page.body+='<pre>'+esc(block.join('\n'))+'</pre>\n'; block=null; }
      else block=[];
    } else if(block) block.push(line);
    else if(/^# /.test(line)){
      closeList();
      chapter={title:line.slice(2),pages:[],group:name==='guide.md'?0:name==='reference.md'?1:2};
      chapters.push(chapter);
    } else if(/^## /.test(line)){
      closeList();
      page={title:line.slice(3),chapter,id:'topic'+(pages.length+1),body:''};
      pages.push(page); chapter.pages.push(page);
    } else if(/^(?:\d+\.|-) /.test(line)){
      const tag=line.startsWith('-')?'ul':'ol';
      if(list!==tag){ closeList(); list=tag; page.body+=list==='ul'?'<ul>':'<ol start="'+parseInt(line,10)+'">'; }
      page.body+='<li>'+rich(line.slice(line.indexOf(' ')+1))+'</li>\n';
    } else { closeList(); if(line.trim()) page.body+='<p>'+rich(line)+'</p>\n'; }
  }
  closeList(); assert(!block, 'Unclosed example in '+name);
}
const keywords=new Map();
const find=prefix=>{ const page=pages.find(p=>p.title.startsWith(prefix)); assert(page,'Missing topic '+prefix); return page; };
for(const page of pages){
  assert(page.body.length);
  keywords.set(page.title,page);
  if(page.chapter.group===1) for(const cmd of page.title.match(/#[a-z_]+/g)||[]) keywords.set(cmd.slice(1),page);
  if(page.chapter.group===2) for(const cmd of page.body.match(/@[a-z_]+/g)||[]) if(!keywords.has(cmd)) keywords.set(cmd,page);
}
for(const [prefix,terms] of Object.entries({
  '打开和编译':'YukimiScript ykmc 模板 编译', 'CPyMO 平台':'CPyMO PSP Wii 3DS S60 相册缓存 精简', '工作室与':'Azure Production KonataLover',
  '桌面与文件':'右键新建 资源管理器 .pymo .cpymo', '从 PyMO 转为':'pymo2ykm 转为CPyMO', '实时预览':'实时预览 源码行', '场景与对白':'CPyMO语法 .ykm 角色声明',
  '文字拖选':'右键 菜单键 拖选 剪切 复制 粘贴 Shift+F10','内置示例':'Eden 汉化 成员 鸣谢 关于软件',
  '连接 AI Agent':'AI Agent Codex Claude WorkBuddy 腾讯 通用 MCP Skill 审阅 差异 回退 接入 交接',
  '创建并试玩':'新建工程 第一行文字 第一句话 保存 试玩 F5','安装和打开':'安装 便携版 打开工程',
  '用按钮':'旁白 对白 换行','认识编辑区':'快捷键 自动补全 F1 Shift+F1',
  '标签、两条':'选项 分支 汇合 FSEL','修改标签':'标签 改名 交叉引用','变量和跨章':'变量 章节 脚本',
  '导入图片':'背景 立绘 素材 音乐 视频','角色、选项':'定位 图层 坐标 按钮 遮罩',
  '使用 FFmpeg':'FFmpeg 压缩素材 减小体积 质量预设 压缩副本',
  '标题、封面':'游戏信息 标题 封面 图标 署名 分辨率','检查与定位':'F7 剧情地图 报错',
  '字体、字号':'字体编辑 文字 颜色 色号 调色盘 拾色器 TTF 默认 思源黑体 姓名 对白',
  '编辑预览':'预览 快进 存档 读档 全屏 回看','发布流程':'发布 导出 Windows EXE 安卓 ZIP PAK',
  '选择单脚本':'自动导入 转译 实验性功能','支持的来源':'ONScripter KRKR KAG Ren’Py XP3 NSA RPA',
  '转译方式':'混合转译 断点 静态转译','为什么工程只读':'只读 文件冲突','怎样找回':'历史版本 恢复 撤销',
  'Windows 帮助':'手册 帮助 空白页','怎么收集':'日志 故障','工程结构':'工程设置 gameconfig.txt 格式',
})) for(const word of terms.split(' ')) keywords.set(word,find(prefix));
const groups=['制作教程与常见问题','PyMO 语法参考','CPyMO 语法参考 · YukimiScript'];
const chapterList=render=>groups.map((name,i)=>'<h2>'+name+'</h2>'+chapters.filter(c=>c.group===i).map(render).join('')).join('');
const link=(href,label)=>'<a href="'+href+'">'+esc(label)+'</a>';
const file=p=>p.id+'.htm';
const head=(caption,charset,css)=>'<!DOCTYPE html>\n<html lang="zh-CN"><head><meta http-equiv="Content-Type" content="text/html; charset='+charset+'">'+
  '<meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(caption)+'</title>'+css+'</head><body>\n';
const quick=href=>'<div class="quick">'+[['创建并试玩','写出第一句'],['标签、两条','制作选择分支'],['为什么看不到','查找常见问题'],['一行一条','PyMO 语法'],['场景与对白','CPyMO 语法'],['从 PyMO 转为','工程转换']].map(([p,l])=>link(href(find(p)),l)).join('')+'</div>';
function web(logo){
  const hash=p=>'#'+p.id;
  const mac=process.platform==='darwin';
  const platform=mac?'macOS 14 及以上':'Windows 10 · 11';
  const platformNote=mac?'<p><strong>macOS 版说明：</strong>打开对应架构的 DMG，将 PyMO Studio 拖入「应用程序」。保存、打开等主快捷键使用 Command；本手册其余章节中的 Ctrl 主快捷键在 macOS 上请使用 Command。编辑、预览、F5 试玩和 YukimiScript 编译均可使用；Windows 游戏打包、CPyMO 平台转换与外部播放器、AI Agent 命令行和 Eden 示例暂未提供。压缩及部分媒体转换需要另行安装 FFmpeg，可使用 Homebrew 安装，或从终端启动时将 PYMO_FFMPEG 设为 ffmpeg 的绝对路径。</p>':'';
  const content=chapterList(c=>'<div class="chapter"><h3>'+esc(c.title)+'</h3>'+c.pages.map(p=>link(hash(p),p.title)).join('')+'</div>');
  const body=chapters.map(c=>'<article><h1>'+esc(c.title)+'</h1>'+c.pages.map(p=>
    '<section id="'+p.id+'"><h2>'+esc(p.title)+'</h2>'+p.body+'</section>').join('')+'</article>').join('');
  return head(title,'utf-8','<style>'+read('help.css')+'</style>')+
    '<nav><a class="brand" href="#home"><img width="167" alt="PyMO Studio" src="data:image/png;base64,'+logo.toString('base64')+'"></a>'+
    '<label for="search">搜索手册</label><input id="search" type="search" placeholder="试试：标签、#say、存档"><p id="status" role="status"></p>'+content+'</nav>'+
    '<main id="home"><div class="intro"><div class="crumb">PyMO Studio　/　'+platform+'</div><h1>使用手册</h1><p>从空白剧本写出第一段对白，加入选项，再把故事发布给玩家。也可以直接查阅指令写法与常见问题。</p>'+platformNote+quick(hash)+'</div>'+body+
    '<a class="top" href="#home">回到顶部 ↑</a></main><script>'+read('search.js')+'</script></body></html>';
}
function item(label,href){
  return '<LI> <OBJECT type="text/sitemap">\n<param name="Name" value="'+esc(label)+'">\n<param name="Local" value="'+href+'">\n</OBJECT>\n';
}
const sitemap=body=>'<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<HTML><HEAD><meta http-equiv="Content-Type" content="text/html; charset=gb2312"></HEAD><BODY>\n<UL>\n'+body+'</UL>\n</BODY></HTML>';
function native(dir,logo){
  const assets=new Map();
  function save(name,value){
    let bytes=value;
    if(typeof value==='string'){
      const s=value.replaceAll('©','&#169;').replace(/\r?\n/g,'\r\n');
      bytes=iconv.encode(s,'gbk');
      assert(iconv.decode(bytes,'gbk')===s, 'Cannot encode '+name+' as GBK');
    }
    fs.writeFileSync(path.join(dir,name),bytes);
    if(name!=='manual.hhp') assets.set(name,bytes);
  }
  save('logo.png',logo);
  save('help.css',read('help.css').split('/* Web */')[0]);
  const start=caption=>head(caption,'gb2312','<link rel="stylesheet" type="text/css" href="help.css">')+'<div class="sheet">';
  const end='</div></body></html>';
  save('home.htm',start(title)+'<img width="180" alt="PyMO Studio" src="logo.png"><h1>使用手册</h1><p>左侧「目录」按主题浏览；在「索引」中输入关键词或不带 # 的指令名。需要搜索正文时，请在工作台选择「帮助 → 网页版手册」。</p>'+quick(file)+
    chapterList(c=>'<h3>'+esc(c.title)+'</h3><ul>'+c.pages.map(p=>'<li>'+link(file(p),p.title)+'</li>').join('')+'</ul>')+end);
  for(const [i,p] of pages.entries()){
    save(file(p),start(p.title)+'<div class="crumb">'+link('home.htm',title)+'　/　'+esc(p.chapter.title)+'</div><h1>'+esc(p.title)+'</h1>'+p.body+
      '<div class="next">'+(i?link(file(pages[i-1]),'上一页：'+pages[i-1].title)+'<br>':'')+
      (i+1<pages.length?link(file(pages[i+1]),'下一页：'+pages[i+1].title):link('home.htm','返回目录'))+'</div>'+end);
  }
  save('manual.hhc',sitemap(item('手册首页','home.htm')+chapters.map(c=>item(c.title,file(c.pages[0]))+'<UL>\n'+c.pages.map(p=>item(p.title,file(p))).join('')+'</UL>\n').join('')));
  save('manual.hhk',sitemap([...keywords.entries()].sort(([a],[b])=>a.localeCompare(b,'zh-CN')).map(([k,p])=>item(k,file(p))).join('')));
  save('manual.hhp',['[OPTIONS]','Compatibility=1.1 or later','Compiled file='+chm,'Contents file=manual.hhc','Index file=manual.hhk','Default topic=home.htm','Display compile progress=No','Binary Index=No','Binary TOC=No','Full-text search=No','Language=0x804 Chinese (PRC)','Title='+title,'','[FILES]',...[...assets.keys()].filter(n=>!n.endsWith('.hhc')&&!n.endsWith('.hhk')),''].join('\n'));
  const compiler=[process.env.PYMO_HHC,path.join(__dirname,'hhw','hhc.exe'),path.join(process.env['ProgramFiles(x86)']||'', 'HTML Help Workshop','hhc.exe')].find(f=>f&&fs.existsSync(f));
  assert(compiler, 'Set PYMO_HHC to hhc.exe, or use --html-only to build only the offline web manual.');
  const run=(exe,args)=>spawnSync(exe,args,{cwd:dir,windowsHide:true,timeout:30000,maxBuffer:16*1024*1024});
  const result=run(path.resolve(compiler),['manual.hhp']);
  const logs=iconv.decode(result.stdout||Buffer.alloc(0),'gbk')+String(result.stderr||'');
  const output=path.join(dir,chm);
  if(result.error) throw result.error;
  // HHC reports HHC6003 on some hosts lacking the optional full-text indexer. Our
  // TOC and keyword index are static. Accept this only after checking each byte.
  const zip=[process.env.PYMO_7Z,path.join(process.env.ProgramFiles||'', '7-Zip','7z.exe')].find(f=>f&&fs.existsSync(f));
  if(!fs.existsSync(output)||(result.status!==1&&!(zip&&result.status===0&&/HHC6003/.test(logs)))||/HHC(?!6003)\d{4}/.test(logs)) throw Error(logs);
  if(zip){
    const unpack=run(zip,['x','-y','-ocheck',chm]);
    assert.equal(unpack.status,0,'CHM extraction failed: '+String(unpack.stderr));
    for(const [name,data] of assets) assert(fs.readFileSync(path.join(dir,'check',name)).equals(data),'Bad file: '+name);
    const system=iconv.decode(fs.readFileSync(path.join(dir,'check','#SYSTEM')),'gbk');
    for(const name of ['manual.hhc','manual.hhk','home.htm',title]) assert(system.includes(name),'Missing CHM metadata: '+name);
    console.log('Verified CHM contents, TOC, index, default page and title:',assets.size,'files.');
  }
  fs.copyFileSync(output,path.join(target,chm));
}
(async()=>{
  const logo=await require('sharp')(path.join(root,'studio','brand','lockup.png')).resize(360).flatten({background:'#ffffff'}).png({palette:true}).toBuffer();
  fs.mkdirSync(target,{recursive:true});
  const html=web(logo);
  if(!process.argv.includes('--html-only')){
    const dir=fs.mkdtempSync(path.join(__dirname,'help-build-'));
    try{native(dir,logo);}finally{fs.rmSync(dir,{recursive:true,force:true});}
  }
  fs.writeFileSync(path.join(target,'index.html'),html);
  console.log(title,chapters.length,'chapters,',pages.length,'topics,',keywords.size,'keywords.');
})().catch(err=>{console.error(err.message.slice(0,800));process.exitCode=1;});
