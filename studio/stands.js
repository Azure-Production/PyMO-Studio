'use strict';
const fs=require('node:fs');
const Project=require('./project');
const {key}=require('./discovery');

// KiriKiri Binary Array/Dictionary (KBAD100) uses little endian integers
// and UTF-16 strings measured in code units. Parse data only, never scripts.
function readPbd(b){
  const check=ok=>{if(!ok)throw Error('不支持或损坏的 PBD 图层描述');};
  check(b.toString('latin1',0,8)==='KBAD100\0');
  let at=8,budget=100000;
  const bytes=n=>{const start=at;at+=n;check(at<=b.length);return start;};
  const count=n=>b.readUIntLE(bytes(n),n);
  function read(depth){
    check(depth<40 && --budget>0);
    const tag=count(1);
    if(tag<=127)return tag;
    if(tag>=224)return tag-256;
    if(tag===192||tag===193)return null;
    if(tag===194||tag===195)return tag===195;
    if(tag===202)return b.readFloatLE(bytes(4));
    if(tag===203)return b.readDoubleLE(bytes(8));
    if(tag>=204&&tag<=211){
      const n=1<<(tag&3),i=bytes(n);
      return n===8?Number(tag<208?b.readBigUInt64LE(i):b.readBigInt64LE(i)):tag<208?b.readUIntLE(i,n):b.readIntLE(i,n);
    }
    if(tag>=160&&tag<=191||tag>=217&&tag<=219){
      const n=tag<192?tag&31:count(1<<(tag-217));
      return b.toString('utf16le',bytes(n*2),at);
    }
    if(tag>=128&&tag<=159||tag>=220&&tag<=223){
      const n=tag<160?tag&15:count(tag%2?4:2);
      const dict=tag<144||tag>=222,out=dict?Object.create(null):[];
      check(n<=budget);
      for(let j=0;j<n;j++){
        const k=dict?read(depth+1):j;
        check(!dict||typeof k==='string');
        out[k]=read(depth+1);
      }
      return out;
    }
    check(false);
  }
  return read(0);
}

// Only match names already inventoried by discovery. Neither the PBD nor
// the text sidecar supplies paths to be opened on disk.
function buildStands(all,issues){
  const files=new Map(),actors=new Map();
  for(const item of all){
    const k=key(item.filename);
    files.set(k,files.has(k)?null:item);
  }
  let count=0,bytes=0;
  for(const item of all){
    if(item.ext!=='sinfo')continue;
    const prefix=key(item.base),pbd=files.get(prefix+'.pbd');
    if(!pbd)continue;
    try{
      const n=Project.plain(pbd.path).size+Project.plain(item.path).size;
      if(n>8*1024*1024||(bytes+=n)>32*1024*1024)throw Error('图层描述文件过大');
      const data=readPbd(fs.readFileSync(pbd.path));
      if(!Array.isArray(data)||!Number.isInteger(data[0]?.width)||data[0].width<=0||data[0].width>32768)throw Error('图层画布尺寸无效');
      const layers=new Map(),faces=new Map(),poses=new Map();
      for(const layer of data.slice(1)){
        if(!Number.isInteger(layer?.layer_id)||![layer.left,layer.top].every(n=>Number.isInteger(n)&&Math.abs(n)<=32768))continue;
        const part=prefix+'_'+layer.layer_id;
        const img=files.get(part+'.tlg')||files.get(part+'.png');
        if(img){img.folder='chara';layers.set(layer.name,{source:img.filename,x:layer.left-data[0].width/2,y:layer.top});}
      }
      for(const raw of Project.readText(item.path).text.split('\n')){
        const col=raw.trim().split(/\t+/);
        if(col[0]==='dress'&&col[2]==='diff'&&layers.has(col[4]))poses.set(col[1]+'\t'+col[3],layers.get(col[4]));
        else if(col[0]==='face'&&col[2])faces.set(col[1],layers.get(col[2].split('/').pop()));
      }
      if(!poses.size)continue;
      const actor=prefix.replace(/\d+_\d+$/,'');
      if(!actors.has(actor))actors.set(actor,new Map());
      for(const [pose,body]of poses)actors.get(actor).set(pose,{body,faces});
      count++;
    }catch(e){issues.push(item.display+'：'+e.message);}
  }
  return {count,match(file,opts){
    const poses=actors.get(key(file).replace(/\.stand$/,''));
    const row=poses?.get(opts.dress+'\t'+opts.pose);
    if(!row)return null;
    return [row.body,row.faces.get(opts.face)].filter(Boolean);
  }};
}
module.exports={readPbd,buildStands};
