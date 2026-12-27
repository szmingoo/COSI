'use strict';

const net = require('net');
const os = require('os');

const forwards = new Map();
let seq = 0;

const VIRTUAL_ADAPTER = /vmware|virtualbox|hyper-v|vethernet|wsl|tap|tun|clash|mixin|docker|tailscale|zerotier|vpn|loopback|pseudo-interface/i;

function hostLanIps() {
  const preferred = [];
  const others = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    for (const item of list || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      const parts = item.address.split('.').map(Number);
      // 排除 RFC 2544 基准测试网段（常见于代理 TUN 虚拟网卡）
      if (parts[0] === 198 && parts[1] === 18) continue;
      const target = VIRTUAL_ADAPTER.test(name) ? others : preferred;
      if (!target.includes(item.address)) target.push(item.address);
    }
  }
  return [...preferred, ...others];
}

function isPortFree(port, host = '0.0.0.0') {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, host);
  });
}

async function findFreePort(from, to) {
  const used = new Set([...forwards.values()].map(f => f.lanPort));
  for (let port = from; port <= to; port++) {
    if (used.has(port)) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`没有可用的局域网端口（${from}–${to}）`);
}

function forwardInfo(entry) {
  const ips = hostLanIps();
  const host = ips[0] || '<本机局域网IP>';
  const isAdb = entry.guestPort === 5555;
  return {
    id: entry.id,
    deviceId: entry.deviceId,
    deviceName: entry.deviceName,
    adbSerial: entry.adbSerial,
    guestPort: entry.guestPort,
    lanPort: entry.lanPort,
    localPort: entry.localPort,
    kind: isAdb ? 'adb' : 'service',
    hostIps: ips,
    address: `${host}:${entry.lanPort}`,
    usage: isAdb ? `adb connect ${host}:${entry.lanPort}` : `http://${host}:${entry.lanPort}`,
  };
}

function listForwards(deviceId) {
  const all = [...forwards.values()];
  return (deviceId ? all.filter(f => f.deviceId === deviceId) : all).map(forwardInfo);
}

async function startForward(sdk, deviceId, options = {}) {
  if (sdk.scanEmulatorProcesses) await sdk.scanEmulatorProcesses(true);
  let state = sdk.loadState();
  const device = state.devices.find(d => d.id === deviceId);
  if (!device) throw new Error('设备不存在');
  if (!sdk.runningProcess(deviceId)) throw new Error('请先启动设备再配置端口转发');
  const running = sdk.runningProcesses().find(r => r.id === deviceId);
  if (running && running.port && running.port !== device.adbPort) {
    device.adbPort = running.port;
    state.devices.forEach(d => { if (d.id === deviceId) d.adbPort = running.port; });
    sdk.saveState(state);
  }
  const adbPort = Number(device.adbPort || 0);
  if (!adbPort) throw new Error('设备未分配 ADB 端口，请重启设备');

  const guestPort = Number(options.guestPort === undefined ? 5555 : options.guestPort);
  if (!Number.isInteger(guestPort) || guestPort < 1 || guestPort > 65535) throw new Error('车机端口无效');
  const key = `${deviceId}:${guestPort}`;
  if (forwards.has(key)) return forwardInfo(forwards.get(key));

  let localPort = 0;
  let adbForwardAdded = false;
  if (guestPort === 5555) {
    // 模拟器自身在宿主机 127.0.0.1:<adbPort+1> 暴露 ADB TCP 端口，无需额外 adb forward
    localPort = adbPort + 1;
  } else {
    const adb = sdk.adbPath(state.settings);
    localPort = await findFreePort(10000, 60000);
    await sdk.run(adb, ['-s', `emulator-${adbPort}`, 'forward', `tcp:${localPort}`, `tcp:${guestPort}`]);
    adbForwardAdded = true;
  }

  let lanPort = options.lanPort ? Number(options.lanPort) : 0;
  if (lanPort) {
    if (!Number.isInteger(lanPort) || lanPort < 1 || lanPort > 65535) {
      if (adbForwardAdded) await sdk.run(sdk.adbPath(state.settings), ['forward', '--remove', `tcp:${localPort}`], { allowFailure: true }).catch(() => {});
      throw new Error('局域网端口无效');
    }
    if ([...forwards.values()].some(f => f.lanPort === lanPort) || !(await isPortFree(lanPort))) {
      if (adbForwardAdded) await sdk.run(sdk.adbPath(state.settings), ['forward', '--remove', `tcp:${localPort}`], { allowFailure: true }).catch(() => {});
      throw new Error(`局域网端口 ${lanPort} 已被占用`);
    }
  } else {
    lanPort = await findFreePort(guestPort === 5555 ? 15555 : 18080, 19999);
  }

  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    const upstream = net.connect(localPort, '127.0.0.1');
    sockets.add(upstream);
    const cleanup = () => { sockets.delete(socket); sockets.delete(upstream); };
    socket.on('close', () => { cleanup(); upstream.destroy(); });
    upstream.on('close', () => { cleanup(); socket.destroy(); });
    socket.on('error', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(lanPort, '0.0.0.0', resolve);
    });
  } catch (err) {
    if (adbForwardAdded) await sdk.run(sdk.adbPath(state.settings), ['forward', '--remove', `tcp:${localPort}`], { allowFailure: true }).catch(() => {});
    throw new Error(`监听局域网端口 ${lanPort} 失败：${err.message}`);
  }

  const entry = {
    id: `fwd_${++seq}`,
    key,
    deviceId,
    deviceName: device.name,
    adbSerial: `emulator-${adbPort}`,
    guestPort,
    lanPort,
    localPort,
    adbForwardAdded,
    server,
    sockets,
    settings: state.settings,
  };
  forwards.set(key, entry);
  // 记住用户配置的局域网端口，设备重启后自动恢复；不持久化运行态
  const cfgState = sdk.loadState();
  const cfgs = cfgState.forwardConfigs || {};
  const list = cfgs[deviceId] || [];
  const idx = list.findIndex(x => x.guestPort === guestPort);
  if (idx >= 0) list[idx] = { guestPort, lanPort };
  else list.push({ guestPort, lanPort });
  cfgs[deviceId] = list;
  cfgState.forwardConfigs = cfgs;
  sdk.saveState(cfgState);
  return forwardInfo(entry);
}

