'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { spawn } = require('node:child_process');
const { crc32, deflate } = require('node:zlib');
const compress = require('node:util').promisify(deflate);

// All format names below are fixed data. Neither filenames nor project settings
// are interpolated into a shell command or allowed to supply FFmpeg options.
const pictures = ['.png', '.jpg', '.jpeg'];
const demuxers = { image:new Map([
  ['.png','png_pipe'], ['.jpg','jpeg_pipe'], ['.jpeg','jpeg_pipe'], ['.jpe','jpeg_pipe'],
  ['.bmp','bmp_pipe'], ['.dib','bmp_pipe'], ['.gif','gif'], ['.webp','webp_pipe'], ['.tga','image2'],
  ['.tif','tiff_pipe'], ['.tiff','tiff_pipe'], ['.psd','psd_pipe'], ['.dds','dds_pipe'], ['.pcx','pcx_pipe'],
  ['.tlg','pam_pipe'], ['.avif','mov']
]), audio:new Map([
  ['.ogg', 'ogg'], ['.oga', 'ogg'], ['.opus', 'ogg'], ['.mp3', 'mp3'], ['.wav', 'wav'],
  ['.flac', 'flac'], ['.m4a', 'mov'], ['.aac', 'aac'], ['.wma', 'asf'], ['.aif', 'aiff'], ['.aiff', 'aiff'],
  ['.ape','ape'], ['.wv','wv'], ['.ac3','ac3'], ['.mp2','mp3'], ['.mka','matroska'], ['.caf','caf'], ['.tta','tta']
]), video:new Map([
  ['.mp4','mov'], ['.m4v','mov'], ['.mov','mov'], ['.avi','avi'], ['.wmv','asf'], ['.asf','asf'],
  ['.mpg','mpeg'], ['.mpeg','mpeg'], ['.mpe','mpeg'], ['.vob','mpeg'], ['.mkv','matroska'], ['.webm','matroska'],
  ['.ogv','ogg'], ['.flv','flv'], ['.ts','mpegts'], ['.m2ts','mpegts'], ['.3gp','mov'], ['.bik','bink']
]) };
const codecs = new Map([['.ogg', 'libvorbis'], ['.mp3', 'libmp3lame'], ['.wav', 'pcm_s16le'], ['.flac', 'flac']]);
const folders = new Map([
  ['bg', { type:'image', ext:'.png', dirs:['bg','bgimage','background'] }],
  ['chara', { type:'image', ext:'.png', dirs:['chara','fgimage','image','sprites'] }],
  ['system', { type:'image', ext:'.png', dirs:['system','image'] }],
  ['bgm', { type:'audio', ext:'.ogg', dirs:['bgm','music'] }],
  ['voice', { type:'audio', ext:'.ogg', dirs:['voice','vo','sound'] }],
  ['se', { type:'audio', ext:'.wav', dirs:['se','sound','sfx'] }],
  ['video', { type:'video', ext:'.mp4', dirs:['video','movie'] }]
]);
function fail(message) { throw new Error(message); }
function describe(err) {
  const messages = {
    EEXIST:'目标已存在，已跳过', EACCES:'没有读写权限', EPERM:'没有权限或文件正在使用',
    EBUSY:'文件正在使用', ENOENT:'文件或目录不存在', EISDIR:'源文件是目录',
    ENOTDIR:'指定位置不是目录', ENOSPC:'磁盘空间不足', ENAMETOOLONG:'路径过长'
  };
  return messages[err.code] || err.message || '导入失败';
}
function component(s) {
  if (typeof s !== 'string' || !s || s !== s.trim() || s.length > 255 || /[. ]$/.test(s) ||
      /[<>:"/\\|?*\x00-\x1f\x7f]/.test(s) || /^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i.test(s)) {
    fail('路径中有不合法的文件名或越界片段');
  }
  return s;
}
function absolute(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || /^[\\/]{2}/.test(p) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(p))) fail('请选择本地绝对路径');
  const root = path.parse(p).root;
  const parts = p.slice(root.length).split(/[\\/]/).filter(Boolean);
  parts.forEach(component);
  return path.join(root, ...parts);
}
function relativeParts(s) {
  if (typeof s !== 'string' || !s || path.win32.isAbsolute(s) || path.posix.isAbsolute(s)) fail('素材引用必须是相对路径');
  return s.split(/[\\/]/).map(component);
}
// lstat each component: checking only the last filename would allow a junction
// in the middle of a source reference to redirect reads outside the chosen tree.
async function inspect(p, directory) {
  const name = absolute(p);
  const root = path.parse(name).root;
  const parts = name.slice(root.length).split(path.sep).filter(Boolean);
  let cursor = root, info;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    info = await fsp.lstat(cursor);
    if (info.isSymbolicLink()) fail('不允许使用链接或目录联接');
    if (cursor !== name && !info.isDirectory()) fail('上级路径不是目录');
  }
  if (!info) info = await fsp.lstat(root);
  if (directory) {
    if (!info.isDirectory()) fail('请选择有效目录');
  } else {
    if (!info.isFile()) fail('需要普通文件');
    if (info.nlink > 1) fail('不允许使用硬链接');
    if (!info.size) fail('源文件为空');
  }
  return info;
}
function resource(folder, config) {
  const spec = folders.get(folder);
  if (!spec) fail('不支持的素材分类');
  let ext = spec.ext;
  if (folder !== 'system' && folder !== 'video') {
    ext = String(config[folder + 'format'] || spec.ext).trim().toLowerCase();
    if (!ext.startsWith('.')) ext = '.' + ext;
    if (!(spec.type === 'image' ? pictures.includes(ext) : codecs.has(ext))) fail('工程中的目标素材格式不受支持');
  }
  return { ...spec, ext, folder };
}
function allowed(spec, ext) {
  return demuxers[spec.type].has(ext);
}
function extensions(folder) {
  const type = folders.get(folder)?.type;
  return type ? Array.from(demuxers[type].keys(),ext=>ext.slice(1)) : [];
}
async function destination(ctx, folder, name) {
  const dir = path.join(ctx.root, folder);
  if (!ctx.names.has(folder)) {
    await inspect(ctx.root, true);
    try { await fsp.mkdir(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    await inspect(dir, true);
    ctx.names.set(folder,new Set((await fsp.readdir(dir)).map(s=>path.parse(s).name.toUpperCase())));
  }
  if (ctx.names.get(folder).has(name.toUpperCase())) fail('工程中已有同名素材 ' + folder + '/' + name + '，未覆盖');
  return dir;
}
function dimensions(config) {
  const size = String(config.imagesize || '1280,720').split(/\s*[,x×]\s*/i).map(Number);
  if (size.length !== 2 || !size.every(x => Number.isInteger(x) && x > 0 && x <= 16384) || size[0] * size[1] > 40000000) fail('工程背景分辨率无效或过大');
  return { width:size[0], height:size[1] };
}
function pictureSize(spec, config, item, width, height) {
  if (spec.folder==='bg') return dimensions(config);
  const scale=spec.folder==='chara' ? item.scale ?? 1 : 1;
  if (!Number.isFinite(scale) || scale<=0 || scale>16) fail('立绘缩放比例无效');
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
  if (w>32768 || h>32768 || w*h>64000000) fail('立绘缩放后像素数过大');
  return {width:w,height:h};
}
// The utility process does not expose nativeImage. Preserve valid PNG chunks
// and transparency for same-size art; use FFmpeg when a transform is needed.
async function samePng(source,spec,config,item) {
  const b=await fsp.readFile(source);
  if (b.length<45 || b.toString('hex',0,8)!=='89504e470d0a1a0a' || b.readUInt32BE(8)!==13 || b.toString('latin1',12,16)!=='IHDR') return false;
  const w=b.readUInt32BE(16),h=b.readUInt32BE(20);
  if (!w||!h||w*h>64000000) fail('图片尺寸无效或过大');
  const size=pictureSize(spec,config,item,w,h);
  if (size.width!==w || size.height!==h) return false;
  let pixels=false;
  for(let at=8;at+12<=b.length;){
    const n=b.readUInt32BE(at),end=at+n+8,kind=b.toString('latin1',at+4,at+8);
    if(end+4>b.length || crc32(b.subarray(at+4,end))!==b.readUInt32BE(end))return false;
    if(kind==='IDAT'&&n)pixels=true;
    if(kind==='IEND')return pixels&&n===0&&end+4===b.length;
    at=end+4;
  }
  return false;
}
async function picture(source, spec, config, item) {
  const { nativeImage } = require('electron');
  const bytes = await fsp.readFile(source);
  let img = nativeImage.createFromBuffer(bytes);
  if (!img || img.isEmpty()) fail('图片无法解码，请使用有效 PNG 或 JPEG');
  const original = img.getSize();
  if (original.width * original.height > 64000000) fail('图片像素数过大');
  const target = pictureSize(spec,config,item,original.width,original.height);
  const resized = original.width !== target.width || original.height !== target.height;
  if (resized) {
    img = img.resize({ ...target, quality:'best' });
    if (img.isEmpty() || img.getSize().width !== target.width || img.getSize().height !== target.height) fail('无法按工程分辨率缩放图片');
  }
  const png = spec.ext === '.png';
  const sourcePng = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  const sourceJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!resized && (png ? sourcePng : sourceJpeg)) return bytes;
  const result = png ? img.toPNG() : img.toJPEG(94);
  if (!result.length) fail('图片编码失败');
  return result;
}
async function findFfmpeg() {
  const mac = process.platform === 'darwin';
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const dirs = (process.env.PATH || '').split(path.delimiter);
  if (mac) dirs.unshift(...(process.arch === 'arm64' ? ['/opt/homebrew/bin', '/usr/local/bin'] : ['/usr/local/bin', '/opt/homebrew/bin']));
  if (process.resourcesPath) dirs.unshift(path.join(process.resourcesPath,'tools'));
  const files = dirs.map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) => path.isAbsolute(dir) && !/^[\\/]{2}/.test(dir) && path.resolve(dir) !== process.cwd())
    .map((dir) => path.join(dir, exe));
  if (mac && path.basename(process.env.PYMO_FFMPEG || '') === exe) files.unshift(process.env.PYMO_FFMPEG);
  for (const file of files) {
    if (!path.isAbsolute(file) || /^[\\/]{2}/.test(file) || path.resolve(path.dirname(file)) === process.cwd()) continue;
    try {
      const stat = await fsp.stat(file);
      if (!stat.isFile()) continue;
      await fsp.access(file, fs.constants.X_OK);
      // Homebrew's bin/ffmpeg is a symlink to the installed executable.
      return mac ? await fsp.realpath(file) : file;
    } catch { /* not installed in this PATH entry */ }
  }
  return null;
}
const ffmpegMissing = process.platform === 'darwin'
  ? '未找到 FFmpeg。请通过 Homebrew 安装 ffmpeg，或从终端启动时将 PYMO_FFMPEG 设为 ffmpeg 的绝对路径。'
  : '未找到 FFmpeg，请修复工作台安装或将 FFmpeg 加入 PATH 并重启';
