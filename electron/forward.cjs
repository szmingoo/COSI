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
  return forwardInfo(entry);
}

// 临时写入 state.json 供 CockpitPilot 等外部程序读取；关闭转发/退出 COSI 时清除，下次启动重新分配
function setRuntimeAdbForward(sdk, deviceId, info) {
  const state = sdk.loadState();
  let changed = false;
  for (const device of state.devices) {
    if (device.id !== deviceId) continue;
    const port = info ? info.lanPort : 0;
    const address = info ? info.address : '';
    if ((device.adbForwardPort || 0) !== port || (device.adbForwardAddress || '') !== address) {
      device.adbForwardPort = port;
      device.adbForwardAddress = address;
      changed = true;
    }
  }
  if (changed) sdk.saveState(state);
}

function clearRuntimeAdbForward(sdk, deviceId) {
  setRuntimeAdbForward(sdk, deviceId, null);
}

// 启动时清除上次异常退出可能残留的临时地址，避免读到一个已失效的端口
function clearAllRuntimeForwards(sdk) {
  const state = sdk.loadState();
  let changed = false;
  for (const device of state.devices) {
    if (device.adbForwardPort || device.adbForwardAddress) {
      delete device.adbForwardPort;
      delete device.adbForwardAddress;
      changed = true;
    }
  }
  if (changed) sdk.saveState(state);
}

async function stopForward(sdk, id) {
  for (const [key, entry] of forwards.entries()) {
    if (entry.id !== id) continue;
    forwards.delete(key);
    // 主动断开所有中继连接（ADB 局域网连接是长连接），否则 server.close 会一直等待导致「停止设备」卡死
    for (const socket of entry.sockets) socket.destroy();
    try { entry.server.closeAllConnections?.(); } catch { /* ignore */ }
    await new Promise(resolve => {
      let settled = false;
      const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
      const timer = setTimeout(finish, 1000);
      try { entry.server.close(finish); } catch { finish(); }
    });
    if (entry.adbForwardAdded) {
      await sdk.run(sdk.adbPath(entry.settings), ['forward', '--remove', `tcp:${entry.localPort}`], { allowFailure: true }).catch(() => {});
    }
    // 确认局域网端口已释放（只关闭本 COSI 的中继，不动其他 COSI 实例或 MuMu 的进程）
    let released = false;
    for (let i = 0; i < 5; i++) {
      if (await isPortFree(entry.lanPort)) { released = true; break; }
      await new Promise(r => setTimeout(r, 120));
    }
    if (entry.guestPort === 5555) clearRuntimeAdbForward(sdk, entry.deviceId);
    if (sdk.logLine) sdk.logLine(`stopForward: ${entry.deviceId} lan ${entry.lanPort} ${released ? 'released' : 'STILL OCCUPIED'}`);
    return { stopped: true, released };
  }
  return { stopped: false };
}

async function stopDeviceForwards(sdk, deviceId) {
  const ids = [...forwards.values()].filter(f => f.deviceId === deviceId).map(f => f.id);
  for (const id of ids) await stopForward(sdk, id);
}

async function stopAllForwards(sdk) {
  const ids = [...forwards.values()].map(f => f.id);
  for (const id of ids) await stopForward(sdk, id);
}

// 设备启动时自动分配一个 Windows 当前未占用的局域网端口，开启 ADB 局域网访问，并临时写入 state.json 供 CockpitPilot 读取
async function autoStartAdbForward(sdk, deviceId) {
  const key = `${deviceId}:5555`;
  if (forwards.has(key)) return forwardInfo(forwards.get(key));
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const info = await startForward(sdk, deviceId, { guestPort: 5555 });
      setRuntimeAdbForward(sdk, deviceId, info);
      if (sdk.logLine) sdk.logLine(`autoForward: ${deviceId} ${info.address}`);
      return info;
    } catch (err) {
      if (!/已被占用|监听局域网端口/.test(err.message)) throw err;
      if (sdk.logLine) sdk.logLine(`autoForward retry ${attempt + 1}: ${deviceId} ${err.message}`);
    }
  }
  throw new Error('自动分配局域网端口失败，请稍后重试');
}

module.exports = {
  hostLanIps,
  listForwards,
  startForward,
  stopForward,
  stopDeviceForwards,
  stopAllForwards,
  autoStartAdbForward,
};
