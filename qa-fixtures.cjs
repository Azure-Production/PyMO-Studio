const fs=require('node:fs'),p=require('node:path'),cp=require('node:child_process');
const dir=p.resolve('qa-data'),tool=p.resolve('../outputs/PyMO Studio/resources/tools/ffmpeg.exe');
const write=(name,data)=>{const path=p.join(dir,name);fs.mkdirSync(p.dirname(path),{recursive:true});fs.writeFileSync(path,data)};
const gen=(name,args)=>{const path=p.join(dir,name);fs.mkdirSync(p.dirname(path),{recursive:true});cp.execFileSync(tool,['-hide_banner','-loglevel','error','-y',...args,path],{windowsHide:true});};
write('画室/0.txt',[';mode1280','*define','game','*start','bg "bg/canvas.bmp",1','ld c,":a;fg/guide.png",1','bgm "bgm/wind.mp3"','dwave 1,"voice/line.wav"','wave "se/bell.ogg"','【向导】画布已经准备好了。\\','avi "movie/open.avi",1','end'].join('\n'));
write('画室/fg/guide.png',fs.readFileSync('studio/defaults/guide.png'));
gen('画室/bg/canvas.bmp',['-i','studio/defaults/canvas.png','-frames:v','1']);
for(const n of ['bgm/wind.mp3','voice/line.wav','se/bell.ogg'])gen('画室/'+n,['-f','lavfi','-i','anullsrc=d=0.4']);
gen('画室/movie/open.avi',['-f','lavfi','-i','color=c=blue:s=64x48:d=0.5','-c:v','mpeg4']);
const zlib=require('node:zlib');
const cat=(...a)=>Buffer.concat(a.map(x=>Buffer.from(x))),u=(v,n=8)=>{const b=Buffer.alloc(n);b.writeUIntLE(v,0,Math.min(n,6));return b};
const block=(type,b)=>cat(type,u(b.length),b);const data=[],index=[];let offset=19;
for(const [name,payload] of [['scenario/first.ks','@bg storage=canvas\n@image layer=1 storage=guide left=380 top=18\n@jump storage=next.ks target=*meet'],['scenario/next.ks','*meet\n【向导】下一课开始了。[p]'],['bgimage/canvas.png',fs.readFileSync('studio/defaults/canvas.png')],['fgimage/guide.png',fs.readFileSync('studio/defaults/guide.png')],['sound/bell.ogg',fs.readFileSync(p.join(dir,'画室/se/bell.ogg'))]]){
 const b=Buffer.from(payload),packed=zlib.deflateSync(b);data.push(packed);
 index.push(block('File',cat(block('info',cat(u(0,4),u(b.length),u(packed.length),u(name.length,2),Buffer.from(name,'utf16le'))),block('segm',cat(u(1,4),u(offset),u(b.length),u(packed.length))))));offset+=packed.length;
}
const idx=cat(...index);write('课堂/data.xp3',cat(Buffer.from('5850330d0a200a1a8b6701','hex'),u(offset),...data,u(0,1),u(idx.length),idx));
