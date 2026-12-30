// Run with Electron. Use solid-color cells so a misplaced row or horizontal
// half is detectable in the final composited pixels, not just in DOM geometry.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'studio', name), 'utf8');
const temp = fs.mkdtempSync(path.join(__dirname, '..', 'menu-qa-'));
app.setPath('userData', temp);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, width: 640, height: 480,
    webPreferences: { backgroundThrottling: false } });
  const wc = win.webContents, run = code => wc.executeJavaScript(code);
  await win.loadURL('about:blank');
  await wc.insertCSS('body{margin:0}.pms-stage{width:320px;height:240px;transform:scale(2);transform-origin:0 0;background:black}' +
    read('stage.css') + read('stage-menu.css') + 'body .pms-stage{width:320px;height:240px;background:black}');
  for (const file of ['engine.js','stage-metrics.js','stage-menu.js']) await run(read(file));
  await run('(' + String(function fixture() {
      document.body.innerHTML = '<main class="pms-stage"><div class="pms-prompt"></div></main>';
      const png = (w, h, colors) => {
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        colors.forEach((color, i) => {
          ctx.fillStyle = color;
          ctx.fillRect(i % 2 * w / 2, Math.floor(i / 2) * h * 2 / colors.length, w / 2, h * 2 / colors.length);
        });
        return canvas.toDataURL();
      };
      const assets = { buttons: png(180, 60, ['red', 'red', 'blue', 'magenta', 'green', 'yellow']),
        option: png(220, 110, ['purple', 'purple']), sel_highlight: png(128, 18, ['cyan', 'cyan']) };
      const parent = document.querySelector('.pms-prompt');
      window.draw = async (script, playing, line = 1) => {
        const game = Pymo.create({start: script});
        parent.replaceChildren();
        const s = playing ? game.next() : game.seek('start', line);
        window.view = StageMenu.render({ parent, s, config: { fontsize: '16' }, width: 320, height: 240,
          resource: (_, name) => assets[name], playing, select: i => view.activate(i),
          next: i => { window.result = game.next(i).vars.FSEL; } });
        await Promise.all(Array.from(parent.querySelectorAll('img'), img => img.decode()));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return Array.from(parent.querySelectorAll('.pms-choice'), el =>
          [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]);
      };
    }) + ')()');
  async function checkPixels(points) {
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const shot = await wc.capturePage();
    const bitmap = shot.toBitmap(), { width } = shot.getSize();
    for (const [x, y, hex] of points) {
      const offset = 4 * (y * 2 * width + x * 2);
      assert.equal(Buffer.from(bitmap.subarray(offset, offset + 3)).reverse().toString('hex'), hex, x + ',' + y);
    }
  }
  const sheet = '#select_img 3,buttons,10,10,0,25,20,1,75,80,1,2';
  const preview = await run('draw(' + JSON.stringify(sheet) + ', false)');
  assert.deepEqual(preview, [[35,38,90,20],[195,182,90,20]]);
  await checkPixels([[80,48,'0000ff'],[240,192,'ffff00'],[239,181,'000000']]);
  assert.deepEqual(await run('draw(' + JSON.stringify(sheet) + ',true)'), preview);
  await run('view.activate(view.move(1,"up"));void 0');
  await checkPixels([[80,48,'ff00ff'],[240,192,'008000']]);
  assert.equal(await run('document.elementFromPoint(160,96).click();window.result'), 1);
  const sel = JSON.stringify('#sel 2\n甲\n乙');
  const rows = await run('draw(' + sel + ',false,3)');
  assert.deepEqual(rows, [[50,76,220,19],[50,95,220,19]]);
  await checkPixels([[60,60,'800080'],[100,100,'00ffff'],[100,80,'800080']]);
  assert.deepEqual(await run('draw(' + sel + ',true)'), rows);
  await checkPixels([[100,100,'800080']]);
  assert.equal(await run('view.initial'), -1);
  assert.equal(await run('document.elementFromPoint(153,196).click();window.result'), 1);
  console.log('Menu geometry, sprite pixels, highlight, hit testing and FSEL passed at 2x');
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });
