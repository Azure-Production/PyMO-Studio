'use strict';
const $=id=>document.getElementById(id),invoke=window.studio.invoke;
const macStudio = studio.platform === 'darwin';
const shortcutText = (text) => !macStudio ? text : text.replace(/Ctrl\+Y/g, '⌘⇧Z').replace(/Ctrl\s*\+\s*(?!\s|Space|空格)/g, '⌘');
const shortcutMod = (event) => macStudio ? event.metaKey : event.ctrlKey;
function el(tag,cls='',txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n}
function put(parent,...items){parent.replaceChildren(...items.filter(Boolean));return parent}
const div=(cls,txt)=>el('div',cls,txt), span=(cls,txt)=>el('span',cls,txt);
function ico(key,cls=''){const n=lucide.createElement(lucide.icons[key]||lucide.icons.CircleHelp);n.setAttribute('class','lucide '+cls);n.setAttribute('aria-hidden','true');return n}
function toast(msg,error=false){const n=div('toast'+(error?' error':''),msg);$('toasts').append(n);setTimeout(()=>n.remove(),error?6000:3000)}
function problem(e){const msg=e?.message||String(e);const dialog=[...document.querySelectorAll('dialog.dialog[open]')].at(-1);if(dialog&&dialog.err){dialog.err.textContent=msg;dialog.err.hidden=false}else toast(msg,true);console.error(msg)}
const safe=func=>async(...args)=>{try{return await func(...args)}catch(e){problem(e)}};
function btn(name,icon,cb,cls='',hint){const n=el('button',cls);n.type='button';if(icon)n.append(ico(icon));if(name)n.append(document.createTextNode(name));if(hint||name){n.title=hint||name;n.setAttribute('aria-label',n.title)}if(cb)n.addEventListener('click',safe(cb));return n}
const ib=(icon,label,cb)=>btn('',icon,cb,'iconBtn',label);
function panel(title,icon='Settings2',width=500){const d=el('dialog','dialog');d.style.width='min('+width+'px,92vw)';const h=el('header');const body=div('body'),foot=el('footer'),err=div('formError');d.err=err;err.hidden=true;
 const close=()=>d.close();h.append(ico(icon),document.createTextNode(title),div('spacer'),ib('X','关闭',close));d.append(h,body,err,foot);document.body.append(d);
 d.addEventListener('close',()=>d.remove(),{once:true});const add=(text,cb,primary=false,symbol)=>{const b=btn(text,symbol,cb,primary?'fill':'borderBtn');foot.append(b);return b};
 function show(){foot.hidden=!foot.children.length;d.showModal();d.querySelector('.body input:not([type=checkbox]),.body textarea')?.focus();return d}
 return {d,h,body,foot,err,add,close,show,cancel:()=>add('取消',close)};
}
function ask(title,msg,actions){return new Promise(resolve=>{const box=panel(title,'CircleHelp',465);box.body.append(el('p','',msg));box.d.addEventListener('close',()=>resolve(box.d.returnValue||'cancel'));for(const [key,text] of actions)box.add(text,()=>box.d.close(key),key===actions.at(-1)[0]);box.show()})}
function info(title,txt,icon='Info'){const m=panel(title,icon,580);m.body.append(el('p','',txt));m.add('知道了',m.close,true);m.show()}
function field(parent,label,value='',kind='text',wide=false,opts){const l=el('label','field'+(wide?' wide':''));const n=el(kind==='select'||kind==='textarea'?kind:'input');if(n.tagName==='INPUT')n.type=kind;n.setAttribute('aria-label',label);n.spellcheck=false;
 if(kind==='select'){for(const item of opts||[]){const [v,t]=Array.isArray(item)?item:[item,item];n.add(new Option(t,v))}if(value&&!Array.from(n.options).some(o=>o.value===String(value)))n.add(new Option(value,value))}
 n.value=value??'';l.append(span('',label),n);parent.append(l);return n}
