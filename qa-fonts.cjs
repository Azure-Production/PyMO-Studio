'use strict';
const { app, BrowserWindow, nativeTheme, dialog } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const tmp = fs.mkdtempSync(path.join(__dirname, 'font-qa-'));
const mode = process.argv.includes('--packaged');
const bundle = path.resolve(mode ? '../outputs/PyMO Studio/resources/app.asar' : 'studio');
const Project = require(path.join(bundle, 'project.js'));
const runtime = path.resolve('../outputs/PyMO Studio/PyMO Studio.exe');
const originals = path.join(tmp, 'projects');
const output = path.join(tmp, 'export');
for (const dir of [originals, output]) fs.mkdirSync(dir);
const pro = Project.create(originals, 'Font QA', 'blank', '320,240', 'start');
fs.writeFileSync(
  path.join(pro.root, 'script', 'start.txt'),
  '#say Speaker,宽容柜格 · MMMMMiiiiiiii\n',
);
const sourceFont = path.join(process.env.SystemRoot, 'Fonts', 'consola.ttf');
const expectedBytes = fs.readFileSync(sourceFont);
const user = path.join(tmp, 'profile');
fs.mkdirSync(user);
fs.writeFileSync(path.join(user, 'welcome-complete'), '1');
fs.writeFileSync(path.join(user, 'recent.json'), JSON.stringify([pro.root]));
app.setPath('userData', user);
app.disableHardwareAcceleration();
nativeTheme.themeSource = process.argv.includes('--dark') ? 'dark' : 'light';
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function () {};
const inputs = [pro.root];
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [inputs.shift()] });
const watchdog = setTimeout(() => app.exit(2), 60000);
console.log(tmp);
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  wc.once('did-finish-load', async () => {
    const run = (code) => wc.executeJavaScript(code, true);
    async function until(code) {
      for (let i = 0; i < 150; i++) {
        if (await run(code)) return;
        await wait(45);
      }
      throw Error(
        'Timeout: ' +
          code +
          ' · ' +
          (await run('document.querySelector("dialog[open] .formError")?.innerText')),
      );
    }
    const addFont = async () => {
      wc.debugger.attach('1.3');
      try {
        const { root } = await wc.debugger.sendCommand('DOM.getDocument');
        const { nodeId } = await wc.debugger.sendCommand('DOM.querySelector', {
          nodeId: root.nodeId,
          selector: '.font-editor input[type=file]',
        });
        assert(nodeId);
        await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [sourceFont] });
      } finally {
        wc.debugger.detach();
      }
    };
    try {
      win.setSize(1100, 700);
      await until('project && $("boot").hidden');
      if (await run('project.config.gametitle !== "Font QA"')) await run('act("open")');
      await until('project.config.gametitle === "Font QA"');
      await run(
        'window.q=s=>document.querySelector(s); window.set=(s,v)=>{q(s).value=v;q(s).dispatchEvent(new Event("input"));}; window.apply=()=>q(".font-editor[open] footer .fill").click(); act("fonts"); void 0',
      );
      await until('q(".font-picker [role=status]").textContent.includes("种字体")');
      await run('set("#font-family","微软雅黑");void 0');
      assert(await run('!!q(\'[data-font="win:Microsoft YaHei"]\')'));
      await wait(220);
      await wc.capturePage();
      fs.writeFileSync(path.join(tmp, 'windows-font-search.png'), (await wc.capturePage()).toPNG());
      await run(
        'set("#font-family","Microsoft YaHei");q("#font-family").dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key:"Enter"}));void 0',
      );
      assert(await run('$("font-family").value === "微软雅黑 · Microsoft YaHei"'));
      await run('apply();void 0');
      await until('project.config.pymostudio_font === "win:Microsoft YaHei" && !q(".font-editor")');
      await run('act("save")');
      assert.equal(Project.open(pro.root).config.pymostudio_font, 'win:Microsoft YaHei');
      await run('act("reload")');
      await until('project.config.pymostudio_font === "win:Microsoft YaHei"');
      await run('act("fonts");void 0');
      await until('$("font-family").value.includes("Microsoft YaHei")');
      await run(
        'set("#font-family","Georgia");q(\'[data-font="georgia"]\').click();set("#font-size","28");set("#font-text-color","eab");q(".font-colors:nth-child(2) .font-swatch:nth-child(7)").click(); void 0',
      );
      assert(await run('q(".font-preview").style.fontFamily.includes("Georgia")'));
      assert(await run('q(".font-preview-text").style.color === "rgb(238, 170, 187)"'));
      assert(await run('q(".font-preview-name").style.color === "rgb(155, 233, 255)"'));
      await wc.capturePage();
      fs.writeFileSync(path.join(tmp, 'font-editor.png'), (await wc.capturePage()).toPNG());
      await run('apply();void 0');
      await until('q("#canvas .pms-dialog")?.style.fontFamily.includes("Georgia")');
      assert.equal(await run('getComputedStyle(q("#canvas .pms-dialog")).fontSize'), '28px');
      assert.equal(
        await run('getComputedStyle(q("#canvas .pms-name-text")).color'),
        'rgb(155, 233, 255)',
      );
      await run('act("undo")');
      assert.equal(await run('project.config.fontsize'), '16');
      await run('act("redo")');
      assert.equal(await run('project.config.fontsize'), '28');
      await run('act("fonts")');
      await addFont();
      await until('q(".font-file .hint").textContent.includes("default.ttf")');
      assert(
        await run(
          '$("font-family").value === "工程字体 / 默认" && q(".font-preview").style.fontFamily.startsWith("PyMOFont")',
        ),
      );
      await run('apply();void 0');
      await until(
        'q("#canvas .pms-dialog")?.style.fontFamily.startsWith("PyMOFont") && [...document.fonts].some(face=>face.family.startsWith("PyMOFont") && face.status==="loaded")',
      );
      assert(!fs.existsSync(path.join(pro.root, 'system', 'default.ttf')));
      const publisher = require(path.join(bundle, 'publish.js'));
      const doc = await run('doc()');
      const kind = mode ? 'win' : 'copy';
      const built = await publisher({
        project: Project.open(pro.root),
        doc,
        parent: output,
        kind,
        runtime,
      });
      const game = mode ? path.join(built.path, 'resources', 'game') : built.path;
      assert(fs.readFileSync(path.join(game, 'system', 'default.ttf')).equals(expectedBytes));
      assert.equal(Project.open(game).config.pymostudio_namecolor, '#9BE9FF');
      await run('act("save")');
      assert(fs.readFileSync(path.join(pro.root, 'system', 'default.ttf')).equals(expectedBytes));
      await run('act("reload")');
      await until('q("#canvas .pms-dialog")?.style.fontFamily.startsWith("PyMOFont")');
      await run('act("run")');
      await until('q("#player .pms-dialog")?.style.fontFamily.startsWith("PyMOFont")');
      await run('stopPlaying(); act("cpymo"); void 0');
      await until('!!q("dialog[open] select")');
      await run(
        'window.choose3DS=()=>{q("dialog[open] select").value="3ds";q("dialog[open] select").dispatchEvent(new Event("change"));};choose3DS();void 0',
      );
      assert(
        await run(
          'q("dialog[open] .warn").getBoundingClientRect().height > 0 && q("dialog[open] .warn").textContent.includes("思源黑体")',
        ),
      );
      await wait(180);
      await wc.capturePage();
      fs.writeFileSync(path.join(tmp, '3ds-warning.png'), (await wc.capturePage()).toPNG());
      inputs.splice(0, inputs.length, output);
      await run('q("dialog[open] .fill").click();void 0');
      await until('q("dialog[open] pre")?.textContent.includes("CPyMO 3ds")');
      const target3ds = await run('q("dialog[open] pre").textContent');
      assert(!fs.existsSync(path.join(target3ds, 'system', 'default.ttf')));
      assert(fs.readFileSync(path.join(pro.root, 'system', 'default.ttf')).equals(expectedBytes));
      const tool = require(path.join(bundle, 'cpymo-tools.js'));
      const savedProject = Project.open(pro.root);
      const psp = await tool.runTool({
        project: savedProject,
        doc: Project.view(savedProject),
        parent: output,
        exe: path.resolve('vendor-cpymo/cpymo-tool.exe'),
        action: 'psp',
      });
      assert(fs.readFileSync(path.join(psp.path, 'system', 'default.ttf')).equals(expectedBytes));
      assert.equal(Project.open(target3ds).config.fontsize, '28');
      assert.equal(Project.open(target3ds).config.textcolor.toUpperCase(), '#EEAABB');
      console.log(
        'PASS: presets, hex and palette, size, undo/redo, TTF import, preview, export, save/reload, playtest, 3DS UI and real conversion.',
      );
      clearTimeout(watchdog);
      app.exit(0);
    } catch (e) {
      console.error(e.stack);
      if (!wc.isDestroyed())
        fs.writeFileSync(path.join(tmp, 'failure.png'), (await wc.capturePage()).toPNG());
      app.exit(1);
    }
  });
});
require(path.join(bundle, 'main.js'));