async function runFfmpeg(ctx, args, kind) {
  ctx.ffmpeg ??= findFfmpeg();
  const exe = await ctx.ffmpeg;
  if (!exe) fail(ffmpegMissing);
  ctx.signal?.throwIfAborted();
  const timeout = kind==='video' ? 3600000 : 180000;
  await new Promise((resolve,reject)=>{
    // Wait for 'close' even when cancelling: Windows cannot remove open temp files.
    const proc = spawn(exe,['-nostdin','-v','error','-n','-xerror','-abort_on','empty_output', ...args],
      {shell:false,windowsHide:true,stdio:'ignore',timeout});
    const cancel = ()=>proc.kill();
    ctx.signal?.addEventListener('abort',cancel,{once:true});
    proc.once('error',()=>reject(new Error('无法启动 FFmpeg，请检查安装')));
    proc.once('close',(code,signal)=>{
      ctx.signal?.removeEventListener('abort',cancel);
      if (code===0) resolve();
      else reject(new Error(signal ? '转码超时或已取消' : 'FFmpeg 无法转换此文件，请检查格式、文件完整性和编码器'));
    });
  });
  ctx.signal?.throwIfAborted();
}
function input(source, demuxer) {
  const args = ['-protocol_whitelist','file','-f',demuxer];
  if (demuxer==='image2') args.push('-pattern_type','none','-c:v','targa');
  return args.concat(['-max_pixels','64000000','-i',source,'-map_metadata','-1','-map_chapters','-1','-sn','-dn']);
}
function encodePicture(ctx,spec,output,item) {
  const args = ['-map','0:v:0','-an','-frames:v','1'];
  if (spec.folder==='bg') {
    const d = dimensions(ctx.config);
    args.push('-vf','scale='+d.width+':'+d.height+':flags=lanczos,setsar=1');
  } else if (spec.folder==='chara' && item.scale!=null && item.scale!==1) {
    pictureSize(spec,ctx.config,item,1,1);
    args.push('-vf',"scale='max(1,round(iw*"+item.scale+"))':'max(1,round(ih*"+item.scale+"))':flags=lanczos,setsar=1");
  }
  if (spec.ext==='.png') args.push('-c:v','png');
  else args.push('-c:v','mjpeg','-q:v','2','-pix_fmt','yuvj444p');
  return args.concat(['-f','image2','-update','1',output]);
}
// ONS sprites may use a color key, or a reversed grayscale opacity map on
// the right side of each cell. Decode to unpremultiplied RGBA for exact RGB
// comparisons and retain a real alpha channel when the source provides one.
async function sprite(ctx,item,sourceArgs,scratch,srcExt) {
  const file = path.join(scratch,'sprite.pam');
  await runFfmpeg(ctx, sourceArgs.concat(['-map','0:v:0','-an','-frames:v','1','-c:v','pam','-pix_fmt','rgba','-f','image2','-update','1',file]),'image');
  const bytes = await fsp.readFile(file);
  const header = /^P7\nWIDTH (\d+)\nHEIGHT (\d+)\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n/.exec(bytes.toString('ascii',0,128));
  if (!header) fail('无法读取透明图层');
  const width=+header[1], height=+header[2], cells=Number(item.cells || 1);
  const data=bytes.subarray(header[0].length);
  if (width*height*4!==data.length || !Number.isSafeInteger(cells) || cells<1 || cells>width) fail('立绘像素或动画分帧数量错误');
  const mode=String(item.transparency||'').toLowerCase();
  let w=Math.floor(width/cells), mask=false, key;
  if (mode==='l' || mode==='r') key=data.readUIntBE(mode==='l'?0:4*(width-1),3);
  else if (/^#[a-f0-9]{6}$/.test(mode)) key=parseInt(mode.slice(1),16);
  else if (mode==='a' && w%2===0) {
    // Do not halve an ordinary opaque PNG. For formats which may contain
    // alpha, only infer side-by-side masks when the right half is grayscale.
    mask=true;
    const opaqueOnly=/^\.(?:jpe?g|jpe|bmp|dib)$/.test(srcExt);
    for(let i=0;i<data.length;i+=4) {
      if (data[i+3]!==255 || (!opaqueOnly && (i/4)%width>=w/2 && (i/4)%width<w &&
          (data[i]!==data[i+1] || data[i]!==data[i+2]))) {mask=false;break;}
    }
    if(mask) w/=2;
  }
  for(let y=0;y<height;y++) {
    const base=width*y*4;
    if(mask || key!==undefined || mode==='c') for(let x=0;x<w;x++) {
      const i=base+4*x;
      if(mask) data[i+3]=255-data[i+w*4+2];
      else data[i+3]=key!==undefined && data.readUIntBE(i,3)===key ? 0 : 255;
    }
    if(w!==width) data.copy(data,w*y*4,base,base+w*4);
  }
  const head=Buffer.from(header[0].replace('WIDTH '+width,'WIDTH '+w));
  head.copy(bytes);
  data.copy(bytes,head.length,0,4*w*height);
  await fsp.writeFile(file,bytes.subarray(0,head.length+4*w*height));
  return input(file,'pam_pipe');
}
// KiriKiri's TLG stream is not a format FFmpeg reads. Decode the image
// plane only (SDS may contain separate metadata), then use the normal image
// pipeline. Format reference: krkrz/krkrz visual/LoadTLG.cpp and tvpgl.c.
function tlgCheck(ok) { if (!ok) fail('TLG 图片数据无效、截断或版本不受支持'); }
function slide(history,encoded,count) {
  const bytes=Buffer.alloc(count);
  let pos=0, n=0;
  function put(value) {
    tlgCheck(n<count && value!==undefined);
    bytes[n++]=history.bytes[history.at++ & 4095]=value;
  }
  while(pos<encoded.length) {
    const flags=encoded[pos++];
    for(let bit=1;bit<256 && pos<encoded.length;bit*=2) {
      if(!(flags&bit)) {put(encoded[pos++]);continue;}
      tlgCheck(pos+2<=encoded.length);
      const token=encoded.readUInt16LE(pos);pos+=2;
      const run=(token>>>12)===15 ? 18+encoded[pos++] : 3+(token>>>12);
      tlgCheck(n+run<=count);
      for(let i=0;i<run;i++) put(history.bytes[(token+i)&4095]);
    }
  }
  tlgCheck(n===count);
  return bytes;
}
// Golomb-Rice code lengths rise with the recent residual magnitudes. The
// breakpoints here are cumulative and specific to the TLG6 bitstream.
const golombLengths=[
  [3,10,25,52,115,223,446,894], [3,8,21,45,96,191,383,767],
  [2,7,19,40,79,165,320,640], [2,5,14,32,65,126,255,513]
].map(breaks=>Uint8Array.from({length:1024},(_,sum)=>breaks.filter(x=>x<=sum).length));
function tlgResiduals(bytes,bits,pixels) {
  const out=Buffer.alloc(pixels);
  let pos=1,at=0,nonzero=!!(bytes[0]&1),phase=3,sum=0;
  function window() {
    const i=pos>>>3;
    return (bytes[i]|(bytes[i+1]<<8)|(bytes[i+2]<<16)|(bytes[i+3]<<24))>>>(pos&7);
  }
  function take(n) {
    const v=window()&((1<<n)-1);pos+=n;checkBits();return v;
  }
  function checkBits() {tlgCheck(pos<=bits);}
  function unary(canEscape) {
    const rest=window();
    if(!rest) {
      tlgCheck(canEscape);
      const i=(pos>>>3)+4;pos=(i+1)*8;checkBits();return bytes[i];
    }
    const zeros=31-Math.clz32(rest & -rest);
    pos+=1+zeros;checkBits();return zeros;
  }
  while(at<pixels) {
    const shift=unary(false);tlgCheck(shift<24);
    const end=at+(1<<shift)+take(shift);tlgCheck(end<=pixels);
    if(!nonzero) at=end;
    while(at<end) {
      const k=golombLengths[phase][sum],value=(unary(true)<<k)+take(k);
      tlgCheck(value<256);
      const magnitude=(value>>>1)+1;
      out[at++]=value&1 ? magnitude : -magnitude;
      sum+=magnitude-1;
      if(phase--===0) {sum>>>=1;phase=3;}
    }
    nonzero=!nonzero;
  }
  return out;
}
function composeTlg6(rgba,planes,filters,width,row,rows) {
  const stride=width*4,blocks=Math.ceil(width/8);
  function predict(i,x,y,avg) {
    const left=x?rgba[i-4]:0,top=y?rgba[i-stride]:0,diag=x&&y?rgba[i-stride-4]:0;
    if(avg) return (left+top+1)>>>1;
    const low=Math.min(left,top),high=Math.max(left,top);
    return diag<=low ? high : diag>=high ? low : left+top-diag;
  }
  for(let dy=0;dy<rows;dy++) for(let bx=0;bx<blocks;bx++) {
    const key=filters[(row>>>3)*blocks+bx],avg=key&1,y=row+dy;
    const length=Math.min(8,width-bx*8);
    const base=bx*8*rows+length*(bx&1?rows-1-dy:dy);
    for(let dx=0;dx<length;dx++) {
      const x=bx*8+dx,i=y*stride+x*4,p=base+(dy&1?length-1-dx:dx);
      let b=planes[0][p],g=planes[1]?.[p]||0,r=planes[2]?.[p]||0;
      switch(key>>>1) {
        case 0: break;
        case 1: b+=g;r+=g;break;
        case 2: g+=b;r+=g;break;
        case 3: g+=r;b+=g;break;
        case 4: b+=r;g+=b;r+=g;break;
        case 5: b+=r;g+=b;break;
        case 6: b+=g;break;
        case 7: g+=b;break;
        case 8: r+=g;break;
        case 9: r+=b;g+=r;b+=g;break;
        case 10: b+=r;g+=r;break;
        case 11: g+=b;r+=b;break;
        case 12: r+=b;g+=r;break;
        case 13: b+=g;r+=b;g+=r;break;
        case 14: g+=r;b+=g;r+=b;break;
        case 15: r+=2*b;g+=2*b;break;
        default: fail('TLG6 颜色滤镜无效');
      }
      rgba[i+2]=predict(i+2,x,y,avg)+b;
      rgba[i]=planes.length===1?rgba[i+2]:predict(i,x,y,avg)+r;
      rgba[i+1]=planes.length===1?rgba[i+2]:predict(i+1,x,y,avg)+g;
      rgba[i+3]=planes.length===4?predict(i+3,x,y,avg)+planes[3][p]:255;
    }
  }
}
async function decodeTlg(bytes,signal) {
  let pos=0;
  function take(n) {
    tlgCheck(pos+n<=bytes.length);
    const chunk=bytes.subarray(pos,pos+n);pos+=n;return chunk;
  }
  const uint=()=>take(4).readUInt32LE(0);
  let mark=take(11).toString('latin1');
  if(mark==='TLG0.0\0sds\x1a') {bytes=take(uint());pos=0;mark=take(11).toString('latin1');}
  tlgCheck(/^TLG[56]\.0\x00raw\x1a$/.test(mark));
  const v6=mark[3]==='6', channels=take(1)[0];
  tlgCheck(channels===3 || channels===4 || (v6 && channels===1));
  if(v6) tlgCheck(take(3).readUIntLE(0,3)===0);
  const width=uint(),height=uint(),stride=width*4;
  tlgCheck(width && height && width<=32768 && height<=32768 && width*height<=40000000);
  const header=Buffer.from('P7\nWIDTH '+width+'\nHEIGHT '+height+'\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n');
  const output=Buffer.alloc(header.length+stride*height),rgba=output.subarray(header.length);
  header.copy(output);
  const history={bytes:Buffer.alloc(4096),at:0};
  const block=v6?8:uint();
  tlgCheck(block>0);
  let filters;
  if(v6) {
    uint(); // Advertised max bits per channel; work directly in the input buffer.
    for(let i=0;i<4096;i++) history.bytes[i]=(i&4) ? (i>>>3)&15 : i>>>7;
    filters=slide(history,take(uint()),Math.ceil(width/8)*Math.ceil(height/8));
  } else take(4*Math.ceil(height/block));
  let lastTick=0;
  for(let row=0;row<height;row+=block) {
    if(row-lastTick>=64) {await new Promise(resolve=>setImmediate(resolve));lastTick=row;}
    signal?.throwIfAborted();
    const rows=Math.min(block,height-row),pixels=rows*width,planes=[];
    for(let c=0;c<channels;c++) {
      if(v6) {
        const bits=uint();tlgCheck(bits>0 && bits<0x40000000);
        planes.push(tlgResiduals(take(Math.ceil(bits/8)),bits,pixels));
      } else {
        const raw=take(1)[0], input=take(uint());
        tlgCheck(raw===0 || (raw===1 && input.length===pixels));
        planes.push(raw ? input : slide(history,input,pixels));
      }
    }
    if(v6) {composeTlg6(rgba,planes,filters,width,row,rows);continue;}
    for(let y=0;y<rows;y++) {
      let r=0,g=0,b=0,a=0;
      for(let x=0;x<width;x++) {
        const i=y*width+x, off=row*stride+i*4,top=off-stride;
        g+=planes[1][i];r+=planes[2][i]+planes[1][i];b+=planes[0][i]+planes[1][i];
        rgba[off]=r+(rgba[top]||0);rgba[off+1]=g+(rgba[top+1]||0);rgba[off+2]=b+(rgba[top+2]||0);
        if (channels===4) {a+=planes[3][i];rgba[off+3]=a+(rgba[top+3]||0);} else rgba[off+3]=255;
      }
    }
  }
  return {output,rgba,width,height};
}

// Encode straight alpha directly; this also retains RGB for transparent pixels.
function pngChunk(kind, bytes) {
  const header=Buffer.alloc(8),end=Buffer.alloc(4);
  header.writeUInt32BE(bytes.length);header.write(kind,4);
  end.writeUInt32BE(crc32(bytes,crc32(header.subarray(4))));
  return [header,bytes,end];
}
async function rgbaPng({width,height,rgba}, signal) {
  const stride=width*4,filtered=Buffer.allocUnsafe((stride+1)*height);
  for (let y=0;y<height;y++) {
    if (!(y%256)) { await new Promise(resolve=>setImmediate(resolve));signal?.throwIfAborted(); }
    const at=y*stride,offset=at+y;
    filtered[offset]=1; // PNG Sub
    rgba.copy(filtered,offset+1,at,at+4);
    for (let i=4;i<stride;i++) filtered[offset+1+i]=rgba[at+i]-rgba[at+i-4];
  }
  const hdr=Buffer.alloc(13);hdr.writeUInt32BE(width);hdr.writeUInt32BE(height,4);hdr[8]=8;hdr[9]=6;
  const compressed=await compress(filtered,{level:3});signal?.throwIfAborted();
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),...pngChunk('IHDR',hdr),
    ...pngChunk('IDAT',compressed),...pngChunk('IEND',Buffer.alloc(0))]);
}

