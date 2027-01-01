'use strict';
process.stdout?.on('error', () => {});
process.stderr?.on('error', () => {});
const {
  app,
  Menu,
  BrowserWindow,
  ipcMain,
  clipboard,
  dialog,
  shell,
  protocol,
  session,
  screen,
  nativeTheme,
} = require('electron');
const fs = require('node:fs'),
  p = require('node:path');
const Project = require('./project'),
  Engine = require('./engine'),
  { convert } = require('./convert'),
  media = require('./media');
const { serveAsset, PreviewCache } = require('./preview-media');
const Lock = require('./project-lock'),
  AssetHistory = require('./asset-history'),
  resume = require('./import-resume');
const resumeDir = () => p.join(app.getPath('userData'), 'imports');
let lease, snapshots;
function log(...values) {
  try {
    const dir = p.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      p.join(dir, 'app.log'),
      new Date().toISOString() + ' ' + values.join(' ').slice(0, 4096) + '\n',
    );
  } catch {}
}
function live() {
  return (
    win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed()
  );
}
function send(channel, data) {
  if (live()) win.webContents.send(channel, data);
}
const previews = new PreviewCache();
const game = p.join(process.resourcesPath, 'game'),
  player = app.isPackaged && fs.existsSync(p.join(game, 'gameconfig.txt'));
let win,
  project,
  sourcePath,
  lastOutput,
  allowClose = false,
  recents = [],
  recentFile;
const recentTypes = new Map();
const recentTypesFile = () => p.join(app.getPath('userData'), 'recent-formats.json');
const title = 'PyMO Studio';
const mac = process.platform === 'darwin';
const hasEdenTemplate = !mac || fs.existsSync(p.join(p.dirname(__dirname), 'eden.asar'));
// Importing main.js in an embedded test harness normally opens just the editor.
const desktop = app.isPackaged || !module.parent || app.commandLine.hasSwitch('studio-startup');
const Explorer = require('./explorer');
const launchPath = player ? '' : Explorer.argument(process.argv, app.isPackaged);
let pendingOpen, openSerial = 0;
function openFromExplorer(target, boot = false) {
  const pr = Explorer.open(target);
  return { ...activate(pr, boot), shellScript: Explorer.script(target, pr), shellLaunch: true };
}
const welcomeFile = () => p.join(app.getPath('userData'), 'welcome-complete');
let splash, revealed = false;
function revealEditor() {
  if (revealed || !live()) return;
  revealed = true;
  splash?.close();
  splash = null;
  if (!player && screen.getPrimaryDisplay().workAreaSize.width <= 1550) win.maximize();
  win.show();
}
const upstream = {
  studioSite: 'https://pymostudio.pages.dev/',
  studioRepo: 'https://github.com/Azure-Production/PyMO-Studio',
  founderGithub: 'https://github.com/konatalover233',
  founderBilibili: 'https://space.bilibili.com/470145726',
  founderXiaohongshu: 'https://www.xiaohongshu.com/user/profile/660a473b000000000600f5f6',
  founderTieba: 'https://tieba.baidu.com/home/main?id=tb.1.5489b379.8JwRRxjNkG7I5vS9ocw9AA',
  pymo: 'https://github.com/pymo/pymo',
  cpymo: 'https://github.com/Strrationalism/CPyMO',
  pymo2ykm: 'https://github.com/Strrationalism/CPyMO/blob/5a746bc72a4a8c127e0aee7deb20bf415c385ae2/pymo2ykm.ps1',
  releases: 'https://github.com/Strrationalism/CPyMO/releases',
  template: 'https://github.com/Strrationalism/CPyMO-YukimiScript-Template',
  gui: 'https://github.com/PyMO-Ecosphere/CPyMO-GUITool',
  ykmc: 'https://github.com/Strrationalism/YukimiScript',
};
const tool = (vendor, name) => __dirname.endsWith('.asar')
  ? p.join(p.dirname(__dirname), 'tools', name)
  : p.resolve(__dirname, '..', vendor, name);
let cpymoOutput, compressedOutput, compressing;
let importing = null,
  importParent;
