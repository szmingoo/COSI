'use strict';

// 统一打包入口：递增版本 -> 构建前端 -> 打包 Windows 安装包 -> 清理中间目录
// 所有产物固定输出到 release 目录，严禁输出到其他位置
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const releaseDir = path.join(root, 'release');
const builderConfig = path.join(root, 'electron-builder.yml');

function fail(message) {
  console.error(`[build-release] ${message}`);
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  });
  if (result.error) fail(`${command} 执行失败: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(' ')} 退出码 ${result.status}`);
}

// 1. 版本递增
require('./bump-version.cjs');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

// 2. 校验输出目录配置，防止产物落到 release 之外
const config = fs.readFileSync(builderConfig, 'utf8');
if (!/^\s*output:\s*release\s*$/m.test(config)) {
  fail('electron-builder.yml 的 directories.output 必须为 release');
}

// 3. 构建前端并打包（不传递任何输出目录覆盖参数）
run('npm', ['run', 'build']);
run('node', [path.join(root, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js'), '--win', '--x64']);

// 4. 清理打包中间目录，只保留最终产物
for (const name of ['win-unpacked', 'win-unpacked.tmp']) {
  const dir = path.join(releaseDir, name);
  if (!fs.existsSync(dir)) continue;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
  } catch (err) {
    console.warn(`[build-release] 无法清理中间目录 ${name}: ${err.message}`);
  }
}

// 5. 校验最终产物
const installer = path.join(releaseDir, `COSI-Setup-${version}.exe`);
if (!fs.existsSync(installer) || fs.statSync(installer).size === 0) {
  fail(`未找到打包产物 ${installer}`);
}
console.log(`[build-release] 完成，产物：${installer}`);
console.log(`[build-release] release 目录内容：${fs.readdirSync(releaseDir).join(', ')}`);