async function stopForward(sdk, id, keepConfig = false) {
  for (const [key, entry] of forwards.entries()) {
    if (entry.id !== id) continue;
    forwards.delete(key);
    if (!keepConfig) {
      const cfgState = sdk.loadState();
      const cfgs = cfgState.forwardConfigs || {};
      const list = cfgs[entry.deviceId] || [];
      cfgs[entry.deviceId] = list.filter(x => !(x.guestPort === entry.guestPort && x.lanPort === entry.lanPort));
      if (!cfgs[entry.deviceId].length) delete cfgs[entry.deviceId];
      cfgState.forwardConfigs = cfgs;
      sdk.saveState(cfgState);
    }
    // 主动断开所有中继连接（ADB 局域网连接是长连接），否则 server.close 会一直等待导致「停止设备」卡死
    for (const socket of entry.sockets) socket.destroy();
    await new Promise(resolve => {
      let settled = false;
      const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
      const timer = setTimeout(finish, 1000);
      try { entry.server.close(finish); } catch { finish(); }
    });
    if (entry.adbForwardAdded) {
      await sdk.run(sdk.adbPath(entry.settings), ['forward', '--remove', `tcp:${entry.localPort}`], { allowFailure: true }).catch(() => {});
    }
    return { stopped: true };
  }
  return { stopped: false };
}

async function stopDeviceForwards(sdk, deviceId) {
  const ids = [...forwards.values()].filter(f => f.deviceId === deviceId).map(f => f.id);
  for (const id of ids) await stopForward(sdk, id, true);
}

async function stopAllForwards(sdk) {
  const ids = [...forwards.values()].map(f => f.id);
  for (const id of ids) await stopForward(sdk, id, true);
}

// 设备启动后按保存的配置自动恢复局域网端口转发
async function restoreDeviceForwards(sdk, deviceId) {
  if (sdk.scanEmulatorProcesses) await sdk.scanEmulatorProcesses(true);
  const cfgs = sdk.loadState().forwardConfigs || {};
  const list = cfgs[deviceId] || [];
  const restored = [];
  for (const item of list) {
    try {
      restored.push(await startForward(sdk, deviceId, { guestPort: item.guestPort, lanPort: item.lanPort }));
    } catch (err) {
      if (sdk.logLine) sdk.logLine(`restoreForward failed: ${deviceId} guest ${item.guestPort} lan ${item.lanPort}: ${err.message}`);
      // 冷启动初期 ADB 可能尚未就绪，稍后重试一次
      setTimeout(() => { void startForward(sdk, deviceId, item).catch(() => {}); }, 5000);
    }
  }
  return restored;
}

module.exports = {
  hostLanIps,
  listForwards,
  startForward,
  stopForward,
  stopDeviceForwards,
  stopAllForwards,
  restoreDeviceForwards,
};