function option(name,desc,icon,cb){const n=btn('',icon,cb,'optionBtn',name);n.append(put(div(''),el('b','',name),el('small','',desc)));return n}
function query(parent,placeholder){const node=el('input','findBox');node.type='search';node.placeholder=placeholder;node.setAttribute('aria-label',placeholder);parent.append(node);return node}
const cleanField=x=>x.trim().replaceAll(',','，').replace(/\r?\n/g,'\\r');
const assetGroups={bg:['背景','Image','#3579ba'],chara:['立绘','ContactRound','#8360bd'],bgm:['背景音乐','Music2','#ab558e'],se:['音效','AudioLines','#c5792d'],voice:['语音','Mic','#347e80'],video:['视频','Film','#4c6cc8'],system:['系统界面','PanelsTopLeft','#546b91']};
const assetCmd={bg:'bg',chara:'chara',bgm:'bgm',se:'se',voice:'vo',video:'movie'};
const IconMap={say:'MessageSquareText',bg:'Image',chara:'UserRound',chara_y:'UserRound',chara_cls:'UserRoundMinus',chara_pos:'MoveHorizontal',bgm:'Music2',se:'AudioLines',vo:'Mic',sel:'ListTree',if:'GitBranch',label:'Flag',goto:'CornerUpRight',change:'FileSymlink',title:'Heading1',set:'Variable',wait:'Clock',movie:'Film'};
function parseLine(line){const m=/^\s*#([\w]+)(?:\s+([\s\S]*))?$/.exec(line);return {key:m?.[1]||'',args:m?.[2]?.split(',').map(x=>x.trim())||[],raw:m?.[2]||''}}
const human=n=>n>1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB';
function mediaEl(a,large=false){const n=el(['bg','chara','system'].includes(a.folder)?'img':a.folder==='video'?'video':'audio',large?'assetBig':'');n.src=a.url;if(n.tagName==='IMG'){n.loading='lazy';n.alt=a.name;n.draggable=false}else{n.controls=true;n.preload='metadata';n.style.width='100%'}return n}
function swatch(n,color){n.style.setProperty('--accent',color);return n}
const defActions={
 references:['交叉引用','ListTree','Ctrl+Shift+F'],
 new:['新建工程','FolderPlus','Ctrl+N'],open:['打开工程','FolderOpen','Ctrl+O'],recent:['最近工程','History'],save:['保存全部','Save','Ctrl+S'],copy:['另存副本','CopyPlus','Ctrl+Shift+S'],config:['工程设置','Settings2'],folder:['工程目录','FolderOpenDot'],history:['历史版本','History'],reload:['重新载入','RefreshCw'],
 script:['新建脚本','FilePlus2'],undo:['撤销','Undo2','Ctrl+Z'],redo:['重做','Redo2','Ctrl+Y'],find:['查找替换','Search','Ctrl+F'],go:['跳到行','ListOrdered','Alt+G'],up:['上移一行','ArrowUp'],down:['下移一行','ArrowDown'],duplicate:['复制行','Copy'],remove:['删除行','Trash2'],
 say:['对白','MessageSquareText'],narrate:['旁白','Text'],bg:['背景','Image'],chara:['立绘','UserRound'],sel:['选项分支','ListTree'],label:['标签','Flag'],goto:['跳转','CornerUpRight'],set:['变量','Variable'],condition:['条件','GitBranch'],change:['切换脚本','FileSymlink'],wait:['等待','Clock3'],fx:['画面效果','Sparkles'],bgm:['音乐','Music2'],se:['音效','AudioLines'],voice:['语音','Mic'],video:['视频','Film'],map:['剧情地图','Workflow'],
 library:['素材库','Images'],import:['导入素材','Import'],scan:['刷新素材','RefreshCw'],commands:['指令参考','BookOpen','F1'],hint:['指令补全','ListPlus','Ctrl+Space'],check:['检查工程','ListChecks','F7'],run:['从头试玩','Play','F5'],here:['从此行试玩','StepForward','Shift+F5'],
 ons:['ONScripter','FileCode2'],kag:['KRKR / KAG','FileType2'],renpy:['Ren’Py','FileText'],csv:['导出对白','Sheet'],publish:['发布游戏','PackageOpen'],win:['Windows 游戏','MonitorPlay'],zip:['工程 ZIP','FileArchive'],pak:['PyMO PAK','Package'],
 source:['脚本模式','Code2'],story:['分镜模式','Clapperboard'],wrap:['自动换行','WrapText'],layout:['重置布局','PanelsTopLeft'],collapse:['收起功能区','ChevronUp','Ctrl+F1'],issues:['问题列表','ListChecks'],zoomIn:['放大字号','ZoomIn'],zoomOut:['缩小字号','ZoomOut'],manual:['使用手册','BookOpenText','Shift+F1'],htmlHelp:['网页版手册','FileSearch'],help:['快速入门','GraduationCap'],about:['关于软件','Info'],repo:['上游源码','Github'],website:['PyMO 官网','Globe'],license:['开源许可','ScrollText']};
const ribbons={
 '文件':[['工程','new','open','recent'],['保存','save','copy','history'],['管理','folder','config','reload'],['输出','csv','publish']],
 '开始':[['工程','new','open','save'],['编辑',['undo','redo'],['find','go']],['插入剧情','say','narrate','bg','chara','sel'],['素材','import','library'],['调试','map','check','here'],['工具','config','commands']],
 '插入':[],
 '剧本':[['文件','script','history','csv'],['行操作','up','down','duplicate','remove'],['检索',['find','go'],'references','hint'],['剧情结构','map','check'],['运行','run','here']],
 '素材':[['管理','library','import','references','scan','folder'],['图像','bg','chara'],['多媒体','bgm','se','voice','video'],['设置','config']],
 '转译':[['明文脚本转 PyMO','ons','kag','renpy'],['资源处理','import','library','scan'],['校对','find','map','check','here'],['导出','csv','copy']],
 '发布':[['准备','config','check','run'],['游戏发布','win','pak'],['工程分发','zip','copy'],['目录','folder']],
 '视图':[['工作区','source','story','wrap','issues'],['显示','zoomIn','zoomOut','layout','collapse'],['导航','map','commands']],
 '帮助':[['教程与常见问题','tour','manual','htmlHelp','help','commands'],['PyMO','website','repo'],['软件','about','license']]};
defActions.studioSite=['PyMO Studio 官网','Globe'];
defActions.studioRepo=['项目 GitHub','Github'];
ribbons['帮助'].splice(1,0,['PyMO Studio','studioSite','studioRepo']);
defActions.tour=['新手向导','MousePointerClick'];
defActions.fonts=['字体编辑','Type'];
ribbons['开始'][0].push('fonts');
ribbons['发布'][0].splice(2,0,'fonts');
defActions.agent=['AI Agent','Bot'];
defActions.cpymo=['平台转换','ArrowRightLeft'];
defActions.yukimi=['编译 YukimiScript','FileCode2'];
defActions.cpymoPlay=['CPyMO 试玩','MonitorPlay'];
defActions.toCpymo=['转为 CPyMO 工程','ArrowRightLeft'];
defActions.cpymoRepo=['CPyMO 上游源码','Github'];
ribbons['发布'].splice(1,0,['工程转换','toCpymo']);
ribbons['转译'].splice(1,0,['工程转换','toCpymo']);
ribbons['帮助'].splice(1,0,['协作','agent']);
defActions.gameInfo=['游戏信息','BookImage','Ctrl+I'];
ribbons['文件'][2].splice(1,0,'gameInfo');
ribbons['发布'][0].splice(1,0,'gameInfo');
ribbons['开始'][0].push('gameInfo');
defActions.autoImport=['自动导入','FolderInput'];
ribbons['转译'].unshift(['整部游戏','autoImport']);
ribbons['文件'][0].push('autoImport');
defActions.compress=['压缩素材','FileArchive'];
ribbons['素材'][0].splice(3,0,'compress');
const yukimiRibbons={
 '开始':[['工程','new','open','save'],['编辑',['undo','redo'],['find','go'],'operationHistory'],['调试','check','run','yukimi'],['工具','config','gameInfo']],
 '插入':[['剧本','script','commands','hint'],['图像','bg','chara'],['声音与视频','bgm','se','voice','video'],['素材','fonts','library','import']],
 '转译':[['整部游戏','autoImport'],['YukimiScript','yukimi'],['CPyMO Tool','cpymo'],['导出','copy']],
 '帮助':[['教程','manual','htmlHelp','help','commands'],['协作','agent'],['CPyMO','cpymoRepo'],['PyMO Studio','studioSite','studioRepo'],['软件','about','license']],
 '发布':[['准备','gameInfo','config','check','run'],['CPyMO','yukimi','cpymo','cpymoPlay'],['游戏发布','win','pak'],['工程分发','zip','copy'],['目录','folder']],
};
const sourceActionLabels={run:'编译并试玩', check:'编译检查', script:'新建 .ykm 脚本', commands:'CPyMO 语法', yukimi:'编译 YukimiScript'};
const actionLabel=id=>(isYukimi()?sourceActionLabels[id]:null)||defActions[id][0];
const shades={open:'#bc7a1c',new:'#285bcd',save:'#3351bc',bg:'#117e91',chara:'#8854bf',sel:'#b07124',say:'#305bc9',narrate:'#546b8e',import:'#147e7c',library:'#4864bf',map:'#704eb3',run:'#128052',here:'#127f57',check:'#148861',config:'#526888',commands:'#2f64bc',se:'#b55a1b',bgm:'#a05193',voice:'#207c82',video:'#7756b8',remove:'#b24a4a',win:'#3470cd',pak:'#ab6b19'};
function actionButton(id,style='command',small=false){const [,icon,key]=defActions[id],name=actionLabel(id);const b=btn(small?'':name,icon,()=>act(id),style,name+(key?'  '+shortcutText(key):''));b.dataset.action=id;
 if(['autoImport','ons','kag','renpy'].includes(id)){
   b.classList.add('experimental');b.title=name+' · 实验性功能，正在开发中，不保证稳定性';
   b.setAttribute('aria-label',b.title);
 }
 return swatch(b,shades[id]||'#365eb9')}
const insertGroups = [
  ['文字', ['say', 'narrate'], ['fonts', 'script']],
  ['画面', ['bg', 'chara'], ['fx']],
  ['声音与视频', [], ['bgm', 'voice', 'se', 'video']],
  ['剧情流程', ['sel'], ['label', 'condition', 'goto', 'set', 'change', 'wait']],
  ['帮助', [], ['commands']],
];
const insertLabels = { say: '插入角色对白', narrate: '插入旁白', fonts: '设置整个工程的游戏字体、字号和颜色', bgm: '插入背景音乐' };
function insertRibbon(pane) {
  for (const [name, large, compact] of insertGroups) {
    const group = div('group insert-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    const command = (id, style) => {
      const button = actionButton(id, style);
      if (insertLabels[id]) button.title = insertLabels[id];
      return button;
    };
    const row = div('insert-row');
    row.append(...large.map(id => command(id, 'command insert-large')));
    if (compact.length) {
      const grid = put(div('insert-grid'), ...compact.map(id => command(id, 'insert-small')));
      grid.dataset.columns = compact.length > 2 ? '2' : '1';
      row.append(grid);
    }
    pane.append(put(group, row, span('insert-caption', name)));
  }
}
function ribbon(tab){if($('shell').classList.contains('compact'))$('shell').classList.remove('compact');for(const b of $('categories').children)b.classList.toggle('active',b.textContent===tab);const pane=$('ribbon');pane.replaceChildren();const insert=tab==='插入'&&!isYukimi();pane.classList.toggle('insert-ribbon',insert);pane.scrollLeft=0;if(insert)return insertRibbon(pane);for(const [name,...groups] of (isYukimi()&&yukimiRibbons[tab])||ribbons[tab]){
 const row=div('');for(const item of groups){if(Array.isArray(item)){const active=item.filter(hasAction);if(active.length)row.append(put(div('cluster'),...active.map(x=>actionButton(x,''))))}else if(hasAction(item))row.append(actionButton(item))}if(row.children.length)pane.append(put(div('group'),row,span('',name)))}pane.scrollLeft=0}
function updateFormatChrome(){
 const source=isYukimi();
 $('shell').dataset.projectType=source?'cpymo':'pymo';
 $('projectFormat').textContent=source?'CPyMO 工程 · YukimiScript (.ykm)':'PyMO 工程 · .txt';
 $('projectFormat').title=source?'YukimiScript 源工程 · src/*.ykm':'原版剧本工程 · script/*.txt';
 $('previewTitle').textContent=source?'实时预览':'场景预览';
 $('sourcePreview').hidden=!source;
 $('modes').lastElementChild.hidden=source;
 const play=$('primary').firstElementChild;
 put(play,ico('Play'),source?'编译并试玩':'试玩');
 play.title=source?'编译并试玩  F5':'从头试玩  F5';
 play.setAttribute('aria-label',play.title);
 const compact=$('shell').classList.contains('compact');
 ribbon($('categories').querySelector('.active')?.textContent||'开始');
 $('shell').classList.toggle('compact',compact);
}
function setupChrome(){lucide.createIcons();for(const name in ribbons){const b=btn(name,null,()=>ribbon(name));b.ondblclick=()=>act('collapse');$('categories').append(b)}ribbon('开始');
 put($('quick'),...['save','undo','redo'].map(id=>actionButton(id,'iconBtn',true)));
 const max=ib('Square','最大化',()=>invoke('max'));function maxed(flag){put(max,ico(flag?'Copy':'Square'));max.title=flag?'还原':'最大化'}studio.onMax(maxed);invoke('maxed').then(maxed);
 put($('winKeys'),ib('Minus','最小化',()=>invoke('min')),max,ib('X','关闭窗口',()=>closeStudio()));
 put($('primary'),btn('试玩','Play',()=>act('run'),'borderBtn','从头试玩  F5'),btn('发布','PackageOpen',()=>act('publish'),'fill','发布游戏'),ib('ChevronsUpDown',shortcutText('切换功能区  Ctrl+F1'),()=>act('collapse')));
 put($('sideKeys'),...['script','scan','folder'].map(id=>actionButton(id,'iconBtn',true)));put($('sideFoot'),btn('导入素材','Import',()=>act('import'),'borderBtn'),btn('素材库','Images',()=>act('library'),'borderBtn'));
 put($('addTab'),ib('Plus','新建脚本',()=>act('script')));put($('modes'),btn('脚本','Code2',()=>setMode(false)),btn('分镜','Clapperboard',()=>setMode(true)));
 SceneLayout.init();
 put($('inspectTabs'),...['指令属性','场景图层','变量'].map((t,i)=>btn(t,null,()=>{inspect=i;renderInspector()})));
 put($('zoom'),ib('Minus','缩小脚本字号',()=>act('zoomOut')),span('','100%'),ib('Plus','放大脚本字号',()=>act('zoomIn')));
 $('resourceFilter').oninput=()=>tree();for(const [key,axis] of [['lg','left'],['rg','right']]){const grip=$(key);grip.onpointerdown=e=>{if(e.button!==0)return;grip.setPointerCapture(e.pointerId);grip.classList.add('drag')};grip.onpointermove=e=>{if(!grip.hasPointerCapture(e.pointerId))return;const left=axis==='left';const pixels=left?e.clientX:innerWidth-e.clientX;const max=innerWidth-330-$(left?'right':'side').offsetWidth;const width=Math.min(max,Math.max(left?160:295,pixels));document.documentElement.style.setProperty('--'+axis,width+'px')};grip.onlostpointercapture=()=>grip.classList.remove('drag');grip.ondblclick=()=>act('layout')}
}
