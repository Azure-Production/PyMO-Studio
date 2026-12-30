'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const { randomUUID } = require('node:crypto');
const name = '.pymo-studio.json',
  CURRENT = 2;
const types = {
  pymo: { projectType: 'pymo', scriptFolder: 'script', scriptExtension: '.txt' },
  cpymo: { projectType: 'cpymo', scriptFolder: 'src', scriptExtension: '.ykm' },
};
function sourceType(value) {
  if (['cpymo', 'yukimi', 'yukimiscript', 'ykm'].includes(value)) return 'cpymo';
  if (['pymo', 'classic', 'txt'].includes(value)) return 'pymo';
  throw Error('请选择 PyMO 或 CPyMO 源工程格式。');
}
function detect(root, expected) {
  const { projectType } = read(root);
  const hasYukimi = (() => {
    const dir = path.join(root, 'src');
    const info = fs.lstatSync(dir, { throwIfNoEntry: false });
    return info?.isDirectory() && !info.isSymbolicLink() &&
      fs.readdirSync(dir, { withFileTypes: true }).some(e => e.isFile() && /\.ykm$/i.test(e.name));
  })();
  const type = projectType == null ? (hasYukimi ? 'cpymo' : 'pymo') : sourceType(projectType);
  if (expected != null && expected !== 'auto' && sourceType(expected) !== type)
    throw Error('所选目录是 ' + (type === 'pymo' ? 'PyMO 剧本工程（script/*.txt）' : 'CPyMO 源工程（src/*.ykm）') + '。请切换工程格式后再打开。');
  return types[type];
}
function read(root) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) return { formatVersion: 1 };
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
    throw Error('工程版本文件无效');
  const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const version = data.formatVersion;
  if (![1, '1.0', CURRENT].includes(version))
    throw Error('不支持的工程格式 ' + version + '，请使用匹配版本的工作台。');
  return data;
}
function upgrade(pr) {
  const data = read(pr.root);
  pr.formatVersion = CURRENT;
  pr.needsUpgrade = data.formatVersion !== CURRENT;
  if (pr.needsUpgrade)
    pr.warnings.unshift(
      (pr.projectType === 'cpymo' ? 'CPyMO（YukimiScript）源工程' : 'PyMO 工程') +
        ' · 保存时才会升级工作台版本标记，不会转换剧本格式。',
    );
}
function commit(pr) {
  if (pr.needsUpgrade === false) return;
  const data = read(pr.root),
    file = path.join(pr.root, name),
    temp = file + '.' + randomUUID();
  try {
    if (pr.initialType) data.projectType = sourceType(pr.initialType);
    fs.writeFileSync(temp, JSON.stringify({ ...data, formatVersion: CURRENT }, null, 2) + '\n', {
      flag: 'wx',
    });
    fs.renameSync(temp, file);
    pr.needsUpgrade = false;
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
module.exports = { name, CURRENT, upgrade, commit, detect, sourceType };
