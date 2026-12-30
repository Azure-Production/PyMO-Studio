'use strict';

// ONScripter subset. Lower straight-line subroutines to ordinary statements,
// then propagate known values within basic blocks. Never evaluate host code.
const MAX_STRING = 4096, MAX_LINE = 16384, MAX_VARS = 2048;
const command = /^([a-z]\w*)\b\s*(.*)$/i;
const label = /^\*([\w.-]+)$/;
const variable = /^[$%]\w+$/;
const dialogue = /^[^\x00-\x7f]|^[\x60\[\^]/;
const media = /^(?:bg|ld|lsph?2?|vsp2?|csp2?|amsp|mp3(?:loop|save)?|bgm(?:once)?|play(?:once)?|loopbgm|wave(?:loop)?|se|voice|dwave(?:load|loop|play|playloop)?|avi|movie|mpegplay|wait|delay|select|selnum|caption|setwindow[23]?|setcursor|btndef|print)$/;
const boundary = /^(?:game|end|goto\s+\*\S+|return)$/i;

function split(s, delimiter) {
  const result = [];
  let quoted = false, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') quoted = !quoted;
    if (!quoted && s[i] === delimiter) {
      result.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(s.slice(start).trim());
  return result;
}

function statements(lines) {
  const rows = [];
  for (const [index, raw] of lines.entries()) {
    const s = raw.trim();
    if (!s) continue;
    if (s.startsWith(';')) { rows.push({s,line:index+1}); continue; }
    const plain = dialogue.test(s) || s.length > MAX_LINE;
    const code = plain ? s : split(s, ';')[0];
    // In ONS the conditional controls the entire remainder of the line.
    const parts = plain || /^(?:if|notif)\b/i.test(s) ? [code] : split(code, ':');
    for (const part of parts) if (part) {
      if (rows.length >= 300000) return null;
      rows.push({ s: part, line: index + 1 });
    }
  }
  return rows;
}

function subroutines(rows, stats) {
  const names = new Set(), calls = new Set(), shared = new Set(['define', 'start']);
  const labels = new Map(), bodies = new Map(), ranges = new Map();
  for (const [i, { s }] of rows.entries()) {
    if (s.startsWith(';')) continue;
    const decl = /^defsub\s+\*?([a-z]\w*)$/i.exec(s);
    const go = /^gosub\s+\*([\w.-]+)(?:\s*,|$)/i.exec(s);
    const id = label.exec(s)?.[1].toLowerCase();
    if (decl) names.add(decl[1].toLowerCase());
    else if (go) calls.add(go[1].toLowerCase());
    else if (id) {
      if (labels.has(id)) shared.add(id);
      labels.set(id, i);
    } else if (s.includes('*')) {
      for (const m of s.matchAll(/\*([\w.-]+)/g)) shared.add(m[1].toLowerCase());
    }
  }
  for (const [name, start] of labels) {
    if (shared.has(name) || (!names.has(name) && !calls.has(name))) continue;
    let prev = start - 1;
    while (prev >= 0 && rows[prev].s.startsWith(';')) prev--;
    if (prev < 0 || !boundary.test(rows[prev].s)) continue;
    let end = start + 1;
    while (end < rows.length && end - start <= 256 && !/^(?:\*|return\b)/i.test(rows[end].s)) end++;
    if (rows[end]?.s.toLowerCase() !== 'return') continue;
    const body = rows.slice(start + 1, end);
    if (body.some(({ s }) => /^(?:(?:if|notif)\b.*\b)?(?:return|goto|game|end|reset|for|next|break|skip|select|selgosub|tablegoto1?|defsub)\b/i.test(s))) continue;
    bodies.set(name, body);
    ranges.set(start, end);
  }
  const used = new Set(), failed = new Set();
  let budget = 100000, bytes = 8 * 1024 * 1024;
  function call(s) {
    const go = /^gosub\s+\*([\w.-]+)(?:\s*,\s*(.*))?$/i.exec(s);
    const m = go || command.exec(s);
    const key = m?.[1].toLowerCase();
    return m && (go || names.has(key)) ? { key, args: m[2] ? split(m[2], ',') : [] } : null;
  }
  function inline({ key, args }, stack, output, invoked) {
    const body = bodies.get(key);
    if (!body || stack.length >= 8 || stack.includes(key) || --budget < 0) return false;
    let bound = false;
    invoked.push(key);
    for (const row of body) {
      if (--budget < 0 || (bytes -= row.s.length) < 0 || output.length > 2048) return false;
      const bind = /^getparam(2?)\s+(.+)$/i.exec(row.s);
      if (bind) {
        const params = split(bind[2], ',');
        if (bound || args.length > params.length || params.length > 64 || !params.every(v => variable.test(v))) return false;
        bound = true;
        // getparam consumes arguments in order; destinations are global ONS
        // variables, so a preceding write may affect the next argument.
        for (const [i, target] of params.entries()) {
          if (args[i] == null && !bind[1]) break;
          const value = args[i] ?? (target.startsWith('$') ? '""' : '0');
          if (!value || (bytes -= value.length + target.length + 5) < 0 || --budget < 0) return false;
          output.push({ s: 'mov ' + target + ',' + value, line: row.line });
        }
      } else {
        const nested = call(row.s);
        if (nested) {
          if (!inline(nested, [...stack, key], output, invoked)) return false;
        } else output.push(row);
      }
    }
    return bound || !args.length;
  }
  const replacements = new Map();
  for (let i = 0; i < rows.length; i++) {
    if (ranges.has(i)) { i = ranges.get(i); continue; }
    const info = call(rows[i].s);
    if (!info) continue;
    const output = [], invoked = [];
    if (inline(info, [], output, invoked)) {
      replacements.set(i, output);
      for (const name of invoked) used.add(name);
      stats.expanded += invoked.length;
    } else { failed.add(info.key); stats.skipped++; }
  }
  const result = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const decl = /^defsub\s+\*?([a-z]\w*)$/i.exec(row.s)?.[1].toLowerCase();
    if (decl && used.has(decl) && !failed.has(decl)) continue;
    if (ranges.has(i) && used.has(row.s.slice(1).toLowerCase())) { i = ranges.get(i); continue; }
    if (replacements.has(i)) result.push(...replacements.get(i));
    else result.push(row);
  }
  return result;
}

function expand(text, options = {}) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const stats = { resolved: 0, expanded: 0, skipped: 0 };
  const unchanged = () => ({text, lineMap: lines.map((_, i) => i + 1), stats: {resolved:0,expanded:0,skipped:1}});
  if (lines.length > 250000 || text.length > 16 * 1024 * 1024 || lines.some(s => s.length > MAX_LINE)) return unchanged();
  const rows = statements(lines);
  if (!rows) return unchanged();
  const aliases = new Map(), literals = new Map(), values = new Map();
  const out = [], lineMap = [];
  let budget = text.length + 16 * 1024 * 1024;
  function key(v) {
    const name = v.slice(1).toLowerCase();
    return v[0] + (aliases.get(name) ?? (/^\d+$/.test(name) ? name.replace(/^0+(?=\d)/,'') : name));
  }
  function put(map, k, v) {
    if (v == null || (typeof v === 'string' && v.length > MAX_STRING)) map.delete(k);
    else if (map.has(k) || map.size < MAX_VARS) map.set(k, v);
  }
  function number(raw) {
    if (!raw) return;
    const term = /^([+-]?)\s*(%?\w+)$/.exec(raw.trim());
    if (!term) return;
    const v = term[2];
    const n = /^\d+$/.test(v) ? Number(v) : v[0] === '%' ? values.get(key(v)) : aliases.get(v.toLowerCase());
    if (Number.isInteger(n) && Math.abs(n) <= 2147483647) return term[1] === '-' ? -n : n;
  }
  function string(raw, binding, candidate) {
    if (!raw) return;
    let result = '';
    for (const token of split(raw, '+')) {
      const value = /^"[^"]*"$/.test(token) ? token.slice(1,-1) : /^\$\w+$/.test(token) ? (key(token) === binding ? candidate : values.get(key(token))) : literals.get(token.toLowerCase());
      if (value == null || result.length + value.length > MAX_STRING) return;
      result += value;
    }
    return result;
  }
  function rewrite(s) {
    if (s.startsWith(';')) return s;
    if (dialogue.test(s)) {
      // Inserting control characters would create new dialogue or commands.
      return s.replace(/[$%]\w+/g, token => {
        const value = values.get(key(token));
        if (value == null || /[@\\\r\n!$%]/.test(value) || (budget -= String(value).length) < 0) { stats.skipped++; return token; }
        stats.resolved++;
        return String(value);
      });
    }
    const m = command.exec(s);
    if (!m) { values.clear(); return s; }
    const cmd = m[1].toLowerCase(), args = split(m[2], ',');
    const [a, b] = args;
    if (cmd === 'numalias' && /^\w+$/.test(a) && /^\d+$/.test(b)) put(aliases, a.toLowerCase(), number(b));
    else if (cmd === 'stralias') put(literals, a.toLowerCase(), string(b));
    else if (/^(?:mov|add|sub|inc|dec|itoa)$/.test(cmd) && variable.test(a)) {
      const dest = key(a), old = values.get(dest);
      let result;
      if (a[0] === '$') {
        if (cmd === 'itoa' && number(b) != null) result = String(number(b));
        if (cmd === 'mov') result = string(b);
        if (cmd === 'add' && old != null && string(b) != null) result = old + string(b);
        put(values, dest, result);
        if (result == null || result.length > MAX_STRING) { stats.skipped++; return s; }
        if (cmd !== 'mov' || !/^"[^"]*"$/.test(b)) stats.resolved++;
        return 'mov ' + a + ',"' + result + '"';
      }
      const rhs = cmd === 'inc' || cmd === 'dec' ? 1 : number(b);
      if (cmd === 'mov') result = rhs;
      else if (old != null && rhs != null) result = old + (cmd === 'sub' || cmd === 'dec' ? -rhs : rhs);
      put(values, dest, Number.isInteger(result) && Math.abs(result) <= 2147483647 ? result : undefined);
    } else if (cmd === 'if' || cmd === 'notif') {
      // Numeric branches stay in the output for the PyMO runtime. Only
      // collapse string tests when both operands have a proven value.
      const cond = /^(\$\w+)\s*(==|=|!=|<>)\s*("[^"]*"|\$\w+)\s+(?:then\s+)?(.+)$/i.exec(m[2]);
      if (cond && !/[&|]/.test(cond[4][0]) && string(cond[1]) != null && string(cond[3]) != null) {
        const equal = string(cond[1]) === string(cond[3]);
        stats.resolved++;
        const take = (equal !== /^(?:!=|<>)$/.test(cond[2])) !== (cmd === 'notif');
        if (!take) return '';
        if (!/^(?:if|notif)\b/i.test(cond[4])) return split(cond[4], ':').map(part => rewrite(part)).join(':');
      }
      if (/\$/.test(s)) stats.skipped++;
      values.clear();
    } else if (media.test(cmd)) {
      if (cmd === 'selnum' && /^%\w+$/.test(a)) values.delete(key(a));
      let changed = false;
      const cooked = args.map((arg, i) => {
        if (!/[$%]/.test(arg) || (cmd === 'selnum' && !i)) return arg;
        const n = number(arg), v = n == null ? string(arg) : n;
        if (v == null) { stats.skipped++; return arg; }
        if ((budget -= String(v).length) < 0) return arg;
        changed = true;
        stats.resolved++;
        return n == null ? '"' + v + '"' : String(n);
      });
      if (cmd === 'select') values.clear();
      if (changed) return m[1] + ' ' + cooked.join(',');
    } else if (/^rnd2?$/.test(cmd) && /^%\w+$/.test(a)) values.delete(key(a));
    else if (!/^(?:effect|wait|click|lrclick|textoff|bgmstop|mp3stop|wavestop|dwavestop|stop|cl|quake[xy]?)$/.test(cmd)) values.clear();
    return s;
  }
  for (const row of subroutines(rows, stats)) {
    const s = rewrite(row.s);
    if ((budget -= s.length) < 0 || out.length >= 400000) return unchanged();
    if (s) { out.push(s); lineMap.push(row.line); }
  }
  values.clear();
  return dispatch(out, lineMap, stats, aliases, key, string);
}

