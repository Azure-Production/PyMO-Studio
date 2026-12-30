'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { randomUUID } = require('node:crypto');
const host = os.hostname().toLowerCase();
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
}
function read(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2048) throw Error('工程锁无效');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function acquire(root) {
  root = fs.realpathSync(root);
  const file = path.join(root, '.pymo-studio.lock'),
    token = randomUUID();
  const owner = { host, pid: process.pid, token };
  const denied = (reason) => ({
    root,
    readOnly: true,
    reason,
    release() {},
    assert() {
      throw Error(reason);
    },
  });
  const ours = () => {
    try {
      return read(file).token === token;
    } catch {
      return false;
    }
  };
  const occupied = '其他进程正在编辑此工程。当前为只读模式，可另存副本或待对方关闭后重新加载。';
  try {
    if (fs.existsSync(file)) {
      const old = read(file);
      if (
        old.host !== host ||
        !Number.isSafeInteger(old.pid) ||
        old.pid <= 0 ||
        alive(old.pid) ||
        !/^[a-f0-9-]{36}$/.test(old.token)
      )
        return denied(occupied);
      // A stale token has exactly one reaper. A late contender must recheck ownership.
      const claim = file + '.' + old.token;
      fs.writeFileSync(claim, token, { flag: 'wx' });
      try {
        if (read(file).token === old.token) fs.unlinkSync(file);
      } finally {
        fs.unlinkSync(claim);
      }
    }
    fs.writeFileSync(file, JSON.stringify(owner), { flag: 'wx' });
    return {
      root,
      readOnly: false,
      assert() {
        if (!ours()) throw Error('工程锁已失效，请另存副本，避免覆盖。');
      },
      release() {
        try {
          if (ours()) fs.unlinkSync(file);
        } catch {}
      },
    };
  } catch (e) {
    return denied(
      e.code === 'EEXIST'
        ? occupied
        : '无法获取工程写入锁，当前为只读模式。请检查文件夹权限或另存副本。',
    );
  }
}
module.exports = { acquire };
