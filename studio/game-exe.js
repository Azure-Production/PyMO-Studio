'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Keep the complete cover, including portrait/landscape artwork, on a square
// transparent canvas. NativeImage uses the same pixel layout in both methods.
function windowIcon(gameRoot) {
  const file = path.join(gameRoot, 'icon.png');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return;
    const bytes = fs.readFileSync(file);
    if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
      return;
    if (bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 40000000) return;
    if (process.type !== 'browser') return agentIcon(bytes);
    const { nativeImage } = require('electron');
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return;
    const { width, height } = image.getSize();
    const side = 256;
    const ratio = side / Math.max(width, height);
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    const fit = image.resize({ width: w, height: h });
    if (w === side && h === side) return fit;
    const pixels = fit.toBitmap();
    const square = Buffer.alloc(side * side * 4);
    const left = Math.floor((side - w) / 2);
    const top = Math.floor((side - h) / 2);
    for (let row = 0; row < h; row++)
      pixels.copy(square, ((top + row) * side + left) * 4, row * w * 4, (row + 1) * w * 4);
    return nativeImage.createFromBitmap(square, { width: side, height: side });
  } catch {
    // A missing or unreadable icon in a legacy project should not prevent play.
    return undefined;
  }
}

// The command-line runtime has no BrowserWindow or nativeImage. Render each
// Windows icon size from the original PNG, with transparent letterboxing.
function agentIcon(bytes) {
  const { PNG } = require('pngjs');
  const { width, height, data } = PNG.sync.read(bytes);
  return {
    resize({ width: size }) {
      const dest = new PNG({ width: size, height: size, fill: true });
      const scale = Math.max(width, height) / size;
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const u = Math.floor((x + 0.5 - size / 2) * scale + width / 2);
          const v = Math.floor((y + 0.5 - size / 2) * scale + height / 2);
          if (u < 0 || u >= width || v < 0 || v >= height) continue;
          const i = 4 * (v * width + u);
          data.copy(dest.data, 4 * (y * size + x), i, i + 4);
        }
      return { toPNG: () => PNG.sync.write(dest) };
    },
  };
}

// Only the new, unpublished copy of the unsigned Studio player is passed here.
// Never use a game-supplied path or a file in the installed application folder.
async function stamp(exe, config, gameRoot) {
  const R = await import('resedit');
  const title = config.gametitle.trim();
  const author = (config.gameauthor || '').trim();
  if (title.length > 4096 || author.length > 4096)
    throw Error('游戏标题或署名太长，无法写入 Windows 文件属性。');
  const pe = R.NtExecutable.from(fs.readFileSync(exe));
  const resources = R.NtExecutableResource.from(pe);
  const versions = R.Resource.VersionInfo.fromEntries(resources.entries);
  if (!versions.length) throw Error('缺少 Windows 播放器版本信息，请重新安装工作台。');
  for (const info of versions) {
    for (const lang of info.getAllLanguagesForStringValues()) {
      info.setStringValues(lang, {
        FileDescription: title,
        ProductName: title,
        CompanyName: author,
        LegalCopyright: author,
        OriginalFilename: path.basename(exe),
        InternalName: path.basename(exe),
      });
    }
    info.outputToResourceEntries(resources.entries);
  }
  const cover = windowIcon(gameRoot);
  if (cover) {
    const icons = [16, 24, 32, 48, 64, 128, 256].map((size) => {
      const png = cover.resize({ width: size, height: size }).toPNG();
      return R.Data.RawIconItem.from(png, size, size, 32);
    });
    for (const group of R.Resource.IconGroupEntry.fromEntries(resources.entries))
      R.Resource.IconGroupEntry.replaceIconsForResource(
        resources.entries,
        group.id,
        group.lang,
        icons,
      );
  }
  resources.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
}

module.exports = stamp;
module.exports.windowIcon = windowIcon;
