'use strict';
// PONScripter text mode and a narrowly detected chapter-table adapter. Do not
// evaluate the source's button loops, arbitrary macros or platform calls.
const heading = /^mov\s+\$sys_midasi\s*,\s*"([^"]+)"/i;
const chapterTitle = (s) => s.replace(/^\^?#?\d*\s*\/\s*|^\^/, '').replace(/\s*\[[a-z]\]$/i,'').replace(/,/g,'，').trim();
const pad = n => String(n).padStart(2,'0');
function chapters(lines, language) {
  if (!lines.slice(0,32).some(s => /^\s*;.*\bNarcissu\s+Side\s+2nd\b/i.test(s))) return;
  const labels = new Map(), tables = [], boundaries = [];
  let current, cover, caption;
  for (const [i, raw] of lines.entries()) {
    const s = raw.trim(), label = /^\*([\w-]+)/.exec(s)?.[1]?.toLowerCase();
    if (label) {
      current = label;
      if (labels.has(label)) return;
      labels.set(label,i);
      if (/_mini_title2?$/.test(label) || /_epilogue$/.test(label)) boundaries.push(i);
    }
    // The original title image has hard-coded buttons. A plain scene from
    // the same project avoids two overlapping sets of controls.
    if (cover == null && /^bg\s+"e[\\/]narcissu_b\.jpg"/i.test(s)) cover = i;
    if (/^caption\s+"/i.test(s)) caption = i;
    const table = /^tablegoto1\s+%\w+\s*,\s*(.*)/i.exec(s);
    const match = /^(\w+)_mini_title(2?)$/.exec(current || '');
    if (table && match && tables.length>=64) return;
    if (table && match) tables.push({prefix:match[1],part:match[2]?'side':'main',menu:current,
      targets:table[1].split(';')[0].split(',').map(t => t.trim().toLowerCase().replace(/^\*/,''))});
  }
  // A translation ID is not a language tag: some localizations replace a
  // translation in place. Score actual dialogue, never the commented original.
  const editions=[];
  for(const t of tables.filter(t=>t.part==='side')){
    const main=tables.find(m=>m.prefix===t.prefix&&m.part==='main');
    const epilogue=t.prefix+'_epilogue';
    if(!main || !labels.has(epilogue) || !labels.has(t.targets[0]))continue;
    const sample=lines.slice(labels.get(t.targets[0]),labels.get(t.targets[0])+400).map(s=>s.trim().slice(0,512)).filter(s=>/^[^\x00-\x7f]|^\^/.test(s)).join('');
    const count = re => (sample.match(re)||[]).length;
    const locale = count(/[A-Za-z]/g)>count(/\p{Script=Han}/gu)?'en':count(/[ぁ-んァ-ヿ]/g)>12?'jp':count(/[這個說來們為時裡]/g)>count(/[这个说来们为时里]/g)?'tw':'cn';
    editions.push({locale,t,main,epilogue});
  }
  const edition=editions.find(x=>x.locale===language)||editions[0];
  if(!edition) return;
  const {locale,t,main,epilogue}=edition;
  const en=locale==='en';
  const groups=[{...t,title:'Narcissu · Side 2nd'}, {...main,title:en?'Narcissu':'Narcissu · 本篇'},
    {part:'epilogue',title:en?'Epilogue':'尾声',targets:[epilogue]}];
  const chapterNames=new Set([...groups.flatMap(g=>g.targets),epilogue]);
  const used=new Set();
  for(const group of groups){
    const names=group.targets.filter(name=>labels.has(name));
    if(!names.length||names.length>100)return;
    group.chapters=[];
    for(const [index,name] of names.entries()){
      const begin=labels.get(name);
      const nextChapter=[...chapterNames].map(label=>labels.get(label)).filter(n=>n>begin).sort((a,b)=>a-b)[0];
      const end=labels.get(names[index+1])??nextChapter??lines.length;
      if(used.has(name)||end<=begin||!name.startsWith(t.prefix+'_'))return;
      used.add(name);
      const midasi=lines.slice(begin+1,Math.min(end,begin+18)).map(s=>heading.exec(s.trim())).find(Boolean);
      if(!midasi)return;
      const number=pad(index+1), file=group.part+'_'+number;
      group.chapters.push({begin,end,file,name,number,title:chapterTitle(midasi[1])||number});
    }
  }
  const ordered=groups.flatMap(g=>g.chapters).sort((a,b)=>a.begin-b.begin);
  if(ordered.some((c,i)=>c.end>(ordered[i+1]?.begin??lines.length)))return;
  return {groups,locale,cover,caption,en};
}

function menus({groups,en}, {emit,go}) {
  const home='ons_home', pick='ons_pick';
  const label = name => emit('#label '+name);
  function select(id, items) {
    label(id);
    emit('#sel '+items.length);
    for(const [text] of items) emit(text);
    items.forEach(([,dest],i)=>emit('#if FSEL='+i+',goto '+(typeof dest==='string'?dest:'open_'+dest.file)));
  }
  const back=[en?'Main menu':'返回主菜单',home];
  select(home,[...groups.map(g=>[g.title,g.chapters[0]]),[en?'Chapter select':'章节选择',pick]]);
  select(pick,[...groups.map(g=>[g.title,g.chapters.length===1?g.chapters[0]:'page_'+g.part+'_0']),back]);
  for(const g of groups){
    const page=i=>'page_'+g.part+'_'+i;
    if(g.chapters.length>1)for(let i=0;i<g.chapters.length;i+=5){
      const entries=g.chapters.slice(i,i+5).map(c=>[c.number+'  '+c.title,c]);
      if(i>0)entries.push([en?'Previous':'上一页',page(i-5)]);
      if(i+5<g.chapters.length)entries.push([en?'Next':'下一页',page(i+5)]);
      entries.push([en?'Back':'返回选篇',pick]);
      select(page(i),entries);
    }
    for(const chapter of g.chapters){label('open_'+chapter.file);go(chapter.file);}
  }
}

// Join physical lines until a page/click marker or the next command. Preserve
// ASCII word spacing while allowing Chinese soft wraps to run together.
function dialogue({say,wait}) {
  let pending='',start;
  function flush(){if(pending)say(pending,start);pending='';}
  function feed(raw,index){
    const text=raw.replace(/^[\x60^]/,'').replace(/\^/g,'').replace(/~(?:[isu](?:\s+=\d+)?|c\d+|[%=]\d+)~/gi,'').replace(/~n~/g,' ')
      .replace(/#[0-9a-f]{6}/gi,'').replace(/!s(?:d|\d+)/gi,'').replace(/\/$/,'');
    for(const part of text.split(/([@\\]|![wd]\d+)/i)){
      if(!part.trim())continue;
      if(/^[@\\]$/.test(part)){flush();continue;}
      if(/^![wd]\d+$/i.test(part)){flush();wait(part.slice(2),index);continue;}
      if(!pending)start=index;
      else if(/[\x21-\x7e]$/.test(pending)&&/^[a-z0-9\x60"']/i.test(part.trim()))pending+=' ';
      pending+=part.trim();
    }
  }
  return {feed,flush};
}
function compile(profile,lines,hooks){
  const {emit,command,go,section,setLine,dialog,report}=hooks;
  const {groups,locale,cover,caption}=profile;
  if(profile.en)emit('#title Narcissu · Side 2nd');
  else if(caption!=null)command(lines[caption],caption);
  emit('#label ons_start');emit('#bgm_stop');emit('#se_stop');
  if(cover!=null)command(lines[cover],cover);
  menus(profile,hooks);
  const sources=[];
  for(const group of groups)for(const [n,c] of group.chapters.entries()){
    section(c.file);
    sources.push({file:c.file,label:c.name,line:c.begin+1});
    emit('#title '+group.title+' · '+c.number+' '+c.title);
    const textSprites=new Map();
    for(let i=c.begin+1;i<c.end;i++){
      const s=lines[i].trim();
      if(!s||s.startsWith(';'))continue;
      if(/^[^\x00-\x7f]|^\^/.test(s)){dialog.feed(s,i);continue;}
      dialog.flush();setLine(i);
      const truncated=/^dwave\s+([0-4]),"(w\d*[\\/][\w.\\/-]+\.ogg)\.{3}$/i.exec(s);
      const bare=/^([0-4]),"(w\d*[\\/][\w.\\/-]+\.ogg)"$/i.exec(s);
      if(truncated||bare){
        const [,channel,file]=truncated||bare;
        report('已补全不完整的 dwave 指令，请核对配音');
        command('dwave '+channel+',"'+file+'"',i);
        continue;
      }
      const sprite=/^lsph\s+(\d+),":s;#\w{6}\^([^"]+)"/i.exec(s);
      if(sprite){textSprites.set(sprite[1],sprite[2]);continue;}
      const display=/^vsp\s+(\d+),1$/i.exec(s);
      if(display&&textSprites.has(display[1])){dialog.feed(textSprites.get(display[1]),i);dialog.flush();continue;}
      if(/^csp\s+\d+$/i.test(s)&&textSprites.delete(s.split(/\s+/)[1]))continue;
      if(/^(?:h_usewindow|erasetextwindow|mp3fadeout|steamsetachieve|print|h_centreline|mov\s+%\w+|gettextspeed|getcursorpos|h_textheight|h_locate|textspeed)\b/i.test(s))continue;
      if(/^monocro\b/i.test(s)){emit('; '+s);continue;}
      if(heading.test(s)){
        const title=chapterTitle(heading.exec(s)[1]);
        if(title&&title!==c.title)emit('#title '+group.title+' · '+title);
        continue;
      }
      // A shared movie may be called in mutually exclusive subtitle branches.
      const movie=/^if\s+%disable_subtitles\s*==\s*1\s+mpegplay\s+("[^"]+").*:skip\s+2$/i.exec(s);
      if(movie&&lines[i+1]?.trim().startsWith('mpegplay '+movie[1]))continue;
      const dest=/^goto\s+\*([\w-]+)/i.exec(s)?.[1].toLowerCase();
      if(dest&&(dest===group.menu||dest===group.chapters[n+1]?.name||/^title(?:_nar1_limited)?$/.test(dest)))break;
      if(/^dwavestop\s+\d+/i.test(s)){
        if(!hooks.voice(s.match(/\d+/)[0]))emit('#se_stop');
        continue;
      }
      command(s,i);
    }
    dialog.flush();go(group.chapters[n+1]?.file||'start');
  }
  return {language:locale,chapters:sources.length,sources};
}
module.exports={chapters,compile,dialogue};
