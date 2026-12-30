'use strict';

// KAG3 macro syntax: https://krkrz.github.io/krkr2doc/kag3doc/contents/Macro.html
// Interpret a small expression grammar. No TJS, JavaScript or plugin is loaded.
const blockEnds = new Map([
  ['iscript', 'endscript'],
  ['ignore', 'endignore'],
  ['hact', 'endhact'],
]);
const identifier = /^[\p{L}_][\p{L}\p{N}_-]*$/u;
const variable = /^(?:f|sf|tf|mp)\.[\p{L}_][\p{L}\p{N}_]*$/u;
const barrier = new Set(
  'if elsif else endif jump call return s end close iscript load startanchor'.split(' '),
);
const ordinary = new Set(
  'r p l cm ct er resetfont resetstyle link endlink /link button glink wait click waitclick wse title name ch quake position graph trans openvideo preparevideo playvideo closevideo playbgm fadeinbgm bgm playse fadeinse se vo voice playvoice movie video stopbgm stopse fadeoutbgm fadeoutse bg background image freeimage layopt fg pimage chara_show wt wa backlay current font style locate'.split(
    ' ',
  ),
);
const LIMIT = Symbol('KAG expansion budget exhausted');
const normalize = (s) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

// Offset-based tokens let us leave an opaque block verbatim, including newlines.
function scan(source) {
  const tokens = [];
  let pos = 0,
    block = '',
    depth = 0,
    no = 0;
  const add = (start, end, cmd = '', args = '') => {
    if (tokens.length >= 350000) throw LIMIT;
    tokens.push({ start, end, cmd, args, no, depth });
  };
  for (const row of source.split('\n')) {
    no++;
    const trimmed = row.trimStart();
    const end = pos + row.length;
    const at = trimmed.startsWith('@');
    if (!block && trimmed.startsWith('*')) add(pos, end, '*');
    else if (!trimmed.startsWith(';')) {
      let i = at ? row.length - trimmed.length : 0;
      while (i < row.length) {
        if (!at) {
          i = row.indexOf('[', i);
          if (i < 0) break;
          if (row[i + 1] === '[') {
            i += 2;
            continue;
          }
        }
        let j = at ? row.length : i + 1,
          quote = '';
        for (; j < row.length; j++) {
          const ch = row[j];
          if (quote) {
            if (ch === quote) quote = '';
          } else if (ch === '"' || ch === "'") quote = ch;
          else if (ch === ']') break;
        }
        if (!at && j === row.length) break;
        const m = /^([^\s]+)(?:\s+([\s\S]*))?$/.exec(row.slice(i + 1, j).trim());
        const cmd = m?.[1].toLowerCase() || '?';
        if (!block) {
          add(pos + i, pos + j + (at ? 0 : 1), cmd, m?.[2] || '');
          if (cmd === 'if') depth++;
          if (cmd === 'endif' && depth) depth--;
          block = blockEnds.get(cmd) || '';
        } else if (cmd === block) block = '';
        i = j + 1;
      }
    }
    pos = end + 1;
  }
  return tokens;
}

function parameters(args, parent) {
  if (args.length > 8192) return null;
  const attrs = new Map();
  const pat = /\s*(?:([\p{L}\p{N}_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))|(\*))(?=\s|$)/uy;
  while (pat.lastIndex < args.length) {
    const p = pat.exec(args);
    if (!p) return null;
    if (p[5]) {
      if (!parent) return null;
      for (const [k, v] of parent) attrs.set(k, v);
    } else attrs.set(p[1].toLowerCase(), p[2] ?? p[3] ?? p[4]);
    if (attrs.size > 128) return null;
  }
  return attrs;
}

function definitions(text, tokens) {
  const macros = new Map(),
    ranges = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.cmd !== 'macro' && t.cmd !== 'erasemacro') continue;
    const a = parameters(t.args);
    const name = a?.get('name')?.toLowerCase();
    let j = i,
      body = null,
      nested = false;
    if (t.cmd === 'macro') {
      let depth = 1;
      while (++j < tokens.length) {
        const inner = tokens[j];
        if (inner.cmd === 'macro') {
          nested = true;
          depth++;
        }
        if (inner.cmd === 'endmacro' && !--depth) break;
      }
      const stop = tokens[j];
      if (
        stop &&
        !nested &&
        !t.depth &&
        stop.depth === 0 &&
        a?.size === 1 &&
        stop.start - t.end <= 65536
      ) {
        body = text.slice(t.end, stop.start).trim();
      }
      ranges.set(i, { j, name, body });
      i = j;
    }
    if (!name || !identifier.test(name)) continue;
    macros.set(name, macros.has(name) && macros.get(name) !== body ? null : body);
  }
  return { macros, ranges };
}

