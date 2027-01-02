'use strict';
// node build.cjs --smoke uses an isolated sample app, installation and uninstall.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const {compileInstaller} = require('./tools/build-setup.cjs');
const release = require('./studio/release-version');
const smoke = process.argv.includes('--smoke');
const product = 'PyMO Studio';
const exeName = product + '.exe';
const modules = path.join(__dirname, 'node_modules');
const dist = path.join(modules, 'electron', 'dist');
const languages = ['en-US','en-GB','zh-CN','zh-TW','ja','ko','fr','de','es','ru','pt-BR','it'];
const deps = ['iconv-lite', 'safer-buffer', 'fflate', 'seek-bzip', 'resedit', 'pe-library', 'pngjs'];

function run(command, args, cwd, timeout = 180000) {
  const result = spawnSync(command, args, {cwd, windowsHide:true, encoding:'utf8', timeout});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(path.basename(command) + ' failed (' + result.status + '):\n'
    + result.stdout + '\n' + result.stderr);
  return result.stdout;
}

function makeSample(src) {
  fs.mkdirSync(src);
  fs.copyFileSync(path.join(__dirname,'studio','package.json'),path.join(src,'package.json'));
  const ico = path.join(__dirname,'studio','app.ico');
  fs.copyFileSync(ico, path.join(src,'app.ico'));
  fs.writeFileSync(path.join(src,'main.js'), [
    "const {app} = require('electron');",
    "const fs = require('fs'), path = require('path'), iconv = require('iconv-lite'), f = require('fflate');",
    "const root = path.dirname(process.execPath);",
    "fs.mkdirSync(path.join(root,'user-data'),{recursive:true});",
    "app.setPath('userData', path.join(root, 'user-data'));",
    "app.disableHardwareAcceleration();",
    "app.whenReady().then(() => {",
    "  const b = f.unzlibSync(f.zlibSync(iconv.encode('测试', 'gbk')));",
    "  fs.writeFileSync(path.join(root, 'launch.txt'), iconv.decode(Buffer.from(b), 'gbk') + ':' + app.getVersion());",
    "  app.quit();",
    "}).catch(() => app.exit(1));"
  ].join('\n'));
}

async function writeApplication(src, staging, target) {
  const source = path.join(staging,'app');
  fs.cpSync(src,source,{recursive:true,filter(file) {
    return file!==path.join(src,'eden') && file!==path.join(src,'help') && !['node_modules','.git','Thumbs.db','.DS_Store'].includes(path.basename(file));
  }});
  for (const dep of deps) fs.cpSync(path.join(modules,dep),path.join(source,'node_modules',dep),{recursive:true});
  const archive = path.join(target,'resources','app.asar');
  fs.mkdirSync(path.dirname(archive),{recursive:true});
  if (!smoke) {
    // Windows HTML Help needs a real local file outside both ASAR archives.
    const help = path.join(target,'resources','help');
    fs.mkdirSync(help,{recursive:true});
    for (const file of ['PyMO-Studio.chm','index.html']) {
      const input = path.join(src,'help',file);
      assert(fs.statSync(input).size > 10000, 'Missing manual: '+file);
      fs.copyFileSync(input,path.join(help,file));
    }
    // The player exports app.asar. Keep example projects in Studio only.
    const eden = path.join(src,'eden');
    const examples = path.join(target,'resources','eden.asar');
    fs.mkdirSync(path.join(source,'eden'),{recursive:true});
    fs.copyFileSync(path.join(eden,'icon.png'),path.join(source,'eden','icon.png'));
    const sample = await asar.createPackage(eden,examples);
    if (sample && !sample.closed) await require('node:stream/promises').finished(sample);
    for (const f of ['gameconfig.txt','CREDITS.txt','script/start.txt','icon.png','bg/title.png','bgm/m0.ogg'])
      assert(asar.extractFile(examples,f).equals(fs.readFileSync(path.join(eden,f))));
  }
  // asar v3 resolves with an ending stream. Wait for close before reading the archive.
  const output = await asar.createPackage(source,archive);
  if (output && !output.closed) await require('node:stream/promises').finished(output);
  const meta = JSON.parse(asar.extractFile(archive,'package.json').toString('utf8'));
  for (const file of [meta.main,'app.ico',...deps.map(d=>path.join('node_modules',d,'package.json')),
    ...(smoke ? [] : ['preload.js','icon.png'])]) {
    assert(asar.statFile(archive,file).size > 0,'Missing packaged file: ' + file);
  }
  assert.equal(meta.version,release.version,'Packaged version does not match Studio');
  assert.equal(meta.version,require('./package.json').version,'Root and Studio versions differ');
}

