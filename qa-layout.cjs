'use strict';
// Run with node node_modules/electron/cli.js qa-layout.cjs [--packaged].
const { app, BrowserWindow, nativeTheme } = require('electron');
const fs = require('fs'),
  p = require('path'),
  assert = require('node:assert/strict');
const base = fs.mkdtempSync(p.join(__dirname, 'layout-qa-'));
const root = process.argv.includes('--packaged')
  ? '../outputs/PyMO Studio/resources/app.asar'
  : './studio';
app.setPath('userData', base);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
nativeTheme.themeSource = 'light';
BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.maximize = function () {};
const log = (...args) => console.log(...args);
log(base);
const pr = require(root + '/project.js').create(base, '创作入门', 'phone', '320,240');
const engine = require(root + '/engine.js');
assert.deepEqual(engine.check(pr.scripts, pr.config, pr.assets), []);
const start = engine.create(pr.scripts, pr.config);
const menu = start.next();
assert.equal(menu.title, '创作入门 · 主菜单');
assert.deepEqual(menu.choices, ['开始教程', '读取存档', '游戏设置']);
for (const [choice, event] of [
  [1, 'load'],
  [2, 'config'],
]) {
  const next = start.next(choice);
  assert(next.events.some((e) => e.cmd === event));
  assert.deepEqual(next.choices, menu.choices);
}
assert.equal(start.next(0).speaker, '向导');
for (const name of ['logo1', 'logo2', 'canvas']) {
  const pic = require('electron').nativeImage.createFromPath(p.join(pr.root, 'bg', name + '.png'));
  assert.deepEqual(pic.getSize(), { width: 320, height: 240 });
}
const script = [
  '#title 创作入门',
  '#bg canvas,BG_NOFADE,0',
  '#select_text 4,开始旅程,读取存档,音乐鉴赏,游戏设置,26,55,74,97,#FFFFFF,0',
  '#if FSEL=1,goto LOAD',
  '#if FSEL=2,goto MUSIC',
  '#if FSEL=3,goto SETTINGS',
  '#chara 0,guide,55,1,0',
  '#say 向导,一起试试新的选项菜单。',
  '#sel 2',
  '看对白',
  '修改选项',
  '#say 选项已经添加，可以开始试玩。',
  '#goto END',
  '#label LOAD',
  '#say 读取存档',
  '#goto END',
  '#label MUSIC',
  '#say 音乐鉴赏',
  '#goto END',
  '#label SETTINGS',
  '#say 游戏设置',
  '#label END',
  '#say ' + '这是用来测试分页的文字。'.repeat(10),
];
fs.writeFileSync(p.join(pr.root, 'script/start.txt'), '\ufeff' + script.join('\n'));
fs.writeFileSync(p.join(base, 'recent-projects.json'), JSON.stringify([pr.root]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => app.exit(3), 35000);
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents,
    errors = [];
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_ev, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  wc.once('did-finish-load', async () => {
    const run = (s) => wc.executeJavaScript(s, true);
    const until = async (s) => {
      for (let i = 0; i < 85; i++) {
        if (await run(s)) return;
        await wait(55);
      }
      throw Error(s + ' timed out');
    };
    const shot = async (name) => {
      await wait(200);
      await wc.capturePage();
      await wait(110);
      fs.writeFileSync(p.join(base, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const click = (type, x, y) =>
      wc.sendInputEvent({
        type,
        x: Math.round(x),
        y: Math.round(y),
        button: 'left',
        clickCount: 1,
        modifiers: type === 'mouseMove' ? ['leftButton'] : [],
      });
    try {
      await until('$(' + '"boot").hidden');
      await run('ribbon("插入");void 0');
      for (const [width, height] of [
        [960, 700],
        [1450, 935],
      ]) {
        win.setSize(width, height);
        await wait(190);
        assert(await run('$("ribbon").scrollWidth <= $("ribbon").clientWidth'));
      }
      await shot('insert-ribbon');
      const command = (id) =>
        run('document.querySelector(\'#ribbon [data-action="' + id + '"]\').click();void 0');
      await command('say');
      assert(await run('!!document.querySelector(\'dialog[open] [data-game-text="speaker"]\')'));
      await run('document.querySelector("dialog[open]").close();void 0');
      await command('narrate');
      assert(
        await run(
          '!!document.querySelector(\'dialog[open] [data-game-text="body"]\') && !document.querySelector(\'dialog[open] [data-game-text="speaker"]\')',
        ),
      );
      await run('document.querySelector("dialog[open]").close();void 0');
      await command('fonts');
      assert(await run('!!document.querySelector(".font-editor[open]")'));
      await run('document.querySelector(".font-editor[open]").close();ribbon("开始");void 0');
      win.setSize(1450, 935);
      await wait(230);
      await run(
        'window.q=x=>document.querySelector(x);window.items=x=>[...document.querySelectorAll(x+" .pms-choice")].map(n=>[n.offsetLeft,n.offsetTop,n.offsetWidth,n.offsetHeight]);jump("start",3);q(".guideSwitch").click();void 0',
      );
      await until('q("#canvas .pms-menu-highlight")?.naturalWidth>0');
      const a = await run('items("#canvas")');
      log('preview', a);
      assert.deepEqual(a[0], [83, 144, 153, 19]);
      await shot('editor');
      await run('play(false);void 0');
      await until('q("#player .pms-menu-highlight")?.naturalWidth>0');
      assert.deepEqual(await run('items("#player")'), a);
      assert(
        await run(
          'q("#player .pms-view").getBoundingClientRect().top>=q("#player .pms-toolbar").getBoundingClientRect().bottom',
        ),
      );
      await shot('menu');
      await run('q("#player .pms-choice").click();void 0');
      await until('q("#player .pms-dialog.pms-custom") && q("#player .pms-actor")?.naturalWidth>0');
      await shot('talk');
      await run('stopPlaying();q("#previewKeys .iconBtn").click();void 0');
      await until('q(".sceneLarge[open] #canvas")!==null');
      await run('q(".sceneLarge .borderBtn").click();void 0');
      await wait(220);
      assert.equal(await run('q("#canvas .pms-view").getBoundingClientRect().width'), 320);
      await run('q(".sceneLarge").close();void 0');
      await until('!!q("#right #canvas")');
      await wait(150);
      const [x, y, dx, dy] = await run(
        '(()=>{const b=q("#canvas .pms-choice").getBoundingClientRect(),v=q("#canvas .pms-view").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2,v.width/10,v.height/10]})()',
      );
      const historyBeforeDrag = await run('studioHistory.entries().length');
      click('mouseDown', x, y);
      await wait(65);
      click('mouseMove', x + dx / 2, y - dy / 2);
      await wait(65);
      click('mouseMove', x + dx, y - dy);
      await wait(85);
      assert.equal(await run('studioHistory.entries().length'), historyBeforeDrag);
      assert.equal(await run('lines()[2]'), script[2]);
      click('mouseUp', x + dx, y - dy);
      await wait(180);
      const movedMenu = await run('lines()[2]');
      log('drag', movedMenu);
      const historyAfterDrag = await run('studioHistory.entries()');
      assert.equal(historyAfterDrag.length, historyBeforeDrag + 1);
      assert.equal(historyAfterDrag[0].kind, 'structure');
      assert.equal(historyAfterDrag[0].label, '移动选项位置');
      const after = await run('items("#canvas")');
      assert(
        Math.abs(after[0][0] - a[0][0] - 32) <= 1 && Math.abs(after[0][1] - a[0][1] + 24) <= 1,
      );
      const shortcut = (key) =>
        run(
          `editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},ctrlKey:true,bubbles:true,cancelable:true}));void 0`,
        );
      await shortcut('z');
      assert.equal(await run('lines()[2]'), script[2]);
      await shortcut('y');
      assert.equal(await run('lines()[2]'), movedMenu);
      await run('play(true);void 0');
      await until('q("#player .pms-choice")!==null');
      assert.deepEqual(await run('items("#player")'), after);
      await run('document.querySelectorAll("#player .pms-choice")[2].click();void 0');
      await until('q("#player .pms-line")?.textContent==="音乐鉴赏"');
      await run('stopPlaying();jump("start",23);void 0');
      await until('!q(".scenePages").hidden');
      await run('q(".scenePages button:last-child").click();void 0');
      assert.equal(await run('q(".pms-dialog").dataset.page'), '2');
      await run('jump("start",10);void 0');
      await until('!!q(".pms-menu-option[width]")');
      assert.equal(await run('q(".pms-menu-option").offsetTop'), 40);
      await run(
        '[...q("#inspector").querySelectorAll("button")].find(b=>b.textContent==="改为自定区域").click();void 0',
      );
      await until('lines()[8].startsWith("#select_text 2,看对白,修改选项,")');
      assert.equal(await run('studioHistory.entries()[0].label'), '转换选项布局');
      await shortcut('z');
      assert.deepEqual(await run('lines().slice(8,11)'), script.slice(8, 11));
      await shortcut('y');
      await until('lines()[8].startsWith("#select_text 2,看对白,修改选项,")');
      await run('jump("start",lines().length);void 0');
      const beforeBranch = await run('project.scripts.start');
      await run('branch();q("dialog[open] .fill").click();void 0');
      const withBranch = await run('project.scripts.start');
      assert.match(withBranch, /#if FSEL=1,goto PATH_1_2[\s\S]+#label PATH_1_END/);
      assert.equal(await run('studioHistory.entries()[0].label'), '生成选项分支 PATH_1');
      await run(
        'jump("start",lines().length);insertSimple("label");q("dialog[open] input").value="TEST_LABEL";q("dialog[open] .fill").click();void 0',
      );
      const withLabel = await run('project.scripts.start');
      assert.match(withLabel, /#label TEST_LABEL$/);
      assert.equal(await run('studioHistory.entries()[0].label'), '插入标签 TEST_LABEL');
      await shortcut('z');
      assert.equal(await run('project.scripts.start'), withBranch);
      await shortcut('z');
      assert.equal(await run('project.scripts.start'), beforeBranch);
      await shortcut('y');
      assert.equal(await run('project.scripts.start'), withBranch);
      await shortcut('y');
      assert.equal(await run('project.scripts.start'), withLabel);
      assert.deepEqual(errors, []);
      log('PASS');
      app.exit(0);
    } catch (e) {
      console.error(e.stack, errors, await run('document.body.innerText.slice(-300)'));
      await shot('failure');
      app.exit(1);
    }
  });
});
require(root + '/main.js');
