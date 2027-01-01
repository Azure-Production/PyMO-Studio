'use strict';

// Package the locked Electron runtime on a macOS runner of the target architecture.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { finished } = require('node:stream/promises');
const { setTimeout: sleep } = require('node:timers/promises');
const release = require('../studio/release-version');

const root = path.dirname(__dirname);
const studio = path.join(root, 'studio');
const product = 'PyMO Studio';
const identifier = 'com.azure-production.pymo-studio';
const deps = ['iconv-lite', 'safer-buffer', 'fflate', 'seek-bzip', 'commander', 'resedit', 'pe-library', 'pngjs'];

function run(command, args, timeout = 180000, env = process.env) {
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout, env });
  if (r.error) throw r.error;
  if (r.status !== 0) throw Error(command + ' ' + args.join(' ') + ' failed (' + (r.status ?? r.signal) + '):\n' + r.stdout + r.stderr);
  return r.stdout.trim();
}

function plist(key, file, value) {
  const extract = ['-extract', key, 'raw', '-o', '-', file];
  if (value === undefined) return run('/usr/bin/plutil', extract);
  const exists = spawnSync('/usr/bin/plutil', extract, { stdio: 'ignore' }).status === 0;
  run('/usr/bin/plutil', [exists ? '-replace' : '-insert', key, '-string', value, file]);
}

function rebrand(contents, name, bundleId, executable) {
  const info = path.join(contents, 'Info.plist');
  // Electron helper plists omit CFBundleExecutable; their executable uses the
  // helper bundle name. The main app still declares its executable explicitly.
  const current = executable || plist('CFBundleExecutable', info);
  assert(fs.statSync(path.join(contents, 'MacOS', current)).isFile(), 'Missing bundle executable: ' + current);
  const target = path.join(contents, 'MacOS', name);
  fs.renameSync(path.join(contents, 'MacOS', current), target);
  for (const [k, v] of Object.entries({
    CFBundleExecutable: name,
    CFBundleIdentifier: bundleId,
    CFBundleName: name,
    CFBundleDisplayName: name,
    CFBundleShortVersionString: release.version.split('+')[0],
    CFBundleVersion: release.version.split('+')[0],
  })) plist(k, info, v);
  return target;
}

function signTree(app) {
  const binaries = [], bundles = [];
  const magics = new Set([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]);
  function visit(dir) {
    if (/\.(app|framework|xpc)$/.test(dir)) bundles.push(dir);
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) visit(file);
      else if (item.isFile()) {
        const header = Buffer.alloc(4), fd = fs.openSync(file, 'r');
        try {
          if (fs.readSync(fd, header, 0, 4, 0) === 4 && magics.has(header.readUInt32BE())) binaries.push(file);
        } finally { fs.closeSync(fd); }
      }
    }
  }
  visit(app);
  // Signing a bundle's primary executable can seal the enclosing bundle. Leave
  // it for the bundle target so every nested framework/library is signed first.
  const primary = new Set(bundles.map(bundle => fs.realpathSync(bundle.endsWith('.framework')
    ? path.join(bundle, path.basename(bundle, '.framework'))
    : path.join(bundle, 'Contents', 'MacOS', plist('CFBundleExecutable', path.join(bundle, 'Contents', 'Info.plist'))))));
  const targets = [...binaries.filter(file => !primary.has(fs.realpathSync(file))), ...bundles]
    .sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  for (const target of targets) {
    const executable = /\.(app|xpc)$/.test(target) ||
      (!target.endsWith('.framework') && /\bexecutable\b/.test(run('/usr/bin/file', ['-b', target])));
    const args = ['--force', '--sign', '-', '--timestamp=none'];
    if (executable) args.push('--entitlements', path.join(__dirname, 'macos-entitlements.plist'));
    run('/usr/bin/codesign', [...args, target]);
  }
  console.log('Ad-hoc signed native code and bundles from the inside out:', targets.length);
}

async function icon(contents, temp) {
  const sizes = [16, 32, 128, 256, 512];
  const set = path.join(temp, 'PyMO Studio.iconset');
  fs.mkdirSync(set);
  const source = path.join(studio, 'brand', 'mascot.png');
  const sharp = require('sharp');
  await Promise.all(sizes.flatMap(size => [1, 2].map(scale => sharp(source)
    .resize(size * scale, size * scale, { fit: 'contain', background: 'transparent' })
    .png().toFile(path.join(set, 'icon_' + size + 'x' + size + (scale === 1 ? '' : '@2x') + '.png')))));
  run('/usr/bin/iconutil', ['-c', 'icns', set, '-o', path.join(contents, 'Resources', 'PyMO Studio.icns')]);
  plist('CFBundleIconFile', path.join(contents, 'Info.plist'), 'PyMO Studio.icns');
}

