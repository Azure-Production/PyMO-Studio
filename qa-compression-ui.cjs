'use strict';
// PYMO_FFMPEG=<absolute path> node node_modules/electron/cli.js qa-compression-ui.cjs
const { app, BrowserWindow, nativeTheme, dialog, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { PNG } = require('pngjs');
const bundle = path.resolve(
  __dirname,
  process.argv.includes('--packaged') ? '../outputs/PyMO Studio/resources/app.asar' : 'studio',
);
const Project = require(path.join(bundle, 'project'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pymo-compress-ui-'));
const original = Project.create(tmp, '素材压缩验证', 'blank').root;
const destination = path.join(tmp, '输出');
const profile = path.join(tmp, 'profile');
for (const dir of [destination, profile]) fs.mkdirSync(dir);
fs.writeFileSync(path.join(profile, 'recent-projects.json'), JSON.stringify([original]));
fs.writeFileSync(path.join(profile, 'welcome-complete'), '1');
const sourceScript = path.join(original, 'script', 'start.txt');
const initialText = fs.readFileSync(sourceScript);
const fixtureName = '有透明通道.png';
const image = new PNG({ width: 384, height: 256 });
for (let i = 0; i < image.data.length; i += 4) {
  image.data[i] = 30;
  image.data[i + 1] = 120;
  image.data[i + 2] = 200;
  image.data[i + 3] = (i / 4) % image.width < 180 ? 60 : 255;
}
const png = PNG.sync.write(image, { deflateLevel: 0 });
const originalImage = path.join(original, 'chara', fixtureName);
fs.writeFileSync(originalImage, png);
fs.writeFileSync(
  path.join(original, 'se', '保留音效.wav'),
  Buffer.from('WAV fixture, not selected'),
);
fs.writeFileSync(path.join(original, 'bg', '坏图片.png'), Buffer.from('Not a PNG'));

app.setPath('userData', profile);
app.disableHardwareAcceleration();
nativeTheme.themeSource = process.argv.includes('--dark') ? 'dark' : 'light';
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
const paths = [null, original, destination, destination];
dialog.showOpenDialog = async () => {
  assert(paths.length, 'Unexpected directory chooser');
  const selected = paths.shift();
  return { canceled: !selected, filePaths: selected ? [selected] : [] };
};
const opened = [];
shell.openPath = async (file) => {
  opened.push(file);
  return '';
};

const watchdog = setTimeout(() => app.exit(2), 45000);
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  wc.once('did-finish-load', async () => {
    const run = (code) => wc.executeJavaScript(code, true);
    const until = async (code) => {
      for (let n = 0; n < 400; n++) {
        if (await run(code)) return;
        await wait(30);
      }
      throw Error('Timeout: ' + code + ' · ' + (await run('document.body.innerText.slice(-300)')));
    };
    const root = JSON.stringify(original);
    try {
      await until('project && $("boot").hidden && project.root === ' + root);
      await run(
        'window.q = sel => document.querySelector(sel); window.compressOpen = () => q("button[data-action=compress]").click(); window.startCompression = () => q(".compression-dialog[open] .fill").click(); Array.from($("categories").children).find(x => x.textContent === "素材").click(); compressOpen()',
      );
      await until('q(".compression-dialog[open]")?.ariaLabel === "压缩素材"');
      await run(
        'Array.from(document.querySelectorAll(".compression-picks input")).forEach(x => x.click());',
      );
      assert(await run('q(".compression-dialog .fill").disabled'));
      await run('q(".compression-picks input[value=image]").click(); startCompression()');
      await until('!busy && !q(".compression-settings").hidden');
      assert.deepEqual(fs.readdirSync(destination), []);
      await run('startCompression()');
      await until('!busy && !q(".compression-dialog[open] .formError").hidden');
      assert.match(await run('q(".compression-dialog .formError").textContent'), /原工程/);
      await run('startCompression()');
      await until('q(".compression-running [role=status]")?.textContent === "正在压缩素材"');
      await run('q(".compression-dialog footer [aria-label=取消压缩]").click()');
      await until('!busy && !q(".compression-settings").hidden');
      assert.deepEqual(fs.readdirSync(destination), []);
      await run(
        'const latest = "#say 未保存的副本对白\\n"; project.scripts.start = latest; caption(); q(".compression-dialog select").value = "small"; startCompression();',
      );
      await until('!!q(".compression-result[open]")');
      const copy = await run('q(".compression-path").textContent');
      assert.match(await run('q(".compression-summary").textContent'), /节省 .* → /);
      assert.match(await run('q(".compression-stats").textContent'), /已缩小：[1-9]/);
      assert.match(await run('q(".compression-result details pre").textContent'), /坏图片\.png/);
      assert.equal(path.dirname(copy), destination);
      assert.equal(await run('project.root'), original);
      assert.deepEqual(fs.readFileSync(sourceScript), initialText);
      assert.deepEqual(fs.readFileSync(originalImage), png);
      const optimized = fs.readFileSync(path.join(copy, 'chara', fixtureName));
      assert(optimized.length < png.length);
      assert.deepEqual(PNG.sync.read(optimized).data, image.data);
      assert.equal(
        fs.readFileSync(path.join(copy, 'se', '保留音效.wav'), 'utf8'),
        'WAV fixture, not selected',
      );
      assert.match(Project.open(copy).scripts.start, /未保存的副本对白/);
      await run('q(".compression-result button[aria-label=打开输出目录]").click()');
      await wait(50);
      assert.deepEqual(opened, [copy]);
      await run('q(".compression-result .fill").click()');
      await until('!!q("dialog[open]:not(.compression-result) footer button[aria-label=不保存]")');
      await run(
        'q("dialog[open]:not(.compression-result) footer button[aria-label=不保存]").click()',
      );
      await until('project.root === ' + JSON.stringify(copy) + ' && !q("dialog[open]")');
      assert.deepEqual(paths, []);
      console.log(
        'PASS: 素材功能区、无选择、目录取消、原目录拒绝、任务取消、真实压缩/透明通道、报错、原件保留、打开副本',
      );
      clearTimeout(watchdog);
      await run('invoke("quit")');
    } catch (e) {
      console.error(e.stack);
      app.exit(1);
    }
  });
});
app.on('will-quit', () => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
});
require(path.join(bundle, 'main'));