function collectMacros(source) {
  const text = normalize(source);
  if (!/(?:@|\[)\s*(?:erase)?macro\s/i.test(text)) return new Map();
  try {
    return definitions(text, scan(text)).macros;
  } catch (err) {
    if (err !== LIMIT) throw err;
    return new Map();
  }
}

// A value is known only inside the current straight-line basic block.
function value(expr, vars, params) {
  if (!expr || expr.length > 4096) return;
  const term = /\s*(?:"([^"\\]*)"|'([^'\\]*)'|(-?\d+)|([\p{L}_][\p{L}\p{N}_.]*))\s*/uy;
  let offset = 0,
    result,
    op;
  while (offset < expr.length) {
    term.lastIndex = offset;
    const m = term.exec(expr);
    if (!m) return;
    let v = m[1] ?? m[2];
    if (m[3] !== undefined) v = Number(m[3]);
    if (m[4]) {
      if (m[4] === 'true' || m[4] === 'false') v = Number(m[4] === 'true');
      else if (variable.test(m[4]))
        v = m[4].startsWith('mp.') ? params?.get(m[4].slice(3)) : vars.get(m[4]);
    }
    if (v === undefined || (typeof v === 'number' && !Number.isSafeInteger(v))) return;
    if (!op) result = v;
    else if (op === '+') result += v;
    else if (op === '-' && typeof result === 'number' && typeof v === 'number') result -= v;
    else return;
    if (typeof result === 'number' ? !Number.isSafeInteger(result) : result.length > 4096) return;
    offset = term.lastIndex;
    if (offset === expr.length) return result;
    op = expr[offset++];
    if (op !== '+' && op !== '-') return;
  }
}

function testCondition(expr, vars, params) {
  const both = /^([^=<>!]+?)(==|!=|<=|>=|<|>)(.+)$/.exec(expr);
  if (!both) {
    const v = value(expr, vars, params);
    return typeof v === 'number' ? v !== 0 : undefined;
  }
  const a = value(both[1], vars, params),
    b = value(both[3], vars, params);
  if (a === undefined || typeof a !== typeof b) return;
  switch (both[2]) {
    case '==':
      return a === b;
    case '!=':
      return a !== b;
    case '<=':
      return a <= b;
    case '>=':
      return a >= b;
    case '<':
      return a < b;
    case '>':
      return a > b;
  }
}

function tagText(cmd, attrs) {
  let output = '[' + cmd;
  for (const [k, v] of attrs) {
    const quote = v.includes('"') ? "'" : '"';
    if (v.includes(quote) || /[\r\n]/.test(v)) return;
    output += ' ' + k + '=' + quote + v + quote;
    if (output.length > 65536) throw LIMIT;
  }
  return output + ']';
}

// PyMO has no string variables. Distribute the following media command into
// both arms only when they are pure assignments with no intervening effects.
function routeAsset(text, tokens, i, macros, shared) {
  const group = tokens.slice(i, i + 6);
  const [test, yes, alt, no, end, use] = group;
  if (
    !use ||
    yes.cmd !== 'eval' ||
    alt.cmd !== 'else' ||
    no.cmd !== 'eval' ||
    end.cmd !== 'endif' ||
    alt.args ||
    end.args ||
    !/^(?:bg|background|image|fg|chara_show|playbgm|bgm|playse|se|vo|voice|playvoice|movie|video|playvideo)$/.test(
      use.cmd,
    )
  )
    return;
  if (
    group.some(
      (t, n) =>
        macros.has(t.cmd) ||
        shared.has(t.cmd) ||
        (n && /\S/.test(text.slice(group[n - 1].end, t.start))),
    )
  )
    return;
  const condition = parameters(test.args);
  const exp = condition?.get('exp')?.trim();
  if (
    condition?.size !== 1 ||
    !exp ||
    (exp.startsWith('!') && /[=<>]/.test(exp)) ||
    !/^!?\s*(?:f|sf|tf)\.[\p{L}_][\p{L}\p{N}_]*(?:\s*(?:==|!=|<=|>=|<|>)\s*-?\d+)?$/u.test(exp)
  )
    return;
  const attrs = parameters(use.args);
  const storage = attrs?.get('storage');
  if (!storage?.startsWith('&') || attrs.has('cond')) return;
  for (const [key, v] of attrs) if (key !== 'storage' && /^[&%]/.test(v)) return;
  const branches = [];
  for (const arm of [yes, no]) {
    const a = parameters(arm.args);
    const assignment = (a?.get('exp') || '').trim().replace(/;$/, '').trim();
    const m = /^([^\s=]+)\s*=\s*(.+)$/.exec(assignment);
    if (
      a?.size !== 1 ||
      !m ||
      !variable.test(m[1]) ||
      m[1].startsWith('mp.') ||
      storage.slice(1).trim() !== m[1]
    )
      return;
    const path = value(m[2], new Map());
    if (typeof path !== 'string' || !path || /^[&%]/.test(path)) return;
    const media = tagText(use.cmd, new Map(attrs).set('storage', path));
    if (!media) return;
    branches.push(media);
  }
  return tagText('if', condition) + branches[0] + '[else]' + branches[1] + '[endif]';
}