async function archive(resources, temp, arch) {
  const asar = require('@electron/asar');
  const source = path.join(temp, 'app');
  const excluded = new Set(['.git', '.DS_Store', 'Thumbs.db', 'node_modules']);
  fs.cpSync(studio, source, { recursive: true, filter(file) {
    return !excluded.has(path.basename(file)) && !['eden', 'help'].includes(path.relative(studio, file));
  } });
  // Keep the attribution graphic for the About screen; omit the third-party game.
  fs.mkdirSync(path.join(source, 'eden'));
  fs.copyFileSync(path.join(studio, 'eden', 'icon.png'), path.join(source, 'eden', 'icon.png'));
  for (const dep of deps) fs.cpSync(path.join(root, 'node_modules', dep), path.join(source, 'node_modules', dep), { recursive: true });
  const target = path.join(resources, 'app.asar');
  const output = await asar.createPackage(source, target);
  if (output && !output.closed) await finished(output);
  const metadata = JSON.parse(asar.extractFile(target, 'package.json'));
  assert.equal(metadata.version, require('../package.json').version);
  assert.equal(metadata.version, release.version);
  for (const file of [metadata.main, 'preload.js', 'editor.js', 'demo.txt', ...deps.map(dep => 'node_modules/' + dep + '/package.json')]) {
    assert(asar.statFile(target, file).size > 0, 'Missing packaged file: ' + file);
  }
  assert.deepEqual(asar.listPackage(target).filter(p => p.startsWith('/eden/')), ['/eden/icon.png']);

  const help = path.join(resources, 'help');
  fs.mkdirSync(help);
  fs.copyFileSync(path.join(studio, 'help', 'index.html'), path.join(help, 'index.html'));

  const tools = path.join(resources, 'tools');
  fs.cpSync(path.join(root, 'build', 'macos-tools', arch), tools, { recursive: true });
  assert(fs.statSync(path.join(tools, 'ykmc')).isFile(), 'Native YukimiScript compiler is missing');
  fs.accessSync(path.join(tools, 'ykmc'), fs.constants.X_OK);
  for (const file of ['libpymo.ykm', 'CPyMO-LICENSE.txt']) {
    fs.copyFileSync(path.join(root, 'vendor-yukimi', file), path.join(tools, file));
  }
  if (fs.existsSync(path.join(tools, 'cpymo-tool'))) {
    fs.accessSync(path.join(tools, 'cpymo-tool'), fs.constants.X_OK);
    for (const file of ['CPyMO-AGPL-3.0.txt', 'CPyMO-README.txt', 'CPyMO-tool-source.zip']) {
      fs.copyFileSync(path.join(root, 'vendor-cpymo', file), path.join(tools, file));
    }
  }
}

async function retryUntil(callback, failure, timeout = 25000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await callback();
    if (result) return result;
    await sleep(200);
  }
  throw Error(failure);
}

