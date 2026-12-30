'use strict';
// A small integer/boolean grammar, intentionally without Python calls, attributes or indexing.
const variable = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const inverse = { '=': '!=', '!=': '=', '>': '<=', '<': '>=', '<=': '>', '>=': '<' };
function atom(raw) {
  if (raw === 'True' || raw === 'False') return raw === 'True' ? '1' : '0';
  if (/^-?\d{1,10}$/.test(raw) && Math.abs(+raw) <= 2147483647) return String(+raw);
  if (variable.test(raw) && !['None', 'and', 'or', 'not', 'in', 'is'].includes(raw))
    return 'F_RP_' + raw;
  return '';
}
function parseCondition(raw) {
  const tokens = raw.match(/[\p{L}_][\p{L}\p{N}_]*|-?\d+|[<>!=]=|[^\s]/gu) || [];
  if (tokens.length > 256) return null;
  let i = 0;
  function parse(level) {
    if (level < 2) {
      let left = parse(level + 1);
      const op = level ? 'and' : 'or';
      while (tokens[i] === op) {
        i++;
        left = { op, left, right: parse(level + 1) };
      }
      return left;
    }
    if (tokens[i] === 'not') {
      i++;
      return { op: 'not', left: parse(2) };
    }
    if (tokens[i] === '(') {
      i++;
      const sub = parse(0);
      if (tokens[i++] !== ')') throw Error();
      return sub;
    }
    const left = atom(tokens[i++] || '');
    if (!left) throw Error();
    let op = tokens[i];
    if (!['==', '!=', '>=', '<=', '>', '<'].includes(op)) return { op: '!=', left, right: '0' };
    i++;
    const right = atom(tokens[i++] || '');
    if (!right) throw Error();
    return { op: op === '==' ? '=' : op, left, right };
  }
  try {
    const result = parse(0);
    return i === tokens.length ? result : null;
  } catch {
    return null;
  }
}
function expressions({ emit, fresh, report }) {
  function assign(raw) {
    const m = /^([\p{L}_][\p{L}\p{N}_]*)\s*([+-]?=)\s*(.+)$/u.exec(raw);
    if (!m) return false;
    const dest = atom(m[1]);
    if (!dest.startsWith('F_')) return false;
    const update = (cmd, value) => {
      if (value.startsWith('-')) {
        if (cmd === 'set') emit('#set ' + dest + ',0');
        cmd = cmd === 'sub' ? 'add' : 'sub';
        value = value.slice(1);
      }
      emit('#' + cmd + ' ' + dest + ',' + value);
    };
    const rhs = atom(m[3]);
    if (rhs) {
      update({ '=': 'set', '+=': 'add', '-=': 'sub' }[m[2]], rhs);
      return true;
    }
    const calc = /^(\S+?)\s*([+-])\s*(\S+)$/.exec(m[3]);
    if (m[2] !== '=' || !calc || !atom(calc[1]) || !atom(calc[3])) return false;
    let right = atom(calc[3]);
    if (right === dest) {
      emit('#set F_RTMP,' + dest);
      right = 'F_RTMP';
    }
    update('set', atom(calc[1]));
    update(calc[2] === '+' ? 'add' : 'sub', right);
    return true;
  }
  function branch(node, target, truth) {
    const { op, left, right } = node;
    if (op === 'not') return branch(left, target, !truth);
    if (op === 'and' || op === 'or') {
      if ((op === 'or') === truth) {
        branch(left, target, truth);
        branch(right, target, truth);
      } else {
        const skip = fresh();
        branch(left, skip, !truth);
        branch(right, target, truth);
        emit('#label ' + skip);
      }
      return;
    }
    function asVar(value, tmp) {
      if (value.startsWith('F_')) return value;
      emit('#set ' + tmp + ',' + (value.startsWith('-') ? '0' : value));
      if (value.startsWith('-')) emit('#sub ' + tmp + ',' + value.slice(1));
      return tmp;
    }
    const lhs = asVar(left, 'F_RLEFT'),
      rhs = right.startsWith('-') ? asVar(right, 'F_RRIGHT') : right;
    emit('#if ' + lhs + (truth ? op : inverse[op]) + rhs + ',goto ' + target);
  }
  function guard(raw, skip) {
    const tree = parseCondition(raw);
    if (!tree) {
      report('无法静态判断条件，已跳过此分支：' + raw);
      emit('#goto ' + skip);
      return;
    }
    branch(tree, skip, false);
  }
  return { assign, guard };
}
module.exports = { expressions };