async function writeExecutable(src, target) {
  if (!smoke) await require('./tools/project-icons.cjs')(path.join(target, 'resources'));
  const R = await import('resedit');
  const input = fs.readFileSync(path.join(dist,'electron.exe'));
  assert.equal(input.readUInt16LE(input.readUInt32LE(0x3c)+4),0x8664,'Expected Electron x64');
  const pe = R.NtExecutable.from(input,{ignoreCert:true});
  const res = R.NtExecutableResource.from(pe);
  const icons = R.Data.IconFile.from(fs.readFileSync(path.join(src,'app.ico'))).icons.map(i=>i.data);
  const groups = R.Resource.IconGroupEntry.fromEntries(res.entries);
  assert(groups.length && icons.length,'Missing executable or application icons');
  for (const group of groups) R.Resource.IconGroupEntry.replaceIconsForResource(res.entries,group.id,group.lang,icons);
  const versions = R.Resource.VersionInfo.fromEntries(res.entries);
  assert(versions.length,'Missing Electron version resource');
  for (const info of versions) {
    for (const locale of info.getAllLanguagesForStringValues()) {
      info.setFileVersion(release.windows,locale.lang);
      info.setProductVersion(release.windows,locale.lang);
      info.setStringValues(locale,{
        CompanyName:'Azure Production', ProductName:product, FileDescription:product+' · 视觉小说创作工作台',
        OriginalFilename:exeName, InternalName:exeName, ProductVersion:release.display, FileVersion:release.windows,
        LegalCopyright:'PyMO Studio © 2026–2027 Azure Production By KonataLover'
      });
      info.removeStringValue(locale,'SquirrelAwareVersion');
    }
    info.outputToResourceEntries(res.entries);
  }
  res.outputResource(pe);
  fs.writeFileSync(path.join(target,exeName),Buffer.from(pe.generate()));
}

function writeHelp(src, staging, target) {
  const csc = path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const metadata = path.join(staging,'version.cs');
  fs.writeFileSync(metadata, [
    '[assembly:System.Reflection.AssemblyVersion("'+release.windows+'")]',
    '[assembly:System.Reflection.AssemblyFileVersion("'+release.windows+'")]',
    '[assembly:System.Reflection.AssemblyInformationalVersion("'+release.display+'")]',
  ].join('\n'));
  run(csc, ['/nologo','/target:winexe','/optimize+','/codepage:65001','/platform:x64',
    '/win32icon:'+path.join(src,'app.ico'), '/out:'+path.join(target,'PyMO Studio Help.exe'),
    ...['PyMO-Studio.chm','index.html'].map(name=>'/resource:'+path.join(src,'help',name)+','+name),
    path.join(__dirname,'tools','Help.cs'),metadata],staging);
  run(csc, ['/nologo','/target:exe','/optimize+','/codepage:65001','/platform:x64',
    '/win32icon:'+path.join(src,'app.ico'), '/out:'+path.join(target,'pymo-agent.exe'),
    path.join(__dirname,'tools','Agent.cs'),metadata],staging);
  const skill = fs.readFileSync(path.join(src,'pymo-studio','SKILL.md'));
  fs.writeFileSync(path.join(target,'pymo-studio-skill.zip'),require('fflate').zipSync({'pymo-studio/SKILL.md':skill}));
  const agent = path.join(target,'pymo-agent.exe');
  assert.deepEqual(JSON.parse(run(agent,['--version'],staging)),{
    version:release.version, displayVersion:release.display,
  });
}

