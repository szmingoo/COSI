'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const sdk = require('./sdk.cjs');
const forward = require('./forward.cjs');
const windows = require('./windows.cjs');

let win = null;
let pollTimer = null;
let statusBusy = false;
const titleSyncAt = new Map();
const autoForwardSuppressed = new Set();
const autoForwardAt = new Map();
const chineseInputAt = new Map();
let preparing = false;
let installingImage = false;
let shuttingDown = false;
let shutdownPromise = null;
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

function withLanAddresses(devices) {
  const adbByDevice = new Map(forward.listForwards().filter(f => f.kind === 'adb').map(f => [f.deviceId, f]));
  return (devices || []).map(d => {
    const f = adbByDevice.get(d.id);
    return { ...d, lanAddress: f ? f.address : '', lanPort: f ? f.lanPort : 0 };
  });
}

// 为运行中的设备自动分配 Windows 未占用的局域网端口（用户手动关闭的不自动重复开启）
async function ensureAutoForwards(devices) {
  const now = Date.now();
  const runningIds = new Set((devices || []).filter(d => d.running).map(d => d.id));
  const adbDeviceIds = new Set(forward.listForwards().filter(f => f.kind === 'adb').map(f => f.deviceId));
  let changed = false;
  for (const id of runningIds) {
    if (adbDeviceIds.has(id) || autoForwardSuppressed.has(id)) continue;
    if (now - (autoForwardAt.get(id) || 0) < 15000) continue;
    autoForwardAt.set(id, now);
    try {
      await forward.autoStartAdbForward(sdk, id);
      changed = true;
    } catch (err) {
      sdk.logLine(`autoForward failed: ${id} ${err.message}`);
    }
  }
  if (changed) pushForwards();
}

// 运行中设备后台安装/启用 ADBKeyboard，使 ADB_INPUT_TEXT 广播可注入中文
function ensureChineseInputs(devices) {
  const settings = currentSettings();
  if (settings.chineseInput === false) return;
  const now = Date.now();
  for (const d of (devices || []).filter(x => x.running && x.adbPort)) {
    if (now - (chineseInputAt.get(d.id) || 0) < 15000) continue;
    chineseInputAt.set(d.id, now);
    void sdk.ensureChineseInput(settings, d.adbPort).catch(err => sdk.logLine(`chineseInput: ${d.id} ${err.message}`));
  }
}

async function pushStatus() {
  if (statusBusy) return;
  statusBusy = true;
  try {
    const settings = currentSettings();
    const devices = await sdk.deviceStatuses(settings);
    const runningIds = new Set(devices.filter(d => d.running).map(d => d.id));
    const stale = forward.listForwards().filter(f => !runningIds.has(f.deviceId));
    if (stale.length) {
      for (const f of stale) await forward.stopForward(sdk, f.id);
      pushForwards();
    }
    await ensureAutoForwards(devices);
    ensureChineseInputs(devices);
    const enriched = withLanAddresses(devices);
    sdk.writeRuntimeState(enriched);
    send('devices:updated', enriched);
    void syncEmulatorTitles(devices);
  } catch (err) {
    send('devices:updated', { error: err.message });
  } finally {
    statusBusy = false;
  }
}

// 把运行中模拟器窗口标题里的 AVD 内部 ID 同步为 COSI 设备名称（含任务栏显示）
async function syncEmulatorTitles(devices) {
  const now = Date.now();
  const running = (devices || []).filter(d => d.running && d.adbPort);
  if (!running.length) return;
  const procs = await sdk.scanEmulatorProcesses();
  for (const d of running) {
    if (now - (titleSyncAt.get(d.id) || 0) < 6000) continue;
    titleSyncAt.set(d.id, now);
    const pids = procs.filter(p => p.avd === d.id).map(p => p.pid);
    void windows.syncEmulatorTitle(d.name, d.adbPort, pids).then(n => {
      if (n) sdk.logLine(`title sync: ${d.name} port ${d.adbPort} (${n})`);
    }).catch(() => {});
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => void pushStatus(), 3000);
  void pushStatus();
}

async function pushEnvStatus() {
  try {
    send('env:status', await sdk.environmentStatus(currentSettings()));
  } catch (err) {
    send('env:error', { message: err.message });
  }
}

function pushForwards() {
  send('forwards:updated', forward.listForwards());
}

