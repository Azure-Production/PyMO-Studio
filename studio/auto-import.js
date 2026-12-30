'use strict';
const fs = require('node:fs'),
  p = require('node:path'),
  fsp = fs.promises;
const Project = require('./project'),
  Engine = require('./engine'),
  media = require('./media');
const { discover, indexFiles, key } = require('./discovery'),
  { readScenarios, allocate } = require('./scenarios');
const { convert } = require('./convert');
const nextTick = () => new Promise((r) => setImmediate(r));
function guess(item, specs) {
  if (specs[item.folder]?.has(item.ext)) return item.folder;
  if (specs.video.has(item.ext)) return 'video';
  if (specs.bg.has(item.ext))
    return /^(?:bg|ev|cg|back|背景)/i.test(item.base)
      ? 'bg'
      : /^(?:fg|chara|face|立绘|stand)/i.test(item.base)
        ? 'chara'
        : 'system';
  if (specs.bgm.has(item.ext))
    return /^(?:vo|cv|v\d|语音)/i.test(item.base)
      ? 'voice'
      : /^(?:bgm|music|track|op|ed)/i.test(item.base) ||
          ['mp3', 'flac', 'm4a', 'wma'].includes(item.ext)
        ? 'bgm'
        : 'se';
}
async function plan(catalog, scenarios, project, opts, issues, notes) {
  const { rows, kind, width, height } = scenarios,
    { specs, all, extensions } = catalog;
  const newName = allocate(),
    find = indexFiles(all),
    findScript = indexFiles(rows),
    scripts = Object.create(null);
  const exact = kind === 'renpy' ? new Map(all.map((x) => [x.rel, x])) : null;
  const used = new Set(),
    registered = new Map(),
    routes = new Map(),
    items = [],
    targets = [];
  const scriptExt = new Set(['ks', 'kag', 'txt']);
  const compiled = rows.some((x) => x.compiled),
    stats = { scenes: 0, voices: 0, dialogue: 0, choices: 0, chapters: 0 };
  const language = ['cn', 'jp', 'tw', 'en'].includes(opts.language) ? opts.language : 'cn';
  const stands = compiled ? require('./stands').buildStands(all, issues) : null;
  const hybrid = opts.mode === 'hybrid' || opts.mode === 'trace';
  const kagMacros = new Map();
  if (hybrid && kind === 'kag') {
    for (const row of rows) if (!row.compiled) {
      for (const [name, body] of require('./hybrid-kag').collectMacros(row.text)) {
        const conflict = kagMacros.has(name) && kagMacros.get(name) !== body;
        kagMacros.set(name, conflict ? null : body);
      }
    }
  }
  const trace = opts.mode === 'trace' && kind === 'renpy' ? require('./trace').read(catalog.root, issues) : undefined;
  const missing = new Set();
  for (const x of project.assets) newName(x.folder, x.name);
  function add(ref, match, reason) {
    const id = [
      ref.folder,
      match?.rel || ref.color || 'missing:' + key(ref.source),
      ref.transparency,
      ref.cells,
      ref.scale,
    ].join('|');
    if (registered.has(id)) return registered.get(id);
    const name = newName(ref.folder, ref.name);
    registered.set(id, name);
    if (!match && !ref.color) {
      issues.push(ref.source + '：' + reason + '，脚本中保留 ' + ref.folder + '/' + name + '。');
      return name;
    }
    if (match) used.add(match.rel);
    const source = match?.display || ref.color;
    items.push({ ...ref, name, source, path: match?.path });
    notes.push(
      source +
        ' → ' +
        ref.folder +
        '/' +
        name +
        (project.config[ref.folder + 'format'] || (ref.folder === 'video' ? '.mp4' : '.png')),
    );
    return name;
  }
  for (const [i, row] of rows.entries()) {
    opts.signal.throwIfAborted();
    opts.progress(
      '转译 ' + (kind === 'ons' ? 'ONScripter' : kind === 'renpy' ? "Ren'Py" : 'KRKR / KAG'),
      i + 1,
      rows.length,
      row.filename,
    );
    await nextTick();
    const dir = p.posix.dirname(row.rel);
    const params = {
      hybrid, kagMacros, trace, traceIssues: issues,
      width,
      height,
      routes,
      scriptName: row.name,
      multiScript: kind === 'ons',
      pons: kind === 'ons' && row.ext === 'utf',
      voiceChannel: opts.voiceChannel,
      stands,
      stats,
      language,
      files: kind === 'renpy' ? all : undefined,
      sources: kind === 'renpy' ? row.sources : undefined,
      resolveScript(storage, target) {
        const { match, ambiguous } = findScript(storage, '', scriptExt, dir);
        if (!match) {
          issues.push(
            row.display +
              '：' +
              (ambiguous ? '多个章节同名，请核对 ' : '未找到目标章节 ') +
              storage,
          );
          return null;
        }
        if (target) targets.push([row.display, match.name, target]);
        return match.name;
      },
      resolveAsset(ref) {
        if (ref.color) return add(ref);
        // Ren'Py filenames with a suffix are relative to game/. Avoid substituting
        // a same-named image from an unrelated directory when the original is missing.
        const ext = p.posix.extname(ref.source).slice(1).toLowerCase();
        const { match, ambiguous } =
          exact && specs[ref.folder].has(ext)
            ? { match: exact.get(key(ref.source)) }
            : find(ref.source, ref.folder, specs[ref.folder], kind === 'renpy' ? '' : dir);
        if (ref.pons && !match) return null;
        if (row.compiled && !match) {
          const k = ref.folder + '/' + ref.source;
          if (!missing.has(k))
            issues.push(
              row.display +
                '：' +
                (ambiguous ? '重名' : '缺少') +
                '素材 ' +
                k +
                '，已跳过该播放或显示指令。',
            );
          missing.add(k);
          return '';
        }
        return add(ref, match, ambiguous ? '多个素材同名，无法确定文件' : '没有找到匹配素材');
      },
    };
    let result;
    if (row.compiled) {
      try {
        const bytes = await fsp.readFile(row.path, { signal: opts.signal });
        result = require('./scn').convertScn(bytes, params);
        stats.chapters++;
      } catch (e) {
        opts.signal.throwIfAborted();
        if (row.selected) throw e;
        issues.push(row.display + '：' + e.message);
        continue;
      }
    } else result = convert(row.text, kind, params);
    if (result.hybrid) {
      const h = scenarios.hybrid ||= {resolved:0, expanded:0, skipped:0, observed:0};
      for (const key of Object.keys(h)) h[key] += result.hybrid[key] || 0;
    }
    if (kind === 'renpy') {
      scenarios.renpy = result.stats;
      Object.assign(scripts, result.scripts);
      if (!result.stats.labels && !result.stats.dialogue)
        throw Error(
          'Ren’Py 源码中未发现可转译的剧情。请提供含 label start 的明文 .rpy。\n' +
            issues.slice(0, 4).join('\n'),
        );
      for (const src of row.sources)
        notes.push(
          src.file + (scripts[src.name] ? ' → script/' + src.name + '.txt' : ' → 已扫描定义或界面'),
        );
    } else if (kind === 'ons' && result.scripts) {
      Object.assign(scripts, result.scripts);
      const {sources, ...stats} = result.stats;
      scenarios.pons = {...stats, chapters: sources.length};
      for (const chapter of sources) {
        const src = row.sources?.findLast(x=>x.line<=chapter.line);
        notes.push((src?.file || row.display) + ':' + (chapter.line-(src?.line||1)+1) + ' *' + chapter.label + ' → script/' + chapter.file + '.txt');
      }
    } else scripts[row.name] = result.script || '; 原脚本没有可转译的指令\n';
    for (const issue of result.issues) {
      const src = row.sources?.findLast((x) => x.line <= issue.line);
      issues.push(
        (src?.file || row.display) +
          ':' +
          (issue.line - (src?.line || 1) + 1) +
          '  ' +
          issue.message,
      );
    }
  }
  const labels = new Map();
  for (const [from, to, label] of targets) {
    if (!labels.has(to))
      labels.set(to, new Set(scripts[to]?.split('\n').filter((s) => s.startsWith('#label '))));
    if (!labels.get(to).has('#label ' + label))
      issues.push(from + '：目标 ' + to + ' 中没有标签 ' + label + '。');
  }
  if (!rows.length) {
    scripts.start = '; 素材工程\n#say 请在编辑器中添加明文剧本。\n';
    issues.push('未找到可转换的明文脚本，仅建立素材工程。');
  }
  if (opts.extras !== false || !rows.length) {
    for (const x of all) {
      if (used.has(x.rel) || !extensions.has(x.ext)) continue;
      if (
        !opts.directory &&
        !catalog.onsZip &&
        !x.pack &&
        !x.selected &&
        !x.folder &&
        !/^(?:data|resources?|assets|images?|audio|graphics|pic)\//.test(x.rel)
      )
        continue;
      const folder = guess(x, specs);
      if (folder) add({ folder, name: x.base }, x);
    }
  }
  if (compiled) {
    scenarios.stats = { ...stats, language, layerSets: stands.count };
    if (!stats.chapters && !Object.keys(scripts).length)
      throw Error('未读到可用的 SCN 场景。\n' + issues.slice(0, 4).join('\n'));
  }
  return { items, scripts };
}
async function importGame(options) {
  const { parent, paths, signal = new AbortController().signal, progress = () => {} } = options;
  if (!paths?.length || !p.isAbsolute(parent)) throw Error('请选择来源与工程目录。');
  signal.throwIfAborted();
  await fsp.mkdir(parent, { recursive: true });
  const base = await fsp.realpath(parent);
  const job = require('./import-resume').begin({ ...options, parent: base });
  const stage = job.stage;
  let retain = false,
    committed = false;
  const issues = [],
    notes = [],
    opts = { ...options, stage, issues, signal, progress };
  try {
    const catalog = await discover(opts),
      scenarios = await readScenarios(catalog, opts, issues, notes);
    const { kind, rows, size } = scenarios;
    const fallback =
      kind === 'renpy' && /^game$/i.test(p.basename(catalog.root))
        ? p.basename(p.dirname(catalog.root))
        : catalog.onsZip ? p.parse(catalog.root).name : p.basename(catalog.root);
    const title =
      (scenarios.title || (catalog.restricted ? p.parse(paths[0]).name : fallback))
        .replace(/[<>:"/\\|?*,\x00-\x1f]/g, '_')
        .trim()
        .slice(0, 50) + ' · PyMO';
    const project = Project.create(stage, title, 'import', size, rows[0]?.name || 'start');
    const { items, scripts } = await plan(catalog, scenarios, project, opts, issues, notes);
    if (!rows.length && !items.length)
      throw Error(
        '没有找到可导入的脚本或素材。请选择 0.utf、0.txt、.ks、.rpy、标准资源包或游戏目录。\n' +
          issues.slice(0, 4).join('\n'),
      );
    for (const [name, text] of Object.entries(scripts)) {
      if (Buffer.byteLength(text) > 30 * 1024 * 1024)
        throw Error('转译结果超过单脚本容量，请拆分章节。');
      Project.writeText(p.join(project.root, 'script', Project.stem(name) + '.txt'), text);
    }
    const ready = items;
    progress('导入素材 · FFmpeg', 0, ready.length, ready[0]?.source || '');
    const result = await media.importResolved({
      ...project,
      items: ready,
      signal,
      onProgress: (n, t, x) => progress('导入素材 · FFmpeg', n, t, ready[n]?.source || x.source),
    });
    for (const msg of result.issues) issues.push(msg);
    if (!rows.length && !result.added.length)
      throw Error('没有成功导入任何素材。\n' + issues.slice(0, 5).join('\n'));
    signal.throwIfAborted();
    progress('检查脚本和素材引用', 0, 0, '');
    await nextTick();
    const built = Project.open(project.root),
      checks = Engine.check(built.scripts, built.config, built.assets);
    for (const x of checks) issues.push(x.file + '.txt:' + x.line + '  ' + x.message);
    const counts = {};
    for (const name of result.added) {
      const f = name.split('/')[0];
      counts[f] = (counts[f] || 0) + 1;
    }
    const stats = scenarios.stats;
    const summary = {
      kind: kind === 'ons' ? 'ONScripter' : stats ? 'KRKR / SCN' : 'KRKR / KAG',
      size,
      counts,
      added: result.added.length,
      scripts: rows.length ? Object.keys(scripts).length : 0,
      packs: catalog.packList.length,
      issueCount: issues.length,
      issues: issues.slice(0, 150),
      stats,
    };
    const info = catalog.packList
      .filter((x) => x.index)
      .map(
        (x) =>
          x.filename +
          ' · ' +
          x.index.entries +
          ' 项：' +
          Object.entries(x.index.counts)
            .map(([k, v]) => k + ' × ' + v)
            .join('，'),
      );
    summary.reused = catalog.reused;
    if (scenarios.hybrid) {
      const h = summary.hybrid = scenarios.hybrid;
      info.push('混合转译：求值 ' + h.resolved + ' 次，展开 ' + h.expanded + ' 次，未求值 ' + h.skipped + ' 次，实机补入 ' + h.observed + ' 处。');
    } else if (rows.length && !stats && !scenarios.pons) info.push('转译方式：静态转译。');
    if (scenarios.pons) {
      summary.kind = 'ONS / PONScripter';
      const r = summary.pons = scenarios.pons;
      info.push(
        'PONScripter · ' + r.language + ' · ' + r.chapters + ' 章 · ' + r.dialogue + ' 句对白 · ' + r.voices + ' 次语音。',
        '按原脚本中实际存在的章节生成连续阅读和分页选章菜单，通关返回入口。未移植原图形菜单、鉴赏、解锁条件、成就或自定义存读档。',
        '保留原文，半角逗号转为全角。文字样式、调速、单色滤镜和音乐淡出未还原；特殊转场按原时长淡变。各音效通道合并，语音随对白推进。',
        '找不到素材时跳过对应指令，保留对白或上一张背景。源行、原标签和目标脚本见下方。',
      );
    }
    if (kind === 'renpy') {
      summary.kind = "Ren'Py";
      summary.renpy = scenarios.renpy;
      const r = scenarios.renpy;
      if (r)
        info.push(
          'Ren’Py：' +
            r.files +
            ' 个源文件 · ' +
            r.labels +
            ' 个标签 · ' +
            r.dialogue +
            ' 句对白 · ' +
            r.choices +
            ' 组选项 · ' +
            r.voices +
            ' 句配音。',
          'start.txt 负责初始化；按源文件生成剧情脚本。忽略 tl/ 翻译副本。工作台不运行 Python；自定义界面、动画、未解析的动态表达式需人工复核。',
        );
    }
    if (catalog.reused) info.push('断点续传：复用 ' + catalog.reused + ' 个已解包文件。');
    if (stats)
      info.push(
        'SCN：' +
          stats.chapters +
          ' 章 · ' +
          stats.scenes +
          ' 段 · ' +
          stats.dialogue +
          ' 句 · ' +
          stats.voices +
          ' 句配音 · ' +
          stats.choices +
          ' 组选项 · ' +
          stats.layerSets +
          ' 套立绘图层 · 语言 ' +
          stats.language,
        '自动匹配语言，缺少对应译文时使用原文。角色按静态图层近似定位，地图改为文字选项，好感度按最高分近似判断。',
        '未执行 TJS、菜单宏、粒子、镜头动画和自定义系统逻辑。多声部保留首条配音。请试玩核对分支、转场和图层位置。',
      );
    if (items.some((x) => x.path?.toLowerCase().endsWith('.opus')))
      info.push('语音与音乐保留 Ogg Opus 编码。如目标播放器不支持，请转为 Ogg Vorbis。');
    const report = [
      'PyMO Studio ' + require('./release-version').display + '   /   ' + summary.kind,
      '自动导入为实验性功能，正在开发中，不保证稳定性。请核对导入结果。',
      '来源：' + catalog.root,
      '画布：' +
        size +
        '   章节：' +
        summary.scripts +
        '   素材：' +
        summary.added +
        '   资源包：' +
        summary.packs,
      ...info,
      '',
      '待核对（' + issues.length + '）',
      ...issues,
      '',
      '源文件与目标名称（失败项见上方）',
      ...notes,
    ].join('\n');
    Project.writeText(p.join(project.root, '导入报告.txt'), report);
    signal.throwIfAborted();
    const dest = Project.unique(base, title);
    await fsp.rename(project.root, dest);
    committed = true;
    progress('清理临时文件并打开工程', 0, 0, '');
    return { project: options.rootOnly ? { root: dest } : Project.open(dest), summary };
  } catch (e) {
    retain = !committed && (signal.reason?.interrupted || e.code === 'ENOSPC' || e.checkpoint);
    throw e;
  } finally {
    await job.finish(retain);
  }
}
module.exports = { importGame, plan };