// Interpolate premultiplied color to prevent halos at the edges of layer masks.
async function resizeLayer(src,target,signal) {
  const {width:w,height:h,rgba:data}=src,{width,height}=target;
  if (width===w && height===h) return src;
  const rgba=Buffer.alloc(width*height*4);
  for (let y=0;y<height;y++) {
    if (!(y%64)) {await new Promise(resolve=>setImmediate(resolve));signal?.throwIfAborted();}
    const fy=Math.max(0,Math.min(h-1,(y+0.5)*h/height-0.5)),y0=Math.floor(fy),dy=fy-y0;
    const row=y0*w*4,below=Math.min(y0+1,h-1)*w*4;
    for (let x=0;x<width;x++) {
      const fx=Math.max(0,Math.min(w-1,(x+0.5)*w/width-0.5)),x0=Math.floor(fx),dx=fx-x0;
      const x1=Math.min(x0+1,w-1),i=row+4*x0,j=row+4*x1,k=below+4*x0,l=below+4*x1;
      const a=(1-dx)*(1-dy)*data[i+3],b=dx*(1-dy)*data[j+3],c=(1-dx)*dy*data[k+3],d=dx*dy*data[l+3];
      const alpha=a+b+c+d,base=4*(y*width+x);
      if (alpha>0) for(let q=0;q<3;q++) rgba[base+q]=Math.round((a*data[i+q]+b*data[j+q]+c*data[k+q]+d*data[l+q])/alpha);
      rgba[base+3]=Math.round(alpha);
    }
  }
  return {width,height,rgba};
}
async function transcode(ctx,source,spec,ext,output,item,scratch) {
  let args;
  if (item.color) {
    if (spec.folder!=='bg' || !/^#[\da-f]{6}$/i.test(item.color)) fail('纯色背景格式错误');
    args = ['-f','lavfi','-i','color=c=0x'+item.color.slice(1)+':s=2x2,format=rgb24'];
  } else if (ext==='.tlg') {
    const decoded=await decodeTlg(await fsp.readFile(source),ctx.signal);
    const size=pictureSize(spec,ctx.config,item,decoded.width,decoded.height);
    if (spec.ext==='.png' && !item.transparency && !(item.cells>1) && size.width*size.height<=12000000) {
      const pixels=await resizeLayer(decoded,size,ctx.signal);
      await fsp.writeFile(output,await rgbaPng(pixels,ctx.signal),{flag:'wx'});
      return;
    }
    const pam=path.join(scratch,'source.pam');
    await fsp.writeFile(pam,decoded.output,{flag:'wx'});
    args=input(pam,'pam_pipe');
  } else args=input(source,demuxers[spec.type].get(ext));
  if (spec.type==='image') {
    if (!item.color && (item.transparency || item.cells>1)) args=await sprite(ctx,item,args,scratch,ext);
    args.push(...encodePicture(ctx,spec,output,item));
  } else if(spec.type==='video') {
    args.push('-map','0:V:0','-map','0:a:0?','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-c:v','libx264','-pix_fmt','yuv420p','-crf','19','-preset','veryfast','-c:a','aac','-b:a','160k','-ac','2','-movflags','+faststart',output);
  } else {
    args.push('-map','0:a:0','-vn','-c:a',codecs.get(spec.ext),'-ac','2','-ar','44100',output);
  }
  await runFfmpeg(ctx,args,spec.type);
  await inspect(output,false);
}

// Ogg Opus is already playable in the editor and the Windows player. Only
// explicit .opus sources opt in; .ogg input still targets Vorbis for legacy PyMO.
function isOpus(b) {
  return b.length>=83 && b.toString('latin1',0,4)==='OggS' && b[4]===0 && b[5]===2 &&
    b[26]===1 && b[27]===19 && b.toString('latin1',28,36)==='OpusHead' &&
    b[36]===1 && (b[37]===1 || b[37]===2) && b[46]===0 && b.toString('latin1',47,51)==='OggS' &&
    b[51]===0 && b[73]>0 && b.toString('latin1',74+b[73],82+b[73])==='OpusTags';
}
async function compatibleAudio(source,ext) {
  const fd=await fsp.open(source,'r');
  try {
    const b=Buffer.alloc(512), {bytesRead}=await fd.read(b,0,b.length,0);
    if (bytesRead<16) return false;
    if (ext==='.opus') return isOpus(b.subarray(0,bytesRead));
    if (ext==='.ogg') return b.toString('ascii',0,4)==='OggS' && b.includes('\x01vorbis');
    if (ext==='.wav') return bytesRead>44 && b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,16)==='WAVEfmt ' && b.readUInt16LE(20)===1 && b.readUInt16LE(34)===16;
    if (ext==='.flac') return b.toString('ascii',0,4)==='fLaC';
    if (ext==='.mp3') return b.toString('ascii',0,3)==='ID3' || (b.readUInt16BE(0)&0xffe0)===0xffe0;
    return false;
  } finally { await fd.close(); }
}

