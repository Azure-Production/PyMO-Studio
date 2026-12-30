'use strict';
const fs = require('node:fs');
const p = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stageName = /^\.pymo-[a-z0-9]{6}$/i;
const manifestName = /^\.pymo-([a-f0-9]{64})\.json$/;
const manifest = (dir, id) => p.join(dir, '.pymo-' + id + '.json');

// Keep only picker settings. An IPC caller can select an existing job by ID,
// never supply an arbitrary path to resume, clean up or publish.
function settings(o) {
  return {
    parent: o.parent,
    paths: o.paths,
    directory: !!o.directory,
    format: o.format,
    mode: o.mode,
    language: o.language,
    encoding: o.encoding,
    extras: o.extras,
    size: o.size,
    voiceChannel: o.voiceChannel,
  };
}
function ordinary(file) {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.nlink !== 1) throw Error('断点文件不是独立的普通文件。');
  return st;
}
function verifyStage(job) {
  const { parent, stage, token } = job;
  if (
    !stageName.test(p.basename(stage)) ||
    p.dirname(stage) !== parent ||
    !fs.lstatSync(stage).isDirectory() ||
    fs.realpathSync(stage) !== stage
  )
    throw Error('暂存目录无效。');
  const marker = p.join(stage, '.owner');
  if (!token || ordinary(marker).size > 128 || fs.readFileSync(marker, 'utf8') !== token)
    throw Error('暂存目录校验失败。');
}
function read(dir, id) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error('无效的断点编号。');
  const file = manifest(dir, id);
  if (ordinary(file).size > 4 * 1024 * 1024) throw Error('断点文件异常。');
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    hash(settings(job)) !== id ||
    !p.isAbsolute(job.parent) ||
    !Array.isArray(job.paths) ||
    !job.paths.length ||
    !job.paths.every((x) => typeof x === 'string' && p.isAbsolute(x))
  )
    throw Error('导入断点不完整。');
  verifyStage(job);
  return job;
}
function load(dir, id) {
  return settings(read(dir, id));
}
function pending(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = [];
  for (const name of fs.readdirSync(dir)) {
    const id = name.match(manifestName)?.[1];
    if (!id) continue;
    try {
      const job = read(dir, id);
      entries.push({ id, source: job.paths[0], parent: job.parent, started: job.started });
    } catch {
      /* Offline drives or invalid state must not block startup. */
    }
  }
  return entries.sort((a, b) => b.started - a.started);
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
}
function begin(options) {
  const opts = settings(options),
    dir = options.resumeDir || opts.parent,
    id = hash(opts);
  fs.mkdirSync(dir, { recursive: true });
  const file = manifest(dir, id);
  let job;
  if (fs.existsSync(file)) {
    job = read(dir, id);
    if (alive(job.worker)) throw Error('上次的导入进程尚未退出，请稍后重试。');
  } else {
    const stage = fs.mkdtempSync(p.join(opts.parent, '.pymo-'));
    job = { ...opts, stage, token: randomUUID(), started: Date.now() };
    fs.writeFileSync(p.join(stage, '.owner'), job.token, { flag: 'wx' });
  }
  const persist = () => {
    const temp = file + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(job), { flag: 'wx' });
    fs.renameSync(temp, file);
  };
  job.worker = process.pid;
  persist();
  return {
    stage: job.stage,
    async finish(retain) {
      verifyStage(job);
      if (retain) {
        job.worker = null;
        persist();
        return;
      }
      fs.unlinkSync(file);
      await fs.promises.rm(job.stage, {
        recursive: true,
        force: true,
        maxRetries: 4,
        retryDelay: 200,
      });
    },
  };
}

// One append-only ledger per immutable pack revision. Ignore a torn last
// record. A row is written only after all file bytes and checksums are final.
function archive(stage, file, encoding) {
  const source = fs.lstatSync(file, { bigint: true });
  if (!source.isFile()) throw Error('需要普通资源包文件。');
  const revision = hash([
    file,
    encoding,
    String(source.size),
    String(source.mtimeNs),
    String(source.ctimeNs),
  ]);
  const dest = p.join(stage, 'pack-' + revision.slice(0, 20));
  fs.mkdirSync(dest, { recursive: true });
  if (!fs.lstatSync(dest).isDirectory()) throw Error('解包目录无效。');
  const log = dest + '.jsonl',
    rows = new Map();
  if (fs.existsSync(log)) {
    if (ordinary(log).size > 256 * 1024 * 1024) throw Error('断点日志异常。');
    const bytes = fs.readFileSync(log),
      end = bytes.lastIndexOf(10) + 1;
    if (bytes.length !== end) fs.truncateSync(log, end);
    for (const line of bytes.toString('utf8', 0, end).split('\n')) {
      if (!line) continue;
      try {
        const [n, name, size, mtime] = JSON.parse(line);
        if (Number.isInteger(n) && n >= 0 && n < 100000) rows.set(n, { name, size, mtime });
      } catch {
        /* A damaged row is treated as unfinished. */
      }
    }
  }
  const fd = fs.openSync(log, 'a');
  let cursor = 0;
  while (rows.has(cursor)) cursor++;
  return {
    dest,
    cursor,
    reusable(index, item, stat) {
      const row = rows.get(index);
      return (
        row?.name === item.name &&
        row.size === item.size &&
        stat.size === item.size &&
        stat.mtimeMs === row.mtime &&
        stat.isFile() &&
        stat.nlink === 1
      );
    },
    record(index, item, stat) {
      if (!stat && rows.has(index)) return;
      const row = stat ? [index, item.name, stat.size, stat.mtimeMs] : [index];
      try {
        fs.writeFileSync(fd, JSON.stringify(row) + '\n');
      } catch (e) {
        e.checkpoint = true;
        throw e;
      }
    },
    close() {
      fs.closeSync(fd);
    },
  };
}
module.exports = { begin, load, pending, archive, alive };