function copyRuntime(target) {
  if (!smoke) {
    const exe = process.env.PYMO_FFMPEG || process.env.PATH.split(path.delimiter)
      .filter(d=>path.isAbsolute(d)).map(d=>path.join(d,'ffmpeg.exe')).find(f=>fs.existsSync(f));
    assert(exe && fs.statSync(exe).isFile(), 'Set PYMO_FFMPEG to the static Gyan Windows ffmpeg.exe');
    const tools = path.join(target,'resources','tools');
    fs.mkdirSync(tools,{recursive:true});
    fs.copyFileSync(exe,path.join(tools,'ffmpeg.exe'));
    for (const [vendor, names] of Object.entries({
      'vendor-cpymo': ['cpymo-tool.exe','CPyMO-AGPL-3.0.txt','CPyMO-README.txt','CPyMO-tool-source.zip'],
      'vendor-yukimi': ['ykmc.exe','libpymo.ykm','CPyMO-LICENSE.txt','YukimiScript-NOTICES.txt','YukimiScript-LICENSE.txt'],
    })) for (const file of names) fs.copyFileSync(path.join(__dirname,vendor,file),path.join(tools,file));
    for (const f of ['LICENSE','README.txt']) fs.copyFileSync(path.resolve(path.dirname(exe),'..',f),path.join(tools,'FFmpeg-'+f));
    console.log(run(path.join(tools,'ffmpeg.exe'),['-version'],tools).split('\n')[0]);
  }
  for (const entry of fs.readdirSync(dist,{withFileTypes:true})) {
    if (entry.name === 'electron.exe' || entry.name === 'locales' || entry.name.endsWith('.log')) continue;
    fs.cpSync(path.join(dist,entry.name),path.join(target,entry.name),{
      recursive:true, filter:file=>path.basename(file)!=='default_app.asar'
    });
  }
  fs.mkdirSync(path.join(target,'locales'),{recursive:true});
  for (const locale of languages) {
    const file = path.join('locales',locale+'.pak');
    fs.copyFileSync(path.join(dist,file),path.join(target,file));
  }
}

async function verifySmoke(staging, setup, version) {
  const installed = path.join(staging,'安装验证');
  run(setup,['/S'],staging);
  const exe = path.join(installed,exeName);
  assert(fs.existsSync(exe),'Setup did not install the executable');
  // On Windows, wait for Electron's child processes as well as the browser
  // process. Otherwise a still-exiting child can hold an installed DLL open.
  run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$proc = Start-Process -FilePath '.\\PyMO Studio.exe' -Wait -PassThru; exit $proc.ExitCode"],installed,30000);
  assert.equal(fs.readFileSync(path.join(installed,'launch.txt'),'utf8'),'测试:'+version);
  const game = path.join(installed,'resources','game','gameconfig.txt');
  fs.mkdirSync(path.dirname(game),{recursive:true});
  fs.writeFileSync(game,'gametitle,保留工程');
  const uninstaller = path.join(installed,'Uninstall.exe');
  run(uninstaller,['/S'],staging);
  // The uninstaller relaunches from a temporary copy to remove its original EXE.
  const until = Date.now()+15000;
  while (Date.now()<until && [uninstaller,exe,path.join(installed,'resources','app.asar')].some(fs.existsSync)) {
    await require('node:timers/promises').setTimeout(100);
  }
  assert(!fs.existsSync(uninstaller),'Uninstall left the uninstaller behind');
  assert(!fs.existsSync(exe),'Uninstall left the application executable behind');
  assert(!fs.existsSync(path.join(installed,'resources','app.asar')),'Uninstall left app.asar behind');
  assert.equal(fs.readFileSync(game,'utf8'),'gametitle,保留工程');
  console.log('Smoke passed: silent install, packaged Electron launch, GBK + compression, uninstall, project preservation.');
}

async function build() {
  assert.equal(process.platform,'win32','Run this build on Windows');
  const staging = fs.mkdtempSync(path.join(__dirname,'.win-build-'));
  try {
    const src = smoke ? path.join(staging,'sample') : path.join(__dirname,'studio');
    if (smoke) makeSample(src);
    const target = path.join(staging,product);
    console.log('Packing application and runtime modules...');
    await writeApplication(src,staging,target);
    copyRuntime(target);
    await writeExecutable(src,target);
    if (!smoke) writeHelp(src,staging,target);
    const setup = path.join(staging,'PyMO-Studio-'+release.artifact+'-Setup-x64.exe');
    console.log('Compiling Chinese per-user installer ('+release.display+')...');
    compileInstaller({staging,target,setup,smoke});
    if (smoke) return await verifySmoke(staging,setup,release.version);
    const outputs = process.env.PYMO_OUTPUT_ROOT || path.resolve(__dirname,'..','outputs');
    fs.mkdirSync(outputs,{recursive:true});
    const dest = path.join(outputs,product);
    // Do not erase an existing build: users may have placed projects alongside it.
    fs.cpSync(target,dest,{recursive:true});
    const outSetup = path.join(outputs,path.basename(setup));
    fs.renameSync(setup,outSetup);
    console.log(path.join(dest,exeName)+'\n'+outSetup);
  } finally {
    const temp = fs.realpathSync(staging);
    if (!process.argv.includes('--keep') && path.dirname(temp) === fs.realpathSync(__dirname) && /^\.win-build-[a-zA-Z0-9]{6}$/.test(path.basename(temp))) {
      fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:300});
    }
  }
}

build().catch(error=>{console.error(error);process.exitCode=1;});
