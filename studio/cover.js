'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const prefix = 'data:image/png;base64,';
const limit = 12 * 1024 * 1024;
const hash = (b) => createHash('sha256').update(b).digest('hex');

function png(b) {
  if (
    b.length < 45 ||
    b.length > limit ||
    b.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452'
  )
    return false;
  const w = b.readUInt32BE(16),
    h = b.readUInt32BE(20);
  return w > 0 && h > 0 && w * h <= 24000000 && b.includes(Buffer.from('IEND'));
}
function bytes(url) {
  if (
    typeof url !== 'string' ||
    !url.startsWith(prefix) ||
    url.length > prefix.length + (limit * 4) / 3
  )
    throw Error('封面无效，请重新选择图片。');
  const b = Buffer.from(url.slice(prefix.length), 'base64');
  if (
    !png(b) ||
    (process.versions.electron &&
      process.type === 'browser' &&
      require('electron').nativeImage.createFromBuffer(b).isEmpty())
  )
    throw Error('无法读取封面，请重新选择图片。');
  return b;
}
function read(root) {
  const file = path.join(root, 'icon.png');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { cover: null, coverHash: null };
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > limit)
    throw Error('icon.png 不是普通图片或超过 12 MB，请先检查工程封面。');
  const b = fs.readFileSync(file);
  return { cover: png(b) ? prefix + b.toString('base64') : null, coverHash: hash(b) };
}
module.exports = { bytes, read, hash };