// Always write to private scratch space, then publish via COPYFILE_EXCL.
async function add(ctx, spec, source, requestedName, item={}) {
  const ext = source ? path.extname(source).toLowerCase() : '';
  if (!item.color && !allowed(spec,ext)) fail('不支持此类素材的文件格式：' + (ext || '无后缀'));
  const name = component(requestedName);
  component(name + spec.ext);
  if (name.includes(',')) fail('PyMO 素材名不能包含半角逗号');
  const info=source ? await inspect(source,false) : null;
  if (spec.type==='image' && info?.size>128*1024*1024) fail('图片文件超过 128 MB');
  const dir=await destination(ctx,spec.folder,name);
  const filename=name+spec.ext, target=path.join(dir,filename);
  let from=source, scratch;
  try {
    const preserveOpus=ext==='.opus' && spec.ext==='.ogg' && await compatibleAudio(source,ext);
    const preservePng=ctx.resolved && spec.type==='image' && ext==='.png' && spec.ext===ext && !item.transparency && !(item.cells>1) && await samePng(source,spec,ctx.config,item);
    if (!preservePng && !preserveOpus && (spec.type==='image' || ext!==spec.ext || (ctx.resolved && (spec.type==='video' || !await compatibleAudio(source,ext))))) {
      await inspect(dir,true);
      scratch=await fsp.mkdtemp(path.join(dir,'.pymo-import-'));
      from=path.join(scratch,'media'+spec.ext);
      if (spec.type==='image' && process.versions.electron && require('electron').nativeImage && pictures.includes(ext) && !item.transparency && !(item.cells>1)) {
        await fsp.writeFile(from,await picture(source,spec,ctx.config,item),{flag:'wx'});
      } else await transcode(ctx,source,spec,ext,from,item,scratch);
    }
    await inspect(dir,true);
    ctx.signal?.throwIfAborted();
    await fsp.copyFile(from,target,fs.constants.COPYFILE_EXCL);
    ctx.names.get(spec.folder).add(name.toUpperCase());
    ctx.added.push(spec.folder+'/'+filename);
  } finally {
    if (scratch) {
      for(const file of [from,path.join(scratch,'sprite.pam'),path.join(scratch,'source.pam')]) {
        await fsp.unlink(file).catch(e=>{if(e.code!=='ENOENT') ctx.issues.push('无法清理临时文件：'+describe(e));});
      }
      await fsp.rmdir(scratch).catch(()=>ctx.issues.push('无法清理临时目录：'+scratch));
    }
  }
}

