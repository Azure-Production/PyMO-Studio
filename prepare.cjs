const fs=require('node:fs'),sharp=require('sharp'),path=require('node:path');
const under=x=>path.join(__dirname,'studio',x);
async function prepareBrand(){
 const ico=(await import('png-to-ico')).default;
 const mascot=under('brand/mascot.png');
 const icons=await Promise.all([16,20,24,32,40,48,64,96,128,256].map(size=>
  sharp(mascot).resize(size,size,{fit:'contain',background:'transparent'}).png().toBuffer()));
 fs.writeFileSync(under('icon.png'),icons.at(-1));
 fs.writeFileSync(under('app.ico'),await ico(icons));

 // The supplied 1607 px lockup has a transparent gap at x=632…676.
 // Preserve the mascot and the original antialiased letter edges in both themes.
 for(const [name,split] of [['lockup',654],['wordmark',0]]){
  const {data,info:{width,height,channels}}=await sharp(under('brand/'+name+'.png'))
   .ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(split&&width!==1607)throw Error('请核对组合标志的文字起始位置。');
  for(let y=0;y<height;y++)for(let x=split;x<width;x++){
   const i=(y*width+x)*channels;
   if(data[i+3])data[i]=data[i+1]=data[i+2]=255;
  }
  await sharp(data,{raw:{width,height,channels}}).png().toFile(under('brand/'+name+'-dark.png'));
 }
 const canvas=await sharp(path.join(__dirname,'art','canvas.svg')).png().toBuffer();
 fs.writeFileSync(under('defaults/canvas.png'),canvas);
 const lockup=await sharp(under('brand/lockup-dark.png')).resize(600).png().toBuffer();
 await sharp(canvas).composite([{input:lockup,left:340,top:200}]).png().toFile(under('defaults/splash.png'));
 // Keep the guide above the message panel even on a 320 x 240 stage.
 const guide=await sharp(mascot).resize(436).png().toBuffer();
 await sharp({create:{width:436,height:702,channels:4,background:'transparent'}})
  .composite([{input:guide,left:0,top:66}]).png().toFile(under('defaults/guide.png'));
}
async function run(){
 fs.copyFileSync('LICENSE',under('LICENSE'));
 const sys=under('defaults/system');fs.mkdirSync(sys,{recursive:true});
 await prepareBrand();
 const tile=async(name,w,h,color,design='')=>sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+color+'"/>'+design+'</svg>')).png().toFile(path.join(sys,name+'.png'));
 await tile('message',1280,174,'#12203adf','<path stroke="#7de5f4" stroke-width="3" d="M0 1H1280"/>');
 await tile('menu',600,400,'#182846e8');await tile('option',580,232,'#0f1e37d9');
 await tile('name',220,62,'#304981f2');await tile('sel_highlight',580,42,'#3962b5ed');
 await tile('message_cursor',28,28,'none','<path fill="#a9f5ff" d="M3 8L14 22 25 8Z"/>');
 fs.copyFileSync('node_modules/lucide/dist/umd/lucide.min.js',under('icons.js'));
 if(fs.existsSync('pymo-research/LICENSE'))fs.copyFileSync('pymo-research/LICENSE',under('PYMO-LICENSE.txt'));
 const compact=under('defaults/s60');fs.mkdirSync(compact,{recursive:true});
 const mobile=async(name,w,h,fill,design='')=>sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+fill+'"/>'+design+'</svg>')).png().toFile(path.join(compact,name+'.png'));
 for (const [name,w,h,fill,design] of [
  ['message',320,96,'#081833e3','<rect x=".5" y=".5" width="319" height="95" fill="none" stroke="#23b2ed"/>'],
  ['name',104,28,'#254987ed','<rect x=".5" y=".5" width="103" height="27" fill="none" stroke="#23b2ed"/>'],
  ['option',250,145,'#0d2349ee','<rect x=".5" y=".5" width="249" height="144" fill="none" stroke="#4f9cd3"/>'],
  ['sel_highlight',142,19,'#286eb2ee'],['menu',248,162,'#0d2349ee'],
  ['message_cursor',13,16,'none','<path fill="#a9f5ff" d="M1 3H12L6.5 14Z"/>']
 ]) await mobile(name,w,h,fill,design);
 const paths=['iconv-lite','safer-buffer','fflate','seek-bzip','commander','lucide','@codemirror/view','@codemirror/state','@codemirror/autocomplete','@codemirror/search','@codemirror/commands','@codemirror/language','@codemirror/lint','@lezer/common','@lezer/highlight','@lezer/lr','crelt','style-mod','w3c-keyname','@marijn/find-cluster-break'];
 paths.push('resedit','pe-library','pngjs');
 fs.writeFileSync(under('NOTICES.txt'),paths.map(pkg=>{let f='node_modules/'+pkg;let fn=fs.readdirSync(f).find(x=>/^licen[cs]e/i.test(x));return pkg+'\n'+(fn?fs.readFileSync(f+'/'+fn,'utf8'):JSON.parse(fs.readFileSync(f+'/package.json')).license)}).join('\n\n'));
 if(fs.existsSync('editor.mjs'))require('esbuild').buildSync({entryPoints:['editor.mjs'],bundle:true,minify:true,outfile:under('editor.js'),format:'iife',target:'chrome132'});
}
run().catch(e=>{console.error(e);process.exitCode=1});