function expand(source, options = {}) {
  const text = normalize(source);
  const stats = { resolved: 0, expanded: 0, skipped: 0 };
  const original = () => ({ text, lineMap: text.split('\n').map((_, n) => n + 1), stats });
  const shared = options.kagMacros instanceof Map ? options.kagMacros : new Map();
  if (!shared.size && !/(?:@|\[)\s*(?:eval|emb|macro)\s|=\s*["']?&|\scond\s*=/i.test(text))
    return original();
  const vars = new Map(),
    active = new Set(),
    cache = new Map();
  const invalid = Symbol('unresolved macro');
  let remaining = 250000,
    budget = 8 * 1024 * 1024 + text.length;
  try {
    const tokens = scan(text),
      { macros, ranges } = definitions(text, tokens);
    const local = new Map(),
      failed = new Set(),
      declarations = [];
    function translate(t, raw, params) {
      const cmd = t.cmd;
      if (barrier.has(cmd) || cmd === '*') vars.clear();
      if (blockEnds.has(cmd) || cmd === '*') {
        if (params) throw invalid;
        return raw;
      }
      const body = macros.has(cmd) ? local.get(cmd) : shared.get(cmd);
      const reject = () => {
        if (macros.has(cmd)) failed.add(cmd);
        if (params) throw invalid;
        stats.skipped++;
        vars.clear();
        return raw;
      };
      if (body === null || (macros.has(cmd) && body === undefined)) return reject();
      const a = parameters(t.args, params);
      if (!a) return reject();
      let changed = !!params,
        resolved = 0;
      for (let [key, v] of a) {
        if (v.startsWith('%')) {
          if (!params) return reject();
          const split = /^%([^|]+)(?:\|(.*))?$/.exec(v);
          if (!split) return reject();
          v = params.get(split[1].toLowerCase()) ?? split[2];
          if (v === undefined) return reject();
          a.set(key, v);
          resolved++;
        }
        if (v.startsWith('&')) {
          const val = value(v.slice(1), vars, params);
          if (val === undefined) return reject();
          a.set(key, String(val));
          changed = true;
          resolved++;
        }
      }
      if (a.has('cond')) {
        const take = testCondition(a.get('cond'), vars, params);
        if (take === undefined) return reject();
        resolved++;
        if (!take) {
          stats.resolved += resolved;
          return '';
        }
        a.delete('cond');
        changed = true;
      }
      if (typeof body === 'string') {
        if (active.has(cmd) || active.size >= 16 || body.length > 65536) return reject();
        const before = { ...stats };
        active.add(cmd);
        try {
          if (!cache.has(cmd)) cache.set(cmd, scan(body));
          const parts = [];
          let p = 0;
          for (const m of cache.get(cmd)) {
            if (--remaining < 0) throw LIMIT;
            const replacement = translate(m, body.slice(m.start, m.end), a);
            budget -= m.start - p + replacement.length;
            if (budget < 0) throw LIMIT;
            parts.push(body.slice(p, m.start), replacement);
            p = m.end;
          }
          budget -= body.length - p;
          if (budget < 0) throw LIMIT;
          parts.push(body.slice(p));
          stats.expanded++;
          stats.resolved += resolved;
          return parts.join('');
        } catch (err) {
          if (err !== invalid) throw err;
          Object.assign(stats, before);
          return reject();
        } finally {
          active.delete(cmd);
        }
      }
      if (cmd === 'eval') {
        const exp = (a.get('exp') || '').trim().replace(/;$/, '').trim();
        const m = /^([^\s=+\-]+)\s*(\+\+|--|\+=|-=|=)\s*(.*)$/.exec(exp);
        if (!m || !variable.test(m[1]) || m[1].startsWith('mp.') || a.size !== 1) return reject();
        const [, key, op, rhs] = m;
        const unary = op === '++' || op === '--';
        if (unary && rhs) return reject();
        const n = unary ? 1 : value(rhs, vars, params);
        const prev = vars.get(key);
        let next = n;
        if (op !== '=') {
          next = undefined;
          if (prev !== undefined && n !== undefined) {
            if (op === '+=' || (op === '++' && typeof prev === 'number')) next = prev + n;
            else if (typeof prev === 'number' && typeof n === 'number') next = prev - n;
          }
        }
        if (next === undefined) {
          // Preserve assignments already supported by the static converter.
          if (unary || (variable.test(rhs) && !rhs.startsWith('mp.')) || typeof n === 'number')
            vars.delete(key);
          else return reject();
        } else {
          if (typeof next === 'number' ? !Number.isSafeInteger(next) : next.length > 4096)
            return reject();
          if (vars.size >= 2048) throw LIMIT;
          vars.set(key, next);
          if (typeof next === 'string') {
            stats.resolved += resolved + 1;
            return '';
          }
          if (
            !unary &&
            !/^(?:-?\d+|true|false)$/.test(rhs) &&
            (!variable.test(rhs) || rhs.startsWith('mp.'))
          ) {
            a.set('exp', key + op + n);
            changed = true;
            resolved++;
          }
        }
      } else if (cmd === 'emb') {
        const val = value(a.get('exp'), vars, params);
        if (
          val === undefined ||
          a.size !== 1 ||
          /^[\s]*[;*@#]/.test(String(val)) ||
          /[\r\n]/.test(String(val))
        )
          return reject();
        stats.resolved += resolved + 1;
        return String(val).replace(/\[/g, '[[');
      } else if (!ordinary.has(cmd) && !barrier.has(cmd)) {
        // Unknown extensions may have side effects; don't fold across them.
        return reject();
      }
      if (!changed) return raw;
      const output = tagText(cmd, a);
      if (!output) return reject();
      stats.resolved += resolved;
      return output;
    }

    const lineMap = [1],
      parts = [];
    let offset = 0,
      line = 1;
    function append(segment, fixed = false) {
      if (!segment) return;
      budget -= segment.length;
      if (budget < 0) throw LIMIT;
      parts.push(segment);
      for (let i = segment.indexOf('\n'); i !== -1; i = segment.indexOf('\n', i + 1)) {
        if (lineMap.length > 1000000) throw LIMIT;
        lineMap.push(fixed ? line : ++line);
      }
    }
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      append(text.slice(offset, t.start));
      const route = t.cmd === 'if' && routeAsset(text, tokens, i, macros, shared);
      if (route) {
        vars.clear();
        i += 5;
        append('\n'.repeat(tokens[i].no - t.no));
        append(route, true);
        offset = tokens[i].end;
        stats.resolved += 3;
        continue;
      }
      if (ranges.has(i)) {
        const { j, name, body } = ranges.get(i);
        offset = tokens[j]?.end ?? text.length;
        if (
          body !== null &&
          macros.get(name) === body &&
          (!shared.has(name) || shared.get(name) === body)
        ) {
          local.set(name, body);
          declarations.push({ index: parts.length, name, start: t.start, end: offset });
          if (tokens[j].no === t.no) parts.push('');
          else append('\n'.repeat(tokens[j].no - t.no));
        } else {
          append(text.slice(t.start, offset));
          stats.skipped++;
        }
        i = j;
      } else {
        const raw = text.slice(t.start, t.end);
        append(translate(t, raw, null), true);
        offset = t.end;
      }
    }
    append(text.slice(offset));
    // Keep failed definitions beside their original calls for manual migration.
    // The placeholder contains exactly the same number of line breaks.
    for (const d of declarations) {
      if (failed.has(d.name) || (!shared.has(d.name) && !cache.has(d.name))) {
        parts[d.index] = text.slice(d.start, d.end);
      }
    }
    return { text: parts.join(''), lineMap, stats };
  } catch (err) {
    if (err !== LIMIT) throw err;
    Object.assign(stats, { resolved: 0, expanded: 0, skipped: 1 });
    return original();
  }
}

module.exports = { expand, collectMacros };
