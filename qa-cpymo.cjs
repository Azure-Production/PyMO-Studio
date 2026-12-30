'use strict';
const { app, BrowserWindow, nativeTheme, dialog, shell } = require('electron');
const fs = require('node:fs'),
  p = require('node:path'),
  assert = require('node:assert/strict');
const tmp = fs.mkdtempSync(p.join(__dirname, 'cpymo-qa-'));
app.setPath('userData', tmp);
app.disableHardwareAcceleration();
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function () {};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const bundle = process.argv.includes('--packaged')
  ? p.resolve('../outputs/PyMO Studio/resources/app.asar')
  : p.resolve('studio');
const inputs = [];
const links = [];
shell.openExternal = async (url) => links.push(url);
dialog.showOpenDialog = async () => {
  assert(inputs.length);
  return { canceled: false, filePaths: [inputs.shift()] };
};
setTimeout(() => app.exit(2), 60000);
console.log(tmp);
nativeTheme.themeSource = 'light';
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents,
    errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  wc.once('did-finish-load', async () => {
    const run = (s) => wc.executeJavaScript(s, true);
    const shot = async (name, clip) => {
      await wc.capturePage();
      await delay(500);
      fs.writeFileSync(p.join(tmp, name + '.png'), (await wc.capturePage(clip)).toPNG());
    };
    async function until(q) {
      for (let i = 0; i < 200; i++) {
        if (await run(q)) return;
        await delay(60);
      }
      throw Error(
        'timeout: ' +
          q +
          ' ' +
          (await run('document.querySelector("dialog[open] .formError")?.innerText')),
      );
    }
    try {
      win.setSize(1248, 832);
      await run('window.q=s=>document.querySelector(s);window.click=s=>q(s).click();void 0');
      await until('q("#boot").hidden');
      await run('act("about");void 0');
      assert(
        await run(
          'q(".studio-id").innerText.includes("蓝色柳丁 · Konatalover") && q(".studio-id").innerText.includes("许兴逸") && q(".studio-sources").children.length===10',
        ),
      );
      assert(
        await run(
          'q(".studio-founder-avatar").decode().then(() => q(".studio-founder-avatar").naturalWidth > 0)',
        ),
      );
      await run(
        'for (const link of document.querySelectorAll(".studio-official button,.studio-founder-links button")) link.click(); void 0',
      );
      for (let i = 0; links.length < 6 && i < 30; i++) await delay(30);
      assert.deepEqual(links, [
        'https://pymostudio.pages.dev/',
        'https://github.com/Azure-Production/PyMO-Studio',
        'https://github.com/konatalover233',
        'https://space.bilibili.com/470145726',
        'https://www.xiaohongshu.com/user/profile/660a473b000000000600f5f6',
        'https://tieba.baidu.com/home/main?id=tb.1.5489b379.8JwRRxjNkG7I5vS9ocw9AA',
      ]);
      const clip = await run(
        'window.bounds=()=>{const {x,y,width,height}=q("dialog[open]").getBoundingClientRect();return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)}};bounds()',
      );
      await shot('about-light', clip);
      nativeTheme.themeSource = 'dark';
      await delay(100);
      await shot('about-dark', clip);
      await run('click("dialog[open] footer button")');
      const preview = BrowserWindow.getAllWindows().find((w) => w !== win);
      assert(preview && !preview.isMaximizable());
      const [splashWidth, splashHeight] = preview.getSize();
      // Frame-less windows can round out by up to two DIPs on scaled displays.
      assert(Math.abs(splashWidth - 552) <= 2 && Math.abs(splashHeight - 368) <= 2);
      await preview.webContents.executeJavaScript('document.images[0].decode()');
      preview.close();
      assert(await run("!!document.querySelector('.studio-id')"));
      await run('q("dialog[open]").close();ribbon("发布")');
      assert(await run('!q("[data-action=cpymo]") && !q("[data-action=cpymoPlay]")'));
      await run('ribbon("转译");click("[data-action=toCpymo]")');
      assert(await run('!q("[data-action=yukimi]")'));
      await shot('migration', await run('bounds()'));
      inputs.push(tmp);
      await run('click("dialog[open] .fill")');
      await until('!!q("dialog[open] pre")');
      await run('click("dialog[open] .fill")');
      await until('isYukimi() && !q("dialog[open]")');
      await run('ribbon("帮助");click("[data-action=cpymoRepo]")');
      await run('act("commands")');
      await until('!!q(".ykm-example")');
      assert.equal(links.at(-1), 'https://github.com/Strrationalism/CPyMO');
      await shot('syntax', await run('bounds()'));
      await run('q("dialog[open]").close(); editor.jump(1); act("hint"); void 0');
      await until('!!q(".cm-tooltip-autocomplete")');
      assert(await run('q(".cm-tooltip-autocomplete").innerText.includes("@")'));
      await run('ribbon("发布");click("[data-action=cpymo]")');
      await until('!!q("dialog[open] select")');
      await shot('convert', await run('bounds()'));
      inputs.push(tmp);
      await run('q("dialog[open] select").value="psp";click("dialog[open] .fill")');
      await until('!!q("dialog[open] pre")');
      const dest = await run('q("dialog[open] pre").textContent');
      const Project = require(p.join(bundle, 'project.js'));
      assert(Project.open(dest).scripts.start);
      await run('q("dialog[open]").close();ribbon("转译");click("[data-action=yukimi]")');
      assert(
        await run('$("ribbon").clientWidth >= $("ribbon").scrollWidth'),
        'Translation ribbon should fit',
      );
      inputs.push(tmp);
      await run('click("dialog[open] .fill")');
      await until('!!q("dialog[open] pre")');
      await run('click("dialog[open] .fill")');
      await until('!isYukimi() && project.scripts.start?.includes("#say")');
      assert(
        await run('invoke("notices").then(s=>s.includes("AFFERO") && s.includes("YukimiScript"))'),
      );
      assert.deepEqual(errors, []);
      console.log(
        'Splash, About, migration, CPyMO help, PSP conversion, round trip, open and notices OK',
      );
      app.exit(0);
    } catch (e) {
      console.error(e.stack, errors);
      await shot('failure');
      app.exit(1);
    }
  });
});
require(p.join(bundle, 'main.js'));