async function locate(ctx, spec, raw) {
  const parts = relativeParts(raw);
  const filename = parts.pop();
  const inputExt = path.extname(filename).toLowerCase();
  if (inputExt && !allowed(spec, inputExt)) fail('该分类不支持扩展名 ' + inputExt);
  const dirPaths = [parts];
  if (!parts.length) for (const folder of spec.dirs) dirPaths.push([folder], ['data',folder]);
  else if (parts[0].toLowerCase() !== 'data') dirPaths.push(['data',...parts]);
  const matches = [];
  for (const pieces of dirPaths) {
    const dir = path.join(ctx.sourceRoot, ...pieces);
    let entries = ctx.directories.get(dir);
    if (!entries) {
      try {
        await inspect(dir, true);
        entries = await fsp.readdir(dir, {withFileTypes:true});
      } catch (e) { if (e.code === 'ENOENT') entries = []; else throw e; }
      ctx.directories.set(dir, entries);
    }
    const found = entries.filter(entry => {
      if (entry.isDirectory()) return false;
      if (inputExt) return entry.name.toUpperCase() === filename.toUpperCase();
      const {name,ext} = path.parse(entry.name);
      return name.toUpperCase() === filename.toUpperCase() && allowed(spec, ext.toLowerCase());
    });
    for (const item of found) matches.push(path.join(dir, item.name));
    if (pieces === parts && found.length) break;
  }
  if (!matches.length) fail('未找到静态素材，请检查源目录或手动导入');
  if (matches.length > 1) fail('有多个匹配的素材，请指定完整相对路径和扩展名');
  return matches[0];
}

