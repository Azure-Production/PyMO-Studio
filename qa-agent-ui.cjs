'use strict';
// Run with node qa-agent-ui.cjs [--packaged] [--shots]. No real clipboard or user data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:path');
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(
    require('electron'),
    [__filename, ...process.argv.slice(2)],
    { windowsHide: true, timeout: 35000, env, encoding: 'utf8' },
  );
  console.log(child.stdout);
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  return;
}
const { app, BrowserWindow, clipboard, dialog, nativeTheme } = require('electron');
const base = fs.mkdtempSync(p.join(__dirname, 'agent-ui-qa-'));
console.log('QA directory:', base);
app.setPath('userData', base);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = () => {};
const source = process.argv.includes('--cpymo');
const root = require('./studio/project').create(base, '中文 工程', 'blank', undefined, undefined, source ? 'cpymo' : 'pymo').root;
const { run } = require('./studio/agent-core');
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
let copied = '';
clipboard.writeText = (text) => {
  copied = text;
};
const packed = process.argv.includes('--packaged');
const bin = packed ? p.resolve(__dirname, '../outputs/PyMO Studio') : base;
if (!packed) fs.writeFileSync(p.join(bin, 'pymo-agent.exe'), '');
process.execPath = p.join(bin, 'PyMO Studio.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => app.exit(2), 30000);
app.on('browser-window-created', (_, win) => {
  const contents = win.webContents;
  const errors = [];
  contents.setBackgroundThrottling(false);
  contents.on('console-message', (_, info) => {
    if (info.level === 'error') errors.push(info.message);
  });
  contents.once('did-finish-load', async () => {
    const js = (source) => contents.executeJavaScript(source, true);
    async function until(source) {
      for (let i = 0; i < 120; i++) {
        if (await js(source)) return;
        await sleep(35);
      }
      throw Error('Timeout: ' + source);
    }
    async function shot(name) {
      if (!process.argv.includes('--shots')) return;
      await contents.capturePage();
      await sleep(180);
      fs.writeFileSync(p.join(base, name + '.png'), (await contents.capturePage()).toPNG());
    }
    try {
      await until('$("boot").hidden');
      await js(
        'window.q=s=>document.querySelector(s);ribbon("帮助");q("[data-action=agent]").click()',
      );
      await until('q(".agent-panel")?.open');
      assert(await js('q(".agent-setup button").disabled'));
      await assert.rejects(js('invoke("agentExportConfig",{root:project.root,id:"codex"})'), /请先新建工程/);
      await js('q(".agent-panel").close();act("open")');
      await until('project.root===' + JSON.stringify(root));
      const addition = (source ? '' : '#say ') + '已保存。\n';
      await js('editor.view.dispatch({changes:{from:editor.view.state.doc.length, insert:' + JSON.stringify(addition) + '}});ribbon("帮助");q("[data-action=agent]").click()');
      await until('q(".agent-panel")?.open && dirty()');
      if (source) {
        assert(await js('q(".agent-prompt").textContent.includes("YukimiScript")'));
        assert(await js('q(".agent-write").parentElement.textContent.includes("src/*.ykm")'));
      }
      assert.equal(await js('q(".agent-write input").checked'), false);
      assert(!(await js('q(".agent-code").textContent.includes("--write")')));
      await assert.rejects(run(root, 'export', { kind: 'zip' }), { code: 'PROJECT_LOCKED' });
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        win.setSize(...(theme === 'light' ? [1320, 900] : [960, 610]));
        await sleep(130);
        assert.deepEqual(await js('[...q(".agent-clients").children].map(b=>b.dataset.client)'), [
          'codex', 'claude', 'workbuddy', 'generic',
        ]);
        for (const id of ['codex', 'claude', 'workbuddy', 'generic']) {
          await js('q("[data-client=' + id + ']").click()');
          assert(
            await js('q(".agent-panel .body").scrollWidth <= q(".agent-panel .body").clientWidth'),
          );
          for (const [button, content] of [
            ['fill', 'agent-code'],
            ['borderBtn', 'agent-prompt'],
          ]) {
            copied = '';
            await js('q(".agent-preview > .row:not(.agent-fields) .' + button + '").click()');
            await until('q(".agent-feedback").textContent.includes("已复制")');
            assert.equal(copied, await js('q(".' + content + '").textContent'));
          }
          if (['workbuddy', 'generic'].includes(id)) await shot(theme + '-' + id);
        }
      }
      assert(await js('q(".agent-setup").hidden'));
      const generic = JSON.parse(await js('q(".agent-code").textContent')).mcpServers.pymo;
      assert.equal(generic.type, 'stdio');
      for (const [i, expected] of [
        generic.command,
        generic.args.join('\n'),
        "& '" + generic.command + "' check --json --project '" + root + "'",
      ].entries()) {
        copied = '';
        await js('q(".agent-fields").children[' + i + '].click()');
        await until('q(".agent-feedback").textContent.includes("已复制")');
        assert.equal(copied, expected);
      }
      await js('q("[data-client=claude]").click()');
      assert(await js('!q(".agent-fields").children[3].hidden'));
      copied = '';
      await js('q(".agent-fields").children[3].click()');
      await until('q(".agent-feedback").textContent.includes("已复制")');
      assert.match(copied, /claude mcp add --transport stdio --scope local/);
      await js('q("[data-client=workbuddy]").click()');
      assert(await js('!q(".agent-fields").hidden'));
      assert(await js('q(".agent-prompt").textContent.includes("pymo_inspect")'));
      await js('q(".agent-setup button").click()');
      await until('q(".agent-result").textContent.includes("已导出")');
      const readDir = await js('q(".agent-setup button:nth-child(2)").title');
      assert.ok(readDir.startsWith(p.join(base, 'agent-integrations') + p.sep));
      const buddyFile = p.join(readDir, 'mcp.json');
      const buddy = fs.readFileSync(buddyFile, 'utf8');
      assert.deepEqual(JSON.parse(buddy).mcpServers.pymo, {
        command: p.join(bin, 'pymo-agent.exe'),
        args: ['mcp', '--project', root],
      });
      assert(fs.existsSync(p.join(readDir, 'pymo-studio/SKILL.md')));
      await js('q(".agent-write input").click()');
      await js('q(".agent-setup button").click()');
      await until('q(".agent-result").textContent.includes("已导出")');
      const writeDir = await js('q(".agent-setup button:nth-child(2)").title');
      assert.notEqual(writeDir, readDir);
      assert(await js('q(".agent-code").textContent.includes("--write")'));
      const writeConfig = JSON.parse(fs.readFileSync(p.join(writeDir, 'mcp.json'), 'utf8'));
      assert.deepEqual(writeConfig.mcpServers.pymo.args, [
        'mcp',
        '--project',
        root,
        '--write',
      ]);
      assert.equal(fs.readFileSync(buddyFile, 'utf8'), buddy);
      for (const name of ['.gitignore', '.workbuddy', '.codebuddy', '.codex', '.mcp.json', '.agents', 'AGENTS.md'])
        assert(!fs.existsSync(p.join(root, name)), name + ' should not be created');
      await js('q(".agent-setup button").click()');
      await until('q(".agent-result").textContent.includes("保留已有文件")');
      await js('q(".agent-panel footer button:last-child").click()');
      await until('project.agentShared && project.readOnly && !$("agentReload").hidden && !busy');
      const current = await run(root, 'read', { script: 'start' });
      assert(current.text.includes('已保存。'));
      const edit = {
        script: 'start',
        text: current.text + (source ? '' : '#say ') + '接入成功。\n',
        hash: current.hash,
        reason: '验证工作台交接后的修改。',
      };
      const trial = await run(root, 'write', edit);
      const saved = await run(root, 'write', {
        ...edit,
        reviewId: trial.diff.reviewId,
        dryRun: false,
      });
      assert.equal(saved.diff.status, 'applied');
      await js('$("agentReload").click()');
      await until(
        '!project.readOnly && project.scripts.start.includes("接入成功。") && $("agentReload").hidden',
      );
      await assert.rejects(run(root, 'export', { kind: 'zip' }), { code: 'PROJECT_LOCKED' });
      assert.deepEqual(errors, []);
      console.log(
        'PASS: desktop lock, sample guard, profiles, copy, configuration, handoff, reload, themes.',
      );
      app.exit(0);
    } catch (e) {
      console.error(e.stack, errors);
      await shot('failure');
      app.exit(1);
    }
  });
});
if (packed) Object.defineProperty(process, 'resourcesPath', { value: p.join(bin, 'resources') });
require(packed ? p.join(bin, 'resources/app.asar/main.js') : './studio/main');
