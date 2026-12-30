'use strict';
process.stdout?.on('error', () => {});
process.stderr?.on('error', () => {});
// One utility process per import, with a dedicated Node event loop for file I/O.
const port = process.parentPort,
  controller = new AbortController();
const { alive } = require('./import-resume');
const interrupt = () =>
  controller.abort(
    Object.assign(Error('主进程已退出，已保留导入断点。'), {
      interrupted: true,
    }),
  );
function send(message) {
  if (controller.signal.reason?.interrupted) return;
  try {
    port.postMessage(message);
  } catch {
    interrupt();
  }
}
let started = false,
  previous = '',
  last = 0;
function progress(phase, done, total, file) {
  const now = Date.now();
  if (phase === previous && now - last < 125 && done !== total) return;
  previous = phase;
  last = now;
  send({ progress: [phase, done, total, file] });
}
port.on('message', async ({ data }) => {
  if (data.cancel) {
    controller.abort();
    return;
  }
  if (started) return;
  started = true;
  const monitor =
    data.ownerPid &&
    setInterval(() => {
      if (!alive(data.ownerPid)) interrupt();
    }, 500);
  try {
    const { project, summary } = await require('./auto-import').importGame({
      ...data.options,
      rootOnly: true,
      signal: controller.signal,
      progress,
    });
    send({ root: project.root, summary });
  } catch (err) {
    send({ error: err.message || String(err) });
  } finally {
    clearInterval(monitor);
    if (controller.signal.reason?.interrupted) process.exit(0);
  }
});
