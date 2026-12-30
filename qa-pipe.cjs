"use strict";
// Run with node qa-pipe.cjs. A real (hidden) Electron window drives the IPC
// path and utility process. Do not rely on stdout to report child results.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const delay = require("node:timers/promises").setTimeout;
const count = 12;

async function drive() {
  const base = fs.mkdtempSync(path.join(__dirname, "qa-pipe-"));
  const profile = path.join(base, "profile");
  const documents = path.join(base, "documents");
  const src = path.join(base, "原作");
  try {
    for (const dir of [profile, documents, path.join(src, "system")])
      fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(src, "first.ks"), "导入完毕。[p]");
    for (let i = 0; i < count; i++)
      fs.copyFileSync(
        path.join(__dirname, "studio", "icon.png"),
        path.join(src, "system", "sprite" + i + ".png"),
      );
    const child = spawn(require("electron"), [__filename, base], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 45000,
    });
    child.stdout.destroy();
    let errors = "";
    child.stderr.on("data", (chunk) => {
      errors = (errors + chunk).slice(-2000);
    });
    const [code, signal] = await once(child, "exit");
    const report = path.join(base, "result.json");
    const result = fs.existsSync(report)
      ? JSON.parse(fs.readFileSync(report, "utf8"))
      : {};
    const logFile = path.join(profile, "logs", "app.log");
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
    assert.equal(
      code,
      0,
      [signal, result.error, errors, log.slice(-2000)]
        .filter(Boolean)
        .join("\n"),
    );
    assert.equal(result.injected, 2);
    assert.equal(result.hidden, true);
    assert.equal(result.count, count);
    assert.equal(result.popups, 0);
    assert.equal(
      path.dirname(result.root),
      path.join(documents, "PyMO Studio", "导入工程"),
    );
    assert.match(
      fs.readFileSync(path.join(result.root, "script", "first.txt"), "utf8"),
      /导入完毕/,
    );
    assert.match(log, /导入 检索脚本与素材/);
    assert.match(
      log,
      new RegExp("导入 导入素材 · FFmpeg " + count + " " + count),
    );
    assert.match(log, /导入 清理临时文件并打开工程/);
    console.log(
      "PASS: closed stdout; injected EPIPE on stdout/stderr; " +
        count +
        " assets imported, no error dialogs; userData/logs/app.log verified.",
    );
  } finally {
    if (
      path.dirname(base) === __dirname &&
      /^qa-pipe-\w{6}$/.test(path.basename(base))
    ) {
      fs.rmSync(base, {
        recursive: true,
        force: true,
        maxRetries: 6,
        retryDelay: 300,
      });
    }
  }
}

function start() {
  const { app, dialog, BrowserWindow } = require("electron");
  const base = process.argv[2];
  app.setPath("userData", path.join(base, "profile"));
  app.setPath("documents", path.join(base, "documents"));
  app.disableHardwareAcceleration();
  BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
  const report = path.join(base, "result.json");
  const done = (status, data) => {
    fs.writeFileSync(report, JSON.stringify(data));
    app.exit(status);
  };
  const fail = (e) => done(1, { error: e.stack || String(e) });
  let injected = 0,
    popups = 0;
  dialog.showOpenDialog = async () => ({
    filePaths: [path.join(base, "原作", "first.ks")],
    canceled: false,
  });
  dialog.showErrorBox =
    dialog.showMessageBoxSync =
    dialog.showMessageBox =
      (...args) => {
        popups++;
        fail(Error("Unexpected error dialog: " + args.map(String).join(" ")));
      };
  setTimeout(
    () => fail(Error("Timed out while importing after pipe closure.")),
    35000,
  );
  const baseline = [process.stdout, process.stderr].map((s) =>
    s.listenerCount("error"),
  );
  app.once("browser-window-created", (_event, win) => {
    const contents = win.webContents,
      send = contents.send.bind(contents);
    contents.send = (channel, ...payload) => {
      if (channel === "studio:progress" && !injected) {
        // The Windows GUI executable may suppress real console writes. Exercise
        // both handlers deterministically during the first progress message.
        for (const [i, stream] of [process.stdout, process.stderr].entries()) {
          assert.ok(
            stream.listenerCount("error") > baseline[i],
            "Missing pipe error handler",
          );
          assert.ok(
            stream.emit(
              "error",
              Object.assign(Error("write EPIPE"), { code: "EPIPE" }),
            ),
          );
          injected++;
        }
      }
      return send(channel, ...payload);
    };
    contents.once("did-finish-load", async () => {
      const js = (source) => contents.executeJavaScript(source);
      try {
        for (
          let i = 0;
          i < 100 && !(await js('typeof project!=="undefined" && !!project'));
          i++
        )
          await delay(50);
        await js("openImport()");
        await js('document.querySelector(".ingest-actions button").click()');
        for (let i = 0; i < 300 && (await js("busy")); i++) await delay(80);
        const state = await js(
          '({root:project.root,count:project.assets.filter(x=>x.name.startsWith("sprite")).length,dialog:document.querySelector("dialog[open]")?.innerText})',
        );
        assert.match(state.dialog || "", /已打开导入的工程/);
        done(0, { ...state, injected, popups, hidden: !win.isVisible() });
      } catch (e) {
        fail(e);
      }
    });
  });
  require("./studio/main");
}
if (process.versions.electron) start();
else
  drive().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
