'use strict';
// Run from the source root: electron tests/qa-stage-dialog.cjs
const { app, BrowserWindow, nativeImage, protocol } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serveAsset } = require('../studio/preview-media');
const tmp = fs.mkdtempSync(path.resolve(__dirname, '../dialog-qa-'));
app.setPath('userData', tmp);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();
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
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
app
  .whenReady()
  .then(async () => {
    const asset = path.join(tmp, 'mask.png');
    const bytes = Buffer.from([0, 0, 0, 255, 255, 255, 255, 255]);
    fs.writeFileSync(asset, nativeImage.createFromBitmap(bytes, { width: 2, height: 1 }).toPNG());
    protocol.handle('pymo', (req) => serveAsset(req, { path: asset, ext: '.png' }));
    const win = new BrowserWindow({
      width: 320,
      height: 240,
      useContentSize: true,
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    const wc = win.webContents;
    const run = (code) => wc.executeJavaScript(code, true);
    wc.on('console-message', (e) => {
      if (e.level === 'error') console.error(e.message);
    });
    const testFile = path.join(tmp, 'fixture.html');
    fs.writeFileSync(
      testFile,
      `<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="../studio/stage.css"><link rel="stylesheet" href="../studio/stage-dialog.css">
    <style>body{margin:0;background:black}.pms-stage{width:320px;height:240px;position:relative;background:black}</style>
    <div class="pms-stage"><div class="pms-prompt"></div></div>
    <script src="../studio/stage-metrics.js"></script><script src="../studio/stage-dialog.js"></script>`,
    );
    await win.loadFile(testFile);
    await run(`
    window.q=cls=>document.querySelector('.pms-'+cls);
    window.rect=cls=>{const b=q(cls).getBoundingClientRect();return [b.x,b.y,b.width,b.height]};
    window.tile=(w,h)=>{
      const c=document.createElement('canvas'); c.width=w; c.height=h;
      const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,w,h);return c.toDataURL();
    };
    window.assets={night:tile(160,48),night_mask:'pymo://asset/mask',name:tile(90,28),message_cursor:tile(12,16)};
    window.start=(s,config={})=>{
      q('prompt').replaceChildren();
      window.d=StageDialog.render({parent:q('prompt'),s:{textbox:['night','name'],...s},
        config:{platform:'s60v3',fontsize:16,nameboxorig:'8,3',msglr:'10,7',msgtb:'6,0',...config},
        width:320,height:240,resource:(_,name)=>assets[name]});
      return d.ready;
    };
    start({speaker:'风',text:'你好'})`);
    assert.deepEqual(await run('rect("dialog")'), [0, 144, 320, 96]);
    assert.deepEqual(await run('rect("speaker")'), [8, 113, 90, 28]);
    assert.deepEqual(await run('rect("line")'), [10, 150, 303, 90]);
    assert.deepEqual(await run('rect("tip")'), [45, 150, 12, 16]);
    await wc.capturePage();
    await pause(200);
    const image = (await wc.capturePage()).toBitmap();
    assert.equal(image[320 * 200 * 4], 0, 'black half of the mask must be transparent');
    assert.equal(image[(320 * 200 + 319) * 4], 255, 'white half of the mask must show the source');
    await run('start({text:"字".repeat(91)})');
    assert.deepEqual(
      await run('[d.pageCount,d.pageText.length,d.advancePage(),d.pageText,d.advancePage()]'),
      [2, 90, true, '字', false],
    );
    await run('start(' + JSON.stringify({ text: '一\n二\n三', sayRaw: '一\\n二\\r三' }) + ')');
    assert.deepEqual(await run('[d.pageText,d.advancePage(),d.pageText,d.advancePage()]'), [
      '一',
      true,
      '一\n二\n三',
      false,
    ]);
    assert.deepEqual(await run('d.setText("一");[q("line").textContent,q("tip").hidden]'), [
      '一',
      true,
    ]);
    assert.deepEqual(await run('d.setText(d.pageText);[q("line").textContent,q("tip").hidden]'), [
      '一\n二\n三',
      false,
    ]);
    console.log(
      'PyMO 320×240: dialog, mask, speaker, cursor, wrapping, pages, waits and typewriter OK',
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
