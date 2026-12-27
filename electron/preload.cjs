'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cosi', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  emit: channel => ipcRenderer.send(channel),
  on: (channel, handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
