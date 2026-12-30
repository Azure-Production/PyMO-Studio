(function(global){
'use strict';
const el=(tag,cls,parent,text)=>{const n=document.createElement(tag);n.className='pymap-'+cls;if(text!=null)n.textContent=text;if(parent)parent.append(n);return n;};
const div=(cls,p,t)=>el('div',cls,p,t);
const svg=(tag,parent,attrs)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);parent.append(n);return n;};
function graph(project){
 const scripts=project.scripts||{},files=new Map(),names=new Map(),edges=[],nodes=[],problems=[];
 const entry=String(project.config?.startscript||'start').toLowerCase();
 const add=(f,line,type,title,summary='')=>{const n={f,line,type,title,summary,index:f.nodes.length,targets:[],sources:[]};f.nodes.push(n);nodes.push(n);return n;};
 const issue=(n,msg)=>{n.warning=n.warning?n.warning+'；'+msg:msg;problems.push(n);};
 for(const file of Object.keys(scripts).sort((a,b)=>Number(b.toLowerCase()===entry)-Number(a.toLowerCase()===entry)||a.localeCompare(b,'zh-CN'))){
  const f={file,labels:new Map(),nodes:[],entry:file.toLowerCase()===entry};files.set(file,f);names.set(file.toLowerCase(),f);
  const lines=String(scripts[file]).replace(/^\uFEFF/,'').split(/\r\n?|\n/);f.first=add(f,1,'file',file+'.txt',f.entry?'入口脚本':'脚本起点');
  let block=f.first,menu=null;
  for(let i=0;i<lines.length;i++){
   const raw=lines[i].trim(),m=/^#(\S+)(?:\s+(.+))?$/.exec(raw);if(!m||m[1].startsWith('#'))continue;
   const cmd=m[1],s=m[2]||'',a=s.split(',').map(x=>x.trim()),num=Number(a[0]),ln=i+1;
   if(cmd==='label'){
    block=add(f,ln,'label',s,'剧情标签');if(!s||f.labels.has(s))issue(block,'标签为空或重复');else f.labels.set(s,block);
   }else if(['sel','select_text','select_var','select_img','select_imgs'].includes(cmd)){
    block=add(f,ln,'choice','选择分支');block.choices=[];
    if(!Number.isInteger(num)||num<1||num>4096){issue(block,'选项数量无效');continue;}
    for(let j=0;j<num;j++){
     const t=cmd==='sel'?lines[i+j+1]?.trim():cmd==='select_text'?a[j+1]:cmd==='select_var'?a[j*2+1]:cmd==='select_img'?a[1]+' · '+(j+1):a[j*4+1];
     if(!t||t.startsWith('#')){issue(block,'选项文字缺失');break;}block.choices.push(t);
    }
    if(cmd==='sel')i+=block.choices.length;
    menu=block;block.summary=block.choices.map((t,j)=>(j+1)+' · '+t).join('\n');if(cmd==='select_var'||cmd==='select_imgs'||cmd==='select_img')block.summary+='\n按运行时条件显示';
   }else if(cmd==='if'){
    const tail=a.slice(1).join(','),action=/^(\w+)(?:\s+(.*))?$/.exec(tail);
    block=add(f,ln,'if',a[0],tail?'成立 → '+tail:'无效条件跳转');
    block.action=action?.[1];block.to=action?.[2];
    const chosen=/^FSEL\s*={1,2}\s*(\d+)$/.exec(a[0]);
    if(chosen&&menu?.choices[+chosen[1]])block.preview='选项 '+(+chosen[1]+1)+' · '+menu.choices[+chosen[1]];
    if(!action||['if','label','sel'].includes(block.action)||(global.Pymo?.commands&&!Object.hasOwn(global.Pymo.commands,block.action)))issue(block,'未识别条件目标');
   }else if(['goto','call','change','ret'].includes(cmd)){
    block=add(f,ln,cmd,cmd==='ret'?'返回调用处':s,{goto:'跳转标签',call:'调用脚本',change:'切换脚本',ret:'返回地址由运行时确定'}[cmd]);block.to=s;
   }else if(cmd==='say'||cmd==='title'){
    const body=cmd==='say'?a.join('：'):s;
    if(['goto','if','call','ret','change','choice'].includes(block.type))block=add(f,ln,'scene',body,'');
    else if(!block.preview)block.preview=body;
   }else if(global.Pymo?.commands&&!Object.hasOwn(global.Pymo.commands,cmd)){
    block=add(f,ln,'unknown','#'+cmd,s);issue(block,'未支持指令，按顺序继续');
   }
  }
 }
 function link(n,to,type,text){if(!to)return;const edge={n,to,type,text,back:n.f===to.f&&to.index<=n.index};n.targets.push(edge);to.sources.push(edge);edges.push(edge);}
 for(const f of files.values())for(const n of f.nodes){
  const next=f.nodes[n.index+1];
  const op=n.type==='if'?n.action:n.type;
  if(['goto','change','call'].includes(op)){
   const other=op==='change'||op==='call';const t=other?names.get(String(n.to).toLowerCase())?.first:f.labels.get(n.to);
   if(!t){if(!n.warning)issue(n,other?'找不到脚本：'+n.to:'找不到标签：'+n.to);}
   else link(n,t,other?'file':'jump',n.type==='if'?'成立':n.type==='call'?'调用':other?'切换':'跳转');
  }
  if(!['goto','change','ret'].includes(n.type))link(n,next,'flow',n.type==='if'?(['goto','change','ret'].includes(op)?'否则':op==='call'?'否则 / 返回后':'继续'):n.type==='call'?'返回后':n.type==='choice'?'选择后':'');
 }
 return {files,nodes,edges,problems};
}
let active;
function open({project,file,line=1,jump}){
 if(active?.open)return active;
 const graphData=graph(project),{files,nodes,edges,problems}=graphData;
 const d=active=el('dialog','dialog',document.body);d.setAttribute('aria-label','剧情地图');
 const btn=(p,cls,t,fn)=>{const b=el('button',cls,p,t);b.type='button';b.onclick=fn;return b;};
 const head=div('head',d);el('strong','title',head,'剧情地图');el('span','summary',head,files.size+' 个脚本　'+nodes.filter(n=>n.type==='choice').length+' 处选择　'+problems.length+' 条提示');
 const nav=div('nav',d),main=div('main',d),sidebar=div('sidebar',main),viewport=div('viewport',main),canvas=div('canvas',viewport),paper=div('paper',canvas);
 const lines=svg('svg',paper,{'class':'pymap-lines','aria-hidden':'true'});const defs=svg('defs',lines,{});
 const colors={flow:'#9aaac3',jump:'#3458ce',back:'#ad6d23',file:'#127e75'};
 for(const [k,color] of Object.entries(colors)){const marker=svg('marker',defs,{id:'pymap-head-'+k,markerWidth:7,markerHeight:7,refX:6,refY:3.5,orient:'auto',viewBox:'0 0 7 7'});svg('path',marker,{d:'M0 0L7 3.5L0 7Z',fill:color});}
 const footer=div('foot',d,'单击节点定位脚本行　·　拖动画布平移　·　Ctrl + 滚轮缩放');
 function close(){if(d.open)d.close();d.remove();if(active===d)active=null;}
 d.addEventListener('close',close,{once:true});btn(head,'close','×',close).setAttribute('aria-label','关闭剧情地图');
 const find=el('input','find',nav);find.placeholder='查找脚本、标签或台词';find.setAttribute('aria-label','搜索剧情地图');
 const matches=el('span','matches',nav);let found=[],cursor=-1;
 btn(nav,'tool','上一处',()=>cycle(-1));btn(nav,'tool','下一处',()=>cycle(1));
 div('spacer',nav);btn(nav,'tool','当前行',()=>focus(current));
 const zoomText=btn(nav,'tool','100%',()=>zoom(1));btn(nav,'tool','−',()=>zoom(scale-.15)).title='缩小';btn(nav,'tool','＋',()=>zoom(scale+.15)).title='放大';btn(nav,'tool','全图',()=>{zoom(Math.min(1,(viewport.clientWidth-24)/w,(viewport.clientHeight-24)/h));viewport.scrollTo(0,0);});
 const legend=div('legend',sidebar);for(const [k,t] of Object.entries({flow:'顺序',jump:'跳转',back:'回路',file:'跨脚本'})){const l=el('span','legend-item',legend,t);l.style.setProperty('--map-color',colors[k]);}
 div('section',sidebar,'脚本导航');
 let current=null,scale=1,w=0,h=0,selected=null;
 ObjectMenus.bind(viewport,()=>[
   ObjectMenus.item('定位当前行',()=>focus(current)),ObjectMenus.item('实际大小',()=>zoom(1)),
   ObjectMenus.item('放大',()=>zoom(scale+.15),scale>=2),ObjectMenus.item('缩小',()=>zoom(scale-.15),scale<=.2),
 ]);
 const labels={file:'脚本',choice:'选项',label:'标签',if:'条件',goto:'跳转',call:'调用',change:'切换',ret:'返回',scene:'片段',unknown:'未知'};
 const currentFile=files.get(file)||[...files.values()].find(f=>f.entry)||files.values().next().value;
 const routeCount=[...files.values()].reduce((m,f)=>Math.max(m,f.first.sources.filter(e=>e.n.f!==f).length),0);
 const top=68+Math.min(7,routeCount)*8;
 for(const f of files.values()){
  const x=w+32;let y=top;
  const side=btn(sidebar,'script',f.file+'.txt',()=>focus(f.first));side.title=f.file+'.txt';if(currentFile===f)side.classList.add('pymap-here');
  ObjectMenus.bind(side,()=>[ObjectMenus.item('定位脚本',()=>focus(f.first)),
    ObjectMenus.item('打开脚本',()=>{close();jump?.(f.file);}),ObjectMenus.copyItem('复制文件名',f.file+'.txt')]);
  for(const n of f.nodes){
   n.x=x;n.y=y;n.width=248;
   const b=n.el=btn(paper,'node','',()=>{close();jump?.(n.f.file,n.line);});b.dataset.kind=n.type;b.style.left=x+'px';b.style.top=y+'px';
   const row=div('row',b);el('span','badge',row,labels[n.type]);el('span','number',row,'L'+n.line);if(n.warning)el('span','warn',row,'需核对');
   el('strong','name',b,n.title||'未命名');
   if(n.summary){const rows=n.summary.split('\n');div('desc',b,rows.length>5?rows.slice(0,4).join('\n')+'\n… 另有 '+(rows.length-4)+' 项，悬停查看':n.summary);}if(n.preview)div('excerpt',b,n.preview);
   if(n.warning)div('problem',b,n.warning);
   b.title=[f.file+'.txt : '+n.line,n.title,n.summary,n.preview,n.warning].filter(Boolean).join('\n');
   ObjectMenus.bind(b,()=>[ObjectMenus.item('居中显示',()=>focus(n)),
     ...ObjectMenus.location(f.file,n.line,project.scripts[f.file].split('\n')[n.line-1],close),
     ObjectMenus.copyItem('复制节点信息',b.title)]);
   b.onmouseenter=()=>highlight(n);b.onmouseleave=()=>highlight(selected);b.onfocus=()=>highlight(n);b.onblur=()=>highlight(selected);
   if(f===currentFile&&n.line<=line)current=n;
   n.height=68+(n.summary?Math.min(n.summary.split('\n').length,5)*19:0)+(n.preview?19:0)+(n.warning?20:0);b.style.height=n.height+'px';y+=n.height+32;
  }
  w+=368;h=Math.max(h,y+18);
 }
 if(!nodes.length){div('empty',viewport,'工程中还没有脚本。');w=1;h=1;}
 current=current||nodes[0];current?.el.classList.add('pymap-current');
 if(problems.length){div('section',sidebar,'需要核对');for(const n of problems.slice(0,80)){const b=btn(sidebar,'problem-link',n.f.file+' : '+n.line,()=>focus(n));b.title=n.warning;}}
 const tracks=new Map();let cross=0;
 for(const e of edges){
  const {n:a,to:b}=e,type=e.back?'back':e.type,color=colors[type];let path,tx,ty;
  if(e.type==='flow'){
   const x=a.x+124,y=a.y+a.height;path='M'+x+' '+y+' V'+(b.y-3);tx=x+8;ty=y+20;
  }else if(a.f!==b.f){
   const y=a.y+a.height/2,r=a.x+266+(cross%5)*10,channel=top-13-(cross%8)*7,endX=b.x+38+(cross%6)*30;
   path='M'+(a.x+248)+' '+y+' H'+r+' V'+channel+' H'+endX+' V'+(b.y-3);cross++;tx=a.x+253;ty=y-5;
  }else{
   const groups=tracks.get(a.f)||[];tracks.set(a.f,groups);const lo=Math.min(a.index,b.index),hi=Math.max(a.index,b.index);
   let lane=groups.findIndex(prev=>prev<lo);if(lane===-1)lane=groups.length;groups[lane]=hi;
   const r=a.x+286+Math.min(lane,5)*11,sy=a.y+a.height*.57,ey=b.y+b.height*.3;
   path='M'+(a.x+248)+' '+sy+' H'+r+' V'+ey+' H'+(b.x+251);tx=a.x+253;ty=sy-6;
  }
  const g=e.el=svg('g',lines,{'class':'pymap-edge'});const attrs={d:path,fill:'none',stroke:color,'stroke-width':1.6,'stroke-linejoin':'round','marker-end':'url(#pymap-head-'+type+')'};
  if(e.type==='file'||e.back)attrs['stroke-dasharray']='6 3';svg('path',g,attrs);
  if(e.text){const t=svg('text',g,{x:tx,y:ty,fill:color});t.textContent=e.text;}
 }
 Object.assign(paper.style,{width:w+'px',height:h+'px'});lines.setAttribute('width',w);lines.setAttribute('height',h);
 function highlight(n){
  for(const e of edges){const linked=e.n===n||e.to===n;e.el.classList.toggle('pymap-active',linked);e.el.classList.toggle('pymap-dim',!!n&&!linked);}
  for(const it of nodes)it.el.classList.toggle('pymap-neighbor',!!n&&(it.targets.some(e=>e.to===n)||it.sources.some(e=>e.n===n)));
 }
 function focus(n){if(!n)return;selected?.el.classList.remove('pymap-selected');selected=n;n.el.classList.add('pymap-selected');highlight(n);viewport.scrollTo({left:(n.x+130)*scale-viewport.clientWidth/2,top:(n.y+n.height/2)*scale-viewport.clientHeight/2});}
 function zoom(next,x=viewport.clientWidth/2,y=viewport.clientHeight/2){const old=scale;scale=Math.max(.2,Math.min(2,next));paper.style.transform='scale('+scale+')';canvas.style.width=Math.ceil(w*scale)+'px';canvas.style.height=Math.ceil(h*scale)+'px';zoomText.textContent=Math.round(scale*100)+'%';viewport.scrollTo((viewport.scrollLeft+x)*scale/old-x,(viewport.scrollTop+y)*scale/old-y);}
 function cycle(dir){if(!found.length)return;cursor=(cursor+dir+found.length)%found.length;matches.textContent=(cursor+1)+' / '+found.length;focus(found[cursor]);}
 find.oninput=()=>{const q=find.value.trim().toLowerCase();found=q?nodes.filter(n=>n.el.title.toLowerCase().includes(q)):[];cursor=-1;matches.textContent=q?'无结果':'';if(found.length)cycle(1);};
 d.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'&&e.target===find){e.preventDefault();cycle(e.shiftKey?-1:1);}else if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();find.focus();find.select();}});
 viewport.addEventListener('wheel',e=>{if(!e.ctrlKey)return;e.preventDefault();const r=viewport.getBoundingClientRect();zoom(scale*(e.deltaY>0?.88:1.12),e.clientX-r.left,e.clientY-r.top);},{passive:false});
 let drag=null;viewport.onpointerdown=e=>{if(e.target.closest('button')||e.button!==0)return;drag={x:e.clientX,y:e.clientY,l:viewport.scrollLeft,t:viewport.scrollTop};viewport.setPointerCapture(e.pointerId);};viewport.onpointermove=e=>{if(drag)viewport.scrollTo(drag.l+drag.x-e.clientX,drag.t+drag.y-e.clientY);};viewport.onlostpointercapture=viewport.onpointerup=viewport.onpointercancel=()=>{drag=null;};
 d.showModal();zoom(1);if(current){viewport.scrollTo(Math.max(0,current.x-32),Math.max(0,current.y-viewport.clientHeight*.35));}
 return d;
}
global.StoryMap={open};
})(window);
