'use strict';
const {parsePsb}=require('./psb');
const field=s=>typeof s==='string'?s.replace(/[\x00-\x1f\x7f\u2028\u2029]/g,' ').replace(/,/g,'，').trim():'';
const list=v=>Array.isArray(v)?v:[];
const mark=s=>field(s).replace(/^\*/,'').replace(/\s+/g,'_');
const clr={lay_black:'#000000',lay_white:'#ffffff',lay_red:'#ff0000'};
const arg=(l,key)=>{for(let i=1;i<l.length;i+=2)if(l[i]===key)return l[i+1];};
const variable=s=>s.replace(/^(sf|f|tf)\./,(_,v)=>({sf:'S_',f:'F_',tf:'T_'})[v]);
const num=s=>s==='true'?1:s==='false'?0:+s;
function convertScn(bytes,opts){
 const doc=Buffer.isBuffer(bytes)?parsePsb(bytes):bytes;
 if(!list(doc?.scenes).length)throw Error('未找到 SCN 场景表');
 const {routes,stands,stats,scriptName,width,height,resolveAsset,resolveScript}=opts;
 const idx=list(doc.languages).findIndex(x=>x===opts.language)+1;
 const out=[],issues=[],labels=new Set(),seen=new Set();
 const emit=s=>{if(out.length>250000||s.length>100000)throw Error('SCN 转译结果过大');out.push(s);};
 const issue=message=>{if(!seen.has(message)){seen.add(message);issues.push({line:line||1,message});}};
 let line=1,serial=0;
 const fresh=()=>'__scn_'+(++serial);
 const label=s=>{if(s&&!labels.has(s)){labels.add(s);emit('#label '+s);}};
 const route=s=>{if(!routes.has(s))routes.set(s,routes.size+1);return routes.get(s);};
 const end=fresh();
 const asset=(folder,source,meta={})=>{
  if(typeof source!=='string'||!source||source.length>1024)return '';
  const name=source.split(/[\\/]/).pop().replace(/\.(png|jpg|bmp|tlg|wav|ogg|mp3|opus|mp4|wmv|avi)$/i,'');
  return resolveAsset({folder,source,name,...meta});
 };
 // A choice can point to a local, textless forwarding scene. Resolve that
 // hop before numbering choices, so missing optional files do not end play.
 const scenes=new Map(doc.scenes.map(s=>[mark(s.label),s])),links=new Map();
 function link(dest){
  if(links.has(dest))return links.get(dest);
  const target=mark(dest.target),storage=field(dest.storage).replace(/\.scn$/i,'');
  const name=storage?resolveScript(storage,target):scriptName;
  const result={name,target,storage};links.set(dest,result);return result;
 }
 function unavailable(c){
  if(c.type===1||(!c.storage&&!c.target))return '';
  const {name,target,storage}=link(c);
  if(!name)return storage;
  if(name!==scriptName||!target)return '';
  const local=scenes.get(target),hops=list(local?.nexts);
  if(!local||list(local.texts).length||list(local.selects).length||hops.length!==1)return '';
  const hop=hops[0];
  if(hop.type===1||hop.eval||!hop.storage)return '';
  const resolved=link(hop);return resolved.name?'':resolved.storage;
 }
 function transfer(dest){
  if(dest.type===1){emit('#goto '+end);return;}
  const {target,storage,name}=link(dest);
  if(!name){emit('; 缺少目标章节：'+storage);emit('#goto '+end);return;}
  if(name===scriptName&&target){emit('#goto '+target);return;}
  if(target)emit('#set SPYMO_KAG_TARGET,'+route(target));
  emit('#change '+name);
 }
 function assign(src){
  if(!src)return;
  const s=field(src).replace(/，/g,',');
  const m=/^((?:sf|f|tf)\.\w+)\s*=\s*(?:\1\s*([+-])\s*)?(true|false|\d+)$/.exec(s);
  if(m){emit('#'+(m[2]==='+'?'add':m[2]==='-'?'sub':'set')+' '+variable(m[1])+','+num(m[3]));return;}
  if(/^_calc_champ\('[\w]+'(?:,'[\w]+')*\)$/.test(s)){
   const ids=Array.from(s.matchAll(/'(\w+)'/g),x=>x[1]);
   emit('#set T_champPoint,0');emit('#set T_champ,'+route('actor:'+ids[0]));
   for(const id of ids){const done=fresh();emit('#if F_'+id+'_like<=T_champPoint,goto '+done);emit('#set T_champPoint,F_'+id+'_like');emit('#set T_champ,'+route('actor:'+id));label(done);}
   return;
  }
  issue('需手动转译赋值：'+s);emit('; '+s);
 }
 function jump(dest,hasFallback){
  if(!dest.eval){transfer(dest);return;}
  if(hasFallback&&dest.type!==1&&dest.storage&&!link(dest).name){
   emit('; 目标缺失，继续检查后续条件：'+field(dest.storage));return;
  }
  const next=fresh();
  for(const term of field(dest.eval).split(/\s*&&\s*/)){
   const m=/^((?:sf|f|tf)\.\w+)\s*(==|!=|<=|>=|<|>)\s*(true|false|\d+|'\w+')$/.exec(term);
   if(!m){issue('需手动核对条件：'+field(dest.eval));emit('; '+term);emit('#goto '+next);break;}
   const rhs=m[3].startsWith("'")?route('actor:'+m[3].slice(1,-1)):num(m[3]);
   const inverse={'==':'!=','!=':'=','<=':'>','>=':'<','<':'>=','>':'<='};
   emit('#if '+variable(m[1])+inverse[m[2]]+rhs+',goto '+next);
  }
  transfer(dest);label(next);
 }
 for(const scene of doc.scenes){
  stats.scenes++;
  label(mark(scene.label));
  const title=field(list(scene.title)[idx]||list(scene.title)[0]||scene.title);
  if(title)emit('#title '+title);
  for(const x of list(scene.preevals))assign(x);
  let bg='',music='',stage='',event='';
  const shown=new Map(),slots=new Map(),spoken=new Set();
  function background(file){
   if(typeof file!=='string'||!file||file===bg)return;
   const name=asset('bg',file,Object.hasOwn(clr,file)?{color:clr[file]}:{});
   if(name){emit('#bg '+name+',BG_NOFADE,0');shown.clear();bg=file;}
  }
  function play(key,o){
   const r=o.replay;
   if(key==='bgm'&&r){
    const next=r.state===0?'':r.filename;
    if(next===music||next==null)return;
    music=next;
    if(!next){emit('#bgm_stop');return;}
    const n=asset('bgm',next);if(n)emit('#bgm '+n+','+(r.loop===0?0:1));
   }else if(key==='se'){
    if(o.stop!=null)emit('#se_stop');
    if(r?.filename){const n=asset('se',r.filename);if(n)emit('#se '+n+','+(r.loop?1:0));}
   }
  }
  function draw(snapshot){
   const data=list(snapshot?.data);
   if(!data.length)return;
   const actors=[];let base='',overlay='';
   for(const row of data){
    if(!Array.isArray(row)||!row[2])continue;
    const [id,kind,o]=row;
    if(kind==='bgm')play(kind,o);
    if(!o.showmode||o.showmode===2)continue;
    const img=o.redraw?.imageFile;
    if(typeof img?.file!=='string')continue;
    if(kind==='stage')base=img.file;
    if(kind==='event')overlay=img.file;
    if(kind==='character'&&img.options){
     const layers=stands.match(img.file,img.options);
     if(!layers){issue('缺少可匹配的立绘图层：'+field(img.file));continue;}
     // Keep static offsets even when a track also contains motion descriptors.
     const actions=new Map(list(o.action).filter(v=>Array.isArray(v)&&Number.isFinite(v[1])));
     const x=actions.get('xpos')||0,y=actions.get('ypos')||0;
     actors.push({id,layers,x,y});
    }
   }
   stage=base||stage;event=overlay;background(event||stage);
   const active=new Set(),changes=[],scale=0.68*height/900;
   for(const {id,layers,x,y} of actors){
    if(!slots.has(id))slots.set(id,slots.size*2);
    for(const [i,part]of layers.entries()){
     const slot=slots.get(id)+i;
     const left=+(50+x/16+Math.round(part.x*scale)*100/width).toFixed(4);
     const top=+(y/9+Math.round(part.y*scale)*100/height).toFixed(4);
     const token=[part.source,left,top].join('|');
     active.add(slot);if(shown.get(slot)===token)continue;
     const name=asset('chara',part.source,{scale});if(!name)continue;
     changes.push(slot,name,left,top,slot);shown.set(slot,token);
    }
   }
   for(const slot of shown.keys())if(!active.has(slot)){changes.push(slot,'NULL',0,0,slot);shown.delete(slot);}
   if(changes.length)emit('#chara_y 0,'+changes.join(',')+',0');
  }
  function say(n){
   if(spoken.has(n))return;
   const t=scene.texts?.[n-1];if(!Array.isArray(t))return;
   spoken.add(n);draw(t[4]);
   const row=t[1]?.[idx]||t[1]?.[0];if(!Array.isArray(row))return;
   const text=field(row[4]||row[1]),who=field(row[0]||t[0]);
   if(!text)return;
   const voice=list(t[2]).find(v=>v?.voice);
   if(voice){const nm=asset('voice',voice.voice);if(nm){emit('#vo '+nm);stats.voices++;}}
   emit('#say '+(who?who+',':'')+text);stats.dialogue++;
  }
  for(const l of list(scene.lines)){
   if(Number.isInteger(l)){say(l);continue;}
   if(!Array.isArray(l))continue;
   if(Number.isInteger(l[0])){line=l[0];if(l[6])label(mark(l[6]));continue;}
   if(l[0]==='sysmovie'){const file=arg(l,'file');if(file){const n=asset('video',file);if(n)emit('#movie '+n);}}
   if(l[0]==='wait'){const ms=Number(arg(l,'time'));if(Number.isInteger(ms)&&ms>0&&ms<=60000)emit('#wait '+ms);}
   if(l[0]==='envupdate'){
    for(const o of list(arg(l,'update'))){
     if(!o||Array.isArray(o))continue;
     play(o.name,o);
     const f=o.redraw?.imageFile?.file;
     if(o.name==='stage'&&typeof f==='string')stage=f;
     if(o.name==='ev')event=o.showmode===2?'':typeof f==='string'?f:event;
    }
    background(event||stage);
   }
  }
  for(let i=1;i<=list(scene.texts).length;i++)say(i);
  for(const x of list(scene.postevals))assign(x);
  const original=list(scene.selects),choices=original.filter(c=>!unavailable(c));
  const caption=c=>field(c.language?.[idx]?.text||c.text||[c.name,c.ch].filter(Boolean).join(' · ')).replace(/^#/,'＃')||'选项';
  if(choices.length<original.length){
   for(const c of original){
    const missing=unavailable(c);if(!missing)continue;
    const reason='选项「'+caption(c)+'」缺少目标章节 '+missing+'，已从可选项中移除。';
    issue(reason);emit('; '+reason);
   }
   if(!choices.length)emit('#goto '+end);
  }
  if(choices.length){
   stats.choices++;emit('#sel '+choices.length);
   for(const c of choices)emit(caption(c));
   const onward=fresh();
   for(const [i,c] of choices.entries()){
    const skip=fresh();emit('#if FSEL!='+i+',goto '+skip);assign(c.exp);
    if(c.storage||c.target)transfer(c);else emit('#goto '+onward);
    label(skip);
   }
   label(onward);
  }
  const nexts=list(scene.nexts);
  for(const [i,dest] of nexts.entries())jump(dest,i+1<nexts.length);
 }
 label(end);
 const top=fresh(),header=['#if SPYMO_KAG_TARGET=0,goto '+top,'#set FPYMO_KAG_ROUTE,SPYMO_KAG_TARGET','#set SPYMO_KAG_TARGET,0'];
 for(const name of labels)if(!name.startsWith('__scn_'))header.push('#if FPYMO_KAG_ROUTE='+route(name)+',goto '+name);
 header.push('#label '+top);
 return {script:header.concat(out).join('\n')+'\n',issues};
}
module.exports={convertScn};
