'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const sdk = require('./sdk.cjs');

let win = null;
let pollTimer = null;
let screenshotTick = 0;
let screenshotBusy = false;
let preparing = false;
let installingImage = false;
let lastEnvProgress = { stage: '', percent: -1, at: 0 };

function reportEnvProgress(progress) {
  const now = Date.now();
  if (progress.percent !== 100 && now - lastEnvProgress.at < 100) return;
  if (progress.stage === lastEnvProgress.stage && progress.percent === lastEnvProgress.percent && now - lastEnvProgress.at < 300) return;
  lastEnvProgress = { stage: progress.stage, percent: progress.percent, at: now };
  send('env:progress', progress);
}

function currentSettings() {
  return sdk.loadState().settings;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

async function pushStatus() {
  if (screenshotBusy) return;
  screenshotBusy = true;
  try {
    const settings = currentSettings();
    const includeShot = (screenshotTick++ % 2) === 0;
    const devices = await sdk.deviceStatuses(settings);
    if (!includeShot) devices.forEach(d => { d.screenshot = ''; });
    send('devices:updated', devices);
  } catch (err) {
    send('devices:updated', { error: err.message });
  } finally {
    screenshotBusy = false;
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => void pushStatus(), 3000);
  void pushStatus();
}

async function ensureEnvironment(auto = false) {
  if (preparing) return;
  const settings = currentSettings();
  const status = await sdk.environmentStatus(settings);
  if (status.ready) {
    send('env:status', status);
    return status;
  }
  if (auto) {
    preparing = true;
    try {
      await sdk.prepareEnvironment(settings, progress => reportEnvProgress(progress));
      const ready = await sdk.environmentStatus(currentSettings());
      send('env:status', ready);
      return ready;
    } catch (err) {
      send('env:error', { message: err.message });
      throw err;
    } finally {
      preparing = false;
    }
  }
  return status;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1000,
    height: 655,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    backgroundColor: '#ffffff',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
}

function registerIpc() {
  ipcMain.handle('app:minimize', () => win && win.minimize());
  ipcMain.handle('app:close', () => {
    const state = sdk.loadState();
    Promise.all(state.devices.map(d => sdk.stopDevice(state.settings, d.id)))
      .catch(() => {}).finally(() => win && win.close());
  });
  ipcMain.handle('env:status', async () => sdk.environmentStatus(currentSettings()));
  ipcMain.handle('env:prepare', async () => {
    preparing = true;
    try {
      await sdk.prepareEnvironment(currentSettings(), progress => reportEnvProgress(progress));
      const ready = await sdk.environmentStatus(currentSettings());
      send('env:status', ready);
      return ready;
    } finally {
      preparing = false;
    }
  });
  ipcMain.handle('images:list', async () => sdk.listImages(currentSettings()));
  ipcMain.handle('images:install', async (_e, imageId) => {
    if (installingImage) throw new Error('已有镜像正在下载，请等待完成');
    installingImage = true;
    try {
      await sdk.installImage(currentSettings(), imageId, progress => send('image:progress', { imageId, ...progress }));
      return sdk.listImages(currentSettings());
    } finally {
      installingImage = false;
    }
  });
  ipcMain.handle('images:uninstall', async (_e, imageId) => {
    if (installingImage) throw new Error('镜像下载中，请稍后再操作');
    return sdk.uninstallImage(currentSettings(), imageId);
  });
  ipcMain.handle('devices:list', async () => sdk.deviceStatuses(currentSettings()));
  ipcMain.handle('devices:create', async (_e, input) => {
    const device = await sdk.createDevice(currentSettings(), input);
    await pushStatus();
    return device;
  });
  ipcMain.handle('devices:start', async (_e, id) => {
    const result = await sdk.startDevice(currentSettings(), id);
    await pushStatus();
    return result;
  });
  ipcMain.handle('devices:stop', async (_e, id) => {
    const result = await sdk.stopDevice(currentSettings(), id);
    await pushStatus();
    return result;
  });
  ipcMain.handle('devices:delete', async (_e, id) => {
    const result = await sdk.deleteDevice(currentSettings(), id);
    await pushStatus();
    return result;
  });
  ipcMain.handle('settings:get', () => sdk.loadState().settings);
  ipcMain.handle('settings:save', (_e, patch) => {
    const state = sdk.loadState();
    state.settings = { ...state.settings, ...patch };
    sdk.saveState(state);
    return state.settings;
  });
}

app.whenReady().then(async () => {
  registerIpc();
  // 等渲染进程挂载 IPC 监听后再推送环境进度/错误，避免首帧前的事件丢失导致界面一直转圈
  const rendererReady = new Promise(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    ipcMain.once('app:renderer-ready', finish);
    setTimeout(finish, 4000);
  });
  createWindow();
  await rendererReady;
  startPolling();
  try {
    await ensureEnvironment(true);
  } catch { /* 由前端展示重试入口 */ }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (pollTimer) clearInterval(pollTimer);
  app.quit();
});