async function smoke(binary, temp) {
  const profile = path.join(temp, 'profile');
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, 'welcome-complete'), '1');
  const log = path.join(temp, 'electron.log');
  const fd = fs.openSync(log, 'w');
  let child;
  try {
    child = spawn(binary, ['--user-data-dir=' + profile, '--remote-debugging-port=0'], {
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }, stdio: ['ignore', fd, fd],
    });
  } finally { fs.closeSync(fd); }
  let childError;
  child.on('error', (error) => { childError = error; });
  const exit = new Promise(resolve => child.on('exit', (status, signal) => resolve({ status, signal })));
  let ws;
  try {
    const target = await retryUntil(async () => {
      if (childError) throw childError;
      if (child.exitCode !== null || child.signalCode) throw Error('PyMO Studio exited during startup');
      try {
        const output = fs.readFileSync(log, 'utf8');
        const port = Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(output)?.[1]);
        if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
        const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1000) });
        return (await response.json()).find(item => item.type === 'page' && item.url.endsWith('/index.html'));
      } catch { return null; }
    }, 'No editor window appeared');
    const endpoint = new URL(target.webSocketDebuggerUrl);
    assert.equal(endpoint.hostname, '127.0.0.1');
    ws = new WebSocket(endpoint);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Cannot connect to editor smoke endpoint')), 5000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(Error('Editor smoke endpoint closed')); }, { once: true });
    });
    let id = 0;
    const evaluate = (expression) => new Promise((resolve, reject) => {
      const request = ++id;
      const timer = setTimeout(() => done(Error('Editor smoke request timed out')), 5000);
      function done(error, value) {
        clearTimeout(timer);
        ws.removeEventListener('message', message);
        error ? reject(error) : resolve(value);
      }
      function message(e) {
        const reply = JSON.parse(e.data);
        if (reply.id !== request) return;
        if (reply.error || reply.result?.exceptionDetails) done(Error(JSON.stringify(reply.error || reply.result.exceptionDetails)));
        else done(null, reply.result?.result?.value);
      }
      ws.addEventListener('message', message);
      ws.send(JSON.stringify({ id: request, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    await retryUntil(async () => {
      const state = await evaluate(
        '({ ready: document.querySelector("#boot")?.hidden && !!document.querySelector(".cm-editor"), error: document.querySelector("#boot.failed")?.textContent })',
      );
      if (state?.error) throw Error(state.error);
      return state?.ready;
    }, 'Editor did not initialize');
    const boot = await evaluate('window.studio.invoke("boot").then(p => ({ version: p.version, scripts: Object.keys(p.scripts), packaged: p.packaged }))');
    assert.equal(boot.version, release.display);
    assert(boot.packaged && boot.scripts.includes('start'), 'Bundled tutorial did not open');
    await evaluate('setTimeout(() => window.studio.invoke("quit"), 150); true');
    await retryUntil(() => child.exitCode !== null || child.signalCode, 'PyMO Studio did not exit', 10000);
    assert.deepEqual(await exit, { status: 0, signal: null });
    console.log('Mounted app smoke passed: editor, tutorial, packaged version and clean exit.');
  } catch (error) {
    for (const file of [log, path.join(profile, 'logs', 'app.log')]) {
      if (fs.existsSync(file)) console.error(fs.readFileSync(file, 'utf8').slice(-4000));
    }
    throw error;
  } finally {
    ws?.close();
    if (child.pid && child.exitCode === null && !child.signalCode) {
      child.kill('SIGKILL');
      await exit;
    }
  }
}

async function build(arch) {
  assert(['arm64', 'x64'].includes(arch), 'Usage: node tools/build-macos.cjs arm64|x64');
  assert.equal(process.platform, 'darwin', 'Run on macOS');
  assert.equal(process.arch, arch, 'Run native Node/npm ci on a macOS runner matching the target architecture');
  const electron = path.resolve(require('electron'), '../../..');
  assert.equal(path.basename(electron), 'Electron.app');
  run(process.execPath, ['prepare.cjs']);
  console.log(run(process.execPath, ['tools/build-help.cjs', '--html-only']));

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pymo-mac-'));
  try {
    const image = path.join(temp, 'disk');
    const app = path.join(image, product + '.app');
    const contents = path.join(app, 'Contents');
    const resources = path.join(contents, 'Resources');
    fs.mkdirSync(image);
    run('/usr/bin/ditto', [electron, app]);
    fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
    const binary = rebrand(contents, product, identifier);
    const framework = path.join(contents, 'Frameworks');
    for (const file of fs.readdirSync(framework)) {
      const helper = /^Electron Helper(?: \(([A-Za-z0-9]+)\))?\.app$/.exec(file);
      if (!helper) continue;
      const variant = helper[1];
      const name = product + ' Helper' + (variant ? ' (' + variant + ')' : '');
      const original = path.join(framework, file);
      const renamed = path.join(framework, name + '.app');
      rebrand(path.join(original, 'Contents'), name, identifier + '.helper' + (variant && variant !== 'Renderer' ? '.' + variant : ''), path.basename(file, '.app'));
      fs.renameSync(original, renamed);
    }
    await icon(contents, temp);
    await archive(resources, temp, arch);
    run('/usr/bin/lipo', [binary, '-verify_arch', arch === 'x64' ? 'x86_64' : arch]);
    signTree(app);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);

    fs.symlinkSync('/Applications', path.join(image, 'Applications'));
    const filename = 'PyMO-Studio-' + release.artifact + '-macOS-' + arch + '.dmg';
    const dmg = path.join(temp, filename);
    run('/usr/bin/hdiutil', ['create', '-fs', 'HFS+', '-format', 'UDZO', '-srcfolder', image, '-volname', product, dmg], 300000);
    run('/usr/bin/hdiutil', ['verify', dmg]);
    const mount = path.join(temp, 'mounted');
    fs.mkdirSync(mount);
    run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mount, dmg]);
    try {
      const mounted = path.join(mount, path.basename(app));
      assert.equal(fs.readlinkSync(path.join(mount, 'Applications')), '/Applications');
      run('/usr/bin/codesign', ['--verify', '--deep', '--strict', mounted]);
      const tools = path.join(mounted, 'Contents', 'Resources', 'tools');
      const source = path.join(temp, 'start.ykm');
      const output = path.join(temp, 'start.txt');
      fs.writeFileSync(source, '- scene "start"\nmacOS smoke.\n');
      run(path.join(tools, 'ykmc'), [source, '--target-pymo', output, '-L' + tools, '-lpymo', '-g'], 30000, {
        ...process.env, YKM_LIB_PATH: tools,
      });
      assert.match(fs.readFileSync(output, 'utf8'), /^#say macOS smoke\.$/m);
      await smoke(path.join(mounted, 'Contents', 'MacOS', product), temp);
    } finally {
      try { run('/usr/bin/hdiutil', ['detach', mount]); }
      catch { run('/usr/bin/hdiutil', ['detach', '-force', mount]); }
    }
    const output = path.join(root, 'dist', 'macos');
    fs.mkdirSync(output, { recursive: true });
    fs.copyFileSync(dmg, path.join(output, filename));
    console.log(path.join(output, filename));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  build(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { smoke };