async function run(args, mode) {
  const added = [], issues = [];
  const {signal,onProgress}=args;
  const ctx = { added, issues, signal, resolved:mode==='resolved', names:new Map(), directories:new Map(), config:args.config || {} };
  const items = mode==='resolved' ? args.items : mode==='migrate' ? args.assets : args.paths;
  signal?.throwIfAborted();
  try {
    if (!Array.isArray(items)) fail('素材列表无效');
    ctx.root = absolute(args.root);
    await inspect(ctx.root, true);
    if (mode==='migrate') { ctx.sourceRoot = absolute(args.sourceRoot); await inspect(ctx.sourceRoot, true); }
    if (mode==='files') ctx.spec = resource(args.folder, ctx.config);
  } catch (e) { return { added, issues:[describe(e)] }; }
  async function processItem(item,ctx) {
    signal?.throwIfAborted();
    const raw = mode==='resolved' ? item?.path : mode==='migrate' ? item?.source : item;
    const display = item?.source || (typeof raw==='string' ? raw : item?.name || '未知素材');
    try {
      const spec = ctx.spec || resource(item?.folder,ctx.config);
      const source = item?.color ? null : mode==='migrate' ? await locate(ctx,spec,raw) : absolute(raw);
      await add(ctx,spec,source,mode==='files' ? path.parse(source).name : item.name,mode==='files'?{}:item);
    } catch (e) { signal?.throwIfAborted(); ctx.issues.push(display + '：' + describe(e)); }
  }
  // Automatic imports can contain tens of thousands of short voice clips.
  // Initialize each destination serially and batch independent Opus copies only.
  for (let i=0;i<items.length;) {
    const first=items[i],batch=[],unique=new Set();
    if (mode==='resolved' && ctx.names.has(first?.folder) && ['voice','bgm'].includes(first.folder)) {
      for (const item of items.slice(i,i+6)) {
        if (item?.folder!==first.folder || typeof item.name!=='string' || !/\.opus$/i.test(item.path)) break;
        const key=item.name.toUpperCase();
        if (unique.has(key)) break;
        unique.add(key);batch.push(item);
      }
    }
    if (batch.length<2) {
      await processItem(first,ctx);
      i++;
      onProgress?.(i,items.length,first);
      continue;
    }
    // All file handles must have closed before cancellation removes the stage.
    const results=await Promise.allSettled(batch.map(async item=>{
      const local={...ctx,added:[],issues:[]};
      await processItem(item,local);return local;
    }));
    for (const result of results) {
      if (result.status==='rejected') throw result.reason;
      added.push(...result.value.added);issues.push(...result.value.issues);
      const item=items[i++];onProgress?.(i,items.length,item);
    }
  }
  signal?.throwIfAborted();
  return { added, issues };
}

