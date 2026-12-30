'use strict';
// Run with node qa-renpy.cjs [--packaged]. Only the native file chooser is stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:path');
const { spawnSync } = require('node:child_process');
const packaged = process.argv.includes('--packaged');

function launch() {
  // The parent cleans up after Chromium has released its profile and lock files.
  const base = fs.mkdtempSync(p.join(__dirname, 'renpy-qa-'));
  try {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const args = [__filename, '--test-window', base];
    if (packaged) args.push('--packaged');
    const electron = process.versions.electron ? process.execPath : require('electron');
    const child = spawnSync(electron, args, {
      windowsHide: true,
      stdio: 'inherit',
      timeout: 75000,
      env,
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    if (
      p.dirname(fs.realpathSync(base)) === fs.realpathSync(__dirname) &&
      /^renpy-qa-[a-z0-9]{6}$/i.test(p.basename(base))
    ) {
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
  }
  if (process.versions.electron) require('electron').app.exit(process.exitCode);
}

function fixture(base) {
  const root = p.join(base, '森林来客');
  const game = p.join(root, 'game');
  fs.mkdirSync(p.join(game, 'images'), { recursive: true });
  fs.mkdirSync(p.join(game, 'chapters'));
  fs.mkdirSync(p.join(game, 'tl', 'english'), { recursive: true });
  fs.writeFileSync(
    p.join(game, 'script.rpy'),
    [
      'define config.name = _("森林来客")',
      'label start:',
      '    scene bg station',
      '    show rin at left',
      '    r "你看见小鹿了吗？"',
      '    menu:',
      '        "稍等片刻":',
      '            "我们在树下歇了一会儿。"',
      '        "跟着脚印":',
      '            call read_letter',
      '    "天亮了。"',
      '    return',
    ].join('\n'),
  );
  fs.writeFileSync(
    p.join(game, 'chapters', 'letter.rpy'),
    [
      'define r = Character("小林")',
      'image bg station = "images/platform.png"',
      'image rin = "images/rin.png"',
      'label read_letter:',
      '    r "脚印通往远处的湖泊。"',
      '    return',
    ].join('\n'),
  );
  fs.writeFileSync(p.join(game, 'tl', 'english', 'script.rpy'), 'label start:\n    "WRONG ENTRY"');
  for (const [original, name] of [
    ['canvas', 'platform'],
    ['guide', 'rin'],
  ]) {
    fs.copyFileSync(
      p.join(__dirname, 'studio', 'defaults', original + '.png'),
      p.join(game, 'images', name + '.png'),
    );
  }
  return root;
}

async function verify(wc) {
  const run = (s) => wc.executeJavaScript(s, true);
  const until = async (s, timeout = 10000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await run(s)) return;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    throw Error('Timeout: ' + s + '\n' + (await run('document.body.innerText.slice(-1000)')));
  };
  const key = (value) =>
    run(
      'window.dispatchEvent(new KeyboardEvent("keydown", {key:' +
        JSON.stringify(value) +
        ', cancelable:true}))',
    );
  await until('$("boot").hidden');
  await run('ribbon("转译")');
  const warning = /实验性功能.*正在开发中.*不保证稳定性/;
  for (const kind of ['ons', 'kag', 'renpy']) {
    await run('document.querySelector("[data-action=' + kind + ']").click()');
    await until('!!document.querySelector(".ptx-dialog[open]")');
    assert.equal(await run('document.querySelector(".ptx-select").value'), kind);
    assert.match(await run('document.querySelector(".ptx-dialog").innerText'), warning);
    if (kind === 'renpy') break;
    await run('document.querySelector(".ptx-close").click()');
    await until('!document.querySelector(".ptx-dialog")');
  }
  await run(
    'Array.from(document.querySelectorAll(".ptx-tools button")).find(b => b.textContent === "载入示例").click()',
  );
  await until(
    '!document.querySelector(".ptx-dialog[aria-busy=true]") && !!document.querySelector(".ptx-code").value',
  );
  const script = await run('document.querySelectorAll(".ptx-code")[1].value');
  assert.match(script, /#say 向导,第一笔，想用什么颜色？/);
  assert.match(script, /#sel 2\n蓝色\n金色/);
  assert.match(script, /#bg canvas,/);
  assert.equal(await run('document.querySelectorAll(".ptx-issue").length'), 0);
  assert.match(await run('document.querySelector(".ptx-totals").textContent'), /求值 [1-9]/);
  await run('document.querySelector("[aria-label=转译方式]").value="static";document.querySelector("[aria-label=转译方式]").dispatchEvent(new Event("change"));document.querySelector(".ptx-tools .ptx-primary").click()');
  await until('!document.querySelector(".ptx-dialog[aria-busy=true]") && !!document.querySelector(".ptx-issue")');
  assert.doesNotMatch(await run('document.querySelectorAll(".ptx-code")[1].value'), /#bg canvas,/);
  await run('document.querySelector(".ptx-close").click()');
  await until('!document.querySelector("dialog[open]")');
  await run('document.querySelector("[data-action=autoImport]").click()');
  await until('!!document.querySelector(".ingest[open] .ingest-actions")');
  assert.match(await run('document.querySelector(".ingest").innerText'), warning);
  assert.equal(await run('document.querySelector(".ingest select").value'), 'auto');
  assert.equal(await run('document.querySelector(".ingest [aria-label=转译方式]").value'), 'hybrid');
  await run('document.querySelector(".ingest [aria-label=转译方式]").value="trace";document.querySelector(".ingest [aria-label=转译方式]").dispatchEvent(new Event("change"));document.querySelector(".ingest-observer button").click()');
  await until('document.querySelector(".ingest-observer .hint").textContent.includes("已导出至")');
  await run('document.querySelector(".ingest [aria-label=转译方式]").value="hybrid";document.querySelector(".ingest [aria-label=转译方式]").dispatchEvent(new Event("change"))');
  await run('document.querySelectorAll(".ingest-actions button")[1].click()');
  await until(
    '!!document.querySelector(".ingest[open] footer .fill, .ingest[open] .formError:not([hidden])")',
    30000,
  );
  const summary = await run('document.querySelector(".ingest[open]").innerText');
  assert.match(summary, /Ren['’]Py/);
  assert.match(summary, /2 个源文件/);
  assert.match(summary, /1 组选项/);
  assert.match(summary, /检查通过/);
  await run('document.querySelector(".ingest[open] footer .fill").click()');
  await until('!busy && !document.querySelector("dialog[open]")');
  assert.match(await run('project.config.gametitle'), /森林来客/);
  assert.equal(await run('project.config.imagesize'), '1280,720');
  assert.equal(await run('issues.filter(i=>i.level==="error").length'), 0);
  const root = await run('project.root');
  assert(fs.existsSync(p.join(root, '导入报告.txt')));
  assert(fs.existsSync(p.join(root, 'gameconfig.txt')));
  await key('F5');
  await until('document.querySelector("#player .pms-line")?.textContent === "你看见小鹿了吗？"');
  assert.equal(await run('document.querySelector("#player .pms-speaker").textContent'), '小林');
  await until(
    'document.querySelector("#player .pms-bg")?.naturalWidth === 1280 && document.querySelector("#player .pms-figures img")?.naturalWidth > 0',
  );
  await key(' ');
  await until('document.querySelectorAll("#player .pms-choice").length===2');
  assert.deepEqual(
    await run('Array.from(document.querySelectorAll("#player .pms-choice"),b=>b.textContent)'),
    ['稍等片刻', '跟着脚印'],
  );
  await key('2');
  await until('document.querySelector("#player .pms-line")?.textContent === "脚印通往远处的湖泊。"');
  await key(' ');
  await until('document.querySelector("#player .pms-line")?.textContent === "天亮了。"');
  await key(' ');
  await until('document.querySelector("#player .pms-heading")?.textContent === "本段剧情已结束"');
  await key('Escape');
  await until('$("player").hidden');
  console.log(
    'PASS:',
    packaged ? 'app.asar' : 'development',
    'Ren’Py sample, folder detection, graphics, F5, menu, cross-file call and return.',
  );
}

function child(base) {
  const { app, BrowserWindow, dialog } = require('electron');
  const fail = (e) => {
    console.error(e.stack || e);
    app.exit(1);
  };
  setTimeout(() => fail('Ren’Py QA timeout'), 60000);
  app.setPath('userData', base);
  app.setPath('documents', base);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('mute-audio');
  BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function () {};
  dialog.showErrorBox = (title, text) => fail(title + ': ' + text);
  const folder = fixture(base);
  dialog.showOpenDialog = async (_, opts) => {
    assert(opts.properties.includes('openDirectory'));
    return { filePaths: [opts.title.includes('可信') ? p.join(folder,'game') : folder], canceled: false };
  };
  app.once('browser-window-created', (_, win) => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    wc.once('did-finish-load', () => verify(wc).then(() => app.exit(0), fail));
  });
  if (packaged) {
    const dist = p.resolve(__dirname, '../outputs/PyMO Studio/resources');
    Object.defineProperty(process, 'resourcesPath', { value: dist });
    process.env.PATH = p.join(process.env.SystemRoot, 'System32');
    require(p.join(dist, 'app.asar', 'main.js'));
  } else require('./studio/main');
}

if (process.versions.electron && process.argv.includes('--test-window'))
  child(process.argv[process.argv.indexOf('--test-window') + 1]);
else launch();
