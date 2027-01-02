'use strict';
// Build the two WPF programs with Windows' own .NET Framework compiler.
// The installer is self-contained; the uninstaller carries only the file list and UI.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {path7za} = require('7zip-bin');
const {parseReleaseVersion} = require('../studio/release-version');

const manifest = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application>
    <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
  </application></compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
    <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
  </windowsSettings></application>
</assembly>`;

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, {cwd, windowsHide:true, encoding:'utf8', timeout:600000});
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(path.basename(cmd)+' failed ('+r.status+'):\n'+r.stdout+'\n'+r.stderr);
}

function sha256(file) {
  const hash = createHash('sha256');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let n;
    while ((n = fs.readSync(fd,buf)) > 0) hash.update(buf.subarray(0,n));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function compileInstaller({staging, target, setup, version = require('../package.json').version, smoke = false}) {
  assert.equal(process.platform, 'win32');
  assert([staging,target,setup].every(path.isAbsolute), 'Use absolute build paths');
  const {windows, display} = parseReleaseVersion(version);
  const framework = path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319');
  const studio = path.resolve(__dirname,'..','studio');
  const uninstaller = path.join(target,'Uninstall.exe');
  assert(!fs.existsSync(uninstaller), 'Expected a clean staging target without an uninstaller');
  const files = [];
  let bytes = 0;
  function visit(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const file = path.join(dir,entry.name);
      const relative = path.relative(target,file);
      assert(/^[\w .\\-]+$/.test(relative), 'Unsafe installer filename: '+relative);
      if (entry.isDirectory()) visit(file);
      else {
        assert(entry.isFile(), 'Only regular files can be packaged: '+relative);
        bytes += fs.statSync(file).size;
        files.push(relative);
      }
    }
  }
  visit(target);
  assert(files.includes('PyMO Studio.exe'), 'Missing Studio executable');
  files.push('Uninstall.exe');
  const dir = fs.mkdtempSync(path.join(staging,'setup-'));
  const asset = name => path.join(dir,name);
  const art = ['welcome.jpg','studio.png','platforms.png','agent.jpg','credits.jpg'];
  function compile(remove) {
    const title = remove ? 'PyMO Studio 卸载程序' : 'PyMO Studio 安装程序';
    fs.writeFileSync(asset('metadata.cs'), [
      'using System.Reflection;',
      '[assembly: AssemblyTitle("'+title+'")]','[assembly: AssemblyProduct("PyMO Studio")]',
      '[assembly: AssemblyCompany("Azure Production")]','[assembly: AssemblyCopyright("PyMO Studio © 2026–2027 Azure Production By KonataLover")]','[assembly: AssemblyVersion("'+windows+'")]',
      '[assembly: AssemblyFileVersion("'+windows+'")]','[assembly: AssemblyInformationalVersion("'+display+'")]'
    ].join('\n'));
    fs.writeFileSync(asset('size.txt'), String(bytes));
    const resources = ['setup.xaml','mascot.png','files.txt','size.txt'];
    if (!remove) resources.push('payload.zip','payload.sha256',...art);
    run(path.join(framework,'csc.exe'), [
      '/nologo','/utf8output','/target:winexe','/optimize+','/codepage:65001','/platform:x64',
      '/win32icon:'+path.join(studio,'app.ico'),'/win32manifest:setup.manifest',
      ...(remove ? ['/define:UNINSTALL'] : []), ...(smoke ? ['/define:SMOKE'] : []),
      ...['WindowsBase','PresentationCore','PresentationFramework'].map(name=>'/r:'+path.join(framework,'WPF',name+'.dll')),
      ...['Xaml','IO.Compression','IO.Compression.FileSystem','Windows.Forms','Drawing'].map(name=>'/r:System.'+name+'.dll'),
      ...resources.map(name=>'/resource:'+name+','+name),
      '/out:'+(remove ? uninstaller : setup),path.join(__dirname,'Setup.cs'),path.join(__dirname,'InstallEngine.cs'),
      path.join(__dirname,'ExplorerRegistration.cs'),'metadata.cs'
    ],dir);
  }
  try {
    fs.copyFileSync(path.join(__dirname,'Setup.xaml'),asset('setup.xaml'));
    fs.copyFileSync(path.join(studio,'brand','mascot.png'),asset('mascot.png'));
    fs.writeFileSync(asset('setup.manifest'),manifest);
    fs.writeFileSync(asset('files.txt'),files.join('\r\n'));
    compile(true);
    for (const name of art) fs.copyFileSync(path.join(__dirname,'setup-art',name),asset(name));
    bytes += fs.statSync(uninstaller).size;
    // Every payload entry is a file in the same list used at uninstall time.
    // Deflate is readable by ZipArchive in the in-box .NET Framework.
    run(path7za,['a','-tzip','-mm=Deflate','-mx=5','-scsUTF-8',asset('payload.zip'),'@'+asset('files.txt')],target);
    fs.writeFileSync(asset('payload.sha256'),sha256(asset('payload.zip')));
    compile(false);
    assert(fs.statSync(setup).size > fs.statSync(asset('payload.zip')).size, 'Installer payload missing');
    console.log('Setup SHA256: '+sha256(setup));
  } finally {
    fs.rmSync(uninstaller,{force:true});
    if (path.dirname(fs.realpathSync(dir)) === fs.realpathSync(staging) && /^setup-[a-zA-Z0-9]{6}$/.test(path.basename(dir))) {
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
    }
  }
}

module.exports = {compileInstaller};