// Work on a private preview copy only when the system decoder failed.
async function transcodePreview({source,output,signal}) {
  signal?.throwIfAborted();
  const ext=path.extname(source).toLowerCase();
  const type=Object.keys(demuxers).find(k=>demuxers[k].has(ext));
  const suffix={image:'.png',audio:'.wav',video:'.webm'}[type];
  if (!suffix || path.extname(output)!==suffix) fail('不支持该预览格式。');
  const info=await inspect(source,false);
  if (type==='image' && info.size>128*1024*1024) fail('预览图片超过 128 MB。');
  const ctx={config:{},signal};
  if (type==='video') {
    const args=input(source,demuxers.video.get(ext));
    args.push('-map','0:V:0','-map','0:a:0?',
      '-vf',"scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
      '-c:v','libvpx','-deadline','realtime','-cpu-used','6','-threads','4','-b:v','2500k','-pix_fmt','yuv420p',
      '-c:a','libopus','-b:a','128k','-ac','2','-f','webm',output);
    await runFfmpeg(ctx,args,type);
  } else {
    await transcode(ctx,source,resource(type==='image'?'system':'se',{}),ext,output,{},path.dirname(output));
  }
  signal?.throwIfAborted();
}

async function importFiles(args = {}) { return run(args,'files'); }
async function migrate(args = {}) { return run(args,'migrate'); }
async function importResolved(args = {}) { return run(args,'resolved'); }
module.exports = { importFiles, migrate, importResolved, extensions, transcodePreview, findFfmpeg, ffmpegMissing };
