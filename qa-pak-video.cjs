'use strict';
// Run with Electron. No user project, visible window or internet access needed.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const Project = require('./studio/project');
const pak = require('./studio/pak');
const media = require('./studio/preview-media');

const profile = fs.mkdtempSync(path.join(__dirname, 'pak-video-qa-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('mute-audio');
BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.maximize = function () {};
const { root } = Project.create(profile, 'PAK 视频', 'blank');
const movie = path.join(profile, 'seek.mp4');
execFileSync(
  process.env.PYMO_FFMPEG || 'ffmpeg.exe',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=384x216:rate=12',
    '-t',
    '240',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '24',
    '-movflags',
    '+faststart',
    movie,
  ],
  { windowsHide: true, timeout: 45000 },
);
const archive = path.join(root, 'video', 'video.pak');
const size = fs.statSync(movie).size;
pak.pack(profile, archive, '.mp4');
fs.unlinkSync(movie);
assert.deepEqual(fs.readdirSync(path.dirname(archive)), ['video.pak']);
fs.writeFileSync(path.join(profile, 'recent-projects.json'), JSON.stringify([root]));

// Observe actual Chromium requests without replacing the response body or transport.
const ranges = [];
const serve = media.serveAsset;
media.serveAsset = (req, item) => {
  const res = serve(req, item);
  if (item?.path === archive)
    ranges.push([req.headers.get('range'), res.status, res.headers.get('content-range')]);
  return res;
};
setTimeout(() => {
  console.error('Playback timed out', ranges);
  app.exit(2);
}, 30000);
app.on('browser-window-created', (_, win) => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  wc.once('did-finish-load', async () => {
    const run = (expr) => wc.executeJavaScript(expr, true);
    async function until(expr) {
      for (let i = 0; i < 140; i++) {
        if (await run(expr)) return;
        await delay(50);
      }
      throw Error('Timeout: ' + expr + ' ' + (await run('document.body.innerText.slice(-250)')));
    }
    try {
      await until('document.getElementById("boot").hidden');
      assert.equal(await run('project.assets.find(a => a.folder === "video")?.packed'), true);
      await run(
        '$("resourceFilter").value="seek.mp4";tree();document.querySelector(".treeAsset").click();void 0',
      );
      await until('document.querySelector("video.av-media")?.readyState>=1');
      const [url, duration, controls] = await run(
        'window.qaVideo = document.querySelector("video.av-media"); [qaVideo.src,qaVideo.duration,qaVideo.controls]',
      );
      assert.match(url, /^pymo:\/\/asset\//, 'unexpected compatibility transcode');
      assert(Math.abs(duration - 240) < 0.1 && controls);
      await run('qaVideo.play()');
      await until('!qaVideo.paused && qaVideo.currentTime>0.1');
      const positions = [];
      for (const fraction of [0.6, 0.9, 0.2]) {
        const target = duration * fraction;
        await run('qaVideo.pause();qaVideo.currentTime=' + target + ';void 0');
        await until(
          '!qaVideo.seeking && qaVideo.readyState>=2 && Math.abs(qaVideo.currentTime-' +
            target +
            ')<0.2',
        );
        await run('qaVideo.play()');
        await until('!qaVideo.paused && qaVideo.currentTime>' + (target + 0.15));
        const actual = await run('qaVideo.currentTime');
        assert(Math.abs(actual - target) < 2);
        positions.push(actual.toFixed(2));
      }
      await run('AssetPreview.close();void 0');
      assert(
        ranges.some(
          ([req, status, content]) =>
            status === 206 && /^bytes=[1-9]/.test(req) && content.endsWith('/' + size),
        ),
        'no non-zero PAK range request',
      );
      console.log('PASS', JSON.stringify({ size, duration, positions, ranges }));
      app.quit();
    } catch (error) {
      console.error(error.stack, ranges);
      app.exit(1);
    }
  });
});
require('./studio/main');
