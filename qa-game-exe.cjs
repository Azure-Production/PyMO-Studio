'use strict';
// node qa-game-exe.cjs [path to the unsigned PyMO Studio.exe]
// Exercise the ASAR module using Electron's image API, then inspect the exported
// copy using Windows' FileVersionInfo and the icon decoder in Electron.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const config = { gametitle: '星 光 · 旅途', gameauthor: '星光组 & Silver' };
const filename = config.gametitle + '.exe';

async function prepare() {
  const folder = fs.mkdtempSync(path.join(__dirname, 'qa-stamp-'));
  try {
    const input = path.resolve(process.argv[2] || '../outputs/PyMO Studio/PyMO Studio.exe');
    const exe = path.join(folder, filename);
    fs.copyFileSync(input, exe, fs.constants.COPYFILE_EXCL);
    const game = path.join(folder, 'resources', 'game');
    fs.mkdirSync(game, { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'studio/defaults/canvas.png'), path.join(game, 'icon.png'));
    const bundle = path.join(folder, 'app');
    for (const dep of ['resedit', 'pe-library'])
      fs.cpSync(path.join(__dirname, 'node_modules', dep), path.join(bundle, 'node_modules', dep), {
        recursive: true,
      });
    fs.copyFileSync(path.join(__dirname, 'studio/game-exe.js'), path.join(bundle, 'game-exe.js'));
    const stream = await require('@electron/asar').createPackage(bundle, path.join(folder, 'app.asar'));
    if (stream && !stream.closed) await require('node:stream/promises').finished(stream);
    const result = spawnSync(require('electron'), [__filename, folder], {
      windowsHide: true, timeout: 45000, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const properties = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Diagnostics.FileVersionInfo]::GetVersionInfo($env:PYMO_TEST_EXE) | Select-Object ProductName,FileDescription,OriginalFilename,CompanyName,LegalCopyright | ConvertTo-Json -Compress',
    ], { env: { ...process.env, PYMO_TEST_EXE: exe }, windowsHide: true, encoding: 'utf8' });
    assert.equal(properties.status, 0, properties.stderr);
    const fields = JSON.parse(properties.stdout.trim());
    assert.equal(fields.CompanyName, config.gameauthor);
    assert.equal(fields.LegalCopyright, config.gameauthor);
    assert.equal(fields.FileDescription, config.gametitle);
    assert.equal(fields.ProductName, config.gametitle);
    assert.equal(fields.OriginalFilename, filename);
    console.log('Windows properties and icons OK:', fields);
  } finally {
    if (path.dirname(fs.realpathSync(folder)) === fs.realpathSync(__dirname) &&
        /^qa-stamp-[a-zA-Z0-9]{6}$/.test(path.basename(folder)))
      fs.rmSync(folder, { force: true, recursive: true, maxRetries: 5, retryDelay: 150 });
  }
}

async function exercise() {
  const { app, nativeImage } = require('electron');
  const folder = process.argv[2];
  app.setPath('userData', folder);
  app.disableHardwareAcceleration();
  await app.whenReady();
  const stamp = require(path.join(folder, 'app.asar/game-exe.js'));
  const game = path.join(folder, 'resources/game');
  const exe = path.join(folder, filename);
  assert.equal(stamp.windowIcon(folder), undefined);
  await stamp(exe, config, game);
  const R = await import('resedit');
  const resources = R.NtExecutableResource.from(R.NtExecutable.from(fs.readFileSync(exe)));
  const [group] = R.Resource.IconGroupEntry.fromEntries(resources.entries);
  const icons = group.getIconItemsFromEntries(resources.entries);
  const images = icons.map((icon) => nativeImage.createFromBuffer(Buffer.from(icon.bin)));
  assert.deepEqual(images.map((image) => image.getSize().width), [16, 24, 32, 48, 64, 128, 256]);
  const pixels = images.at(-1).toBitmap();
  const alpha = (row) => pixels[(row * 256 + 128) * 4 + 3];
  assert.deepEqual([55, 56, 199, 200].map(alpha), [0, 255, 255, 0]);
  app.exit(0);
}

(process.versions.electron ? exercise() : prepare()).catch((error) => {
  console.error(error);
  if (process.versions.electron) require('electron').app.exit(1);
  else process.exitCode = 1;
});
