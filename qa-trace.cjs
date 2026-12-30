'use strict';
const fs=require('node:fs'), p=require('node:path'), {spawnSync}=require('node:child_process');
const sdk=p.resolve(process.argv[2] || 'renpy-8.6.2-sdk');
const dir=p.resolve(__dirname,'trace-qa'),game=p.join(dir,'game');
fs.mkdirSync(game,{recursive:true});
fs.copyFileSync('studio/pymo_trace.rpy',p.join(game,'pymo_trace.rpy'));
fs.copyFileSync('studio/defaults/canvas.png',p.join(game,'station.png'));
fs.copyFileSync('studio/defaults/guide.png',p.join(game,'rin.png'));
const wav=Buffer.alloc(1644);
wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);
wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(1600,40);
fs.writeFileSync(p.join(game,'silence.wav'),wav);
fs.writeFileSync(p.join(game,'script.rpy'),[
 'define config.save_directory = None',
 'define config.developer = False',
 'label start:',
 '    $ view = "".join(["station", ".png"])',
 '    scene expression view',
 '    $ actor = "{}{}".format("rin", ".png")',
 '    show expression actor',
 '    $ clip = "".join(["silence", ".wav"])',
 '    play sound clip',
 '    voice clip',
 '    $ renpy.quit()',
].join('\n'));
const trace=p.join(game,'pymo-trace.jsonl');
fs.writeFileSync(trace,'');
const run=spawnSync(p.join(sdk,'lib','py3-windows-x86_64','python.exe'),[p.join(sdk,'renpy.py'),dir],{windowsHide:true,cwd:dir,encoding:'utf8',timeout:18000, env:{...process.env,RENPY_SKIP_MAIN_MENU:'1',RENPY_DISABLE_SOUND:'1',RENPY_RENDERER:'angle2',RENPY_PATH_TO_SAVES:p.join(dir,'saves')}});
console.log(run.status,run.error,run.stdout.slice(-800),run.stderr.slice(-800));
const rows=fs.readFileSync(trace,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
console.log(rows);
const assert=require('node:assert/strict');
assert.equal(run.status,0);
assert.deepEqual(rows.map(x=>x[3]),['station.png','rin.png','silence.wav','silence.wav']);
require('./studio/auto-import').importGame({paths:[game],directory:true,parent:p.resolve('trace-output'),extras:false,mode:'trace'}).then(({summary,project})=>{
  console.log(summary.counts,summary.hybrid);
  assert.equal(summary.hybrid.observed,4);
  for(const key of ['chara','bg','se','voice']) assert.equal(summary.counts[key],1);
  for(const op of ['#bg station,','#chara 0,rin,','#vo silence','#se silence,']) assert.ok(project.scripts.script.includes(op),op);
});
