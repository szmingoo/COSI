'use strict';

// 每次打包前把补丁版本号 +1（1.0.1 -> 1.0.2），保证 release 目录下产物版本递增
const fs = require('fs');
const path = require('path');

const pkgPath = path.join(__dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const parts = String(pkg.version || '1.0.0').split('.').map(Number);
while (parts.length < 3) parts.push(0);
parts[2] = (parts[2] || 0) + 1;
pkg.version = parts.slice(0, 3).join('.');
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
console.log(`version bumped to ${pkg.version}`);
