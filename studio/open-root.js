'use strict';

const fs = require('node:fs');
const path = require('node:path');

function isType(file, method) {
  const details = fs.lstatSync(file, { throwIfNoEntry: false });
  return !!details?.[method]() && !details.isSymbolicLink();
}

function resolveGameRoot(selected) {
  if (isType(path.join(selected, 'gameconfig.txt'), 'isFile')) return selected;

  // Downloaded games often come inside a wrapper folder with a readme.
  // Search only its direct children and don't follow directory junctions.
  const candidates = fs
    .readdirSync(selected, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => path.join(selected, entry.name))
    .filter(
      (folder) =>
        isType(path.join(folder, 'gameconfig.txt'), 'isFile') &&
        ['script', 'src', 'build'].some((name) => isType(path.join(folder, name), 'isDirectory')),
    );
  if (candidates.length > 1)
    throw new Error(
      '这个文件夹包含多个游戏工程。请打开其中一个含有 gameconfig.txt 的子文件夹：' +
        candidates
          .slice(0, 6)
          .map((folder) => path.basename(folder))
          .join('、'),
    );
  return candidates[0] ?? selected;
}

module.exports = { resolveGameRoot };
