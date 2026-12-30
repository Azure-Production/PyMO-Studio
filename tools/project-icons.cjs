'use strict';
const path = require('node:path');
const fs = require('node:fs');
const sharp = require('sharp');

// Keep both supplied artworks in one Windows icon. Explorer selects the
// appropriate frame for the current view and DPI, including 125% and 150%.
module.exports = async function projectIcons(directory) {
  const ico = (await import('png-to-ico')).default;
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
  for (const type of ['pymo', 'cpymo']) {
    const frames = await Promise.all(sizes.map(size => {
      const name = type + (size <= 40 ? '-small' : '') + '.png';
      return sharp(path.join(__dirname, '..', 'art', name))
        .trim({ background: 'transparent', threshold: 1 })
        .resize(size, size, { fit: 'contain', background: 'transparent' })
        .png().toBuffer();
    }));
    fs.writeFileSync(path.join(directory, type + '.ico'), await ico(frames));
  }
};
