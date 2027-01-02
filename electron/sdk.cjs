'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const net = require('net');
const { spawn } = require('child_process');

// 默认使用国内镜像（腾讯云 Android SDK 镜像 + 清华 Adoptium JDK 镜像）
const REPO_BASE = 'https://mirrors.cloud.tencent.com/AndroidSDK';
const SYS_IMG_BASE = `${REPO_BASE}/sys-img/android-automotive`;
const CMDLINE_TOOLS_URL = `${REPO_BASE}/commandlinetools-win-17093898_latest.zip`;
const JDK_URL = 'https://mirrors.tuna.tsinghua.edu.cn/Adoptium/21/jdk/x64/windows/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13.1_2.zip';
const REPO_XML = `${REPO_BASE}/repository2-3.xml`;
const SYS_IMG_REPOS = [
  `${SYS_IMG_BASE}/sys-img2-3.xml`,
  `${SYS_IMG_BASE}/sys-img2-2.xml`,
  `${SYS_IMG_BASE}/sys-img2-1.xml`,
];

// 内置官方 AAOS 镜像清单（网络不可用时回退）
const BUILTIN_IMAGES = [
  ['system-images;android-36.1;android-automotive-playstore;x86_64', 'Android 16 (API 36.1) · Google Play · x86_64', '36.1', 'android-automotive-playstore', 'x86_64'],
  ['system-images;android-36.1;android-automotive;x86_64', 'Android 16 (API 36.1) · Google APIs · x86_64', '36.1', 'android-automotive', 'x86_64'],
  ['system-images;android-36.1;android-automotive-playstore-ps16k;x86_64', 'Android 16 (API 36.1) · 16KB 页 · Google Play · x86_64', '36.1', 'android-automotive-playstore-ps16k', 'x86_64'],
  ['system-images;android-36.1;android-automotive-ps16k;x86_64', 'Android 16 (API 36.1) · 16KB 页 · Google APIs · x86_64', '36.1', 'android-automotive-ps16k', 'x86_64'],
  ['system-images;android-35-ext15;android-automotive-playstore;x86_64', 'Android 15 (API 35) · Google Play · x86_64', '35-ext15', 'android-automotive-playstore', 'x86_64'],
  ['system-images;android-35-ext15;android-automotive;x86_64', 'Android 15 (API 35) · Google APIs · x86_64', '35-ext15', 'android-automotive', 'x86_64'],
  ['system-images;android-34-ext9;android-automotive-playstore;x86_64', 'Android 14 (API 34) · Google Play · x86_64', '34-ext9', 'android-automotive-playstore', 'x86_64'],
  ['system-images;android-34-ext9;android-automotive;x86_64', 'Android 14 (API 34) · Google APIs · x86_64', '34-ext9', 'android-automotive', 'x86_64'],
  ['system-images;android-33;android-automotive;x86_64', 'Android 13 (API 33) · Google APIs · x86_64', '33', 'android-automotive', 'x86_64'],
  ['system-images;android-32;android-automotive-playstore;x86_64', 'Android 12 (API 32) · Google Play · x86_64', '32', 'android-automotive-playstore', 'x86_64'],
].map(([id, label, api, tag, abi]) => ({ id, label, api, tag, abi }));

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function quote(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function dataDir() {
  return ensureDir(path.join(process.env.LOCALAPPDATA || os.homedir(), 'COSI'));
}

function stateFile() {
  return path.join(dataDir(), 'state.json');
}

// 关键启停/端口事件写入本地日志，便于排查重复启动或状态漂移
function logLine(message) {
  try {
    const file = path.join(dataDir(), 'cosi.log');
    let text = '';
    if (fs.existsSync(file)) {
      text = fs.readFileSync(file, 'utf8');
      if (text.length > 180000) text = text.slice(-120000);
    }
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch { /* ignore */ }
}

function defaultSettings() {
  return {
    sdkRoot: '',
    javaHome: '',
    cmdlineToolsPath: '',
    emulatorPath: '',
    platformToolsPath: '',
    imagesPath: '',
    repoBase: REPO_BASE,
  };
}

function loadState() {
  const file = stateFile();
  let saved = {};
  if (fs.existsSync(file)) {
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { saved = {}; }
  }
  return {
    devices: Array.isArray(saved.devices) ? saved.devices : [],
    settings: { ...defaultSettings(), ...(saved.settings || {}) },
    ...(saved.runtime ? { runtime: saved.runtime } : {}),
  };
}

// 设备名称与运行状态持久化写入 state.json 供外部程序读取；设备从列表删除时同步移除
function writeRuntimeState(devices) {
  const state = loadState();
  const runtime = {
    devices: (devices || []).map(d => ({
      id: d.id,
      name: d.name,
      running: Boolean(d.running),
    })),
  };
  if (JSON.stringify(state.runtime) === JSON.stringify(runtime)) return;
  state.runtime = runtime;
  saveState(state);
}

// 只清除临时的局域网地址/端口（不持久化）；设备名称与运行状态保留
function clearRuntimeState() {
  const state = loadState();
  let changed = false;
  for (const device of state.devices) {
    if (device.adbForwardPort || device.adbForwardAddress) {
      delete device.adbForwardPort;
      delete device.adbForwardAddress;
      changed = true;
    }
  }
  if (changed) saveState(state);
}

function saveState(state) {
  const file = stateFile();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function sdkRoot(settings) {
  return settings && settings.sdkRoot ? settings.sdkRoot : path.join(dataDir(), 'sdk');
}

function cmdlineToolsDir(settings) {
  return settings && settings.cmdlineToolsPath
    ? settings.cmdlineToolsPath
    : path.join(sdkRoot(settings), 'cmdline-tools', 'latest');
}

// 兼容用户填写 cmdline-tools 根目录（含 latest/bin）或直接填写 latest 目录
function cmdlineToolsBin(settings) {
  const dir = cmdlineToolsDir(settings);
  if (fs.existsSync(path.join(dir, 'bin', 'sdkmanager.bat'))) return path.join(dir, 'bin');
  if (fs.existsSync(path.join(dir, 'latest', 'bin', 'sdkmanager.bat'))) return path.join(dir, 'latest', 'bin');
  return path.join(dir, 'bin');
}

function emulatorDir(settings) {
  return settings && settings.emulatorPath ? settings.emulatorPath : path.join(sdkRoot(settings), 'emulator');
}

function emulatorExe(settings) {
  const target = emulatorDir(settings);
  return /\.exe$/i.test(target) ? target : path.join(target, 'emulator.exe');
}

function platformToolsDir(settings) {
  return settings && settings.platformToolsPath
    ? settings.platformToolsPath
    : path.join(sdkRoot(settings), 'platform-tools');
}

function adbExe(settings) {
  const target = platformToolsDir(settings);
  return /\.exe$/i.test(target) ? target : path.join(target, 'adb.exe');
}

function imagesDir(settings) {
  return settings && settings.imagesPath ? settings.imagesPath : path.join(sdkRoot(settings), 'system-images');
}

// avdmanager 只认 $ANDROID_HOME/system-images，自定义镜像目录时建立目录联接
function ensureImagesLink(settings) {
  const custom = imagesDir(settings);
  const link = path.join(sdkRoot(settings), 'system-images');
  if (path.resolve(custom) === path.resolve(link)) return;
  ensureDir(custom);
  if (fs.existsSync(link)) {
    try {
      const st = fs.lstatSync(link);
      if (st.isSymbolicLink() && path.resolve(fs.readlinkSync(link)) === path.resolve(custom)) return;
    } catch { /* ignore */ }
    return; // 已存在真实目录时不覆盖，避免误删用户数据
  }
  try { fs.symlinkSync(custom, link, 'junction'); } catch { /* 权限不足时忽略 */ }
}

function avdHome() {
  return ensureDir(path.join(dataDir(), 'avd'));
}

function findJavaHome(settings) {
  if (settings.javaHome && fs.existsSync(path.join(settings.javaHome, 'bin', 'java.exe'))) return settings.javaHome;
  const local = path.join(dataDir(), 'runtime');
  if (fs.existsSync(local)) {
    for (const name of fs.readdirSync(local)) {
      const candidate = path.join(local, name);
      if (fs.existsSync(path.join(candidate, 'bin', 'java.exe'))) return candidate;
    }
  }
  if (process.env.JAVA_HOME && fs.existsSync(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'))) return process.env.JAVA_HOME;
  return '';
}

function buildEnv(settings) {
  const root = sdkRoot(settings);
  const java = findJavaHome(settings);
  const env = { ...process.env };
  delete env.Path; // Windows 下统一 PATH 键名，避免大小写重复导致解析异常
  env.ANDROID_HOME = root;
  env.ANDROID_SDK_ROOT = root;
  env.ANDROID_AVD_HOME = avdHome();
  env.JAVA_HOME = java || env.JAVA_HOME || '';
  const emuDir = emulatorDir(settings);
  const ptDir = platformToolsDir(settings);
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const paths = [
    java && path.join(java, 'bin'),
    cmdlineToolsBin(settings),
    /\.exe$/i.test(emuDir) ? path.dirname(emuDir) : emuDir,
    /\.exe$/i.test(ptDir) ? path.dirname(ptDir) : ptDir,
    path.join(sysRoot, 'System32'),
    path.join(sysRoot, 'System32', 'Wbem'),
  ].filter(Boolean);
  env.PATH = [...paths, env.PATH || ''].join(path.delimiter);
  return env;
}

function run(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const env = options.env || process.env;
    const spawnOpts = { windowsHide: true, env, cwd: options.cwd };
    let child;
    if (/\.(bat|cmd)$/i.test(exe)) {
      const line = [quote(exe), ...args.map(quote)].join(' ');
      // 用绝对路径 cmd.exe 避免 PATH 解析失败；windowsVerbatimArguments 防止 Node 转义行内引号
      const comspec = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
      child = spawn(comspec, ['/d', '/c', 'call ' + line], { ...spawnOpts, windowsVerbatimArguments: true });
    } else {
      child = spawn(exe, args, spawnOpts);
    }
    let stdout = options.binary ? [] : '';
    let stderr = '';
    const feed = (chunk, kind) => {
      if (kind === 'out' && options.binary) {
        stdout.push(chunk);
        if (options.onData) options.onData(chunk.toString('utf8'), kind);
        return;
      }
      const text = chunk.toString('utf8');
      if (kind === 'out') stdout += text; else stderr += text;
      if (options.onData) options.onData(text, kind);
    };
    let settled = false;
    let timer;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    // ADB/模拟器命令无响应时不能让 IPC 永久挂起
    timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      if (options.allowFailure) finish(resolve, { code: -1, stdout: options.binary ? Buffer.alloc(0) : '', stderr: '执行超时' });
      else finish(reject, new Error(`${path.basename(exe)} 执行超时`));
    }, options.timeout ?? 15000);
    if (child.stdout) child.stdout.on('data', c => feed(c, 'out'));
    if (child.stderr) child.stderr.on('data', c => feed(c, 'err'));
    child.on('error', err => finish(reject, err));
    child.on('close', code => {
      if (code === 0 || options.allowFailure) finish(resolve, { code, stdout: options.binary ? Buffer.concat(stdout) : stdout, stderr });
      else finish(reject, new Error((stderr || stdout || `${path.basename(exe)} 退出码 ${code}`).trim().slice(-1500)));
    });
  });
}

function download(url, dest, onProgress, expectedSize = 0) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(dest));
    const tmp = dest + '.part';
    const existing = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0;
    const resume = expectedSize > 0 && existing > 0 && existing < expectedSize;
    const headers = { 'User-Agent': 'COSI/1.0' };
    if (resume) headers.Range = `bytes=${existing}-`;
    const request = url.startsWith('https:') ? https : http;
    let settled = false;
    const fail = err => { if (!settled) { settled = true; reject(err); } };
    const req = request.get(url, { headers, timeout: 30000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(new URL(res.headers.location, url).toString(), dest, onProgress, expectedSize).then(resolve, fail);
      }
      if (res.statusCode === 416 && resume) {
        res.resume();
        fs.rmSync(tmp, { force: true });
        return download(url, dest, onProgress, expectedSize).then(resolve, fail);
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        return fail(new Error(`下载失败 HTTP ${res.statusCode}: ${url}`));
      }
      const append = res.statusCode === 206 && resume;
      const base = append ? existing : 0;
      const rangeTotal = Number((res.headers['content-range'] || '').split('/').pop() || 0);
      const total = rangeTotal || Number(res.headers['content-length'] || 0) + base || expectedSize;
      let done = base;
      const file = fs.createWriteStream(tmp, { flags: append ? 'a' : 'w' });
      res.on('data', chunk => {
        done += chunk.length;
        if (onProgress) onProgress(total ? Math.min(100, Math.round(done / total * 100)) : 0, done, total);
      });
      res.pipe(file);
      file.on('finish', () => file.close(() => {
        if (settled) return;
        try {
          const size = fs.statSync(tmp).size;
          if (expectedSize && size !== expectedSize) {
            fs.rmSync(tmp, { force: true });
            return fail(new Error(`下载文件不完整: ${path.basename(dest)}（${size}/${expectedSize}）`));
          }
          fs.renameSync(tmp, dest);
          settled = true;
          resolve(dest);
        } catch (err) { fail(err); }
      }));
      file.on('error', err => { file.destroy(); fail(err); });
      res.on('error', fail);
    });
    req.on('timeout', () => req.destroy(new Error(`下载超时: ${url}`)));
    req.on('error', fail);
  });
}

