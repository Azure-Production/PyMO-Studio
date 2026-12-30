'use strict';
// node node_modules/electron/cli.js qa-tour.cjs [--packaged] [--dark]
const { app, BrowserWindow, nativeTheme, screen } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const tmp = fs.mkdtempSync(path.join(__dirname, 'tour-qa-'));
console.log(tmp);
app.setPath('userData', tmp);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('studio-startup');
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const dark = process.argv.includes('--dark');
nativeTheme.themeSource = dark ? 'dark' : 'light';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [],
  shows = [];
let editor, splash;
BrowserWindow.prototype.maximize = function () {
  assert.equal(this, editor);
};
BrowserWindow.prototype.show = function () {
  shows.push(this === editor ? 'editor' : 'splash');
};
async function shot(wc, name) {
  await wc.capturePage();
  await wait(125);
  fs.writeFileSync(path.join(tmp, name + '.png'), (await wc.capturePage()).toPNG());
}
async function verify(win) {
  const wc = win.webContents;
  const run = (s) => wc.executeJavaScript(s, true);
  const until = async (q) => {
    for (let i = 0; i < 120; i++) {
      if (await run(q)) return;
      await wait(50);
    }
    throw Error(
      'timeout: ' +
        q +
        ' ' +
        JSON.stringify(
          await run(
            '[document.querySelector(".tour-card")?.innerText, document.querySelector("#boot-status").textContent]',
          ),
        ),
    );
  };
  const click = async (selector) => {
    const pos = await run(
      '(() => { const el = document.querySelector(' +
        JSON.stringify(selector) +
        '); const r=el.getBoundingClientRect();const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);const hit=document.elementFromPoint(x,y);return {x,y,ok:el.contains(hit),actual:hit?.outerHTML.slice(0,110)}; })()',
    );
    assert(pos.ok, selector + ' hit ' + pos.actual);
    const point = { x: pos.x, y: pos.y, button: 'left', clickCount: 1 };
    wc.sendInputEvent({ ...point, type: 'mouseDown' });
    wc.sendInputEvent({ ...point, type: 'mouseUp' });
    await wait(90);
  };
  try {
    await until('!!document.querySelector(".tour-welcome[open]")');
    assert.deepEqual(shows, ['splash', 'editor']);
    assert(splash.isDestroyed());
    await shot(wc, 'welcome');
    const initial = await run('JSON.stringify(doc())');
    await click('.tour-welcome[open] .fill');
    for (let i = 1; i <= 7; i++) {
      await until('document.querySelector(".tour-progress")?.innerText.includes("' + i + ' / 7")');
      if (i === 2) {
        await click('.tour-actions .borderBtn');
        await until('document.querySelector(".tour-progress")?.innerText.includes("1 / 7")');
        await click('.tour-actions .fill');
      }
      if (i === 3) {
        win.setSize(960, 610);
        await wait(160);
      }
      if (i === 4) {
        win.setSize(1240, 800);
        await wait(160);
      }
      if (i === 5) {
        win.setSize(960, 610);
        await wait(160);
      }
      if (i === 7) assert(await run('deck==="issues"'));
      await shot(wc, 'step' + i);
      await click('[data-tour-target]');
      if (i === 5) {
        await until('!!document.querySelector(".font-editor[open]")');
        await run(
          'const input = $("font-size"); input.value="28"; input.dispatchEvent(new Event("input")); void 0',
        );
        assert(await run('document.querySelector(".font-preview").style.fontSize === "28px"'));
        await shot(wc, 'font-tour');
        await click('.font-editor[open] footer .fill');
      }
      console.log('Clicked', i);
    }
    await until('!!playing && !document.querySelector(".tour-layer")');
    await run('stopPlaying();void 0');
    assert.equal(await run('JSON.stringify(doc())'), initial);
    assert(fs.existsSync(path.join(tmp, 'welcome-complete')));
    wc.reload();
    await new Promise((r) => wc.once('did-finish-load', r));
    await until('project && document.getElementById("boot").hidden');
    await wait(350);
    assert(await run('!document.querySelector("dialog[open]")'));
    await run('ribbon("帮助");void 0');
    assert(await run('$("ribbon").scrollWidth <= $("ribbon").clientWidth'));
    await click('[data-action="tour"]');
    await click('.tour-welcome[open] .tour-link');
    await until('!document.querySelector("dialog[open]")');
    await click('[data-action="tour"]');
    await click('.tour-welcome[open] .fill');
    await run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));void 0');
    await until('!document.querySelector("dialog[open]") && !document.querySelector(".touring")');
    assert.deepEqual(errors, []);
    console.log(
      'PASS: startup order, bounds, seven UI clicks, font sandbox, resize, back, play, no mutation, reload, replay, skip, Esc',
    );
    app.exit(0);
  } catch (e) {
    console.error(e.stack, errors, shows);
    await shot(wc, 'failure');
    app.exit(1);
  }
}
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  if (!editor) {
    editor = win;
    win.setSize(1240, 800);
    wc.once('did-finish-load', () => verify(win));
  } else {
    splash = win;
    wc.once('did-finish-load', async () => {
      try {
        const a = screen.getPrimaryDisplay().workArea,
          r = win.getBounds();
        console.log('Splash', r, 'area', a);
        assert.equal(r.width, 552);
        assert.equal(r.height, 368);
        assert(
          Math.abs(r.x - a.x - (a.width - r.width) / 2) < 2 &&
            Math.abs(r.y - a.y - (a.height - r.height) / 2) < 2,
        );
        assert(!win.isMaximizable() && !win.isResizable() && !editor.isVisible());
        assert(
          await wc.executeJavaScript(
            'document.images[0].naturalWidth > 0 && document.body.textContent.includes("许兴逸")',
          ),
        );
        await shot(wc, 'splash');
      } catch (e) {
        errors.push(e.message);
      }
    });
  }
});
setTimeout(() => {
  console.error(errors, shows);
  app.exit(3);
}, 30000);
require(
  process.argv.includes('--packaged')
    ? '../outputs/PyMO Studio/resources/app.asar/main.js'
    : './studio/main',
);