async function installDependencies() {
  if (preparing) return sdk.environmentStatus(currentSettings());
  preparing = true;
  try {
    await sdk.prepareEnvironment(currentSettings(), progress => reportEnvProgress(progress));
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

async function requireDependencies() {
  const status = await sdk.environmentStatus(currentSettings());
  if (!status.ready) throw new Error('请到环境设置页面安装所需依赖');
  return status;
}

function createWindow() {
  win = new BrowserWindow({
    width: 860,
    height: 580,
    minWidth: 860,
    minHeight: 580,
    maxWidth: 860,
    maxHeight: 580,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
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

function cleanupAll(state) {
  return Promise.all([
    forward.stopAllForwards(sdk),
    ...state.devices.map(d => sdk.stopDevice(state.settings, d.id)),
  ]).catch(err => sdk.logLine(`shutdown cleanup: ${err.message}`));
}

// 立即关窗，设备与转发清理放到后台执行，避免点击关闭按钮后长时间无响应
function beginShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  const state = sdk.loadState();
  sdk.writeRuntimeState(state.devices.map(d => ({ ...d, running: false })));
  sdk.clearRuntimeState();
  shutdownPromise = cleanupAll(state);
  if (win && !win.isDestroyed()) win.close();
}

function registerIpc() {
  ipcMain.handle('app:minimize', () => win && win.minimize());
  ipcMain.handle('app:close', () => {
    beginShutdown();
    return true;
  });
  ipcMain.handle('env:status', async () => sdk.environmentStatus(currentSettings()));
  ipcMain.handle('env:install', () => installDependencies());
  ipcMain.handle('env:prepare', () => installDependencies());
  ipcMain.handle('images:list', async () => sdk.listImages(currentSettings()));
  ipcMain.handle('images:install', async (_e, imageId) => {
    await requireDependencies();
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
  ipcMain.handle('devices:list', async () => withLanAddresses(await sdk.deviceStatuses(currentSettings())));
  ipcMain.handle('devices:create', async (_e, input) => {
    await requireDependencies();
    const device = await sdk.createDevice(currentSettings(), input);
    await pushStatus();
    return device;
  });
  ipcMain.handle('devices:update', async (_e, id, input) => {
    await requireDependencies();
    const device = await sdk.updateDevice(currentSettings(), id, input);
    await pushStatus();
    return device;
  });
  ipcMain.handle('devices:start', async (_e, id) => {
    await requireDependencies();
    const result = await sdk.startDevice(currentSettings(), id);
    autoForwardSuppressed.delete(id);
    autoForwardAt.delete(id);
    if (result.started) {
      await forward.autoStartAdbForward(sdk, id).catch(() => {});
      pushForwards();
      chineseInputAt.delete(id);
      void sdk.ensureChineseInput(currentSettings(), result.adbPort).catch(() => {});
    }
    await pushStatus();
    return result;
  });
  ipcMain.handle('device:input-text', async (_e, id, text) => {
    const state = sdk.loadState();
    const device = state.devices.find(d => d.id === id);
    if (!device) throw new Error('设备不存在');
    if (!sdk.runningProcess(id)) throw new Error('请先启动设备');
    const port = (await sdk.deviceStatuses(state.settings)).find(d => d.id === id)?.adbPort || device.adbPort;
    return sdk.inputText(state.settings, port, text);
  });
  ipcMain.handle('devices:stop', async (_e, id) => {
    titleSyncAt.delete(id);
    autoForwardSuppressed.delete(id);
    autoForwardAt.delete(id);
    await forward.stopDeviceForwards(sdk, id).catch(() => {});
    pushForwards();
    const result = await sdk.stopDevice(currentSettings(), id);
    await pushStatus();
    return result;
  });
  ipcMain.handle('devices:delete', async (_e, id) => {
    const result = await sdk.deleteDevice(currentSettings(), id);
    await pushStatus();
    return result;
  });
  ipcMain.handle('forwards:list', () => forward.listForwards());
  ipcMain.handle('forwards:start', async (_e, deviceId, options) => {
    await requireDependencies();
    if (!sdk.runningProcess(deviceId)) throw new Error('请先启动设备再配置端口转发');
    const info = await forward.startForward(sdk, deviceId, options || {});
    if (info.kind === 'adb') autoForwardSuppressed.delete(deviceId);
    pushForwards();
    await pushStatus();
    return info;
  });
  ipcMain.handle('forwards:stop', async (_e, id) => {
    const entry = forward.listForwards().find(f => f.id === id);
    const result = await forward.stopForward(sdk, id);
    if (entry && entry.kind === 'adb') autoForwardSuppressed.add(entry.deviceId);
    pushForwards();
    await pushStatus();
    return result;
  });
  ipcMain.handle('host:lan-ips', () => forward.hostLanIps());
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('windows:arrange', async () => {
    const running = sdk.runningProcesses();
    if (!running.length) throw new Error('请先启动至少一个设备');
    return require('./windows.cjs').arrangeEmulatorWindows(running.map(r => r.pid));
  });
  ipcMain.handle('settings:get', () => sdk.loadState().settings);
  ipcMain.handle('settings:save', (_e, patch) => {
    const state = sdk.loadState();
    state.settings = { ...state.settings, ...patch };
    sdk.saveState(state);
    sdk.ensureImagesLink(state.settings);
    return state.settings;
  });
}

app.whenReady().then(async () => {
  sdk.clearRuntimeState();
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
  // 首次启动不自动下载依赖，仅汇报当前安装状态，由用户到「环境设置」点击「一键安装依赖」
  await pushEnvStatus();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  const finish = () => {
    sdk.clearRuntimeState();
    app.quit();
  };
  const timeout = new Promise(resolve => setTimeout(resolve, 20000));
  const cleanup = shutdownPromise || (() => {
    const state = sdk.loadState();
    sdk.writeRuntimeState(state.devices.map(d => ({ ...d, running: false })));
    return cleanupAll(state);
  })();
  Promise.race([cleanup, timeout]).finally(finish);
});
