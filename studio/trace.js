'use strict';
const fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto');
const { plain } = require('./project');
const normalize = s => s.replace(/\\/g, '/').normalize('NFC').toLowerCase();
const media = /^(\s*)((?:scene|show)\s+expression|play\s+(?:music|sound)|voice)\s+[A-Za-z_]\w*\s*(?:#.*)?$/;

// A trace is data only. No paths from it are opened; use the scanned game catalog.
function read(root, issues) {
  const file = path.join(root, 'pymo-trace.jsonl');
  if (!fs.existsSync(file)) {
    issues.push('没有找到 game/pymo-trace.jsonl，本次使用混合转译。');
    return;
  }
  if (plain(file).size > 8 * 1024 * 1024) {
    issues.push('实机记录超过 8 MiB，已忽略。');
    return;
  }
  const entries = new Map();
  let invalid = 0;
  for (const row of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!row.trim()) continue;
    let data;
    try { data = JSON.parse(row); } catch { invalid++; continue; }
    if (!Array.isArray(data) || data.length !== 4) { invalid++; continue; }
    const [name, hash, line, value] = data;
    if (typeof name !== 'string' || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) ||
        !Number.isSafeInteger(line) || line < 1 || typeof value !== 'string' || value.length > 500 ||
        /[\x00-\x1f\x7f"<>:|?*\u2028\u2029]/.test(value) || normalize(value).split('/').some(x=>!x || x==='.' || x==='..')) {
      invalid++; continue;
    }
    const k = JSON.stringify([normalize(name),hash,line]);
    const v = normalize(value);
    if (entries.has(k) && entries.get(k) !== v) entries.set(k,null);
    else entries.set(k,v);
  }
  if (invalid) issues.push('忽略了 ' + invalid + ' 条无效实机记录。');
  return entries;
}

function apply(stage, original, opts) {
  const { trace, sources } = opts;
  const files = new Set(opts.files.map(x=>x.rel));
  const out = stage.text.split(/\r\n?|\n/);
  let pos = 0, hits = 0, matched = 0;
  for (const [i,doc] of sources.entries()) {
    const end = sources[i+1]?.line ?? original.length+1;
    const body = original.slice(doc.line-1,end-1).join('\n').replace(/^\uFEFF/,'');
    const digest = createHash('sha256').update(body).digest('hex');
    while (pos < out.length && stage.lineMap[pos] < end) {
      const n = pos++, line = stage.lineMap[n];
      const m = media.exec(original[line-1]);
      if (!m || !doc.file) continue;
      const local = line-doc.line+1;
      const k = JSON.stringify([normalize(doc.file),digest,local]);
      if (!trace.has(k)) continue;
      matched++;
      // Never overwrite a resolved expression or a generated runtime dispatch.
      if (out[n] !== original[line-1] || stage.lineMap[n-1]===line || stage.lineMap[n+1]===line) continue;
      const value = trace.get(k), where = doc.file + ':' + local;
      if (!value) { opts.traceIssues.push(where + ' 实机记录有多个值，未选择单一路线。'); continue; }
      const valid = /^(?:scene|show)/.test(m[2]) ? /\.(png|jpg|jpeg|webp|bmp)$/ : /\.(ogg|mp3|wav|flac|opus|m4a)$/;
      if (!valid.test(value) || !files.has(value)) { opts.traceIssues.push(where + ' 记录的素材未匹配：' + value); continue; }
      out[n] = m[1] + m[2] + ' ' + JSON.stringify(value);
      opts.traceIssues.push(where + ' 已按实机记录补入 ' + value + '，请核对未试玩的路线。');
      hits++;
    }
  }
  if (trace.size > matched) opts.traceIssues.push('有 ' + (trace.size-matched) + ' 处记录与当前源码或行号不符，已忽略。');
  stage.stats.observed = hits;
  stage.text = out.join('\n');
}
module.exports = {read, apply};
