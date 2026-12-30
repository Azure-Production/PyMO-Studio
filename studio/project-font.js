'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const filename = 'default.ttf';
const maxBytes = 32 * 1024 * 1024;
const message = '请选择可读取的 TTF 字体（不超过 32 MB）。';
const hash = (data) => createHash('sha256').update(data).digest('hex');
function bytes(base64) {
  if (
    typeof base64 !== 'string' ||
    base64.length < 16 ||
    base64.length > 4 * Math.ceil(maxBytes / 3)
  )
    throw Error(message);
  const data = Buffer.from(base64, 'base64');
  if (
    data.toString('base64') !== base64 ||
    data.length > maxBytes ||
    data.readUInt32BE(0) !== 0x00010000
  )
    throw Error(message);
  const count = data.readUInt16BE(4);
  if (!count || 12 + 16 * count > data.length) throw Error(message);
  for (let i = 0; i < count; i++) {
    const row = 12 + i * 16;
    if (data.readUInt32BE(row + 8) + data.readUInt32BE(row + 12) > data.length)
      throw Error(message);
  }
  return data;
}
function filePath(root) {
  const system = path.join(root, 'system');
  const stat = fs.lstatSync(system, { throwIfNoEntry: false });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink()))
    throw Error('system 必须是普通目录。');
  const name = stat && fs.readdirSync(system).filter((n) => n.toLowerCase() === filename);
  if (name?.length > 1) throw Error('system 中存在重名的 default.ttf。');
  return path.join(system, name?.[0] || filename);
}
function read(root) {
  const file = filePath(root);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { file, font: null, fontHash: null };
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > maxBytes)
    throw Error('system/default.ttf 无法读取：请使用不超过 32 MB 的普通 TTF 文件。');
  const data = fs.readFileSync(file);
  return { file, font: data.toString('base64'), fontHash: hash(data) };
}
module.exports = { filename, bytes, hash, read };
