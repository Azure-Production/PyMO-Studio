'use strict';
const { BrowserWindow, screen, nativeTheme } = require('electron');
const path = require('node:path');

// Only the About preview has an owner. Never resize the editor for the splash.
function openSplash(owner) {
  const display = owner ? screen.getDisplayMatching(owner.getBounds()) : screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = 552,
    height = 368;
  const window = new BrowserWindow({
    width,
    height,
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    frame: false,
    show: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    parent: owner,
    modal: !!owner,
    title: 'PyMO Studio',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#101b30' : '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const wc = window.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  let release;
  const done = new Promise((resolve) => {
    release = resolve;
  });
  let timer;
  window.once('closed', () => {
    clearTimeout(timer);
    release();
  });
  const close = () => {
    if (!window.isDestroyed()) window.destroy();
  };
  wc.once('render-process-gone', close);
  const loaded = window
    .loadFile(path.join(__dirname, 'splash.html'), {
      query: { version: require('./release-version').display, preview: owner ? '1' : '0' },
    })
    .then(() => {
      if (window.isDestroyed()) return;
      window.show();
      if (!owner) timer = setTimeout(release, 1450);
    })
    .catch((error) => {
      close();
      if (owner) throw error;
    });
  return { window, loaded, done, close };
}
module.exports = openSplash;
