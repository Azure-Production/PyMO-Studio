'use strict';

// Interpret a deliberately small set of Ren'Py values. The output still goes
// through the ordinary parser, asset resolver and control-flow compiler.
const { parse } = require('./renpy-parse');
const alternatives = 8,
  maxValue = 4096,
  maxKeys = 256;
const assignment = /^\$\s*([\p{L}_][\p{L}\p{N}_]*)\s*(\+=|-=|=(?!=))\s*(.+)$/u;
const declaration = /^(define|default)\s+([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(.+)$/u;
const target = /^\.?[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*$/u;

// Only primitive values, grouping, addition and decimal str() conversion.
// Unknown escapes, calls, object access, mixed types and overflow stay opaque.
function value(raw, read) {
  let pos = 0,
    steps = 0;
  const token =
    /\s*(?:([\p{L}_][\p{L}\p{N}_]*)|(-?(?:0|[1-9]\d{0,9}))|("(?:\\["'\\]|[^"\\])*"|'(?:\\["'\\]|[^'\\])*')|([()+]))/uy;
  function next() {
    token.lastIndex = pos;
    const m = token.exec(raw);
    if (!m || ++steps > 128) return null;
    pos = token.lastIndex;
    return m;
  }
  function sum(depth) {
    if (depth > 12) return;
    let result;
    for (;;) {
      const t = next();
      if (!t) return;
      let x;
      if (t[4] === '(' || t[1] === 'str') {
        if (t[1] && next()?.[4] !== '(') return;
        x = sum(depth + 1);
        if (x === undefined || next()?.[4] !== ')') return;
        if (t[1]) x = String(x);
      } else if (t[1]) x = read(t[1]);
      else if (t[2]) x = Number(t[2]);
      else if (t[3]) x = t[3].slice(1, -1).replace(/\\(["'\\])/g, '$1');
      if (x === undefined || (result !== undefined && typeof result !== typeof x)) return;
      result = result === undefined ? x : result + x;
      if (typeof result === 'string' ? result.length > maxValue : Math.abs(result) > 2147483647)
        return;
      const start = pos;
      if (next()?.[4] !== '+') {
        pos = start;
        return result;
      }
    }
  }
  const result = sum(0);
  return pos === raw.length ? result : undefined;
}

// At a join only keep a name when every incoming path has a bounded domain
// with one type. Missing assignments must never borrow the previous arm's value.
function join(a, b) {
  const out = new Map();
  for (const [key, left] of a) {
    const right = b.get(key);
    if (!right || typeof left[0] !== typeof right[0]) continue;
    const all = [...new Set([...left, ...right])];
    if (all.length <= alternatives) out.set(key, all);
  }
  return out;
}

function interpolate(s, read) {
  let bytes = s.length;
  // Only replace inside a say/menu literal. Preserve escaped brackets, text
  // tags, unresolved fields and the original quote delimiter.
  return s.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (q) =>
    q.replace(/\\.|\[\[|\[([\p{L}_][\p{L}\p{N}_]*)(!q)?\]/gu, (whole, key, quoteTags) => {
      if (!key) return whole;
      const v = read(key);
      if (v === undefined || (bytes += String(v).length) > 16384) return whole;
      let text = String(v).replace(/[\\'"\[]/g, '\\$&');
      if (quoteTags) text = text.replace(/\{/g, '{{');
      return text;
    }),
  );
}

function materialize(s, read) {
  const transfer = /^(jump|call)\s+expression\s+(.+?)(\s+from\s+[.\p{L}\p{N}_]+)?$/u.exec(s);
  if (transfer) {
    const dest = value(transfer[2], read);
    if (typeof dest === 'string' && target.test(dest))
      return transfer[1] + ' ' + dest + (transfer[3] || '');
    return;
  }
  const media =
    /^((?:scene|show)\s+expression\s+|play\s+(?:sound|music|voice|audio)\s+|voice\s+|image\s+[^=:]+?\s*=\s*|define\s+audio\.\w+\s*=\s*)(.+)$/.exec(
      s,
    );
  if (media) {
    const [, prefix, tail] = media;
    const pieces =
      /^(.*?)(\s+(?:as|at|onlayer|zorder|behind|with|loop|noloop|fadein|fadeout|volume|if_changed)\b.*)?$/.exec(
        tail,
      );
    const exp = pieces[1];
    if (/^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')$/.test(exp)) return s;
    const file = value(exp, read);
    if (typeof file === 'string' && file && !/[\x00-\x1f]/.test(file)) {
      return prefix + JSON.stringify(file) + (pieces[2] || '');
    }
    return;
  }
  if (
    /^(?:[\p{L}_][\p{L}\p{N}_.]*(?:\s+[@\p{L}\p{N}_-]+)*\s+)?(?:_\()?['"]/u.test(s) &&
    s.includes('[')
  ) {
    return interpolate(s, read);
  }
  return s;
}

function expand(text, options = {}) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const docs = parse(text, options.sources || [{ line: 1, name: 'start' }]);
  const stats = { resolved: 0, expanded: 0, skipped: 0 };
  const patches = new Map(),
    constants = new Map(),
    initial = new Map(),
    definitions = new Map();
  const writes = new Set(),
    codes = new Map([['', 0]]);
  const overBudget = Symbol('budget');
  let growth = 0,
    added = 0,
    canReenter = false;
  function code(v) {
    if (typeof v === 'number') return v;
    if (!codes.has(v)) codes.set(v, codes.size);
    return codes.get(v);
  }
  function patch(n, body) {
    if (body.length === 1 && body[0] === n.s) return;
    const indent = n.source.match(/^[ \t]*/)[0];
    const rows = body.map((s) => indent + s);
    growth += Math.max(0, rows.reduce((sum, s) => sum + s.length, 0) - n.source.length);
    added += rows.length - 1;
    if (growth > 8 * 1024 * 1024 || added > 40000) throw overBudget;
    patches.set(n.line, rows);
    stats.resolved++;
    if (rows.length > 1) stats.expanded++;
  }
  const single = (n) => !n.error && n.s.length <= 8192 && n.source.trim().startsWith(n.s);
  const one = (env) => (key) => {
    const domain = env.get(key);
    return domain?.length === 1 ? domain[0] : undefined;
  };
  function bind(env, name, domain) {
    if (!domain || (!env.has(name) && env.size >= maxKeys)) env.delete(name);
    else env.set(name, domain);
  }

  // A finite set of possible inputs becomes real PyMO runtime branches, not
  // a guessed playthrough. Refuse Cartesian products and partial dispatches.
  function dispatch(n, env, render, allowBranches = true) {
    let key,
      conflict = false;
    const body = render((name) => {
      const domain = env.get(name);
      if (domain?.length > 1) {
        if (key && key !== name) conflict = true;
        key = name;
      }
      return domain?.[0];
    });
    if (body === undefined || conflict || (key && !allowBranches)) {
      stats.skipped++;
      return false;
    }
    if (!key) {
      patch(n, [body]);
      return true;
    }
    const rows = [];
    for (const item of env.get(key)) {
      const statement = render((name) => (name === key ? item : one(env)(name)));
      if (statement === undefined) {
        stats.skipped++;
        return false;
      }
      rows.push(
        (rows.length ? 'elif ' : 'if ') + key + ' == ' + code(item) + ':',
        '    ' + statement,
      );
    }
    patch(n, rows);
    return true;
  }

  function block(nodes, env) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i],
        { s, children } = n;
      if (/^label\s+/.test(s)) {
        const start = !canReenter && /^label\s+start\s*:/.test(s);
        env = block(children, new Map(start ? initial : constants));
        continue;
      }
      if (/^if\s+.+:$/.test(s)) {
        let merged;
        for (;;) {
          const arm = nodes[i];
          const condition = /^(if|elif)\s+([\p{L}_][\p{L}\p{N}_]*)\s*(==|!=)\s*(['"].+)\s*:$/u.exec(
            arm.s,
          );
          if (condition && single(arm) && typeof env.get(condition[2])?.[0] === 'string') {
            const rhs = value(condition[4].trim(), one(env));
            if (typeof rhs === 'string') {
              const [, keyword, key, op] = condition;
              const domain = env.get(key);
              const check =
                domain.length === 1
                  ? (domain[0] === rhs) === (op === '==')
                    ? 'True'
                    : 'False'
                  : key + ' ' + op + ' ' + code(rhs);
              patch(arm, [keyword + ' ' + check + ':']);
            }
          }
          const result = block(arm.children, new Map(env));
          merged = merged ? join(merged, result) : result;
          if (/^else\s*:/.test(arm.s)) break;
          if (!/^(?:elif\s+.+|else\s*):$/.test(nodes[i + 1]?.s || '')) {
            merged = join(merged, env);
            break;
          }
          i++;
        }
        env = merged;
        continue;
      }
      if (/^menu\b.*:$/.test(s)) {
        let merged,
          unconditional = false;
        if (!/^menu\s*:/.test(s)) env = new Map(constants);
        for (const child of children) {
          if (single(child)) dispatch(child, env, (read) => materialize(child.s, read), false);
          if (!child.children.length) continue;
          if (/['"]\)?\s*:$/.test(child.s) && !/\sif\s/.test(child.s)) unconditional = true;
          const result = block(child.children, new Map(env));
          merged = merged ? join(merged, result) : result;
        }
        if (merged) env = unconditional ? merged : join(merged, env);
        continue;
      }
      if (children.length || !single(n)) {
        // Loops can execute more than once; there is no known entry value for
        // mutable data. Never descend into embedded Python, screens or ATL.
        env = new Map(/^python\b/.test(s) ? definitions : constants);
        if (/^while\b/.test(s)) block(children, new Map(constants));
        continue;
      }
      const set = assignment.exec(s);
      if (set) {
        const [, key, op, expr] = set;
        const domain = new Set();
        const ok = dispatch(n, env, (read) => {
          let v = value(expr, read);
          if (v === undefined) return;
          if (op !== '=') {
            const old = read(key);
            if (typeof old !== typeof v || (op === '-=' && typeof old !== 'number')) return;
            v = op === '+=' ? old + v : old - v;
          }
          if (typeof v === 'string' ? v.length > maxValue : Math.abs(v) > 2147483647) return;
          domain.add(v);
          return typeof v === 'string' || (op === '=' && !/^-?\d+$/.test(expr))
            ? '$ ' + key + ' = ' + code(v)
            : s;
        });
        bind(env, key, ok ? [...domain] : null);
        if (!ok && /\(|;/.test(expr)) env = new Map(definitions);
        continue;
      }
      if (declaration.test(s)) continue;
      dispatch(n, env, (read) => materialize(s, read), !s.endsWith(':'));
      if (/^(?:\$|call\b|jump\b|return\b|show\s+screen\b)/.test(s)) env = new Map(definitions);
    }
    return env;
  }
  try {
    for (const line of lines) {
      const raw = line.trim();
      const set = assignment.exec(raw) || /^([\p{L}_][\p{L}\p{N}_]*)\s*[+-]?=(?!=)/u.exec(raw);
      if (set) writes.add(set[1]);
      if (/^(?:jump|call)\s+(?:start|expression)\b/.test(raw)) canReenter = true;
    }
    for (const doc of docs)
      for (const n of doc.children) {
        const m = declaration.exec(n.s);
        if (!m || !single(n)) continue;
        const [, type, key, raw] = m;
        const v = value(raw, one(constants));
        if (v === undefined) continue;
        if (typeof v === 'string') {
          if (type === 'define') {
            if (!/^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')$/.test(raw))
              patch(n, ['define ' + key + ' = ' + JSON.stringify(v)]);
          } else patch(n, ['default ' + key + ' = ' + code(v)]);
        }
        bind(initial, key, [v]);
        if (!writes.has(key)) bind(constants, key, [v]);
        if (type === 'define' && !writes.has(key)) bind(definitions, key, [v]);
      }
    for (const doc of docs) block(doc.children, new Map(constants));
  } catch (e) {
    if (e !== overBudget) throw e;
    return {
      text,
      lineMap: lines.map((_, i) => i + 1),
      stats: { resolved: 0, expanded: 0, skipped: 1 },
    };
  }
  const output = [],
    lineMap = [];
  for (const [i, line] of lines.entries()) {
    const rows = patches.get(i + 1) || [line];
    for (const row of rows) {
      output.push(row);
      lineMap.push(i + 1);
    }
  }
  return { text: output.join('\n'), lineMap, stats };
}

module.exports = { expand };
