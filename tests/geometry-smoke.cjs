'use strict';
// Run with Electron: verify actual Chromium rendering against the app's asset scheme.
const { app, BrowserWindow, nativeImage, protocol } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const studio = path.resolve(__dirname, '../studio');
const { serveAsset } = require('../studio/preview-media');
app.setPath('userData', fs.mkdtempSync(path.resolve(__dirname, '../.geometry-qa-')));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pymo',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
setTimeout(() => app.exit(2), 20000);
app
  .whenReady()
  .then(async () => {
    const data = Buffer.alloc(80 * 80 * 4, 255);
    for (let i = 0; i < 80 * 80; i++) if (i % 80 < 40) data.fill(0, i * 4, i * 4 + 3);
    const png = nativeImage.createFromBitmap(data, { width: 80, height: 80 }).toPNG();
    const file = path.join(app.getPath('userData'), 'mask.png');
    fs.writeFileSync(file, png);
    protocol.handle('pymo', (req) => serveAsset(req, { path: file, ext: '.png' }));
    const win = new BrowserWindow({
      width: 320,
      height: 240,
      useContentSize: true,
      show: false,
      frame: false,
    });
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (m) => {
      if (m.level === 'error') console.error(m.message);
    });
    const fixture = path.join(app.getPath('userData'), 'fixture.html');
    fs.writeFileSync(
      fixture,
      '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:red}</style>',
    );
    await win.loadFile(fixture);
    for (const source of ['stage-dialog.js', 'stage-geometry.js'])
      await wc.executeJavaScript(fs.readFileSync(path.join(studio, source), 'utf8'));
    await wc.executeJavaScript(`
    (async () => {
      const img = new Image();
      document.body.append(img);
      img.style.position = 'absolute';
      img.src = 'pymo://asset/actor';
      await img.decode();
      StageGeometry.place(img, { id:'1', mode:3, x:50, y:50 }, 320, 240);
      StageGeometry.mask(img, 'pymo://asset/mask');
    })();
  `);
    await wc.capturePage();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const screenshot = await wc.capturePage();
    const bytes = screenshot.toBitmap();
    const rgb = (x, y) =>
      [
        ...bytes.subarray(
          (y * screenshot.getSize().width + x) * 4,
          (y * screenshot.getSize().width + x) * 4 + 3,
        ),
      ].reverse();
    const background = rgb(20, 20);
    assert.ok(background[0] > 230 && background[1] < 10);
    assert.deepEqual(rgb(140, 120), background);
    assert.ok(rgb(180, 120).every((channel) => channel > 230));
    assert.deepEqual(rgb(201, 120), background);
    const overlay = await wc.executeJavaScript(`
    (() => {
      const el = document.createElement('div');
      el.style.position = 'absolute';
      document.body.append(el);
      StageGeometry.overlay(el, { text:'春夏秋冬', size:8, x:15.3, y:10, right:20.5, bottom:12, color:'#fff' }, 640, 480);
      return [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight, el.textContent];
    })()
  `);
    assert.deepEqual(overlay, [97, 48, 34, 17, '春夏']);
    console.log('PASS: original-size placement, pymo:// luminance mask, and #text first page');
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
