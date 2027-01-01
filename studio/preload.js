'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studio', {
  platform: process.platform,
  arch: process.arch,
  invoke: async (cmd, arg = {}) => {
    const res = await ipcRenderer.invoke('studio:request', cmd, arg);
    if (!res.ok) throw new Error(res.error);
    return res.data;
  },
  onClose: (fn) => ipcRenderer.on('studio:close', () => fn()),
  onShellOpen: (fn) => ipcRenderer.on('studio:shellOpen', () => fn()),
  onProgress: (fn) => {
    const handler = (_e, x) => fn(x);
    ipcRenderer.on('studio:progress', handler);
    return () => ipcRenderer.removeListener('studio:progress', handler);
  },
  onMax: (fn) => ipcRenderer.on('studio:max', (_e, value) => fn(value)),
  onWindow: (fn) => {
    const handler = (_e, state) => fn(state);
    ipcRenderer.on('studio:window', handler);
    return () => ipcRenderer.removeListener('studio:window', handler);
  },
});
