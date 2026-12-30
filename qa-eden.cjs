'use strict';
const { app, BrowserWindow, dialog, nativeTheme } = require('electron'),
  p = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const testPath = fs.mkdtempSync(p.join(__dirname, 'eden-qa-')),
  appRoot = process.argv.includes('--packaged')
    ? '../outputs/PyMO Studio/resources/app.asar'
    : './studio';
app.setPath('userData', testPath);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
nativeTheme.themeSource = 'light';
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function () {};
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [testPath] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
console.log(testPath);
setTimeout(() => app.exit(3), 40000);
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  const run = (s) => wc.executeJavaScript(s, true);
  const errors = [];
  wc.on('console-message', (_, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  const until = async (q) => {
    for (let i = 0; i < 130; i++) {
      if (await run(q)) return;
      await wait(55);
    }
    throw Error(q);
  };
  const shot = async (n) => {
    await wait(180);
    await wc.capturePage();
    await wait(120);
    fs.writeFileSync(p.join(testPath, n + '.png'), (await wc.capturePage()).toPNG());
  };
  wc.once('did-finish-load', async () => {
    try {
      await until('$(' + '"boot").hidden');
      win.setContentSize(1370, 865);
      await wait(240);
      await run(
        'window.q=s=>document.querySelector(s);window.audios=[];window.Audio=class extends Audio{constructor(){super();audios.push(this)}};void act("about");',
      );
      const { credits, lines } = require(appRoot + '/eden-credits.js');
      const verifyCredits = async (selector) => {
        const text = await run('q(' + JSON.stringify(selector) + ').innerText');
        assert(text.includes('汉化 ©2025'));
        for (const [role, value] of credits.roles)
          assert(text.includes(role) && text.includes(value), role);
      };
      await verifyCredits('.eden-credits');
      assert.deepEqual(
        await run('[...document.querySelectorAll(".eden-link")].map(b=>b.title)'),
        credits.sources.map((row) => row[1]),
      );
      await shot('about');
      await run('q("dialog").close();newProject();q(".eden-template .borderBtn").click();void 0');
      await until('q(".eden-template img")?.naturalWidth===218');
      await shot('template');
      await run('q("dialog footer .fill").click();void 0');
      await until('project.config.gametitle==="Eden樂園"');
      assert.equal(await run('project.config.gameauthor'), '©Team Eye Mask 2005 · 汉化 ©2025');
      assert.deepEqual(
        await run('[issues.length,Object.keys(project.scripts).length,project.assets.length]'),
        [0, 7, 39],
      );
      await run('gameInfo();void 0');
      await verifyCredits('dialog.game-info .eden-credits');
      await shot('credits');
      await run('q("dialog.game-info").close()');
      await until('q("#canvas .pms-actor")?.naturalWidth>0');
      await shot('editor');
      await run('play(false);void 0');
      await until(
        'q("#player .pms-playtitle").textContent==="Eden樂園" && q("#player .pms-actor")?.naturalWidth>0 && !q("#player .pms-view").getAnimations({subtree:true}).length && q("#player .pms-fade").style.backgroundColor==="transparent"',
      );
      await shot('title');
      assert.equal(await run('q("#player .pms-layer").textContent'), credits.translation);
      await run(
        '[...document.querySelectorAll("#player .pms-toolbar button")].find(b=>b.textContent==="设置").click();q(".pms-credit-heading").click()',
      );
      await verifyCredits('.pms-translation');
      await shot('stage-credits');
      await run('q(".pms-sheet-head button").click()');
      await run('q("#player .pms-view").click()');
      await until(
        'q("#player .pms-dialog.pms-custom") && audios.some(a=>!a.paused&&a.currentTime>0)',
      );
      assert.deepEqual(
        await run(
          'let d=q("#player .pms-line");[d.offsetLeft,d.offsetTop,d.offsetWidth,q("#player .pms-dialog").dataset.pages]',
        ),
        [432, 36, 480, '3'],
      );
      await run(
        'playing.next();window.toolbar=t=>[...document.querySelectorAll("#player .pms-toolbar button")].find(b=>b.textContent===t).click();toolbar("存档");q(".pms-sheet .pms-row").click();playing.next();void 0',
      );
      assert.equal(await run('q("#player .pms-dialog").dataset.page'), '3');
      await run('toolbar("读档");q(".pms-sheet .pms-row").click();void 0');
      await until('q("#player .pms-dialog").dataset.page==="2"');
      await run('stopPlaying();jump("ch01",18);play(true);void 0');
      await until(
        'q("#player .pms-dialog.pms-custom") && q("#player .pms-bg")?.naturalWidth===960',
      );
      await run('playing.next();playing.next();void 0');
      await shot('read');
      await run(
        'stopPlaying();jump("ch06",project.scripts.ch06.split("\\n").findLastIndex(x=>x.startsWith("#say"))+1);play(true);void 0',
      );
      await until('!!q("#player .pms-dialog.pms-custom")');
      await run('for(let i=0;i<9;i++) playing.next();void 0');
      await until('q("#player .pms-heading")?.textContent==="本段剧情已结束"');
      const pr = require(appRoot + '/project.js').create(testPath, 'Eden樂園', 'eden');
      assert.equal(pr.root, p.join(testPath, 'Eden樂園 (2)'));
      const audit = await run(
        '(()=>{let paragraphs=0,bad=0,widest=0;const vm=Pymo.create(project.scripts,project.config),font=StageMetrics(project.config,960,544).font;for(let i=0;i<2000;i++){const f=vm.next();if(f.ended)break;if(!f.text)continue;for(const para of f.text.split(String.fromCharCode(10)).filter(Boolean)){paragraphs++;const r=StageDialog.wrap(para,480,font,true);if(r.join("")!==para)throw Error("Dropped text");for(const [j,l] of r.entries()){if(j&&/^[，。！？、：；」』）》】”’…～]/.test(l))bad++;widest=Math.max(widest,StageDialog.measure(l,font));}}}return {paragraphs,bad,widest}})()',
      );
      console.log('Layout:', audit);
      assert.equal(audit.paragraphs, 1036);
      assert.equal(audit.bad, 0);
      assert(audit.widest <= 480.01);
      if (process.argv.includes('--packaged')) {
        const publish = require(appRoot + '/publish.js');
        const result = await publish({
          project: pr,
          doc: pr,
          parent: testPath,
          kind: 'win',
          runtime: p.resolve(__dirname, '../outputs/PyMO Studio/PyMO Studio.exe'),
        });
        assert(fs.existsSync(result.exe));
        assert(!fs.existsSync(p.join(result.path, 'resources/eden.asar')));
        const game = require(appRoot + '/project.js').open(p.join(result.path, 'resources/game'));
        assert(
          fs
            .readFileSync(p.join(game.root, 'CREDITS.txt'))
            .equals(fs.readFileSync(p.join(pr.root, 'CREDITS.txt'))),
        );
        assert.equal(
          require(appRoot + '/project.js')
            .readText(p.join(game.root, 'CREDITS.txt'))
            .text.trim(),
          lines.join('\n'),
        );
        assert.equal(fs.statSync(result.exe).size > 1000000, true);
        assert.deepEqual(game.scripts, pr.scripts);
        assert.deepEqual(game.config, pr.config);
        assert.equal(game.assets.length, pr.assets.length);
        console.log('Export:', result.path);
      }
      assert.deepEqual(errors, []);
      console.log(
        'PASS: template, title, audio playback, page 2 save/load, chapter launch, ending, independent second copy',
      );
      app.exit(0);
    } catch (e) {
      console.error(e.stack, errors);
      await shot('failed');
      app.exit(1);
    }
  });
});
require(appRoot + '/main.js');
