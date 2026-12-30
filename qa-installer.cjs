'use strict';
// Windows: node qa-installer.cjs. Compile a tiny SMOKE package in a fresh
// directory. No shortcuts, registry writes, or real installation are involved.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync, spawn} = require('node:child_process');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const {compileInstaller} = require('./tools/build-setup.cjs');
const {setTimeout: delay} = require('node:timers/promises');

async function check() {
  assert.equal(process.platform, 'win32');
  const dir = fs.mkdtempSync(path.join(__dirname, '.installer-test-'));
  const dest = path.join(dir, '安装验证');
  const app = 'PyMO Studio.exe';
  const exe = path.join(dest, app);
  const data = path.join(dest, 'data.txt');
  const setup = path.join(dir, 'smoke.exe');
  const run = (file, args, expected = 0) => {
    const r = spawnSync(file, args, {cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 30000});
    if (r.error) throw r.error;
    if (expected === 'failure') assert(r.status > 0, 'Expected setup to reject this operation');
    else assert.equal(r.status, expected, r.stdout + r.stderr);
  };
  try {
    const target = path.join(dir, 'PyMO Studio');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, app), 'updated');
    fs.writeFileSync(path.join(target, 'data.txt'), 'new data');
    compileInstaller({staging: dir, target, setup, smoke: true});
    assert(!fs.existsSync(path.join(target, 'Uninstall.exe')), 'Uninstaller leaked into portable app');
    const broken = path.join(dir, 'broken.exe');
    const bytes = fs.readFileSync(setup);
    const header = bytes.indexOf(Buffer.from([0x50,0x4b,0x03,0x04]));
    assert(header > 0, 'Embedded payload missing');
    bytes[header+10] ^= 1; // Change only the ZIP timestamp; decompression alone would still succeed.
    fs.writeFileSync(broken, bytes);
    run(broken, ['/S'], 'failure');
    assert(!fs.existsSync(exe), 'Damaged payload was installed');
    run(setup, ['/S']);
    assert.equal(fs.readFileSync(exe, 'utf8'), 'updated');
    fs.copyFileSync(process.execPath, exe);
    fs.writeFileSync(data, 'original');
    const child = spawn(exe, ['-e', 'process.stdin.resume();process.stdout.write("ready")'], {cwd: dest, windowsHide: true});
    const exited = once(child, 'exit');
    try {
      const ready = await Promise.race([once(child.stdout, 'data'), exited]);
      assert.equal(String(ready[0]), 'ready');
      run(setup, ['/S'], 32);
      assert.equal(fs.readFileSync(data, 'utf8'), 'original');
      assert.equal(fs.statSync(exe).size, fs.statSync(process.execPath).size);
    } finally {
      child.stdin.end();
      await exited;
    }
    fs.chmodSync(exe, 0o444);
    try {
      run(setup, ['/S'], 5);
      assert.equal(fs.readFileSync(data, 'utf8'), 'original');
    } finally {
      fs.chmodSync(exe, 0o666);
    }
    run(setup, ['/S']);
    assert.equal(fs.readFileSync(exe, 'utf8'), 'updated');
    assert.equal(fs.readFileSync(data, 'utf8'), 'new data');
    const game = path.join(dest, 'resources', 'game', 'gameconfig.txt');
    fs.mkdirSync(path.dirname(game), {recursive:true});
    fs.writeFileSync(game, '保留工程');
    run(setup, ['/S'], 'failure');
    const uninstall = path.join(dest, 'Uninstall.exe');
    run(uninstall, ['/S']);
    const until = Date.now()+15000;
    while (Date.now()<until && [exe, data, uninstall].some(fs.existsSync)) await delay(100);
    assert.deepEqual([exe, data, uninstall].filter(fs.existsSync), []);
    assert.equal(fs.readFileSync(game, 'utf8'), '保留工程');
    console.log('Passed: payload integrity, clean install, busy/read-only EXE, retry, game protection and uninstall.');
  } finally {
    const real = fs.realpathSync(dir);
    if (path.dirname(real) === fs.realpathSync(__dirname) && /^\.installer-test-[a-zA-Z0-9]{6}$/.test(path.basename(real))) {
      fs.rmSync(real, {recursive: true, force: true, maxRetries: 4});
    }
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
