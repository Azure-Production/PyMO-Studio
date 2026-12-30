'use strict';
// Form logical lines before looking at indentation. In particular, # in a
// quoted color or dialogue is not a comment, and an opaque block stays opaque.
function parse(text, sources) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const docs = [];
  for (const [index, src] of sources.entries()) {
    const top = { ...src, children: [], indent: -1 };
    docs.push(top);
    const stack = [top];
    const end = (sources[index + 1]?.line || lines.length + 1) - 1;
    for (let n = src.line - 1; n < end; n++) {
      const line = n + 1,
        raw = lines[n];
      const indent = raw.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
      let s = '',
        q = '',
        depth = 0,
        error = '';
      for (;;) {
        const part = lines[n].trim();
        let slash = false;
        for (let i = 0; i < part.length; i++) {
          const c = part[i];
          if (c === '\\') {
            if (i + 1 === part.length) {
              slash = true;
              break;
            }
            s += c + part[++i];
            continue;
          }
          if (q) {
            if (part.startsWith(q, i)) {
              s += q;
              i += q.length - 1;
              q = '';
            } else s += c;
          } else if (c === '#') break;
          else if (c === '"' || c === "'") {
            q = part.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
            s += q;
            i += q.length - 1;
          } else {
            if ('([{'.includes(c)) depth++;
            if (')]}'.includes(c)) depth--;
            s += c;
          }
        }
        if (!q && depth <= 0 && !slash) break;
        if (n + 1 >= end || s.length > 262144) {
          error = '字符串、括号或续行没有结束';
          break;
        }
        n++;
        if (!slash) s += q.length === 3 ? '\n' : ' ';
      }
      s = s.trim();
      if (!s) continue;
      while (stack.at(-1).indent >= indent) stack.pop();
      if (stack.length > 100)
        throw Error(
          'Ren’Py 脚本嵌套层数超过 100：' +
            (src.file || '') +
            ' 第 ' +
            (line - src.line + 1) +
            ' 行',
        );
      const parent = stack.at(-1);
      const node = { s, line, source: raw, indent, children: [], error, doc: top };
      if (parent.children.length && parent.children[0].indent !== indent)
        node.error = '缩进不一致，请检查分支';
      parent.children.push(node);
      stack.push(node);
    }
  }
  return docs;
}
function quoted(input) {
  let s = input.trim();
  const translated = /^(?:_|__|_p)\(\s*/.exec(s);
  if (translated) s = s.slice(translated[0].length);
  const q = /^(?:"""|'''|"|')/.exec(s)?.[0];
  if (!q) return;
  let value = '';
  for (let i = q.length; i < s.length; i++) {
    if (s.startsWith(q, i)) {
      let tail = s.slice(i + q.length).trim();
      if (translated) {
        if (!tail.startsWith(')')) return;
        tail = tail.slice(1).trim();
      }
      return { value, tail, triple: q.length === 3 };
    }
    const c = s[i];
    if (c !== '\\') {
      value += c;
      continue;
    }
    const next = s[++i];
    if (next === 'n') value += '\\r';
    else if (next === 't') value += ' ';
    else if (next === '[' || next === '{') value += next + next;
    else value += next;
  }
}
module.exports = { parse, quoted };