function importBase() {
  return importParent || p.join(app.getPath('documents'), 'PyMO Studio', '导入工程');
}
function runImport({ signal, progress, ...options }) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
    env[pathKey] = p.join(process.resourcesPath, 'tools') + p.delimiter + (env[pathKey] || '');
    const child = require('electron').utilityProcess.fork(
      p.join(__dirname, 'import-worker.js'),
      [],
      { serviceName: 'PyMO 导入', stdio: 'ignore', env },
    );
    const cancel = () => child.postMessage({ cancel: true });
    const done = () => {
      signal.removeEventListener('abort', cancel);
      child.kill();
    };
    child.once('exit', (code) => {
      signal.removeEventListener('abort', cancel);
      reject(Error('导入进程已中止（' + code + '）。请检查磁盘空间和来源文件。'));
    });
    child.on('message', (msg) => {
      if (msg.progress) {
        progress(...msg.progress);
        return;
      }
      done();
      if (msg.error) return reject(Error(msg.error));
      try {
        resolve({ project: Project.open(msg.root), summary: msg.summary });
      } catch (e) {
        reject(e);
      }
    });
    child.once('spawn', () => {
      if (signal.aborted) {
        done();
        return reject(signal.reason);
      }
      signal.addEventListener('abort', cancel, { once: true });
      child.postMessage({ options, ownerPid: process.pid });
    });
  });
}
async function autoImport(a) {
  if (importing) throw Error('已有导入任务正在运行。');
  const controller = (importing = new AbortController());
  try {
    const saved = a.resumeId ? resume.load(resumeDir(), a.resumeId) : null;
    if (saved) a = saved;
    const directory = !!a.directory;
    const filters = [
      {
        name: 'ONS / KRKR / Ren’Py 游戏入口、脚本或资源包',
        extensions: [
          'rpy',
          'rpa',
          'utf',
          'zip',
          'txt',
          'ks',
          'kag',
          'scn',
          'tjs',
          'ons',
          'nt',
          'scr',
          'xp3',
          'nsa',
          'sar',
          'ns2',
          'exe',
          'dat',
        ],
      },
      {
        name: 'ONScripter / Ponscripter',
        extensions: ['utf', 'txt', 'ons', 'nt', 'scr', 'nsa', 'sar', 'ns2', 'zip'],
      },
      { name: 'KRKR / KAG', extensions: ['ks', 'kag', 'scn', 'tjs', 'xp3', 'exe'] },
      { name: 'Ren’Py', extensions: ['rpy', 'rpa'] },
    ];
    const paths = saved
      ? saved.paths
      : directory
        ? await choose('选择游戏根目录或 Ren’Py 的 game 文件夹', ['openDirectory'])
        : await choose('选择入口脚本或资源包 · 支持多选', ['openFile', 'multiSelections'], filters);
    if (!paths.length) return null;
    let last = 0,
      prev = '';
    function progress(phase, done, total, file) {
      if (!live()) return;
      if (phase === prev && Date.now() - last < 120 && done !== total) return;
      if (prev !== phase || done === total) log('导入', phase, done, total);
      prev = phase;
      last = Date.now();
      send('studio:progress', { phase, done, total, file });
      win.setProgressBar(total ? done / total : 2);
    }
    const { project: pr, summary } = await runImport({
      parent: saved?.parent || importBase(),
      resumeDir: resumeDir(),
      paths,
      directory,
      format: a.format,
      mode: ['static','hybrid','trace'].includes(a.mode) ? a.mode : undefined,
      language: a.language,
      encoding: a.encoding,
      extras: a.extras,
      size: a.size,
      voiceChannel: a.voiceChannel,
      protectedRoots: [
        'documents',
        'desktop',
        'downloads',
        'pictures',
        'videos',
        'music',
        'home',
      ].map((k) => app.getPath(k)),
      signal: controller.signal,
      progress,
    });
    return { project: activate(pr), summary };
  } catch (e) {
    if (controller.signal.aborted) return { cancelled: true };
    throw e;
  } finally {
    importing = null;
    if (live()) win.setProgressBar(-1);
  }
}
app.setName(player ? p.parse(process.execPath).name : title);
if (player)
  app.setPath(
    'userData',
    p.join(
      app.getPath('appData'),
      'PyMO Studio Games',
      require('node:crypto')
        .createHash('sha256')
        .update(game.toLowerCase())
        .digest('hex')
        .slice(0, 20),
    ),
  );
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pymo',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true },
  },
]);
function serve(req) {
  return serveAsset(req, project?.sources.get(req.url) || previews.lookup(req.url));
}
function activate(pr, boot = false) {
  let recovery;
  if (!player) {
    const same = lease?.root === pr.root;
    // Deliberate handoff keeps a read-only snapshot until an explicit reload.
    const next = pr.agentShared ? null : same && !lease.readOnly ? lease : Lock.acquire(pr.root);
    try {
      if (project && !project.readOnly && !project.recoveryConflict && !boot)
        snapshots?.clear(project);
      pr.readOnly = !next || next.readOnly;
      if (next?.readOnly) pr.warnings.unshift(next.reason);
      if (!pr.readOnly) {
        recovery = snapshots?.load(pr);
        pr.recoveryConflict = !!recovery?.conflict;
      }
    } catch (e) {
      if (lease !== next) next?.release();
      throw e;
    }
    if (lease !== next) lease?.release();
    lease = next;
  }
  previews.clear();
  project = pr;
  sourcePath = null;
  if (!player) {
    recents = [
      project.root,
      ...recents.filter((x) => x.toLowerCase() !== project.root.toLowerCase()),
    ].slice(0, 9);
    recentTypes.set(project.root, project.projectType);
    for (const root of recentTypes.keys()) if (!recents.includes(root)) recentTypes.delete(root);
    try {
      fs.writeFileSync(recentFile, JSON.stringify(recents));
      fs.writeFileSync(recentTypesFile(), JSON.stringify(Object.fromEntries(recentTypes)));
    } catch {}
  }
  const eden = require('./eden-credits');
  const isEden = eden.matches(pr);
  return {
    ...Project.view(pr),
    eden: !player || isEden ? eden.credits : null,
    edenTemplateAvailable: hasEdenTemplate,
    isEden,
    player,
    recovery,
    readOnly: !!pr.readOnly,
    agentShared: !!pr.agentShared,
    recents,
    recentTypes: recents.map((root) => recentTypes.get(root) || null),
    version: require('./release-version').display,
    packaged: app.isPackaged,
  };
}
// Skip the untouched bundled scripts on upgrade. Never modify the files or skip recovery.
function bundledLesson(root, samples) {
  if (p.dirname(root).toLowerCase() !== samples.toLowerCase() || p.basename(root) === '入门教程') return false;
  try {
    const scripts = ['start', 'epilogue'].map((file) => {
      const name = p.join(root, 'script', file + '.txt');
      if (fs.statSync(name).size > 8192) throw Error();
      return fs.readFileSync(name, 'utf8').trim().replaceAll('\r\n', '\n');
    });
    return require('node:crypto').createHash('sha256').update(scripts.join('\n')).digest('hex') ===
      'e83e666017c65e18e287ad257431877d350eb4ed6f8b29761ac6a6e56e6cd48d';
  } catch { return false; }
}
function init() {
  if (player) return activate(Project.open(game));
  const samples = p.join(app.getPath('userData'), 'Examples');
  snapshots = require('./autosave').store(p.join(app.getPath('userData'), 'autosave'), log);
  recentFile = p.join(app.getPath('userData'), 'recent-projects.json');
  try {
    recents = JSON.parse(fs.readFileSync(recentFile, 'utf8'))
      .filter((x) => typeof x === 'string' && p.isAbsolute(x))
      .filter((x) => !bundledLesson(x, samples))
      .slice(0, 9);
  } catch {
    recents = [];
  }
  // History is a last-opened snapshot. Never probe offline drives to render it.
  try {
    const types = JSON.parse(fs.readFileSync(recentTypesFile(), 'utf8'));
    for (const root of recents)
      if (['pymo', 'cpymo'].includes(types[root])) recentTypes.set(root, types[root]);
  } catch {}
  let shellWarning = '';
  if (launchPath) {
    try {
      return openFromExplorer(Explorer.resolve(launchPath), true);
    } catch (e) {
      shellWarning = '无法打开所选项目：' + e.message;
      log(shellWarning);
    }
  }
  function fallback(pr, boot) {
    if (shellWarning) pr.warnings.unshift(shellWarning);
    return activate(pr, boot);
  }
  let warning = '';
  for (const root of snapshots.roots()) {
    try {
      return fallback(Project.open(root), true);
    } catch (e) {
      log('恢复', e.message);
    }
  }
  if (recents[0]) {
    try {
      return fallback(Project.open(recents[0]));
    } catch (e) {
      warning = '无法载入上次工程：' + e.message;
    }
  }
  fs.mkdirSync(samples, { recursive: true });
  let demo;
  try {
    demo = Project.open(p.join(samples, '入门教程'));
  } catch {
    demo = Project.create(samples, '入门教程');
  }
  if (warning) demo.warnings.push(warning);
  return fallback(demo);
}
async function choose(title, properties, filters) {
  const r = await dialog.showOpenDialog(win, { title, properties, filters });
  return r.canceled ? [] : r.filePaths;
}
async function folder(title) {
  return (await choose(title, ['openDirectory', 'createDirectory']))[0];
}
async function textOutput(arg) {
  const csv = arg.csv === true;
  const res = await dialog.showSaveDialog(win, {
    title: '导出',
    defaultPath: csv ? '对白清单.csv' : '转译报告.txt',
    filters: [{ name: csv ? 'CSV 表格' : '文本文件', extensions: [csv ? 'csv' : 'txt'] }],
  });
  if (res.canceled) return null;
  const path = res.filePath;
  if (!path.toLowerCase().endsWith(csv ? '.csv' : '.txt')) throw Error('请保留文件扩展名。');
  const dest = p.join(fs.realpathSync(p.dirname(path)), p.basename(path));
  const relative = p.relative(project.root, dest);
  if (!p.isAbsolute(relative) && !relative.startsWith('..' + p.sep)) {
    if (project.readOnly || project.recoveryConflict) throw Error('请将报告导出到只读工程之外。');
    if (/^gameconfig[.]txt$/i.test(relative) || relative.split(p.sep)[0].toLowerCase() === 'script')
      throw Error('报告不能覆盖工程配置或剧本，请更换导出位置。');
  }
  if (fs.existsSync(path)) Project.plain(path);
  fs.writeFileSync(path, '\uFEFF' + arg.text);
  return path;
}
const windowState = () => ({ maximized: win.isMaximized(), full: win.isFullScreen() });
async function action(cmd, a) {
  if (cmd === 'boot') return project ? activate(project, true) : init();
  if (cmd === 'quit') {
    if (project && !project.readOnly && !project.recoveryConflict && !player)
      snapshots.clear(project);
    allowClose = true;
    win.close();
    return;
  }
  if (cmd === 'full') {
    win.setFullScreen(a.enabled ?? !win.isFullScreen());
    return;
  }
  if (cmd === 'windowState') return windowState();
  if (cmd === 'min') {
    win.minimize();
    return;
  }
  if (cmd === 'max') {
    if (win.isFullScreen()) win.setFullScreen(false);
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return;
  }
  if (player) throw Error('仅限编辑器使用。');
  if (cmd === 'studioReady') {
    await splash?.done;
    revealEditor();
    return desktop && !launchPath && !pendingOpen && !fs.existsSync(welcomeFile());
  }
  // Never accept a renderer-supplied path. Only the pending OS request can be
  // consumed, and a newer selection invalidates an earlier save confirmation.
  if (cmd === 'shellPending') {
    if (!pendingOpen) return null;
    try {
      const target = Explorer.resolve(pendingOpen.path);
      if (target.root?.toLowerCase() === project.root.toLowerCase() &&
          (!target.projectType || target.projectType === project.projectType)) {
        pendingOpen = null;
        return { same: true, shellScript: Explorer.script(target, project) };
      }
      return { serial: pendingOpen.serial };
    } catch (e) {
      pendingOpen = null;
      throw e;
    }
  }
  if (cmd === 'shellOpen') {
    if (!pendingOpen || pendingOpen.serial !== a.serial) return null;
    const target = pendingOpen.path;
    pendingOpen = null;
    return a.confirm === true ? openFromExplorer(Explorer.resolve(target)) : null;
  }
  if (cmd === 'finishWelcome') {
    fs.writeFileSync(welcomeFile(), '1');
    return;
  }
  if (cmd === 'viewSplash') {
    const preview = require('./splash')(win);
    await preview.loaded;
    return preview.done;
  }
  if (
    [
      'save',
      'import',
      'migrate',
      'assetHistory',
      'assetEdit',
      'snapshot',
      'discardRecovery',
      'agentHandoff',
    ].includes(cmd)
  ) {
    if (!lease || project.readOnly || (project.recoveryConflict && cmd !== 'discardRecovery'))
      throw Error('当前工程只读，请另存副本。');
    if (cmd !== 'snapshot') lease.assert();
  }
  switch (cmd) {
    case 'windowsFonts':
      return mac ? [] : require('./windows-fonts')();
    case 'clipboardCopy':
      if (typeof a.text !== 'string') throw Error('只能复制文本。');
      clipboard.writeText(a.text);
      return;
    case 'editCommand':
      // Route editing to the focused field. Never expose raw clipboard reads.
      if (!['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'].includes(a.command))
        throw Error('未知的编辑操作。');
      win.webContents[a.command]();
      return;
    case 'agentProfiles':
    case 'agentCopy':
    case 'agentSkill':
    case 'agentExportConfig':
    case 'agentShowConfig':
    case 'agentHandoff': {
      if (mac) {
        if (cmd === 'agentProfiles') return { available: false };
        throw Error('此 macOS 版本未提供 AI Agent 命令行工具。');
      }
      if (!project || project.root !== a.root) throw Error('当前工程已更换，请重新打开接入面板。');
      const root = project.root;
      const bin = p.dirname(process.execPath);
      const exe = p.join(bin, 'pymo-agent.exe');
      const skill = p.join(bin, 'pymo-studio-skill.zip');
      const { profiles, exportConfig, configFolder } = require('./agent-profiles');
      const allowWrite = a.allowWrite === true;
      const userData = app.getPath('userData');
      const sample = p.dirname(root).toLowerCase() === p.join(userData, 'Examples').toLowerCase();
      if (cmd === 'agentProfiles') {
        return {
          read: profiles(root, exe, false),
          write: profiles(root, exe, true),
          available: fs.existsSync(exe),
          hasSkill: fs.existsSync(skill),
          sample,
        };
      }
      if (cmd === 'agentSkill') {
        Project.plain(skill);
        shell.showItemInFolder(skill);
        return;
      }
      if (cmd === 'agentCopy') {
        if (sample && allowWrite) throw Error('内置教程不能授权写入。');
        const client = profiles(root, exe, allowWrite).find((profile) => profile.id === a.id);
        if (!client || !['config', 'prompt', 'command', 'arguments', 'checkCommand', 'registerCommand'].includes(a.field)
            || typeof client[a.field] !== 'string') throw Error('请选择有效的接入内容。');
        clipboard.writeText(client[a.field]);
        return;
      }
      if (sample) throw Error('请先新建工程，或另存并打开可编辑副本。');
      if (cmd === 'agentExportConfig') {
        Project.plain(exe);
        return exportConfig(userData, root, exe, allowWrite, a.id);
      }
      if (cmd === 'agentShowConfig') {
        const message = await shell.openPath(configFolder(userData, root, a.id, allowWrite));
        if (message) throw Error(message);
        return;
      }
      const shared = Project.open(root);
      shared.agentShared = true;
      return activate(shared);
    }
    case 'exportObserver': {
      const target = await folder('选择可信 Ren’Py 项目副本的 game 文件夹');
      if (!target) return null;
      const file = p.join(target, 'pymo_trace.rpy');
      if (fs.existsSync(file) || fs.existsSync(file+'c')) throw Error('该目录已有记录器或同名文件，请先核对。');
      fs.writeFileSync(file, fs.readFileSync(p.join(__dirname, 'pymo_trace.rpy')), {flag:'wx'});
      return file;
    }
    case 'pendingImport':
      return resume.pending(resumeDir());
    case 'snapshot':
      if (!allowClose && a.root === project.root) return snapshots.save(project, a);
      return;
    case 'discardRecovery':
      project.recoveryConflict = false;
      return snapshots.clear(project);
    case 'assetHistory':
      previews.clear();
      return AssetHistory.replay(project, a.id, a.redo);
    case 'forgetAssetHistory':
      return AssetHistory.discard(project, a.ids);
    case 'assetEdit':
      previews.clear();
      return AssetHistory.edit(project, a);
    case 'importBase':
      if (a.change) {
        const dest = await folder('选择新工程的保存位置');
        if (dest) importParent = dest;
      }
      return importBase();
    case 'autoImport':
      return autoImport(a);
    case 'cancelImport':
      importing?.abort();
      return;
    case 'showReport': {
      const file = p.join(project.root, '导入报告.txt');
      Project.plain(file);
      shell.showItemInFolder(file);
      return;
    }
    case 'maxed':
      return win.isMaximized();
    case 'new': {
      if (a.kind === 'eden' && !hasEdenTemplate) throw Error('此 macOS 版本未包含 Eden樂園示例。');
      Project.stem(a.name);
      const base = await folder('选择父目录，将新建「' + a.name + '」文件夹');
      return base ? activate(Project.create(base, a.name, a.kind, a.size, 'start', a.projectType)) : null;
    }
    case 'open': {
      const d =
        a.recent != null
          ? recents[a.recent]
          : await folder('打开 PyMO 剧本工程或 CPyMO（YukimiScript）源工程');
      if (!d) return null;
      const root = require('./open-root').resolveGameRoot(d);
      const resolved = require('./yukimi').resolveRoot(root);
      const pr = Project.open(resolved, { projectType: a.projectType });
      if (resolved !== root) pr.warnings.unshift('未找到源文件，已打开模板的 build 剧本目录。');
      return activate(pr);
    }
    case 'reload':
      return activate(Project.open(project.root));
    case 'save': {
      const count = Project.save(project, a);
      snapshots.clear(project);
      return count;
    }
    case 'history':
      return Project.history(project, a.name, a.version);
    case 'scan':
      previews.clear();
      return Project.scan(project);
    case 'previewMedia':
      return previews.prepare(a.url, project.sources.get(a.url));
    case 'cancelPreview':
      return previews.cancel(a.url);
    case 'validateName':
      return Project.stem(a.name);
    case 'show': {
      let file = a.output ? lastOutput : project.root;
      if (!file) return;
      if (!fs.statSync(file).isDirectory()) shell.showItemInFolder(file);
      else {
        const result = await shell.openPath(file);
        if (result) throw Error(result);
      }
      return;
    }
    case 'source': {
      if (!a.reread) {
        const file = (
          await choose(
            '选择明文脚本',
            ['openFile'],
            [
              {
                name: a.format === 'renpy' ? 'Ren’Py 明文脚本' : '脚本',
                extensions:
                  a.format === 'renpy'
                    ? ['rpy', 'txt']
                    : a.format === 'kag'
                      ? ['ks', 'txt', 'kag']
                      : ['utf', 'txt', 'ons', 'nt', 'scr'],
              },
              { name: '所有文件', extensions: ['*'] },
            ],
          )
        )[0];
        if (!file) return null;
        if (/\.rpyc$/i.test(file)) throw Error('不支持反编译 .rpyc，请选择明文 .rpy 源文件。');
        if (/\.rpa$/i.test(file)) throw Error('请在“转译 → 自动导入”中选择 RPA 资源包。');
        sourcePath = file;
      }
      if (!sourcePath) throw Error('请先选择原文。');
      const { text, codec } = Project.readText(sourcePath, a.encoding);
      return {
        text,
        codec,
        name: p.parse(sourcePath).name,
        isRpy: /\.rpy$/i.test(sourcePath),
        isOns: /\.(?:utf|ons|nt|scr)$/i.test(sourcePath),
        pons: /\.utf$/i.test(sourcePath),
      };
    }
    case 'convert': {
      const { width, height, voiceChannel } = a.options || {};
      const { script, issues, assets, hybrid } = convert(a.text, a.format, { width, height, voiceChannel, hybrid: a.options?.hybrid === true, pons: a.options?.pons === true });
      return { script, issues, assets, hybrid };
    }
    case 'report':
      return textOutput(a);
    case 'import':
    case 'migrate': {
      const target = project;
      const base = { root: target.root, config: target.config };
      let result;
      if (cmd === 'import') {
        if (!Project.folders.includes(a.folder) || target.packed.includes(a.folder))
          throw Error('此类别已有 PAK 包，请先另存为散文件工程再添加。');
        const ext = media.extensions(a.folder);
        const paths = await choose(
          '导入素材 · ' + a.folder,
          ['openFile', 'multiSelections'],
          [{ name: '支持的素材', extensions: ext }],
        );
        if (!paths.length) return null;
        if (target !== project) throw Error('当前工程已更换，请重试。');
        lease.assert();
        result = await media.importFiles({ ...base, paths, folder: a.folder });
      } else {
        const sourceRoot = await folder('选择包含原始素材的根目录');
        if (!sourceRoot) return null;
        if (target !== project) throw Error('当前工程已更换，请重试。');
        lease.assert();
        const assets = a.assets.filter((x) => !target.packed.includes(x.folder));
        result = await media.migrate({ ...base, sourceRoot, assets });
        if (assets.length !== a.assets.length)
          result.issues.push('已跳过 PAK 类别，请先另存为散文件工程。');
      }
      previews.clear();
      return {
        ...result,
        undoId: AssetHistory.imported(target, result.added),
        ...Project.scan(target),
      };
    }
    case 'upstream':
      if (!Object.hasOwn(upstream, a.id)) throw Error('未知链接。');
      return shell.openExternal(upstream[a.id]);
    case 'cpymoPresets':
      return require('./cpymo-tools').presets;
    case 'cancelCompression':
      compressing?.controller.abort();
      return;
    case 'showCompressedOutput': {
      if (!compressedOutput) throw Error('没有可打开的压缩副本。');
      const message = await shell.openPath(compressedOutput);
      if (message) throw Error(message);
      return;
    }
    case 'openCompressedOutput':
      if (!compressedOutput) throw Error('没有可打开的压缩副本。');
      return activate(Project.open(compressedOutput));
    case 'compressAssets': {
      if (compressing) throw Error('已有素材压缩任务正在运行。');
      if (importing) throw Error('请等待导入完成后再压缩素材。');
      const target = project;
      if (!target || a.root !== target.root) throw Error('当前工程已更换，请重试。');
      const compression = require('./compression');
      compression.checkedOptions(a.options);
      const ffmpeg = mac ? await media.findFfmpeg() :
        __dirname.endsWith('.asar') ? tool('', 'ffmpeg.exe') : process.env.PYMO_FFMPEG;
      if (mac && !ffmpeg) throw Error(media.ffmpegMissing);
      const controller = new AbortController();
      const job = { controller };
      compressing = job;
      job.done = (async () => {
        const parent = await folder('在原工程之外选择压缩副本的保存目录');
        if (!parent || controller.signal.aborted) return null;
        if (project !== target) throw Error('当前工程已更换，请重试。');
        const result = await compression.compress({
          project: target, doc: a.doc, options: a.options, parent, ffmpeg, signal: controller.signal,
          progress(data) {
            if (!live()) return;
            send('studio:progress', { task: 'compression', ...data });
            win.setProgressBar(data.total ? data.done / data.total : 2);
          },
        });
        compressedOutput = lastOutput = result.path;
        return result;
      })();
      try {
        return await job.done;
      } catch (error) {
        if (controller.signal.aborted) return null;
        throw error;
      } finally {
        compressing = null;
        if (live()) win.setProgressBar(-1);
      }
    }
    case 'toCpymo': {
      const target = project;
      if (target?.root !== a.root || target?.projectType !== 'pymo') throw Error('请先打开 PyMO 工程。');
      const parent = await folder('在原工程之外选择 CPyMO 工程保存位置');
      if (!parent) return null;
      if (target !== project) throw Error('当前工程已更换，请重试。');
      const result = await require('./pymo-to-yukimi').convert(target, a.doc, parent);
      cpymoOutput = lastOutput = result.path;
      return result;
    }
    case 'openCpymoOutput':
      if (!cpymoOutput || lastOutput !== cpymoOutput) throw Error('请重新选择要打开的工程。');
      return activate(Project.open(cpymoOutput));
    case 'previewSource': {
      const target = project;
      if (target?.root !== a.root || target?.projectType !== 'cpymo') throw Error('请先打开 CPyMO 源工程。');
      try {
        const result = await require('./yukimi').previewSource(a.file, a.source, app.getPath('temp'));
        if (project !== target) throw Error('当前工程已更换，请重试。');
        return result;
      } catch (e) {
        if (e.issues?.length) return { issue: e.issues[0] };
        throw e;
      }
    }
    case 'compileSource': {
      const target = project;
      if (target?.root !== a.root || target?.projectType !== 'cpymo') throw Error('请先打开 CPyMO 源工程。');
      try {
        const scripts = await require('./yukimi').compileScripts(target, a.doc, app.getPath('temp'));
        if (project !== target) throw Error('当前工程已更换，请重试。');
        return { scripts };
      } catch (e) {
        if (e.issues?.length) return { issues: e.issues };
        throw e;
      }
    }
    case 'compileYukimi': {
      const current = a.root ? project : null;
      if (a.root && (current?.root !== a.root || current.projectType !== 'cpymo')) throw Error('请先打开 CPyMO 源工程。');
      const root = current?.root || (await choose('选择含 gameconfig.txt 和 src/*.ykm 的模板目录', ['openDirectory']))[0];
      if (!root) return null;
      const parent = await folder('在源工程之外选择保存位置');
      if (!parent) return null;
      if (current && current !== project) throw Error('当前工程已更换，请重试。');
      const path = await require('./yukimi').compile(root, null, parent, current, current ? a.doc : undefined);
      cpymoOutput = lastOutput = path;
      return { path, warnings: [], log: '' };
    }
    case 'cpymoPlay':
    case 'cpymoConvert': {
      if (mac) throw Error(cmd === 'cpymoPlay' ? '外部 CPyMO 播放器试玩仅适用于 Windows；按 F5 可在工作台内试玩。' :
        '此 macOS 版本未包含 CPyMO 平台转换工具，可在「转译」编译当前工程。');
      const target = project;
      if (target?.projectType !== 'cpymo') throw Error('请先转为 CPyMO 工程。');
      if (a.root !== target.root) throw Error('当前工程已更换，请重试。');
      const play = cmd === 'cpymoPlay';
      let playerPath;
      if (play) {
        playerPath = (await choose('选择本机的 CPyMO 播放器 cpymo.exe', ['openFile'], [
          { name: 'CPyMO 播放器', extensions: ['exe'] },
        ]))[0];
        if (!playerPath) return null;
        if (p.basename(playerPath).toLowerCase() !== 'cpymo.exe') throw Error('请选择 cpymo.exe。');
        Project.plain(playerPath);
      }
      const parent = await folder(play ? '选择试玩副本的保存位置' : '在原工程之外选择输出位置');
      if (!parent) return null;
      if (target !== project) throw Error('当前工程已更换，请重试。');
      const options = { ...await require('./yukimi').runtime(target, a.doc, app.getPath('temp')), parent };
      if (play) {
        const result = await require('./publish')({ ...options, kind: 'copy' });
        lastOutput = result.path;
        await new Promise((resolve, reject) => {
          const child = require('node:child_process').spawn(playerPath, [], {
            cwd: result.path, stdio: 'ignore', windowsHide: false, shell: false,
          });
          child.once('error', reject);
          child.once('spawn', () => { child.unref(); resolve(); });
        });
        return result;
      }
      const devFfmpeg = process.env.PYMO_FFMPEG || [tool('release-ffmpeg/bin', 'ffmpeg.exe'),
        ...(process.env.PATH || '').split(p.delimiter).filter(d=>p.isAbsolute(d)).map(d=>p.join(d,'ffmpeg.exe'))].find(f=>fs.existsSync(f));
      const result = await require('./cpymo-tools').runTool({
        ...options, action: a.action, pack: a.pack === true,
        exe: tool('vendor-cpymo', 'cpymo-tool.exe'),
        ffmpeg: __dirname.endsWith('.asar') ? tool('', 'ffmpeg.exe') : devFfmpeg,
      });
      cpymoOutput = lastOutput = result.path;
      return result;
    }
    case 'publish': {
      const { kind } = a;
      if (!['copy', 'pak', 'zip', 'win', 'android'].includes(kind)) throw Error('发布格式无效');
      if (kind === 'win' && mac) throw Error('Windows 游戏导出需在 Windows 版 PyMO Studio 中进行。');
      if (kind === 'win' && !app.isPackaged)
        throw Error('请在打包的 PyMO Studio 中导出 Windows 游戏。');
      const input = kind === 'copy' ? { project, doc: a.doc } :
        await require('./yukimi').runtime(project, a.doc, app.getPath('temp'));
      const { project: target, doc } = input;
      if (kind !== 'copy') {
        const err = Engine.check(doc.scripts, doc.config, target.assets).find(
          (d) => d.level === 'error',
        );
        if (err) throw Error(err.file + '.txt:' + err.line + ' ' + err.message);
      }
      const parent = await folder('请选择输出目录，已有同名项目将自动编号');
      if (!parent) return null;
      const result = await require('./publish').publish({
        project: target,
        doc,
        parent,
        kind,
        runtime: process.execPath,
      });
      lastOutput = result.exe || result.path;
      return result;
    }
    case 'manual':
    case 'htmlHelp': {
      const dir = p.join(__dirname.endsWith('.asar') ? p.dirname(__dirname) : __dirname, 'help');
      if (cmd === 'manual' && process.platform === 'win32') {
        const file = p.join(dir, 'PyMO-Studio.chm');
        if (fs.existsSync(file) && !(await shell.openPath(file))) return 'chm';
      }
      const error = await shell.openPath(p.join(dir, 'index.html'));
      if (error) throw Error('无法打开使用手册。请重新安装或完整解压便携版。');
      return 'html';
    }
    case 'edenSource': {
      const source = require('./eden-credits').credits.sources.find(([label]) => label === a.label);
      if (!source) throw Error('找不到这条汉化来源。');
      return shell.openExternal(source[1]);
    }
    case 'website':
      return shell.openExternal(
        a.repo ? 'https://github.com/pymo/pymo' : 'https://www.pymogames.com/index_real.html',
      );
    case 'notices':
      return [
        p.join(__dirname, 'CREDITS-STUDIO.txt'),
        p.join(__dirname, 'LICENSE'),
        p.join(__dirname, 'PYMO-LICENSE.txt'),
        p.join(__dirname, 'NOTICES.txt'),
        ...[tool('vendor-cpymo','CPyMO-README.txt'), tool('vendor-yukimi','YukimiScript-NOTICES.txt'),
          tool('vendor-cpymo','CPyMO-AGPL-3.0.txt'), tool('vendor-yukimi','YukimiScript-LICENSE.txt')].filter((x) => fs.existsSync(x)),
        ...['FFmpeg-README.txt', 'FFmpeg-LICENSE']
          .map((x) => p.join(process.resourcesPath, 'tools', x))
          .filter((x) => fs.existsSync(x)),
      ]
        .map((x) => fs.readFileSync(x, 'utf8'))
        .join('\n\n');
    default:
      throw Error('未知操作：' + cmd);
  }
}
async function launch() {
  Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: '编辑', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  ]) : null);
  protocol.handle('pymo', serve);
  session.defaultSession.setPermissionRequestHandler((sender, permission, callback, details) =>
    callback(
      permission === 'fullscreen' &&
        !!win &&
        !win.isDestroyed() &&
        sender === win.webContents &&
        details.isMainFrame !== false,
    ),
  );
  const area = screen.getPrimaryDisplay().workAreaSize;
  const o = {
    width: Math.min(1520, area.width),
    height: Math.min(965, area.height),
    minWidth: player ? 600 : 960,
    minHeight: player ? 380 : 610,
    show: false,
    backgroundColor: player ? '#121628' : '#eef2f8',
    title,
    frame: player,
    icon: player ? require('./game-exe').windowIcon(game) : p.join(__dirname, 'icon.png'),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: p.join(__dirname, 'preload.js'),
      spellcheck: false,
    },
  };
  if (!player && nativeTheme.shouldUseDarkColors) o.backgroundColor = '#141b28';
  win = new BrowserWindow(o);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  ipcMain.handle('studio:request', async (e, cmd, arg) => {
    try {
      if (e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame)
        throw Error('请求来源无效');
      const data = await action(cmd, arg || {});
      return { ok: true, data };
    } catch (ex) {
      log(cmd, ex.message);
      return { ok: false, error: ex.message || String(ex) };
    }
  });
  win.on('close', (e) => {
    if (!allowClose && !player && live() && !win.webContents.isLoadingMainFrame()) {
      e.preventDefault();
      send('studio:close');
    }
  });
  for (const name of ['maximize', 'unmaximize'])
    win.on(name, () => send('studio:max', name === 'maximize'));
  for (const name of [
    'maximize',
    'unmaximize',
    'enter-full-screen',
    'leave-full-screen',
    'restore',
  ])
    win.on(name, () => send('studio:window', windowState()));
  win.webContents.on('console-message', (_e, info) => {
    if (info.level === 'error' || info.level === 'warning') log(info.message, info.lineNumber);
  });
  if (player) win.once('ready-to-show', revealEditor);
  else if (desktop) {
    splash = require('./splash')();
    win.once('closed', () => splash?.close());
    win.webContents.once('render-process-gone', () => {
      if (!revealed) app.exit(1);
    });
    await splash.loaded;
  }
  await win.loadFile(p.join(__dirname, player ? 'player.html' : 'index.html'));
}
app.on('window-all-closed', async () => {
  if (compressing) {
    compressing.controller.abort();
    await compressing.done?.catch(() => {});
  }
  await previews.clear();
  app.quit();
});
if (!player && !app.requestSingleInstanceLock({ launchPath })) app.exit(0);
else {
  app.on('second-instance', (_event, argv, _cwd, data) => {
    const target = data?.launchPath ?? Explorer.argument(argv, app.isPackaged);
    if (!player && typeof target === 'string' && p.isAbsolute(target)) {
      pendingOpen = { path: target, serial: ++openSerial };
      send('studio:shellOpen');
    }
    if (!live()) return;
    if (!revealed) {
      if (splash && !splash.window.isDestroyed()) splash.window.focus();
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    log('已唤醒现有窗口');
  });
  app.on('will-quit', () => lease?.release());
  app
    .whenReady()
    .then(() => {
      log('启动', app.getVersion());
      return launch();
    })
    .catch((e) => {
      log(e.stack);
      dialog.showErrorBox(title, e.message);
      app.exit(1);
    });
}
