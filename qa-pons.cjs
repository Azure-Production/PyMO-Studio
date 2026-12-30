'use strict';
// node qa-pons.cjs <imported Narcissu2 project> [--en] [--packaged]
// No original game or script is executed. The optional UI check uses the built app.asar.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function audit(folder, english) {
  const Project = require('./studio/project');
  const Engine = require('./studio/engine');
  const { root, scripts, config, assets } = Project.open(folder);
  const diagnostics = Engine.check(scripts, config, assets);
  const errors = diagnostics.filter((x) => x.level === 'error');
  console.log('Project:', {
    scripts: Object.keys(scripts).length,
    assets: assets.length,
    errors: errors.length,
    warnings: diagnostics.length - errors.length,
  });
  if (diagnostics.length) console.log(diagnostics.slice(0, 5));
  assert.equal(errors.length, 0, 'Broken script or asset references');
  assert.equal(config.startscript, 'start');
  assert.equal(Object.keys(scripts).length, 30);
  const vm = Engine.create(scripts, config);
  const menu = vm.next();
  assert(!menu.ended && menu.choices.length >= 4, 'Expected a playable main menu');
  const opening = { root, choices: menu.choices };
  const seen = new Set();
  const routes = [];
  // Bounds catch skipped chapters and accidental splitting of wrapped physical lines.
  for (const [index, chapters, minText, maxText, minVoice] of [
    [0, 19, 4000, 4700, 2000],
    [1, 9, 2100, 2500, 400],
    [2, 1, 95, 130, 30],
  ]) {
    const row = {
      route: menu.choices[index],
      chapters: 0,
      lines: 0,
      bg: 0,
      bgm: 0,
      vo: 0,
      se: 0,
      movie: 0,
    };
    let lastFile,
      matching = 0,
      frame = vm.next(index);
    for (let step = 0; ; step++) {
      const at = frame.file + ':' + frame.line;
      assert(step < 10000, 'Route did not return to the menu: ' + at);
      assert(!frame.error && !frame.ended, at + ' ' + (frame.error || 'premature end'));
      for (const { cmd } of frame.events) {
        if (['bg', 'bgm', 'vo', 'se', 'movie'].includes(cmd)) row[cmd]++;
      }
      if (frame.choices.length) {
        assert.equal(frame.file, config.startscript, 'Unexpected submenu: ' + at);
        assert.deepEqual(frame.choices, menu.choices);
        break;
      }
      if (frame.file !== lastFile) {
        assert(!seen.has(frame.file), 'Repeated chapter: ' + at);
        seen.add(frame.file);
        lastFile = frame.file;
        row.chapters++;
      }
      if (frame.text) {
        row.lines++;
        assert(
          !/\^|~(?:c7|i|s|u|%\d+|=0)~|^!s(?:d|\d+)/.test(frame.text),
          'Control code in dialogue: ' + at,
        );
        if ((english ? /[a-z]/i : /\p{Script=Han}/u).test(frame.text)) matching++;
        if (index === 0 && row.lines === 1) {
          assert(frame.bg && frame.bgm, 'Missing first scene image or music');
          opening.text = frame.text;
          opening.bg = frame.bg;
        }
      }
      frame = vm.next();
    }
    console.log(row);
    assert.equal(row.chapters, chapters);
    assert(row.lines >= minText && row.lines <= maxText, 'Unexpected dialogue count');
    assert(matching > row.lines * 0.8, 'Unexpected translation. Check --en.');
    assert(row.vo >= minVoice && row.bg && row.bgm && row.se, 'Missing scene or audio events');
    assert.equal(row.movie, index === 0 ? 1 : 0, 'Unexpected movie playback count');
    routes.push(row);
  }
  assert.equal(seen.size, 29);
  console.log('PASS: all three routes returned to main menu.', {
    chapters: seen.size,
    dialogue: routes.reduce((n, x) => n + x.lines, 0),
    voices: routes.reduce((n, x) => n + x.vo, 0),
  });
  return opening;
}

function launch(expected) {
  const profile = fs.mkdtempSync(path.join(__dirname, 'pons-qa-'));
  try {
    fs.writeFileSync(path.join(profile, 'recent-projects.json'), JSON.stringify([expected.root]));
    fs.writeFileSync(path.join(profile, 'expected.json'), JSON.stringify(expected));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const r = spawnSync(require('electron'), [__filename, '--qa-child', profile], {
      windowsHide: true,
      stdio: 'inherit',
      timeout: 65000,
      env,
    });
    if (r.error) throw r.error;
    assert.equal(r.status, 0);
    assert(fs.existsSync(path.join(profile, 'passed')), 'UI check did not complete');
  } finally {
    if (
      path.dirname(fs.realpathSync(profile)) === fs.realpathSync(__dirname) &&
      /^pons-qa-[a-z0-9]{6}$/i.test(path.basename(profile))
    ) {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

async function verify(wc, expected) {
  const run = (s) => wc.executeJavaScript(s, true);
  const until = async (s) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      if (await run(s)) return;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw Error('Timed out waiting for ' + s.slice(0, 70));
  };
  await until('$("boot").hidden && !busy');
  assert.equal(await run('project.root'), expected.root);
  await run('window.dispatchEvent(new KeyboardEvent("keydown", {key:"F5",cancelable:true}))');
  await until('document.querySelectorAll("#player .pms-choice").length >= 4');
  assert.deepEqual(
    await run('Array.from(document.querySelectorAll("#player .pms-choice"), b => b.textContent)'),
    expected.choices,
  );
  await run('document.querySelector("#player .pms-choice").click()');
  await until(
    'document.querySelector("#player .pms-line")?.textContent === ' + JSON.stringify(expected.text),
  );
  await until('document.querySelector("#player .pms-bg")?.naturalWidth > 0');
  const actual = await run('document.querySelector("#player .pms-bg").getAttribute("src")');
  const target = await run(
    'project.assets.find(a => a.folder === "bg" && a.name === ' +
      JSON.stringify(expected.bg) +
      ')?.url',
  );
  assert.equal(actual, target);
  console.log('PASS: app.asar, F5, main menu, first choice, matching opening line and image.');
}

function child(profile) {
  const { app, BrowserWindow, dialog } = require('electron');
  const expected = JSON.parse(fs.readFileSync(path.join(profile, 'expected.json'), 'utf8'));
  app.setPath('userData', profile);
  app.setPath('documents', profile);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('mute-audio');
  BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function () {};
  const finish = (error) => {
    if (error) console.error(error.stack || error);
    else fs.writeFileSync(path.join(profile, 'passed'), 'ok');
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
    app.quit(); // Release the normal project lease on will-quit.
  };
  setTimeout(() => finish('UI timeout'), 55000).unref();
  dialog.showErrorBox = (title, message) => finish(title + ': ' + message);
  app.once('browser-window-created', (_, win) => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    wc.once('did-finish-load', () => verify(wc, expected).then(() => finish(), finish));
  });
  const resources = path.resolve(__dirname, '../outputs/PyMO Studio/resources');
  Object.defineProperty(process, 'resourcesPath', { value: resources });
  require(path.join(resources, 'app.asar', 'main.js'));
}

if (process.versions.electron && process.argv.includes('--qa-child')) {
  child(process.argv[process.argv.indexOf('--qa-child') + 1]);
} else {
  const folder = process.argv[2];
  assert(folder && !folder.startsWith('--'), 'node qa-pons.cjs <工程目录> [--en] [--packaged]');
  const expected = audit(folder, process.argv.includes('--en'));
  if (process.argv.includes('--packaged')) launch(expected);
}