// 大文件（系统镜像 1.5GB+）网络波动时自动重试，.part 文件负责断点续传
async function downloadWithRetry(url, dest, onProgress, expectedSize = 0, retries = 3) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await download(url, dest, onProgress, expectedSize);
      return dest;
    } catch (err) {
      lastErr = err;
      if (attempt === retries) break;
      await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function extractZip(zip, dest) {
  ensureDir(dest);
  // Windows 上显式使用系统自带 bsdtar，避免 PATH 中的 GNU tar 把 "C:" 当成远程主机
  const tarExe = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
  await run(tarExe, ['-xf', zip, '-C', dest]);
}

// 压缩包内通常带一层同名目录，解压后把该目录内容复制到目标安装目录
async function extractPackageZip(zip, destDir, folderName) {
  ensureDir(destDir);
  const tmp = path.join(dataDir(), 'cache', 'unpack-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
  ensureDir(tmp);
  try {
    await extractZip(zip, tmp);
    const src = fs.existsSync(path.join(tmp, folderName)) ? path.join(tmp, folderName) : tmp;
    fs.cpSync(src, destDir, { recursive: true });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function locateJdk(dir) {
  if (fs.existsSync(path.join(dir, 'bin', 'java.exe'))) return dir;
  for (const entry of fs.readdirSync(dir)) {
    const candidate = path.join(dir, entry);
    try {
      if (fs.statSync(candidate).isDirectory() && fs.existsSync(path.join(candidate, 'bin', 'java.exe'))) return candidate;
    } catch { /* ignore */ }
  }
  return '';
}

function writeLicenses(root) {
  const licenses = ensureDir(path.join(root, 'licenses'));
  fs.writeFileSync(path.join(licenses, 'android-sdk-license'),
    '\n8933bad161af4178b1185d1a37fbf41ea5269c55\nd56f5187479451eabf01fb78af6dfcb131a6481e\n24333f8a63b6825ea9c5514f83c2829b004d1fee\n', 'utf8');
  fs.writeFileSync(path.join(licenses, 'android-sdk-preview-license'),
    '\n84831b9409646a918e30573bab4c9c91346d8abd\n', 'utf8');
  fs.writeFileSync(path.join(licenses, 'android-googletv-license'),
    '\n601085b94cd77f0b54ff86406957099ebe79c4d6\n', 'utf8');
}

function parsedPercent(text) {
  const matches = [...text.matchAll(/(\d{1,3})%/g)];
  return matches.length ? Number(matches[matches.length - 1][1]) : null;
}

function sdkmanagerPath(settings) {
  return path.join(cmdlineToolsBin(settings), 'sdkmanager.bat');
}

function avdmanagerPath(settings) {
  return path.join(cmdlineToolsBin(settings), 'avdmanager.bat');
}

function emulatorPath(settings) {
  return emulatorExe(settings);
}

function adbPath(settings) {
  return adbExe(settings);
}

async function environmentStatus(settings) {
  const root = sdkRoot(settings);
  const java = findJavaHome(settings);
  const cmdlineTools = fs.existsSync(sdkmanagerPath(settings));
  const emulator = fs.existsSync(emulatorPath(settings));
  const adb = fs.existsSync(adbPath(settings));
  return {
    ready: Boolean(java && cmdlineTools && emulator && adb),
    java: java || '',
    sdkRoot: root,
    cmdlineTools,
    cmdlineToolsDir: cmdlineToolsDir(settings),
    emulator,
    emulatorDir: emulatorDir(settings),
    adb,
    platformToolsDir: platformToolsDir(settings),
    imagesDir: imagesDir(settings),
  };
}

// 一键安装依赖：仅补装缺失组件，尊重各组件自定义路径
async function prepareEnvironment(settings, report = () => {}) {
  const root = ensureDir(sdkRoot(settings));
  ensureImagesLink(settings);
  const env = buildEnv(settings);
  let java = findJavaHome(settings);

  if (!java) {
    report({ stage: 'jdk', message: '正在下载 OpenJDK 21（清华镜像）…', percent: 0 });
    const zip = path.join(dataDir(), 'cache', 'microsoft-jdk-21-windows-x64.zip');
    if (!fs.existsSync(zip) || fs.statSync(zip).size < 10000000) {
      await downloadWithRetry(JDK_URL, zip, percent => report({ stage: 'jdk', message: '正在下载 OpenJDK 21（清华镜像）…', percent }), 205447663);
    }
    const target = ensureDir(settings.javaHome || path.join(dataDir(), 'runtime'));
    report({ stage: 'jdk', message: '正在解压 JDK 21…', percent: 100 });
    await extractZip(zip, target);
    java = locateJdk(target);
    if (!java) throw new Error('JDK 解压后未找到 java.exe');
    env.JAVA_HOME = java;
    env.PATH = [path.join(java, 'bin'), env.PATH].join(path.delimiter);
  }

  if (!fs.existsSync(sdkmanagerPath(settings))) {
    report({ stage: 'tools', message: '正在下载 Android SDK command-line tools…', percent: 0 });
    const zip = path.join(dataDir(), 'cache', 'commandlinetools-win-17093898_latest.zip');
    if (!fs.existsSync(zip) || fs.statSync(zip).size < 100000000) {
      await downloadWithRetry(CMDLINE_TOOLS_URL, zip, percent => report({ stage: 'tools', message: '正在下载 Android SDK command-line tools…', percent }), 148405829);
    }
    report({ stage: 'tools', message: '正在解压 command-line tools…', percent: 100 });
    await extractPackageZip(zip, cmdlineToolsDir(settings), 'cmdline-tools');
  }

  writeLicenses(root);

  const missing = [];
  if (!fs.existsSync(emulatorPath(settings))) missing.push('emulator');
  if (!fs.existsSync(adbPath(settings))) missing.push('platform-tools');
  if (missing.length) {
    const repoXml = await fetchText(REPO_XML);
    for (const pkg of missing) {
      const arc = findWindowsArchive(repoXml, pkg);
      if (!arc) throw new Error(`国内镜像中未找到 ${pkg} 的 Windows 安装包`);
      const message = `正在下载 ${pkg}（国内镜像）…`;
      report({ stage: 'components', message, percent: 0 });
      const zip = path.join(dataDir(), 'cache', path.basename(arc.url));
      if (!fs.existsSync(zip) || (arc.size && fs.statSync(zip).size !== arc.size)) {
        await downloadWithRetry(arc.url, zip, percent => report({ stage: 'components', message, percent }), arc.size);
      }
      report({ stage: 'components', message: `正在解压 ${pkg}…`, percent: 100 });
      const destDir = pkg === 'emulator' ? emulatorDir(settings) : platformToolsDir(settings);
      await extractPackageZip(zip, destDir, pkg);
    }
  }
  ensureImagesLink(settings);
  report({ stage: 'done', message: '依赖已全部安装', percent: 100 });
  return environmentStatus(settings);
}

function parseSysImgXml(xml) {
  const items = [];
  const pkgReg = /<remotePackage\b([^>]*)>([\s\S]*?)<\/remotePackage>/g;
  let match;
  while ((match = pkgReg.exec(xml))) {
    const attrs = match[1];
    const body = match[2];
    const pathMatch = attrs.match(/path="([^"]+)"/);
    if (!pathMatch) continue;
    const id = pathMatch[1];
    if (!id.startsWith('system-images;') || !id.includes('android-automotive')) continue;
    const parts = id.split(';');
    const api = (parts[1] || '').replace(/^android-/, '');
    const tag = parts[2] || '';
    const abi = parts[3] || '';
    const play = tag.includes('playstore');
    const nameMatch = body.match(/<display-name>([\s\S]*?)<\/display-name>/);
    const label = nameMatch ? nameMatch[1].trim() : `Android Automotive ${api}`;
    const sizeMatch = body.match(/<size>(\d+)<\/size>/);
    const size = Number(sizeMatch ? sizeMatch[1] : 0);
    items.push({ id, label, api, tag, abi, play, size });
  }
  return items;
}

function apiSortKey(api) {
  const m = String(api).replace(/^android-/, '').match(/^(\d+)(?:\.(\d+)|-ext(\d+))?/);
  return m ? Number(m[1]) * 1000 + Number(m[2] || m[3] || 0) : 0;
}

async function listImages(settings) {
  let all = BUILTIN_IMAGES.map(item => ({ ...item, play: item.tag.includes('playstore') }));
  let online = false;
  const collected = new Map();
  for (const url of SYS_IMG_REPOS) {
    try {
      const xml = await fetchText(url);
      online = true;
      for (const item of parseSysImgXml(xml)) {
        const prev = collected.get(item.id);
        if (!prev || (!prev.size && item.size)) collected.set(item.id, item);
      }
    } catch { /* 回退内置清单 */ }
  }
  if (collected.size) {
    all = [...collected.values()];
    // 官网清单含 arm64 与历史版本，仅保留常用 x86_64（Windows 推荐）
    all = all.filter(item => item.abi === 'x86_64');
    all.sort((a, b) => apiSortKey(b.api) - apiSortKey(a.api) || Number(b.play) - Number(a.play));
  }
  const imgRoot = imagesDir(settings);
  return all.map(item => ({
    ...item,
    installed: fs.existsSync(path.join(imgRoot, 'android-' + item.api.replace(/^android-/, ''), item.tag, item.abi, 'package.xml')),
    online,
  }));
}

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'COSI/1.0' }, timeout: 15000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchText(new URL(res.headers.location, url).toString()).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => resolve(body));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function remotePackages(xml, packageId) {
  const escaped = packageId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pathReg = new RegExp(`\\bpath="${escaped}"`);
  const pkgReg = /<remotePackage\b([^>]*)>([\s\S]*?)<\/remotePackage>/g;
  const result = [];
  let match;
  while ((match = pkgReg.exec(xml))) {
    if (!pathReg.test(match[1])) continue;
    const body = match[2];
    const channel = Number((body.match(/<channelRef ref="channel-(\d+)"/) || [])[1] || 0);
    result.push({ body, channel });
  }
  return result.sort((a, b) => a.channel - b.channel);
}

function findWindowsArchive(xml, pkgPath) {
  for (const pkg of remotePackages(xml, pkgPath)) {
    const archiveReg = /<archive>([\s\S]*?)<\/archive>/g;
    let match;
    while ((match = archiveReg.exec(pkg.body))) {
      if (!match[1].includes('<host-os>windows</host-os>')) continue;
      const url = (match[1].match(/<url>([^<]*)<\/url>/) || [])[1];
      const size = Number((match[1].match(/<size>(\d+)<\/size>/) || [])[1] || 0);
      if (url) return { url: `${REPO_BASE}/${url}`, size, channel: pkg.channel };
    }
  }
  return null;
}

function findSystemImageArchive(xml, imageId) {
  for (const pkg of remotePackages(xml, imageId)) {
    const url = (pkg.body.match(/<url>([^<]*)<\/url>/) || [])[1];
    const size = Number((pkg.body.match(/<size>(\d+)<\/size>/) || [])[1] || 0);
    if (url) return { url: `${SYS_IMG_BASE}/${url}`, size, body: pkg.body, channel: pkg.channel };
  }
  return null;
}

const REPO_NS = 'xmlns:ns2="http://schemas.android.com/repository/android/common/02" '
  + 'xmlns:ns3="http://schemas.android.com/repository/android/common/01" '
  + 'xmlns:ns4="http://schemas.android.com/repository/android/generic/01" '
  + 'xmlns:ns5="http://schemas.android.com/repository/android/generic/02" '
  + 'xmlns:ns6="http://schemas.android.com/sdk/android/repo/repository2/04" '
  + 'xmlns:ns7="http://schemas.android.com/sdk/android/repo/repository2/01" '
  + 'xmlns:ns8="http://schemas.android.com/sdk/android/repo/repository2/02" '
  + 'xmlns:ns9="http://schemas.android.com/sdk/android/repo/repository2/03" '
  + 'xmlns:ns10="http://schemas.android.com/sdk/android/repo/addon2/01" '
  + 'xmlns:ns11="http://schemas.android.com/sdk/android/repo/addon2/02" '
  + 'xmlns:ns12="http://schemas.android.com/sdk/android/repo/addon2/03" '
  + 'xmlns:ns13="http://schemas.android.com/sdk/android/repo/addon2/04" '
  + 'xmlns:ns14="http://schemas.android.com/sdk/android/repo/sys-img2/05" '
  + 'xmlns:ns15="http://schemas.android.com/sdk/android/repo/sys-img2/04" '
  + 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
  + 'xmlns:sys-img="http://schemas.android.com/sdk/android/repo/sys-img2/04"';

// avdmanager 只识别 <repository><localPackage> 格式，不能直接用远端 <package> 结构
function writePackageXml(dir, imageId, body) {
  const inner = body
    .replace(/<archives>[\s\S]*?<\/archives>/g, '')
    .replace(/<channelRef\b[^>]*\/>/g, '')
    .trim();
  const text = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<ns2:repository ${REPO_NS}><license id="android-sdk-license" type="text"/><license id="android-sdk-preview-license" type="text"/><localPackage path="${imageId}" obsolete="false">${inner}</localPackage></ns2:repository>\n`;
  fs.writeFileSync(path.join(dir, 'package.xml'), text, 'utf8');
}

// 兼容转换旧版本写出的 <package><path> 格式
function repairPackageXml(dir) {
  const file = path.join(dir, 'package.xml');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  const pathMatch = text.match(/<path>([^<]+)<\/path>/);
  if (!pathMatch) return; // 已是 repository 格式
  const imageId = pathMatch[1].trim();
  const inner = text
    .replace(/<\?xml[\s\S]*?\?>/, '')
    .replace(/<package\b[^>]*>/, '')
    .replace(/<\/package>/, '')
    .replace(/<path>[\s\S]*?<\/path>/, '')
    .replace(/<archives>[\s\S]*?<\/archives>/g, '')
    .replace(/<channelRef\b[^>]*\/>/g, '')
    .trim();
  writePackageXml(dir, imageId, inner);
  return;
}

function ensurePackageLicenses(dir) {
  const file = path.join(dir, 'package.xml');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('<uses-license') && !text.includes('<license id="android-sdk-preview-license"')) {
    const fixed = text.replace(/<localPackage\b/, '<license id="android-sdk-license" type="text"/><license id="android-sdk-preview-license" type="text"/><localPackage');
    fs.writeFileSync(file, fixed, 'utf8');
  }
}

async function installImage(settings, imageId, report = () => {}) {
  let found = null;
  for (const url of SYS_IMG_REPOS) {
    try {
      const xml = await fetchText(url);
      found = findSystemImageArchive(xml, imageId);
    } catch { /* 尝试下一个镜像清单 */ }
    if (found) break;
  }
  if (!found) throw new Error(`国内镜像中未找到系统镜像：${imageId}`);
  const message = '正在下载系统镜像（国内镜像）…';
  report({ message, percent: 0 });
  const zip = path.join(dataDir(), 'cache', path.basename(found.url));
  if (!fs.existsSync(zip) || (found.size && fs.statSync(zip).size !== found.size)) {
    await downloadWithRetry(found.url, zip, percent => report({ message, percent }), found.size);
  }
  const parts = imageId.split(';');
  const target = path.join(imagesDir(settings), parts[1], parts[2]);
  ensureDir(target);
  report({ message: '正在解压系统镜像…', percent: 100 });
  await extractZip(zip, target);
  const abiDir = path.join(target, parts[3] || 'x86_64');
  ensureDir(abiDir);
  writePackageXml(abiDir, imageId, found.body);
}

async function uninstallImage(settings, imageId) {
  const devices = loadState().devices.filter(d => d.imageId === imageId);
  if (devices.length) throw new Error(`已有设备使用此镜像（${devices.map(d => d.name).join('、')}），请先删除对应设备`);
  const parts = String(imageId || '').split(';');
  if (parts.length !== 4 || !parts[0].startsWith('system-images')) throw new Error('无效的镜像 ID');
  const abiDir = path.join(imagesDir(settings), parts[1], parts[2], parts[3]);
  fs.rmSync(abiDir, { recursive: true, force: true });
  return listImages(settings);
}

function isPortFree(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

async function allocatePort(settings, excludeId = '') {
  const used = new Set();
  for (const d of loadState().devices) {
    if (d.adbPort && d.id !== excludeId) {
      used.add(d.adbPort);
      used.add(d.adbPort + 1);
    }
  }
  // ADB Server 只自动发现 5555–5585 的奇数端口（前 16 个模拟器槽位），控制台端口上限为 5584
  for (let port = 5554; port <= 5584; port += 2) {
    if (used.has(port) || used.has(port + 1)) continue;
    // 同时检查控制台端口 port 与 ADB TCP 端口 port+1，避开 MuMuPlayer 等占用 5555 的软件
    if ((await isPortFree(port)) && (await isPortFree(port + 1))) return port;
  }
  throw new Error('没有可用的模拟器端口（5554–5584，ADB 自动发现范围）');
}

// gRPC bridge lets CockpitPilot inject VHAL properties on user-build AAOS images.
async function allocateGrpcPort(adbPort) {
  const used = new Set(loadState().devices.map(d => d.grpcPort).filter(Boolean));
  for (let port = (adbPort && adbPort + 1000) || 6554; port <= 7554; port++) {
    if (used.has(port)) continue;
    if (await isPortFree(port)) return port;
  }
  for (let port = 6554; port <= 7554; port++) {
    if (used.has(port)) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error('没有可用的模拟器 gRPC 端口');
}

function updateConfigIni(iniPath, values) {
  const existing = fs.existsSync(iniPath) ? fs.readFileSync(iniPath, 'utf8') : '';
  const lines = existing.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  const map = new Map();
  for (const line of lines) {
    const idx = line.indexOf('=');
    if (idx > 0) map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  for (const [key, value] of Object.entries(values)) map.set(key, String(value));
  const text = [...map.entries()].map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  fs.writeFileSync(iniPath, text, 'utf8');
}

// 按 AOSP device/generic/car/tools/create_avd_config.sh 官方格式直接生成 AVD，绕开已废弃且会联网卡住的 avdmanager
function writeAvdFiles(settings, id, input, name, api, tag, abi, abiDir) {
  const home = avdHome();
  const avdDir = ensureDir(path.join(home, `${id}.avd`));
  const width = Number(input.width) || 1408;
  const height = Number(input.height) || 792;
  const landscape = width >= height;
  const config = {
    'avd.ini.encoding': 'UTF-8',
    'AvdId': id,
    'avd.ini.displayname': name,
    'image.sysdir.1': abiDir.replace(/\\/g, '/').replace(/\/?$/, '/'),
    'abi.type': abi,
    'hw.cpu.arch': abi,
    'hw.cpu.ncore': Number(input.cpuCores) || 2,
    'hw.ramSize': Math.round((Number(input.ramGb) || 2) * 1024),
    'hw.lcd.width': width,
    'hw.lcd.height': height,
    'hw.lcd.density': Number(input.dpi) || 160,
    'hw.initialOrientation': landscape ? 'landscape' : 'portrait',
    'hw.device.manufacturer': 'google',
    'hw.device.name': 'hawk',
    'hw.device.hash2': 'MD5:1fdb01985c7b4d7c19ec309cc238b0f9',
    'tag.id': tag.includes('playstore') ? 'google_apis_playstore' : 'android-automotive',
    'tag.display': tag.includes('playstore') ? 'Google Play' : 'Automotive',
    'disk.dataPartition.size': '6442450944',
    'fastboot.forceChosenSnapshotBoot': 'no',
    'fastboot.forceColdBoot': 'no',
    'fastboot.forceFastBoot': 'yes',
    'hw.accelerometer': 'no',
    'hw.arc': 'false',
    'hw.audioInput': 'yes',
    'hw.audioOutput': 'yes',
    'hw.battery': 'no',
    'hw.camera.back': 'None',
    'hw.camera.front': 'None',
    'hw.dPad': 'no',
    'hw.gps': 'yes',
    'hw.gpu.enabled': 'yes',
    'hw.gpu.mode': 'swiftshader_indirect',
    'hw.keyboard': 'yes',
    'hw.keyboard.charmap': 'qwerty2',
    'hw.keyboard.lid': 'false',
    'hw.mainKeys': 'no',
    'hw.sdCard': 'no',
    'hw.sensors.orientation': 'no',
    'hw.sensors.proximity': 'no',
    'hw.trackBall': 'no',
    'runtime.network.latency': 'none',
    'runtime.network.speed': 'full',
    'cosi.display_name': name,
    'cosi.install_pinyin_ime': input.installPinyinIme === false ? 'no' : 'yes',
  };
  // 保留用户已有 AVD 的额外字段（如 userdata.img 路径等）
  const ini = path.join(avdDir, 'config.ini');
  const existing = fs.existsSync(ini) ? fs.readFileSync(ini, 'utf8') : '';
  const lines = existing.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  for (const line of lines) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      const key = line.slice(0, idx).trim();
      if (!(key in config)) config[key] = line.slice(idx + 1).trim();
    }
  }
  fs.writeFileSync(ini, Object.entries(config).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(home, `${id}.ini`),
    `avd.ini.encoding=UTF-8\npath=${avdDir}\npath.rel=avd/${id}.avd\n`, 'utf8');
}

async function createDevice(settings, input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('请输入设备名称');
  const imageId = String(input.imageId || '').trim();
  if (!imageId.includes('android-automotive')) throw new Error('请选择官方 AAOS 系统镜像');
  const id = 'cosi_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const parts = imageId.split(';');
  const api = parts[1] || '';
  const tag = parts[2] || '';
  const abi = parts[3] || 'x86_64';
  const abiDir = path.join(imagesDir(settings), api, tag, abi);
  if (!fs.existsSync(path.join(abiDir, 'package.xml'))) throw new Error('该镜像尚未下载，请先在「镜像」页面下载');
  repairPackageXml(abiDir);
  ensurePackageLicenses(abiDir);
  ensureImagesLink(settings);
  writeAvdFiles(settings, id, input, name, api, tag, abi, abiDir);
  const state = loadState();
  const device = {
    id, name, imageId, api, tag, abi,
    width: Number(input.width) || 1408,
    height: Number(input.height) || 792,
    dpi: Number(input.dpi) || 160,
    ramGb: Number(input.ramGb) || 2,
    cpuCores: Number(input.cpuCores) || 2,
    installPinyinIme: input.installPinyinIme !== false,
    adbPort: await allocatePort(settings),
    createdAt: new Date().toISOString(),
  };
  state.devices.push(device);
  saveState(state);
  return device;
}

async function updateDevice(settings, id, input) {
  const state = await reconcileDevices(settings);
  const device = state.devices.find(d => d.id === id);
  if (!device) throw new Error('设备不存在');
  if (runningProcess(id)) throw new Error('请先停止设备再编辑配置');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('请输入设备名称');
  const imageId = String(input.imageId || device.imageId).trim();
  if (!imageId.includes('android-automotive')) throw new Error('请选择官方 AAOS 系统镜像');
  const parts = imageId.split(';');
  const api = parts[1] || device.api;
  const tag = parts[2] || device.tag;
  const abi = parts[3] || device.abi || 'x86_64';
  const abiDir = path.join(imagesDir(settings), api, tag, abi);
  if (!fs.existsSync(path.join(abiDir, 'package.xml'))) throw new Error('该镜像尚未下载，请先在设置页下载');
  repairPackageXml(abiDir);
  ensurePackageLicenses(abiDir);
  ensureImagesLink(settings);
  writeAvdFiles(settings, id, {
    width: input.width ?? device.width,
    height: input.height ?? device.height,
    dpi: input.dpi ?? device.dpi,
    ramGb: input.ramGb ?? device.ramGb,
    cpuCores: input.cpuCores ?? device.cpuCores,
    installPinyinIme: input.installPinyinIme ?? device.installPinyinIme,
  }, name, api, tag, abi, abiDir);
  Object.assign(device, {
    name,
    imageId,
    api,
    tag,
    abi,
    width: Number(input.width) || device.width,
    height: Number(input.height) || device.height,
    dpi: Number(input.dpi) || device.dpi,
    ramGb: Number(input.ramGb) || device.ramGb,
    cpuCores: Number(input.cpuCores) || device.cpuCores,
    installPinyinIme: input.installPinyinIme === undefined
      ? (device.installPinyinIme !== false)
      : Boolean(input.installPinyinIme),
  });
  saveState(state);
  return device;
}

const processes = new Map();
const screenshots = new Map();
const externalNoted = new Map();
let procScan = { at: 0, list: [], portOwners: new Map() };

// 扫描系统里的 Android Emulator 进程与 ADB 端口监听，避免 COSI 重启或子进程记录失效后误判「未开机」
async function scanEmulatorProcesses(force = false) {
  const now = Date.now();
  if (!force && now - procScan.at < 2500) return procScan.list;
  const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `$procs = @(Get-CimInstance Win32_Process -Filter "Name='emulator.exe' OR Name='qemu-system-x86_64.exe'" | Select-Object ProcessId,ParentProcessId,Name,CommandLine); ` +
    `$conns = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { ($_.LocalPort -ge 5554 -and $_.LocalPort -le 5585) -or ($_.LocalPort -ge 15555 -and $_.LocalPort -le 19999) } | Select-Object LocalPort,OwningProcess); ` +
    `[pscustomobject]@{ procs = $procs; conns = $conns } | ConvertTo-Json -Compress -Depth 5`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  try {
    const { stdout } = await run(psExe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { timeout: 8000 });
    const data = JSON.parse(String(stdout || '').replace(/^\uFEFF/, '').trim() || '{}');
    let rows = data && data.procs ? data.procs : [];
    if (!Array.isArray(rows)) rows = [rows];
    let conns = data && data.conns ? data.conns : [];
    if (!Array.isArray(conns)) conns = [conns];
    const list = rows.filter(r => r && r.CommandLine && /-avd\s+(\S+)/i.test(r.CommandLine)).map(r => ({
      pid: Number(r.ProcessId),
      ppid: Number(r.ParentProcessId),
      name: String(r.Name || '').toLowerCase(),
      avd: (r.CommandLine.match(/-avd\s+(\S+)/i) || [])[1],
      port: Number((r.CommandLine.match(/-port\s+(\d+)/i) || [])[1]) || 0,
    })).filter(p => p.avd && p.avd.startsWith('cosi_'));
    const portOwners = new Map();
    for (const c of conns) {
      const port = Number(c.LocalPort);
      const pid = Number(c.OwningProcess);
      if (port && pid) portOwners.set(port, [...new Set([...(portOwners.get(port) || []), pid])]);
    }
    procScan = { at: now, list, portOwners };
  } catch {
    // 扫描失败时沿用上一次结果，避免状态抖动
  }
  return procScan.list;
}

// 只清理占用目标端口且属于指定 AVD 的 COSI 残留进程；其他 COSI 设备/实例与 MuMu 一律不碰
async function killCosiPortProcesses(ports, label, avdId = '') {
  if (!avdId) return new Set();
  const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  const killed = new Set();
  for (const port of ports) {
    for (const pid of procScan.portOwners.get(port) || []) {
      const owner = procScan.list.find(p => p.pid === Number(pid));
      if (!owner || owner.avd !== avdId) continue;
      await run(taskkill, ['/PID', String(pid), '/T', '/F'], { allowFailure: true, timeout: 5000 });
      killed.add(pid);
      logLine(`${label}: killed port ${port} owner pid ${pid} (avd ${avdId})`);
    }
  }
  return killed;
}

function runningProcess(id) {
  const child = processes.get(id);
  if (child && child.exitCode === null && !child.killed) return child;
  const ext = procScan.list.find(p => p.avd === id);
  if (ext) return { pid: ext.pid, port: ext.port, external: true, exitCode: null, killed: false };
  return null;
}

function runningProcesses() {
  const result = [...processes.entries()]
    .filter(([, child]) => child && child.exitCode === null && !child.killed)
    .map(([id, child]) => ({ id, pid: child.pid, port: (procScan.list.find(p => p.avd === id) || {}).port || 0 }));
  const seen = new Set(result.map(r => r.id));
  for (const p of procScan.list) {
    if (p.name !== 'emulator.exe' || seen.has(p.avd)) continue;
    result.push({ id: p.avd, pid: p.pid, port: p.port });
    seen.add(p.avd);
  }
  return result;
}

async function startDevice(settings, id) {
  await scanEmulatorProcesses(true);
  const state = await reconcileDevices(settings);
  let portChanged = false;
  for (const d of state.devices) {
    const p = procScan.list.find(x => x.avd === d.id && x.name === 'emulator.exe');
    if (p && p.port && p.port !== d.adbPort) { d.adbPort = p.port; portChanged = true; }
  }
  if (portChanged) saveState(state);
  const device = state.devices.find(d => d.id === id);
  if (!device) throw new Error('设备不存在');
  if (runningProcess(id)) {
    const p = procScan.list.find(x => x.avd === id && x.name === 'emulator.exe') || procScan.list.find(x => x.avd === id);
    if (p && p.port && p.port !== device.adbPort) {
      logLine(`startDevice reuse: ${id} port ${device.adbPort} -> ${p.port}`);
      device.adbPort = p.port; saveState(state);
    } else {
      logLine(`startDevice reuse: ${id} port ${device.adbPort}`);
    }
    return { started: true, already: true, adbPort: (p && p.port) || device.adbPort };
  }
  // 启动前检查目标端口：若被 COSI 残留模拟器占用则先杀掉，避免端口漂移或同 AVD 双开
  if (device.adbPort) {
    const cleaned = await killCosiPortProcesses([device.adbPort, device.adbPort + 1], 'startDevice precheck', id);
    if (cleaned.size) await scanEmulatorProcesses(true);
  }
  if (!fs.existsSync(emulatorPath(settings))) throw new Error('模拟器组件尚未安装，请先完成环境准备');
  let port = device.adbPort;
  // 已有端口若被其他软件（如 MuMuPlayer 占用 5555）抢占，启动时自动改分配空闲端口
  if (!port || !(await isPortFree(port)) || !(await isPortFree(port + 1))) {
    port = await allocatePort(settings, id);
  }
  if (port !== device.adbPort) { device.adbPort = port; saveState(state); }
  const grpcPort = device.grpcPort && await isPortFree(device.grpcPort) ? device.grpcPort : await allocateGrpcPort(port);
  device.grpcPort = grpcPort;
  saveState(state);
  // lavapipe（Mesa 3D 软件渲染）：无主机 GPU 时唯一能正常编译 Google Maps Filament 着色器的后端，
  // swiftshader_indirect / swangle / software 均会触发 imp_materials_with_fog 着色器链接失败并反复 SIGABRT
  const child = spawn(emulatorPath(settings), ['-avd', id, '-port', String(port), '-grpc', String(grpcPort), '-no-snapshot-load', '-no-boot-anim', '-gpu', 'lavapipe'], {
    env: buildEnv(settings),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const feed = c => { log = (log + c.toString('utf8')).slice(-4000); };
  child.stdout.on('data', feed);
  child.stderr.on('data', feed);
  child.on('error', () => processes.delete(id));
  child.on('close', () => processes.delete(id));
  processes.set(id, child);
  logLine(`startDevice spawn: ${id} pid ${child.pid} port ${port}`);
  // 启动完成后后台安装拼音输入法、清理缓存并关闭已启动应用回到桌面，不阻塞启动界面
  const installPinyin = device.installPinyinIme !== false;
  void (async () => {
    try {
      if (await waitAdbBoot(adbPath(settings), port, 180000)) {
        await ensurePinyinIme(settings, port, installPinyin);
        await clearDeviceCaches(settings, port);
        await closeOpenAppsAndGoHome(settings, port);
      }
    } catch (err) {
      logLine(`post-start: ${err.message}`);
    }
  })();
  return { started: true, adbPort: port, grpcPort };
}

async function stopDevice(settings, id) {
  screenshots.delete(id);
  await scanEmulatorProcesses(true);
  const state = loadState();
  const device = state.devices.find(d => d.id === id);
  const adb = adbPath(settings);
  const child = runningProcess(id);
  const matched = procScan.list.filter(p => p.avd === id);
  const actualPort = (matched.find(p => p.name === 'emulator.exe') || matched[0])?.port || device?.adbPort || 0;
  // 关闭前清理整台实例缓存，避免下次启动残留损坏的着色器/渲染缓存
  if (actualPort) await clearDeviceCaches(settings, actualPort);
  // 仅当该设备确实由 COSI 启动时才发送 emu kill，避免端口被其他软件占用时误发命令
  if (child && actualPort && fs.existsSync(adb)) {
    await run(adb, ['-s', `emulator-${actualPort}`, 'emu', 'kill'], { allowFailure: true, timeout: 4000 });
  }
  if (child && typeof child.once === 'function' && child.pid) {
    const pid = child.pid;
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try { process.kill(pid); } catch { /* ignore */ }
        resolve();
      }, 2500);
      child.once('close', () => { clearTimeout(timer); resolve(); });
    });
  }
  // emulator.exe 可能先退出而遗留 qemu-system-x86_64 子进程；同时清理同 AVD 的重复实例与占用端口的 COSI 进程
  const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  const pids = new Set(matched.map(p => p.pid));
  if (child && child.pid) pids.add(child.pid);
  const ports = new Set();
  if (device && device.adbPort) { ports.add(device.adbPort); ports.add(device.adbPort + 1); }
  if (actualPort) { ports.add(actualPort); ports.add(actualPort + 1); }
  const portKilled = await killCosiPortProcesses([...ports], 'stopDevice port cleanup', id);
  for (const pid of portKilled) pids.add(pid);
  for (const pid of pids) {
    if (portKilled.has(pid)) continue;
    await run(taskkill, ['/PID', String(pid), '/T', '/F'], { allowFailure: true, timeout: 5000 });
  }
  logLine(`stopDevice: ${id} port ${actualPort} killed ${[...pids].join(',') || 'none'}`);
  processes.delete(id);
  return { stopped: true };
}

async function screenshot(settings, device) {
  const adb = adbPath(settings);
  if (!device || !device.adbPort || !fs.existsSync(adb)) return '';
  const result = await run(adb, ['-s', `emulator-${device.adbPort}`, 'exec-out', 'screencap', '-p'], {
    allowFailure: true,
    binary: true,
    timeout: 5000,
  });
  if (result.code === 0 && Buffer.isBuffer(result.stdout) && result.stdout.length > 100) {
    // 校验 PNG 文件头，避免端口冲突时抓到别的设备/错误文本导致前端显示破图
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (result.stdout.subarray(0, 8).equals(pngMagic)) return result.stdout.toString('base64');
  }
  return '';
}

function parseIniFile(file) {
  const map = {};
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return map;
}

// 从 avd 目录恢复 state.json 中缺失的设备：即使配置文件被重置或进程异常退出，重开 COSI 也能自动加载
async function reconcileDevices(settings) {
  const state = loadState();
  const known = new Set(state.devices.map(d => d.id));
  const home = avdHome();
  let changed = false;
  for (const entry of fs.readdirSync(home)) {
    if (!entry.endsWith('.ini')) continue;
    const id = entry.slice(0, -4);
    if (known.has(id)) continue;
    const cfg = parseIniFile(path.join(home, `${id}.avd`, 'config.ini'));
    if (!cfg['image.sysdir.1']) continue;
    const parts = cfg['image.sysdir.1'].replace(/\\/g, '/').replace(/\/$/, '').split('/');
    const abi = parts.pop() || 'x86_64';
    const tag = parts.pop() || 'android-automotive-playstore';
    const api = parts.pop() || '';
    state.devices.push({
      id,
      name: cfg['cosi.display_name'] || cfg['avd.ini.displayname'] || id,
      imageId: api ? `system-images;${api};${tag};${abi}` : '',
      api,
      tag,
      abi,
      width: Number(cfg['hw.lcd.width']) || 1408,
      height: Number(cfg['hw.lcd.height']) || 792,
      dpi: Number(cfg['hw.lcd.density']) || 160,
      ramGb: Math.round((Number(cfg['hw.ramSize']) || 2048) / 1024),
      cpuCores: Number(cfg['hw.cpu.ncore']) || 2,
      installPinyinIme: cfg['cosi.install_pinyin_ime'] !== 'no',
      adbPort: 0,
      createdAt: new Date().toISOString(),
      restored: true,
    });
    known.add(id);
    changed = true;
  }
  if (!changed) return state;
  const used = new Set(state.devices.filter(d => d.adbPort).map(d => d.adbPort));
  for (const device of state.devices) {
    if (device.adbPort) continue;
    for (let port = 5554; port <= 5584; port += 2) {
      if (used.has(port) || used.has(port + 1)) continue;
      if (!(await isPortFree(port)) || !(await isPortFree(port + 1))) continue;
      device.adbPort = port;
      used.add(port);
      used.add(port + 1);
      break;
    }
  }
  saveState(state);
  return state;
}

async function deviceStatuses(settings) {
  await reconcileDevices(settings);
  await scanEmulatorProcesses();
  const state = loadState();
  let changed = false;
  for (const d of state.devices) {
    const p = procScan.list.find(x => x.avd === d.id && x.name === 'emulator.exe');
    if (p && p.port && p.port !== d.adbPort) {
      logLine(`port corrected: ${d.name} (${d.id}) ${d.adbPort} -> ${p.port}`);
      d.adbPort = p.port; changed = true;
    }
  }
  if (changed) saveState(state);
  return Promise.all(state.devices.map(async d => {
    const p = procScan.list.find(x => x.avd === d.id && x.name === 'emulator.exe');
    const running = Boolean(runningProcess(d.id));
    const adbPort = (p && p.port) || d.adbPort || 0;
    if (running && !processes.has(d.id) && Date.now() - (externalNoted.get(d.id) || 0) > 30000) {
      externalNoted.set(d.id, Date.now());
      logLine(`external running detected: ${d.name} (${d.id}) port ${adbPort} pid ${p ? p.pid : 0}`);
    }
    screenshots.delete(d.id);
    return {
      ...d,
      running,
      adbPort,
      adbTcpPort: adbPort ? adbPort + 1 : 0,
      guestIp: '10.0.2.15',
      hostIp: '10.0.2.2',
      // 不实时抓取 screencap，避免频繁帧缓冲读回拖挂核显下的模拟器；前端固定显示默认车机占位图
      screenshot: '',
    };
  }));
}

async function deleteDevice(settings, id) {
  await stopDevice(settings, id);
  const state = await reconcileDevices(settings);
  state.devices = state.devices.filter(d => d.id !== id);
  if (state.runtime && Array.isArray(state.runtime.devices)) {
    state.runtime.devices = state.runtime.devices.filter(d => d.id !== id);
  }
  saveState(state);
  fs.rmSync(path.join(avdHome(), `${id}.avd`), { recursive: true, force: true });
  return { deleted: true };
}

// ---- 中文输入：内置 AOSP 拼音输入法，按设备选项自动安装并设为实例默认输入法 ----
const PINYIN_IME_PKG = 'com.android.inputmethod.pinyin';
const PINYIN_IME_ID = 'com.android.inputmethod.pinyin/.PinyinIME';
const DEFAULT_IME = 'com.google.android.apps.automotive.inputmethod/.InputMethodService';
const LEGACY_ADB_KEYBOARD_IME = 'com.android.adbkeyboard/.AdbIME';

async function waitAdbBoot(adb, serial, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], {
      allowFailure: true, timeout: 5000,
    });
    if (String(res.stdout || '').trim() === '1') return true;
    await new Promise(r => setTimeout(r, 1500));
  }
  return false;
}

function pinyinImeApk() {
  const bundled = path.join(__dirname, '..', 'build', 'PinyinIME.apk');
  const target = path.join(dataDir(), 'runtime', 'PinyinIME.apk');
  if (fs.existsSync(bundled)) {
    if (!fs.existsSync(target) || fs.statSync(target).size !== fs.statSync(bundled).size) {
      ensureDir(path.dirname(target));
      fs.copyFileSync(bundled, target);
    }
  }
  return fs.existsSync(target) ? target : (fs.existsSync(bundled) ? bundled : '');
}

// ---- 实例缓存清理：启动完成后与关闭前清理整台模拟器的应用缓存，避免着色器/渲染缓存损坏导致崩溃 ----
async function clearDeviceCaches(settings, port) {
  const adb = adbPath(settings);
  if (!port || !fs.existsSync(adb)) return false;
  const serial = `emulator-${port}`;
  const boot = await run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], {
    allowFailure: true, timeout: 5000,
  });
  if (String(boot.stdout || '').trim() !== '1') return false;
  // trim-caches 清理所有应用的 cache 目录；Maps 的着色器/渲染缓存额外用 pm clear 彻底重置
  for (const args of [
    ['shell', 'pm', 'trim-caches', '0'],
    ['shell', 'pm', 'clear', 'com.google.android.apps.maps'],
  ]) {
    await run(adb, ['-s', serial, ...args], { allowFailure: true, timeout: 20000 });
  }
  // 拼音输入法的安装、启用状态与用户词库（databases/files）不受缓存清理影响；
  // 清理后复核并恢复其默认输入法状态，确保启动时与关闭时清缓存都不会影响中文输入
  const users = await runningUserIds(adb, serial);
  const driverUid = users.includes(10) ? 10 : users[users.length - 1];
  const imePkg = await run(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', '--user', String(driverUid), PINYIN_IME_PKG], {
    allowFailure: true, timeout: 8000,
  });
  const imeInstalled = String(imePkg.stdout || '').includes(PINYIN_IME_PKG);
  if (imeInstalled) {
    await run(adb, ['-s', serial, 'shell', 'ime', 'enable', PINYIN_IME_ID], {
      allowFailure: true, timeout: 8000,
    });
    await run(adb, ['-s', serial, 'shell', 'ime', 'set', PINYIN_IME_ID], {
      allowFailure: true, timeout: 8000,
    });
  }
  logLine(`clearDeviceCaches ${serial}: done${imeInstalled ? ' (PinyinIME preserved)' : ''}`);
  return true;
}

// ---- 启动后关闭实例中已启动的应用并回到桌面，避免默认进入地图等应用 ----
const HOME_KEEP_PACKAGES = new Set([
  'com.android.inputmethod.pinyin',
  'com.android.car.stub.launcher',
  'com.android.car.carlauncher',
  'com.android.car.cluster.home',
  'com.android.systemui',
]);

async function closeOpenAppsAndGoHome(settings, port) {
  const adb = adbPath(settings);
  if (!port || !fs.existsSync(adb)) return false;
  const serial = `emulator-${port}`;
  const boot = await run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], {
    allowFailure: true, timeout: 5000,
  });
  if (String(boot.stdout || '').trim() !== '1') return false;

  const users = await runningUserIds(adb, serial);
  const driverUid = users.includes(10) ? 10 : users[users.length - 1];
  const pkgs = new Set();
  // 最近任务中的应用
  const recents = await run(adb, ['-s', serial, 'shell', 'dumpsys', 'activity', 'recents'], {
    allowFailure: true, timeout: 8000,
  });
  const recentRe = /A=\d+:([a-zA-Z0-9_.-]+)/g;
  let m;
  while ((m = recentRe.exec(String(recents.stdout || '')))) pkgs.add(m[1]);
  // 第三方应用
  for (const uid of users) {
    const list = await run(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', '-3', '--user', String(uid)], {
      allowFailure: true, timeout: 8000,
    });
    for (const line of String(list.stdout || '').split(/\r?\n/)) {
      const pkg = line.replace(/^package:/, '').trim();
      if (pkg) pkgs.add(pkg);
    }
  }
  // AAOS 桌面卡片会自动拉起这些预装应用
  for (const pkg of ['com.google.android.apps.maps', 'com.android.car.media']) pkgs.add(pkg);

  let stopped = 0;
  for (const pkg of pkgs) {
    if (HOME_KEEP_PACKAGES.has(pkg)) continue;
    await run(adb, ['-s', serial, 'shell', 'am', 'force-stop', pkg], {
      allowFailure: true, timeout: 5000,
    });
    stopped++;
  }
  await run(adb, ['-s', serial, 'shell', 'am', 'start', '--user', String(driverUid), '-n', 'com.android.car.stub.launcher/.StubHome'], {
    allowFailure: true, timeout: 8000,
  });
  logLine(`closeOpenAppsAndGoHome ${serial}: stopped ${stopped} packages, home`);
  return true;
}

const pinyinInflight = new Set();

async function currentInputMethod(adb, serial) {
  const res = await run(adb, ['-s', serial, 'shell', 'settings', 'get', 'secure', 'default_input_method'], {
    allowFailure: true, timeout: 8000,
  });
  return String(res.stdout || '').trim();
}

async function runningUserIds(adb, serial) {
  const res = await run(adb, ['-s', serial, 'shell', 'pm', 'list', 'users'], {
    allowFailure: true, timeout: 8000,
  });
  const ids = [];
  const re = /UserInfo\{(\d+):[^}]*\}\s*running/g;
  let m;
  while ((m = re.exec(String(res.stdout || '')))) ids.push(Number(m[1]));
  return ids.length ? ids : [0];
}

// 实例启动后按设备选项自动安装内置 AOSP 拼音输入法并设为默认输入法
async function ensurePinyinIme(settings, port, enabled = true) {
  const adb = adbPath(settings);
  if (!port || !fs.existsSync(adb)) return false;
  const serial = `emulator-${port}`;
  if (pinyinInflight.has(serial)) return false;
  pinyinInflight.add(serial);
  try {
    // 调用方已等待开机完成；这里只做短检查，避免轮询补装时阻塞主流程
    if (!(await waitAdbBoot(adb, serial, 5000))) return false;
    const current = await currentInputMethod(adb, serial);
    if (!enabled) {
      if (current === LEGACY_ADB_KEYBOARD_IME || current === PINYIN_IME_ID) {
        await run(adb, ['-s', serial, 'shell', 'ime', 'set', DEFAULT_IME], {
          allowFailure: true, timeout: 8000,
        });
        await run(adb, ['-s', serial, 'shell', 'ime', 'disable', LEGACY_ADB_KEYBOARD_IME], {
          allowFailure: true, timeout: 8000,
        });
        logLine(`pinyinIme ${serial}: disabled ime=${await currentInputMethod(adb, serial)}`);
      }
      return true;
    }
    const apk = pinyinImeApk();
    if (!apk) {
      logLine('pinyinIme: PinyinIME.apk not found');
      return false;
    }
    const users = await runningUserIds(adb, serial);
    for (const uid of users) {
      const list = await run(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', '--user', String(uid), PINYIN_IME_PKG], {
        allowFailure: true, timeout: 8000,
      });
      if (!String(list.stdout || '').includes(PINYIN_IME_PKG)) {
        const res = await run(adb, ['-s', serial, 'install', '-r', '--user', String(uid), apk], {
          allowFailure: true, timeout: 60000,
        });
        logLine(`pinyinIme install ${serial} user ${uid}: ${`${res.stdout || ''} ${res.stderr || ''}`.trim()}`);
      }
    }
    if (current === LEGACY_ADB_KEYBOARD_IME) {
      await run(adb, ['-s', serial, 'shell', 'ime', 'disable', LEGACY_ADB_KEYBOARD_IME], {
        allowFailure: true, timeout: 8000,
      });
    }
    const en = await run(adb, ['-s', serial, 'shell', 'ime', 'enable', PINYIN_IME_ID], {
      allowFailure: true, timeout: 8000,
    });
    const set = await run(adb, ['-s', serial, 'shell', 'ime', 'set', PINYIN_IME_ID], {
      allowFailure: true, timeout: 8000,
    });
    const after = await currentInputMethod(adb, serial);
    const ok = after === PINYIN_IME_ID;
    logLine(`pinyinIme ${serial}: ${ok ? 'ready' : 'failed'} users=${users.join(',')} ime=${after} ${`${en.stderr || ''} ${set.stderr || ''}`.trim()}`);
    return ok;
  } finally {
    pinyinInflight.delete(serial);
  }
}

module.exports = {
  CMDLINE_TOOLS_URL,
  JDK_URL,
  dataDir,
  loadState,
  saveState,
  writeRuntimeState,
  clearRuntimeState,
  logLine,
  defaultSettings,
  sdkRoot,
  cmdlineToolsDir,
  emulatorDir,
  platformToolsDir,
  imagesDir,
  ensureImagesLink,
  buildEnv,
  run,
  adbPath,
  environmentStatus,
  prepareEnvironment,
  listImages,
  installImage,
  uninstallImage,
  createDevice,
  updateDevice,
  allocatePort,
  isPortFree,
  startDevice,
  stopDevice,
  deviceStatuses,
  deleteDevice,
  runningProcess,
  runningProcesses,
  scanEmulatorProcesses,
  killCosiPortProcesses,
  clearDeviceCaches,
  closeOpenAppsAndGoHome,
  ensurePinyinIme,
  emulatorPortOwners: () => procScan.portOwners,
};
