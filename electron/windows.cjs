'use strict';

const { execFile } = require('child_process');
const path = require('path');

// 将 COSI 启动的模拟器窗口按网格平铺排列到主屏工作区（不影响 MuMu 等其他厂商窗口）
function arrangeEmulatorWindows(pids) {
  if (!Array.isArray(pids) || !pids.length) return Promise.resolve(0);
  const roots = pids.filter(p => Number.isInteger(p) && p > 0);
  if (!roots.length) return Promise.resolve(0);

  const script = `
$roots = @(${roots.join(',')})
$procs = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name)
$allowed = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($r in $roots) { [void]$allowed.Add([int]$r) }
for ($i = 0; $i -lt 8; $i++) {
  $added = 0
  foreach ($p in $procs) {
    if ($allowed.Contains([int]$p.ParentProcessId) -and -not $allowed.Contains([int]$p.ProcessId)) {
      [void]$allowed.Add([int]$p.ProcessId); $added++
    }
  }
  if ($added -eq 0) { break }
}
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class CosiWinArrange {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool repaint);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static IntPtr[] Find(HashSet<int> pids) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!pids.Contains((int)pid)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      RECT r; GetWindowRect(h, out r);
      if (sb.Length > 0 && (r.Right - r.Left) > 200 && (r.Bottom - r.Top) > 150) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list.ToArray();
  }
}
"@
Add-Type -AssemblyName System.Windows.Forms
$handles = [CosiWinArrange]::Find($allowed)
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$n = $handles.Length
if ($n -eq 0) { Write-Output 0; exit }
$cols = [int][Math]::Ceiling([Math]::Sqrt($n))
$rows = [int][Math]::Ceiling($n / [double]$cols)
$gap = 8
$cw = [int](($wa.Width - $gap * ($cols + 1)) / $cols)
$ch = [int](($wa.Height - $gap * ($rows + 1)) / $rows)
for ($i = 0; $i -lt $n; $i++) {
  $c = $i % $cols; $r = [int][Math]::Floor($i / $cols)
  $x = $wa.X + $gap + $c * ($cw + $gap)
  $y = $wa.Y + $gap + $r * ($ch + $gap)
  [void][CosiWinArrange]::ShowWindow($handles[$i], 9)
  [void][CosiWinArrange]::MoveWindow($handles[$i], $x, $y, $cw, $ch, $true)
}
Write-Output $n
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(psExe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 20000, windowsHide: true }, (err, stdout) => {
        if (err) return reject(err);
        const lines = String(stdout || '').trim().split(/\r?\n/);
        resolve(Number(lines[lines.length - 1]) || 0);
      });
  });
}

// 将 Android Emulator 的窗口标题中的 AVD 内部 ID 替换为 COSI 设备名称
function syncEmulatorTitle(name, port, pids = []) {
  const title = String(name || '').trim();
  const p = Number(port) || 0;
  if (!title || !p) return Promise.resolve(0);
  const escaped = title.replace(/'/g, "''");
  const allowed = (Array.isArray(pids) ? pids : []).filter(x => Number.isInteger(x) && x > 0);
  const pidSet = `@(${allowed.join(',')})`;
  const script = `
$name = '${escaped}'
$port = ${p}
$suffix = ':' + $port
$target = 'Android Emulator - ' + $name + ':' + $port
$allowed = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($id in ${pidSet}) { [void]$allowed.Add([int]$id) }
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class CosiTitleSync {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SetWindowText(IntPtr h, string s);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static int Apply(HashSet<int> pids, string portSuffix, string target) {
    int n = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      var t = sb.ToString();
      var byPid = pids.Count > 0 && pids.Contains((int)pid);
      RECT r; GetWindowRect(h, out r);
      var big = (r.Right - r.Left) > 200 && (r.Bottom - r.Top) > 150;
      if (t.Length > 0 && big && (byPid || (t.StartsWith("Android Emulator - ") && t.EndsWith(portSuffix))) && t != target) {
        if (SetWindowText(h, target)) n++;
      }
      return true;
    }, IntPtr.Zero);
    return n;
  }
}
"@
Write-Output ([CosiTitleSync]::Apply($allowed, $suffix, $target))
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(psExe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 10000, windowsHide: true }, (err, stdout) => {
        if (err) return reject(err);
        const lines = String(stdout || '').trim().split(/\r?\n/);
        resolve(Number(lines[lines.length - 1]) || 0);
      });
  });
}

module.exports = { arrangeEmulatorWindows, syncEmulatorTitle };