// PyMO has numeric variables only. For a finite set of possible paths, write
// an integer discriminator at each original assignment site. This survives
// jumps, joins and intervening changes to the variable used in the test.
function dispatch(out, lineMap, stats, aliases, key, string) {
  const domains = new Map(), writes = new Map(), reads = new Map();
  const blocked = new Set(), taken = new Set(aliases.values());
  const original = () => ({text: out.join('\n'), lineMap, stats});
  const pathCommand = /^(bg|ld|lsp|bgm|bgmonce|mp3|mp3loop|wave|se|voice|dwave|dwaveloop)\s+(.+)$/i;
  const guarded = /^((?:if|notif)\s+%\w+\s*(?:==|!=|<>|<=|>=|<|>|=)\s*(?:%?\w+|-\d+)\s+(?:then\s+)?)(.+)$/i;
  for (const [i, s] of out.entries()) {
    if (s.startsWith(';')) continue;
    for (const m of s.matchAll(/%(\d+)/g)) taken.add(Number(m[1]));
    if (dialogue.test(s) || !s.includes('$')) continue;
    const cond = guarded.exec(s);
    const body = cond?.[2] ?? s;
    const assign = /^mov\s+(\$\w+)\s*,\s*(.+)$/i.exec(body);
    const action = pathCommand.exec(body);
    if (split(body, ':').length > 1) {
      for (const m of body.matchAll(/\$\w+/g)) blocked.add(key(m[0]));
    } else if (assign) {
      const k = key(assign[1]), value = string(assign[2]);
      if (!domains.has(k)) domains.set(k, new Map());
      const paths = domains.get(k);
      if (!value || (!paths.has(value) && paths.size >= 32)) { blocked.add(k); continue; }
      if (!paths.has(value)) paths.set(value, paths.size + 1);
      writes.set(i, {k, prefix:cond?.[1] || '', id: paths.get(value)});
    } else if (action && !cond) {
      const index = /^(?:ld|lsp|dwave|dwaveloop)$/i.test(action[1]) ? 1 : 0;
      const args = split(action[2], ',');
      const names = split(args[index] || '', '+').filter(a => /^\$\w+$/.test(a));
      if (names.length === 1) reads.set(i, {k:key(names[0]), cmd:action[1], args, index});
    } else if (!action && !media.test(command.exec(body)?.[1].toLowerCase())) {
      // Unknown writes, reference parameters and compound conditions may
      // escape the finite domain. Leave these variables to diagnostics.
      for (const m of s.matchAll(/\$\w+/g)) blocked.add(key(m[0]));
    }
  }
  if (!reads.size) return original();
  const temps = new Map(), uses = new Map();
  let next = 900000, count = 0, bytes = 0;
  for (const [i, {k,cmd,args,index}] of reads) {
    const paths = domains.get(k);
    if (!paths || blocked.has(k) || !paths.size) continue;
    if (!temps.has(k)) {
      while (taken.has(next)) next++;
      temps.set(k, '%' + next++);
    }
    const clauses = [];
    for (const [path, id] of paths) {
      const resolved = string(args[index], k, path);
      if (!resolved) { blocked.add(k); break; }
      const values = args.slice();
      values[index] = '"' + resolved + '"';
      const clause = 'if ' + temps.get(k) + '=' + id + ' ' + cmd + ' ' + values.join(',');
      if (++count > 50000 || (bytes += clause.length) > 8388608) return original();
      clauses.push(clause);
    }
    uses.set(i, {k,clauses});
  }
  const output = [], mapped = [];
  for (const [i,s] of out.entries()) {
    const write = writes.get(i), use = uses.get(i);
    if (write && temps.has(write.k) && !blocked.has(write.k)) {
      output.push(write.prefix + 'mov ' + temps.get(write.k) + ',' + write.id);
      if (write.prefix) stats.skipped = Math.max(0,stats.skipped-1);
    } else if (use && !blocked.has(use.k)) {
      output.push(...use.clauses);
      mapped.push(...use.clauses.slice(1).map(() => lineMap[i]));
      stats.resolved++;
      stats.skipped = Math.max(0,stats.skipped-1);
    } else output.push(s);
    mapped.push(lineMap[i]);
  }
  return {text: output.join('\n'), lineMap:mapped, stats};
}

module.exports = { expand };
