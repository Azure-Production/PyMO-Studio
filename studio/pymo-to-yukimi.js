'use strict';
// Native Studio conversion for the CPyMO pymo2ykm workflow. Use our parser and
// the pinned libpymo API; never run a script supplied by a project.
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('./engine');
const Project = require('./project');
const Format = require('./project-format');
const Y = require('./yukimi');
const publish = require('./publish');
const quote = JSON.stringify;
const color = (s) => s.replace(/^#/, '0x');
const op = {
  '=': 'eq',
  '==': 'eq',
  '!=': 'ne',
  '<>': 'ne',
  '!': 'ne',
  '<': 'lt',
  '>': 'gt',
  '<=': 'le',
  '>=': 'ge',
};
const call = (cmd, ...args) => ['@' + cmd, ...args].join(' ');
function convertScript(name, { rows, labels, source }) {
  const characters = new Map(),
    body = [],
    lines = source.split(/\r\n?|\n/);
  // The compiler adds SCN_ to every scene. Do not skip the script prologue,
  // and never shadow the entry scene when an old label has the same name.
  const aliases = new Map();
  for (const label of labels.keys()) {
    let target = label;
    if (label === name || label === '$init') {
      do {
        target = 'OLD_' + target;
      } while (labels.has(target) || target === name);
    }
    aliases.set(label, target);
  }
  const scene = (label) => quote(aliases.get(label) || label);
  function emit(row) {
    const { cmd, args: a } = row;
    if (!Object.hasOwn(Engine.commands, cmd)) throw Error('未知指令 #' + cmd);
    const problem = Engine.syntax(row);
    if (problem) throw Error(problem);
    const [x, y, z, w] = a;
    const send = (...args) => body.push(call(cmd, ...args));
    switch (cmd) {
      case 'say': {
        const text = y || x || '';
        const speaker = y && x;
        if (speaker && !characters.has(speaker)) characters.set(speaker, 'c' + characters.size);
        const id = characters.get(speaker);
        // Special characters in prose (including #, [] and backslash) have
        // meaning in YukimiScript. Use explicit text calls for literal spans.
        if (!text || /[\\#\[\]<>:"]|^[-@]|--/.test(text)) {
          body.push(
            '@__text_begin' + (id ? ' --character ' + quote(id) : ''),
            call('__text_type', quote(text)),
            '@__text_end false',
          );
        } else body.push((id ? id + ':' : '') + text);
        break;
      }
      case 'label':
        if (labels.get(x) !== row.line) throw Error('标签重名：' + x);
        if (!/^@(goto|change|ret)\b/.test(body.findLast((v) => v && !v.startsWith('#')) || ''))
          body.push(call('goto', scene(x)));
        body.push('', '- scene ' + scene(x));
        break;
      case 'goto':
        send(scene(x));
        break;
      case 'if': {
        const [, left, sign, right] = x.match(
          /^([^\s!=<>]+)\s*(==|!=|<>|<=|>=|=|!|<|>)\s*([^\s!=<>]+)$/,
        );
        if (row.action.cmd === 'goto')
          body.push(call('if_goto', left, op[sign], right, scene(row.action.args[0])));
        else {
          send(left, op[sign], right);
          emit(row.action);
          body.push('@endif');
        }
        break;
      }
      case 'sel':
        for (const choice of row.options) send(quote(choice));
        body.push(y ? call('sel_do', quote(y)) : '@sel_do');
        break;
      case 'select_img':
      case 'select_imgs':
      case 'select_text':
      case 'select_var': {
        const stride = { select_img: 3, select_imgs: 4, select_text: 1, select_var: 2 }[cmd];
        const atlas = cmd === 'select_img';
        let i = atlas ? 2 : 1;
        for (let j = 0; j < Number(x); j++, i += stride)
          send(atlas ? a[i] : quote(a[i]), ...a.slice(i + 1, i + stride));
        const tail =
          stride < 3
            ? [...a.slice(i, i + 4), color(a[i + 4]), a.at(-1)]
            : atlas
              ? [quote(y), a.at(-1)]
              : [a.at(-1)];
        body.push(call(cmd + '_do', ...tail));
        break;
      }
      case 'bg': {
        const trans = y || 'BG_ALPHA';
        send(
          quote(x),
          /^BG_(ALPHA|FADE|NOFADE)$/.test(trans) ? trans : quote(trans),
          { BG_VERYFAST: 100, BG_FAST: 175, BG_NORMAL: 300, BG_SLOW: 600, BG_VERYSLOW: 1000 }[z] ||
            z ||
            300,
          ...a.slice(3).map((v) => v || 0),
        );
        break;
      }
      case 'chara':
      case 'chara_y': {
        const vertical = cmd === 'chara_y',
          size = vertical ? 5 : 4,
          mode = vertical ? ['cm' + x] : [];
        const multi = a.length > size + 1 + mode.length;
        for (let i = mode.length; i < a.length - 1; i += size) {
          const group = [a[i], quote(a[i + 1]), ...a.slice(i + 2, i + size)];
          if (multi) body.push(call(cmd + '_multi', ...group));
          else send(...mode, ...group, a.at(-1));
        }
        if (multi) body.push(call(cmd + '_multi_do', ...mode, a.at(-1)));
        break;
      }
      case 'chara_pos':
        send(x, y, z || 0, 'cm' + (w || 5));
        break;
      case 'chara_scroll':
        if (a.length === 5) send('cm' + x, ...a.slice(1));
        else body.push(call('chara_scroll_complex', 'cm' + x, y, quote(z), ...a.slice(3)));
        break;
      case 'chara_quake':
      case 'chara_down':
      case 'chara_up':
        if (a.length === 1) send(x);
        else body.push(...a.map((v) => call(cmd + '_multi', v)), call(cmd + '_multi_do'));
        break;
      case 'chara_anime':
        for (let i = 3; i < a.length; i += 2) send(a[i], a[i + 1]);
        body.push(call('chara_anime_do', x, y, z));
        break;
      case 'anime_on':
        send(x, quote(y), z, w, a[4], a[5] === '1');
        break;
      case 'textbox':
        send(quote(x), quote(y));
        break;
      case 'text':
        if (a.length === 5) send(quote(x), y, z, 100, 100, color(w), a[4], true);
        else send(quote(x), ...a.slice(1, 5), color(a[5]), a[6], a[7] === '1');
        break;
      case 'scroll':
        send(quote(x), ...a.slice(1));
        break;
      case 'date':
        send(quote(x), y, z, color(w));
        break;
      case 'fade_out':
        send(color(x), y || 1000);
        break;
      case 'flash':
        send(color(x), ...a.slice(1));
        break;
      case 'bgm':
      case 'se':
        send(quote(x), cmd === 'bgm' ? y !== '0' : y === '1');
        break;
      case 'wait':
        send(Engine.waitMilliseconds(x));
        break;
      case 'album':
      case 'anime_off':
      case 'title':
      case 'movie':
      case 'vo':
      case 'change':
      case 'call':
        send(...a.map((v) => quote(v)));
        break;
      default:
        send(...a);
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const row = rows[i];
    if (!row?.cmd) {
      body.push(lines[i].trim() ? '# ' + lines[i].trim() : '');
      continue;
    }
    try {
      emit(row);
    } catch (e) {
      throw Error('第 ' + row.line + ' 行：' + e.message);
    }
    i = row.end - 1;
  }
  const header = characters.size
    ? [
        '- scene "$init"',
        ...Array.from(characters, ([who, id]) => call('__define_character', id, quote(who))),
        '',
      ]
    : [];
  return [...header, '- scene ' + quote(name), ...body].join('\n') + '\n';
}

function dialogue(rows) {
  return rows.flatMap((row) => {
    const r = row?.action || row;
    return r?.cmd === 'say'
      ? [[r.args[1] ? r.args[0] : '', r.args[1] || r.args[0] || '']]
      : r?.cmd === 'sel'
        ? [r.options]
        : [];
  });
}

async function convert(project, doc, parent) {
  if (project.projectType !== 'pymo') throw Error('请先打开 PyMO 工程。');
  const relative = path.relative(project.root, fs.realpathSync(parent));
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
    throw Error('请在原工程之外选择输出位置。');
  const { files, start } = Engine.parse(doc.scripts, doc.config),
    lists = Engine.listNames(files);
  const warnings = [],
    log = [];
  let count = 0,
    kept = 0;
  const result = await publish({
    project,
    doc,
    parent,
    kind: 'copy',
    copyLabel: 'CPyMO 工程',
    preservePaks: true,
    async prepareCopy(root) {
      const src = path.join(root, 'src');
      fs.mkdirSync(src);
      // Compile independently in an empty scratch tree. While staging, script/
      // still contains the complete original, including unsaved edits and lists.
      for (const [name, parsed] of files) {
        if (name !== start && lists.has(name.toLowerCase())) {
          log.push('保留清单：' + name + '.txt');
          continue;
        }
        const config = { ...doc.config, startscript: name };
        let source;
        try {
          source = convertScript(name, parsed);
          const compiled = await Y.compileScripts(
            { root: src, projectType: 'cpymo' },
            { scripts: { [name]: source }, config },
            root,
          );
          const output = Engine.parse(compiled, config).files.get(name);
          if (JSON.stringify(dialogue(parsed.rows)) !== JSON.stringify(dialogue(output.rows)))
            throw Error('编译后的对白或选项与原文不一致');
        } catch (e) {
          if (e.code || /未找到 ykmc/.test(e.message)) throw e;
          warnings.push('保留 script/' + name + '.txt：' + e.message.slice(0, 400));
          kept++;
          continue;
        }
        fs.writeFileSync(path.join(src, name + '.ykm'), source, { flag: 'wx' });
        fs.unlinkSync(path.join(root, 'script', name + '.txt'));
        log.push('已编译核对：src/' + name + '.ykm');
        count++;
      }
      if (!count) throw Error('没有可转换的剧本。' + warnings.slice(0, 3).join('\n'));
      fs.writeFileSync(
        path.join(root, Format.name),
        JSON.stringify({ formatVersion: Format.CURRENT, projectType: 'cpymo' }) + '\n',
      );
      Project.open(root, { projectType: 'cpymo' });
    },
  });
  const summary = '已转换 ' + count + ' 个源剧本，保留 ' + kept + ' 个兼容剧本。';
  return {
    ...result,
    summary,
    warnings: warnings.slice(0, 12),
    log: [summary, ...warnings, ...log].join('\n'),
  };
}
module.exports = { convert, convertScript };
