import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowDownAZ, ArrowDownUp, CarFront, Check, ChevronDown, Clock, Columns2, Copy, Cpu, Download,
  HardDrive, Info, Keyboard, Layers, LayoutGrid, List, ListOrdered, Loader2, Minus, Monitor, MoreHorizontal, Network, Pencil, Play, Plus, Power,
  RefreshCw, Search, Settings, Square, Trash2, X,
} from 'lucide-react';
import { api } from './api';
import type { Device, EnvStatus, ForwardInfo, ImageOption, NewDeviceInput, Progress, Settings as AppSettings } from './types';

const VERSION_MAP: Record<string, string> = {
  '36.1': '16', '35-ext15': '15', '34-ext9': '14', '33': '13',
  '32': '12', '30': '11', '29': '10', '28': '9',
};
function androidVersion(apiLevel: string) {
  const key = String(apiLevel || '').replace(/^android-/, '');
  return VERSION_MAP[key] || key.replace(/-\w+$/, '');
}
function formatSize(bytes?: number) {
  if (!bytes) return '';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

const RESOLUTIONS = [
  { label: '1408 × 792（推荐 · 中控横屏）', width: 1408, height: 792, dpi: 160 },
  { label: '1080 × 600（AAOS 横屏）', width: 1080, height: 600, dpi: 160 },
  { label: '1024 × 768（1024p 横屏）', width: 1024, height: 768, dpi: 160 },
  { label: '800 × 1280（竖屏）', width: 800, height: 1280, dpi: 160 },
  { label: '1280 × 1606（大竖屏）', width: 1280, height: 1606, dpi: 160 },
];

function CarThumbnail({ seed }: { seed: string }) {
  // 按设备 ID 生成稳定随机色，避免状态轮询时颜色闪烁
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const base = `hsl(${hue} 45% 80%)`;
  const soft = `hsl(${hue} 65% 93%)`;
  const ink = `hsl(${hue} 38% 38%)`;
  return (
    <div className="thumb-placeholder" style={{ background: base }}>
      <svg viewBox="0 0 240 140" width="100%" height="100%" aria-hidden="true">
        <circle cx="206" cy="20" r="46" fill={soft} opacity="0.35" />
        <circle cx="26" cy="126" r="34" fill={ink} opacity="0.06" />
        <rect x="18" y="16" width="204" height="108" rx="11" fill={soft} opacity="0.5"
          stroke={ink} strokeOpacity="0.28" strokeWidth="2" />
        <rect x="28" y="26" width="42" height="24" rx="5" fill={soft} opacity="0.75"
          stroke={ink} strokeOpacity="0.22" />
        <rect x="170" y="26" width="42" height="24" rx="5" fill={soft} opacity="0.75"
          stroke={ink} strokeOpacity="0.22" />
        <path d="M42 38h14M180 38h14" stroke={ink} strokeOpacity="0.3" strokeWidth="2" strokeLinecap="round" />
        {/* 车头轮廓 */}
        <path d="M60 94l7-19c2-6 7-10 14-10h78c7 0 12 4 14 10l7 19z"
          fill={soft} opacity="0.85" stroke={ink} strokeOpacity="0.55" strokeWidth="2.2" strokeLinejoin="round" />
        <path d="M78 69l5-10h74l5 10z" fill={ink} opacity="0.14" />
        <path d="M70 86h100" stroke={ink} strokeOpacity="0.3" strokeWidth="1.8" strokeLinecap="round" />
        <rect x="66" y="80" width="13" height="5" rx="2.5" fill={ink} opacity="0.35" />
        <rect x="161" y="80" width="13" height="5" rx="2.5" fill={ink} opacity="0.35" />
        <circle cx="82" cy="96" r="8" fill={ink} opacity="0.4" />
        <circle cx="158" cy="96" r="8" fill={ink} opacity="0.4" />
        {/* 路面 */}
        <path d="M36 112h168" stroke={ink} strokeOpacity="0.25" strokeWidth="3" strokeLinecap="round" />
        <path d="M96 112h48" stroke={soft} strokeOpacity="0.9" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<'devices' | 'settings'>('devices');
  const [devices, setDevices] = useState<Device[]>([]);
  const [env, setEnv] = useState<EnvStatus | null>(null);
  const [envProgress, setEnvProgress] = useState<Progress | null>(null);
  const [envError, setEnvError] = useState('');
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'time' | 'number' | 'name'>('time');
  const [sortDesc, setSortDesc] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'card' | 'list'>('card');
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMoreOpen, setBatchMoreOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('1.0.1');
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [images, setImages] = useState<ImageOption[]>([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [downloading, setDownloading] = useState<(Progress & { imageId: string }) | null>(null);
  const [imageError, setImageError] = useState('');
  const [form, setForm] = useState<NewDeviceInput>({
    name: '', imageId: '', width: 1408, height: 792, dpi: 160, ramGb: 2, cpuCores: 2,
  });
  const [createError, setCreateError] = useState('');
  const [settings, setSettings] = useState<AppSettings>({
    sdkRoot: '', javaHome: '', cmdlineToolsPath: '', emulatorPath: '', platformToolsPath: '', imagesPath: '', repoBase: '', chineseInput: true,
  });
  const [forwards, setForwards] = useState<ForwardInfo[]>([]);
  const [forwardDeviceId, setForwardDeviceId] = useState<string | null>(null);
  const [forwardGuestPort, setForwardGuestPort] = useState('8080');
  const [forwardLanPort, setForwardLanPort] = useState('');
  const [forwardError, setForwardError] = useState('');
  const [forwardBusy, setForwardBusy] = useState(false);
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [inputDeviceId, setInputDeviceId] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [inputBusy, setInputBusy] = useState(false);
  const [inputError, setInputError] = useState('');
  const [toast, setToast] = useState('');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(''), 3500);
  }, []);

  const refreshEnv = useCallback(async () => {
    try { setEnv(await api.envStatus()); } catch (err) { setEnvError(String(err)); }
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await api.devices();
      if (Array.isArray(list)) setDevices(list);
    } catch { /* ignore */ }
  }, []);

  const refreshImages = useCallback(async () => {
    setImagesLoading(true);
    try {
      const list = await api.images();
      setImages(list);
      const installed = list.filter(i => i.installed);
      setForm(prev => (prev.imageId && installed.some(i => i.id === prev.imageId)
        ? prev : { ...prev, imageId: installed[0]?.id || '' }));
    } catch (err) {
      setImageError(String(err));
    } finally { setImagesLoading(false); }
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el) return;
      if (!el.closest('.dropdown-wrap')) { setSortOpen(false); setBatchMoreOpen(false); setRowMenuId(null); }
      if (!el.closest('.menu-wrap')) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  useEffect(() => {
    const off1 = api.onEnvProgress(p => { setEnvProgress(p); setEnvError(''); });
    const off2 = api.onEnvStatus(s => { setEnv(s); setEnvProgress(null); });
    const off3 = api.onEnvError(e => { setEnvError(e.message); setEnvProgress(null); });
    const off4 = api.onImageProgress(p => setDownloading(p));
    const off5 = api.onDevicesUpdated(payload => {
      if (Array.isArray(payload)) setDevices(payload);
    });
    const off6 = api.onForwardsUpdated(setForwards);
    void refreshEnv();
    void refreshDevices();
    void api.settings().then(setSettings).catch(() => {});
    void api.forwards().then(setForwards).catch(() => {});
    void api.lanIps().then(setLanIps).catch(() => {});
    void api.version().then(setAppVersion).catch(() => {});
    void refreshImages();
    api.ready();
    return () => {
      off1(); off2(); off3(); off4(); off5(); off6();
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [refreshEnv, refreshDevices, refreshImages]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings(prev => ({ ...prev, ...patch }));
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      api.saveSettings(patch).catch(err => notify(`保存设置失败：${String(err)}`));
    }, 250);
  }, [notify]);

  const installedImages = useMemo(() => images.filter(i => i.installed), [images]);
  const depsCheck = useMemo(() => {
    if (!env) return null;
    return [
      { key: 'java', label: 'Java/JDK', ok: Boolean(env.java) },
      { key: 'cmdline', label: 'command-line tools', ok: env.cmdlineTools },
      { key: 'emulator', label: 'emulator', ok: env.emulator },
      { key: 'adb', label: 'platform-tools (ADB)', ok: env.adb },
      { key: 'aaos', label: 'AAOS 系统镜像', ok: installedImages.length > 0 },
    ];
  }, [env, installedImages.length]);
  const missingDeps = useMemo(() => (depsCheck || []).filter(d => !d.ok).map(d => d.label), [depsCheck]);
  const emptyHint = useMemo(() => {
    if (search) return { title: '没有匹配的设备', detail: '换个关键词试试，或清空搜索查看全部设备' };
    if (envProgress) return {
      title: `正在安装依赖（${envProgress.percent}%）：${envProgress.message}`,
      detail: '可在「环境配置」查看进度；安装完成后请在那里配置并下载 AAOS 系统镜像',
    };
    if (downloading) {
      const img = images.find(i => i.id === downloading.imageId);
      return {
        title: `正在下载 AAOS 系统镜像（${downloading.percent}%）`,
        detail: `${img ? `${img.label} · ${formatSize(img.size)}，` : ''}可在「环境配置」查看下载进度，完成后即可新建设备`,
      };
    }
    if (!env || imagesLoading) return { title: '正在检测依赖与 AAOS 系统镜像…', detail: '' };
    const depsOk = env.ready;
    const hasImg = installedImages.length > 0;
    if (depsOk && hasImg) return {
      title: `已下载 ${installedImages.length} 个 AAOS 系统镜像，依赖已就绪`,
      detail: '点击「新建设备」创建第一个模拟器实例',
    };
    if (depsOk && !hasImg) return {
      title: '依赖已全部安装，尚未下载 AAOS 系统镜像',
      detail: '请到「环境配置」配置镜像存放路径并下载所需 AAOS 系统镜像，再新建设备',
    };
    if (!depsOk && hasImg) return {
      title: `AAOS 系统镜像已下载（${installedImages.length} 个），但所需依赖尚未安装完成`,
      detail: `缺少 ${missingDeps.join('、')}；请到「环境配置」配置组件路径并点击「一键安装依赖」`,
    };
    return {
      title: '尚未安装所需依赖，也未下载 AAOS 系统镜像',
      detail: `缺少 ${missingDeps.join('、')}；请到「环境配置」配置路径、点击「一键安装依赖」并下载 AAOS 系统镜像`,
    };
  }, [search, envProgress, downloading, images, imagesLoading, env, installedImages.length, missingDeps]);
  const canCreateFromEmpty = Boolean(env?.ready && installedImages.length && !envProgress && !downloading);
  const filtered = useMemo(() => {
    const key = search.trim().toLowerCase();
    const list = devices.filter(d => !key || [d.name, d.id, d.imageId].some(v => (v || '').toLowerCase().includes(key)));
    const dir = sortDesc ? -1 : 1;
    return list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'time') cmp = (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0);
      else if (sortBy === 'number') cmp = (a.adbPort || 0) - (b.adbPort || 0);
      else cmp = (a.name || '').localeCompare(b.name || '', 'zh-CN');
      return cmp * dir;
    });
  }, [devices, search, sortBy, sortDesc]);

  const deviceNumbers = useMemo(() => {
    const map = new Map<string, number>();
    [...devices].sort((a, b) => (a.adbPort || 0) - (b.adbPort || 0)).forEach((d, i) => map.set(d.id, i));
    return map;
  }, [devices]);
  const selectedDevices = useMemo(() => filtered.filter(d => selectedIds.includes(d.id)), [filtered, selectedIds]);
  const allSelected = filtered.length > 0 && filtered.every(d => selectedIds.includes(d.id));

  const toggleSelect = (id: string) => setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const toggleSelectAll = () => setSelectedIds(allSelected ? [] : filtered.map(d => d.id));
  const pickSort = (key: 'time' | 'number' | 'name') => {
    if (sortBy === key) setSortDesc(v => !v);
    else { setSortBy(key); setSortDesc(false); }
    setSortOpen(false);
  };

  const runBatch = async (label: string, targets: Device[], action: (d: Device) => Promise<unknown>) => {
    if (!targets.length) { notify(`没有可${label}的设备`); return; }
    setBatchBusy(true);
    let ok = 0, fail = 0;
    for (const d of targets) {
      try { await action(d); ok++; }
      catch (err) { fail++; }
    }
    await refreshDevices();
    setBatchBusy(false);
    notify(fail ? `${label}完成 ${ok} 台，${fail} 台失败` : `已${label} ${ok} 台设备`);
  };

  const batchStart = async () => {
    if (!env?.ready) { notify('请到环境配置页面安装所需依赖'); return; }
    await runBatch('启动', selectedDevices.filter(d => !d.running), d => api.startDevice(d.id));
  };
  const batchStop = async () => {
    await runBatch('关闭', selectedDevices.filter(d => d.running), d => api.stopDevice(d.id));
  };
  const batchDelete = async () => {
    const targets = selectedDevices.filter(d => !d.running);
    const skipped = selectedDevices.length - targets.length;
    if (skipped) notify(`已跳过 ${skipped} 台运行中的设备`);
    await runBatch('删除', targets, d => api.deleteDevice(d.id));
    setSelectedIds([]);
  };
  const handleArrangeWindows = async () => {
    try {
      const n = await api.arrangeWindows();
      notify(n ? `已排列 ${n} 个模拟器窗口` : '未找到可排列的模拟器窗口');
    } catch (err) { notify(`排列窗口失败：${String(err)}`); }
  };

  const handleToggle = async (device: Device) => {
    if (!env?.ready) { notify('请到环境设置页面安装所需依赖'); return; }
    setBusyId(device.id);
    try {
      if (device.running) {
        await api.stopDevice(device.id);
        notify(`已停止「${device.name}」`);
      } else {
        await api.startDevice(device.id);
        notify(`正在启动「${device.name}」…`);
      }
    } catch (err) {
      notify(`操作失败：${String(err)}`);
    } finally { setBusyId(''); }
  };

  const handleDelete = async (device: Device) => {
    if (device.running) { notify('请先停止设备再删除'); return; }
    setBusyId(device.id);
    try {
      await api.deleteDevice(device.id);
      await refreshDevices();
      notify(`已删除「${device.name}」`);
    } catch (err) { notify(`删除失败：${String(err)}`); }
    finally { setBusyId(''); }
  };

  const openCreate = () => {
    if (!env?.ready) { notify('请到环境设置页面安装所需依赖'); return; }
    setEditingId(null);
    setForm({ name: '', imageId: installedImages[0]?.id || '', width: 1408, height: 792, dpi: 160, ramGb: 2, cpuCores: 2 });
    setCreateError('');
    setCreating(true);
    void refreshImages();
  };

  const openEdit = (device: Device) => {
    if (device.running) { notify('请先停止设备再编辑'); return; }
    setEditingId(device.id);
    setForm({
      name: device.name, imageId: device.imageId, width: device.width, height: device.height,
      dpi: device.dpi, ramGb: device.ramGb, cpuCores: device.cpuCores,
    });
    setCreateError('');
    setCreating(true);
    void refreshImages();
  };

  const handleSubmit = async () => {
    if (!form.name.trim()) { setCreateError('请输入设备名称'); return; }
    const chosen = installedImages.find(i => i.id === form.imageId);
    if (!chosen) { setCreateError('请先下载 AAOS 系统镜像'); return; }
    setCreateError('');
    setBusyId(editingId || '__create__');
    try {
      if (editingId) await api.updateDevice(editingId, form);
      else await api.createDevice(form);
      setCreating(false);
      notify(editingId ? '设备配置已更新' : '设备已创建');
      await refreshDevices();
    } catch (err) {
      setCreateError(String(err));
    } finally { setBusyId(''); }
  };

  const handleInstallImage = async (image: ImageOption) => {
    if (downloading || image.installed) return;
    setImageError('');
    setDownloading({ imageId: image.id, message: '正在准备下载…', percent: 0 });
    try {
      await api.installImage(image.id);
      notify(`已下载 Android ${androidVersion(image.api)} 系统镜像`);
      await refreshImages();
    } catch (err) {
      setImageError(String(err));
    } finally { setDownloading(null); }
  };

  const handleUninstallImage = async (image: ImageOption) => {
    if (downloading) return;
    setImageError('');
    try {
      await api.uninstallImage(image.id);
      notify('已删除系统镜像');
      await refreshImages();
    } catch (err) { setImageError(String(err)); }
  };

  const handleInstallDeps = async () => {
    setEnvError('');
    setEnvProgress({ stage: 'install', message: '正在安装所需依赖…', percent: 0 });
    try {
      setSettings(await api.saveSettings(settings));
      const status = await api.installDeps();
      setEnv(status);
      notify('依赖已安装完成');
      await refreshImages();
    } catch (err) {
      setEnvError(String(err));
      notify(`安装失败：${String(err)}`);
    } finally { setEnvProgress(null); }
  };

  const openForward = (device: Device) => {
    if (!device.running) { notify('请先启动设备再配置端口转发'); return; }
    setForwardDeviceId(device.id);
    setForwardError('');
    setForwardLanPort('');
    void api.lanIps().then(setLanIps).catch(() => {});
  };

  const handleStartForward = async (deviceId: string, guestPort: number, lanPort?: number) => {
    setForwardError('');
    setForwardBusy(true);
    try {
      const info = await api.startForward(deviceId, { guestPort, lanPort });
      setForwards(await api.forwards());
      notify(`已开启端口转发：${info.address}`);
      return info;
    } catch (err) {
      setForwardError(String(err));
      return null;
    } finally { setForwardBusy(false); }
  };

  const handleStopForward = async (id: string) => {
    setForwardError('');
    setForwardBusy(true);
    try {
      await api.stopForward(id);
      setForwards(await api.forwards());
      notify('已关闭端口转发');
    } catch (err) { setForwardError(String(err)); }
    finally { setForwardBusy(false); }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('已复制到剪贴板');
    } catch { notify(`复制失败，请手动复制：${text}`); }
  };

  const envRows = [
    { label: 'Java (JDK)', path: env?.java || '', ok: Boolean(env?.java), check: true },
    { label: 'SDK 根目录', path: env?.sdkRoot || '', ok: true, check: false },
    { label: 'command-line tools', path: env?.cmdlineToolsDir || '', ok: Boolean(env?.cmdlineTools), check: true },
    { label: 'emulator', path: env?.emulatorDir || '', ok: Boolean(env?.emulator), check: true },
    { label: 'platform-tools (ADB)', path: env?.platformToolsDir || '', ok: Boolean(env?.adb), check: true },
    { label: 'AAOS 镜像目录', path: env?.imagesDir || '', ok: true, check: false },
  ];
  const downloadingImage = downloading ? images.find(i => i.id === downloading.imageId) : null;
  const inputDevice = devices.find(d => d.id === inputDeviceId) || null;

  const handleSendInput = async () => {
    if (!inputDevice || !inputText.trim() || inputBusy) return;
    setInputBusy(true); setInputError('');
    try {
      await api.inputText(inputDevice.id, inputText);
      setInputText('');
      notify('已注入中文文本');
    } catch (err) {
      setInputError(String(err));
    } finally {
      setInputBusy(false);
    }
  };

  return (
    <div className="app">
      <header className="titlebar">
        <div className="titlebar-left">
          <span className="brand-icon"><CarFront size={18} strokeWidth={2.2} /></span>
          <span className="brand-name">COSI</span>
          <span className="brand-sub">Android Automotive 模拟器</span>
        </div>
        <div className="titlebar-actions">
          <div className="menu-wrap">
            <button type="button" className={`menu-btn${menuOpen ? ' active' : ''}`} title="菜单"
              aria-label="菜单" onClick={() => setMenuOpen(v => !v)}>
              <svg width="17" height="12" viewBox="0 0 17 12" fill="none" aria-hidden="true">
                <path d="M0.75 1H16.25M0.75 6H16.25M0.75 11H16.25" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
            {menuOpen && (
              <div className="titlebar-menu">
                <button type="button" onClick={() => { setMenuOpen(false); setTab('settings'); }}>
                  <Settings size={15} /><span>设置</span>
                </button>
                <button type="button" onClick={() => { setMenuOpen(false); setAboutOpen(true); }}>
                  <Info size={15} /><span>关于</span>
                </button>
              </div>
            )}
          </div>
          <span className="titlebar-divider" aria-hidden="true" />
          <button type="button" onClick={() => void api.minimize()} title="最小化"><Minus size={16} /></button>
          <button type="button" className="close" onClick={() => void api.close()} title="关闭"><X size={16} /></button>
        </div>
      </header>

      <div className="body">
        <nav className="side">
          <button type="button" className={`side-item${tab === 'devices' ? ' active' : ''}`} onClick={() => setTab('devices')} title="设备">
            <Monitor size={19} strokeWidth={1.8} /><span>设备</span>
          </button>
        </nav>

        <main className="content">
          {tab === 'devices' ? (
            <>
              {devices.length > 0 && <div className="toolbar">
                {batchMode ? (
                  <>
                    <label className="batch-all">
                      <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} />
                      <span>全选</span>
                    </label>
                    <button type="button" className="btn" disabled={batchBusy} onClick={() => void batchStart()}>
                      <Play size={14} />启动
                    </button>
                    <button type="button" className="btn" disabled={batchBusy} onClick={() => void batchStop()}>
                      <Power size={14} />关闭
                    </button>
                    <div className="dropdown-wrap">
                      <button type="button" className="btn" disabled={batchBusy} onClick={() => setBatchMoreOpen(v => !v)}>
                        <MoreHorizontal size={14} />更多
                      </button>
                      {batchMoreOpen && <div className="dropdown-menu batch-more-menu">
                        <button type="button" className="danger" disabled={batchBusy}
                          onClick={() => { setBatchMoreOpen(false); void batchDelete(); }}>
                          <Trash2 size={14} />删除选中设备
                        </button>
                      </div>}
                    </div>
                    <button type="button" className="btn btn-primary batch-cancel"
                      onClick={() => { setBatchMode(false); setSelectedIds([]); setBatchMoreOpen(false); }}>
                      <X size={14} />取消批量操作
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn-primary" disabled={busyId === '__create__'} onClick={openCreate}>
                      <Plus size={16} />新建设备
                    </button>
                    <button type="button" className="btn" onClick={() => { setBatchMode(true); setSelectedIds([]); setSearchOpen(false); }}>
                      <Layers size={15} />批量操作
                    </button>
                    <button type="button" className="btn" disabled={batchBusy} onClick={() => void handleArrangeWindows()}>
                      <Columns2 size={15} />排列窗口
                    </button>
                    <div className="toolbar-right">
                      <button type="button" className={`btn btn-ghost${searchOpen ? ' active' : ''}`}
                        title="搜索设备" aria-label="搜索设备" onClick={() => {
                          if (searchOpen) setSearch('');
                          setSearchOpen(open => !open);
                        }}><Search size={17} /></button>
                      <div className="dropdown-wrap">
                        <button type="button" className={`btn btn-ghost${sortOpen ? ' active' : ''}`}
                          title="排序" aria-label="排序" onClick={() => setSortOpen(v => !v)}><ArrowDownUp size={16} /></button>
                        {sortOpen && <div className="dropdown-menu sort-menu">
                          <button type="button" className={sortBy === 'time' ? 'active' : ''} onClick={() => pickSort('time')}>
                            <Clock size={14} /><span>按时间排序</span>{sortBy === 'time' && <i>{sortDesc ? '↓' : '↑'}</i>}
                          </button>
                          <button type="button" className={sortBy === 'number' ? 'active' : ''} onClick={() => pickSort('number')}>
                            <ListOrdered size={14} /><span>按编号排序</span>{sortBy === 'number' && <i>{sortDesc ? '↓' : '↑'}</i>}
                          </button>
                          <button type="button" className={sortBy === 'name' ? 'active' : ''} onClick={() => pickSort('name')}>
                            <ArrowDownAZ size={14} /><span>按名称排序</span>{sortBy === 'name' && <i>{sortDesc ? '↓' : '↑'}</i>}
                          </button>
                        </div>}
                      </div>
                      <div className="view-switch">
                        <button type="button" className={viewMode === 'card' ? 'active' : ''} title="卡片视图"
                          aria-label="卡片视图" onClick={() => setViewMode('card')}><LayoutGrid size={15} /></button>
                        <button type="button" className={viewMode === 'list' ? 'active' : ''} title="列表视图"
                          aria-label="列表视图" onClick={() => setViewMode('list')}><List size={15} /></button>
                      </div>
                    </div>
                  </>
                )}
              </div>}
              {searchOpen && !batchMode && devices.length > 0 && <div className="search-popover">
                <div className="search-box">
                  <Search size={15} />
                  <input autoFocus type="search" placeholder="输入设备名称" value={search}
                    onChange={e => setSearch(e.target.value)} />
                  <button type="button" className="search-clear" aria-label="关闭搜索"
                    onClick={() => { setSearch(''); setSearchOpen(false); }}><X size={16} /></button>
                </div>
              </div>}

              {!env?.ready && (
                <div className="env-banner">
                  <div className="env-banner-head">
                    <span><AlertCircle size={16} /></span>
                    <strong>{envError ? `依赖安装失败：${envError}` : '尚未安装所需依赖'}</strong>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('settings')}>前往环境设置</button>
                  </div>
                  {envProgress && <div className="progress"><div style={{ width: `${envProgress.percent}%` }} /></div>}
                  <p className="muted">点击「启动设备」或「新建设备」时会提示安装，也可到「环境设置」配置路径后点击「一键安装依赖」。</p>
                </div>
              )}

              <div className={`device-list${viewMode === 'list' ? ' list-view' : ''}`}>
                {filtered.map(device => {
                  const checked = selectedIds.includes(device.id);
                  const no = deviceNumbers.get(device.id) ?? 0;
                  return viewMode === 'card' ? (
                    <article className={`device-row${checked ? ' selected' : ''}`} key={device.id}>
                      {batchMode && <input type="checkbox" className="batch-check" checked={checked}
                        onChange={() => toggleSelect(device.id)} aria-label={`选择 ${device.name}`} />}
                      <div className="device-thumb">
                        <CarThumbnail seed={device.id} />
                        <span className="thumb-index">#{no}</span>
                      </div>
                      <div className="device-info">
                        <div className="device-name-line">
                          <h3>{device.name}</h3>
                          <span className={`status-pill${device.running ? ' running' : ''}`}>
                            <i />{device.running ? '运行中' : '未开机'}
                          </span>
                        </div>
                        <div className="tag-row">
                          <span className="tag tag-android">Android {androidVersion(device.api)}</span>
                          <span className="tag">{device.cpuCores} 核</span>
                          <span className="tag">{device.ramGb} GB</span>
                          <span className="tag tag-meta">{device.width} × {device.height} | {device.dpi} DPI</span>
                        </div>
                        <div className="device-sub mono">
                          {device.tag.includes('playstore') ? 'Google Play 版' : 'Google APIs 版'}
                          {device.lanAddress ? (
                            <> · IP {device.lanAddress} · ADB emulator-{device.adbPort}</>
                          ) : (
                            <> · ADB emulator-{device.adbPort}
                              {device.adbTcpPort ? ` (TCP ${device.adbTcpPort})` : ''} · IP {device.guestIp || '10.0.2.15'}
                              {device.hostIp ? ` → 宿主机 ${device.hostIp}` : ''}</>
                          )}
                        </div>
                        {forwards.filter(f => f.deviceId === device.id && f.kind !== 'adb').map(f => (
                          <div className="device-forward-line mono" key={f.id}>
                            <Network size={12} />
                            <span>{f.kind === 'adb' ? 'ADB 局域网' : `车机 ${f.guestPort} 端口`}：{f.address}</span>
                            <button type="button" className="link-btn" onClick={() => void copyText(f.usage)} title="复制访问命令/地址">
                              <Copy size={11} />复制
                            </button>
                          </div>
                        ))}
                      </div>
                      {!batchMode && <div className="device-control">
                        <div className="row-buttons">
                          <button type="button" className="icon-action" title={device.running ? '配置局域网端口转发' : '请先启动设备再配置端口转发'}
                            disabled={!device.running || busyId === device.id}
                            onClick={() => openForward(device)}><Network size={15} /></button>
                          <button type="button" className="icon-action" title={device.running ? '请先停止设备再编辑' : '编辑设备'}
                            disabled={device.running || busyId === device.id}
                            onClick={() => openEdit(device)}><Pencil size={15} /></button>
                          <button type="button" className="icon-action danger" title={device.running ? '请先停止设备再删除' : '删除设备'}
                            disabled={device.running || busyId === device.id}
                            onClick={() => void handleDelete(device)}><Trash2 size={15} /></button>
                        </div>
                        <button type="button" className={`power-btn${device.running ? ' running' : ''}`}
                          title={device.running ? '停止设备' : '启动设备'} aria-label={device.running ? '停止设备' : '启动设备'}
                          disabled={busyId === device.id}
                          onClick={() => void handleToggle(device)}>
                          {busyId === device.id ? <Loader2 size={18} className="spin" /> : device.running ? <Square size={16} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                        </button>
                      </div>}
                    </article>
                  ) : (
                    <article className={`device-line${checked ? ' selected' : ''}`} key={device.id}>
                      {batchMode && <input type="checkbox" className="batch-check" checked={checked}
                        onChange={() => toggleSelect(device.id)} aria-label={`选择 ${device.name}`} />}
                      <span className="line-index mono">#{no}</span>
                      <span className="line-name" title={device.name}>{device.name}</span>
                      <span className="line-meta mono">Android {androidVersion(device.api)} · {device.cpuCores} 核 · {device.ramGb} GB · {device.width}×{device.height}</span>
                      <span className={`status-pill${device.running ? ' running' : ''}`}>
                        <i />{device.running ? '运行中' : '未开机'}
                      </span>
                      {!batchMode && <div className="line-actions">
                        <button type="button" className={`power-btn small${device.running ? ' running' : ''}`}
                          title={device.running ? '停止设备' : '启动设备'} aria-label={device.running ? '停止设备' : '启动设备'}
                          disabled={busyId === device.id}
                          onClick={() => void handleToggle(device)}>
                          {busyId === device.id ? <Loader2 size={15} className="spin" /> : device.running ? <Square size={13} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                        </button>
                        <div className="dropdown-wrap">
                          <button type="button" className="line-more" title="更多操作" aria-label="更多操作"
                            onClick={() => setRowMenuId(rowMenuId === device.id ? null : device.id)}><MoreHorizontal size={16} /></button>
                          {rowMenuId === device.id && <div className="dropdown-menu row-menu">
                            <button type="button" disabled={!device.running}
                              onClick={() => { setRowMenuId(null); openForward(device); }}><Network size={14} />端口转发</button>
                            <button type="button" disabled={!device.running || settings.chineseInput === false}
                              onClick={() => { setRowMenuId(null); setInputDeviceId(device.id); setInputText(''); setInputError(''); }}><Keyboard size={14} />中文输入</button>
                            <button type="button" disabled={device.running}
                              onClick={() => { setRowMenuId(null); openEdit(device); }}><Pencil size={14} />编辑</button>
                            <button type="button" className="danger" disabled={device.running}
                              onClick={() => { setRowMenuId(null); void handleDelete(device); }}><Trash2 size={14} />删除</button>
                          </div>}
                        </div>
                      </div>}
                    </article>
                  );
                })}
                {!filtered.length && (
                  <div className="empty">
                    <div className="empty-icon"><CarFront size={32} strokeWidth={1.5} /></div>
                    <h3>{search ? '没有匹配的设备' : '还没有设备'}</h3>
                    <p>{emptyHint.title}</p>
                    {emptyHint.detail && <p className="empty-detail">{emptyHint.detail}</p>}
                    {!search && depsCheck && (
                      <div className="empty-checks">
                        {depsCheck.map(item => (
                          <span className={`check-chip${item.ok ? ' ok' : ''}`} key={item.key}>
                            {item.ok ? <Check size={11} /> : <X size={11} />}{item.label}
                          </span>
                        ))}
                      </div>
                    )}
                    {!search && (
                      <button type="button" className="btn btn-primary"
                        onClick={() => canCreateFromEmpty ? openCreate() : setTab('settings')}>
                        {canCreateFromEmpty ? <Plus size={15} /> : <Settings size={15} />}
                        {canCreateFromEmpty ? '新建设备' : '前往环境配置'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="settings-page">
              <h2>环境配置</h2>
              <div className="settings-intro">
                <p className="muted">在此配置各组件安装路径，再点击「一键安装依赖」（已安装组件会自动跳过）。留空使用默认目录。</p>
                <button type="button" className="btn" disabled={Boolean(envProgress)} onClick={() => void handleInstallDeps()}>
                  {envProgress ? <Loader2 size={14} className="spin" /> : <Download size={14} />}一键安装依赖
                </button>
              </div>
              {envProgress && (
                <div className="install-progress">
                  <span>{envProgress.message} {envProgress.percent}%</span>
                  <div className="progress"><div style={{ width: `${envProgress.percent}%` }} /></div>
                </div>
              )}
              {envError && <div className="error-box inline-error"><AlertCircle size={14} />{envError}</div>}

              <label className="field">Android SDK 路径（留空使用 %LOCALAPPDATA%\COSI\sdk）
                <input value={settings.sdkRoot} placeholder="例如 C:\Android\Sdk" onChange={e => updateSettings({ sdkRoot: e.target.value })} />
              </label>
              <label className="field">Java / JDK 路径（需 JDK 21 及以上，留空自动下载到默认目录）
                <input value={settings.javaHome} placeholder="例如 C:\Program Files\Java\jdk-21" onChange={e => updateSettings({ javaHome: e.target.value })} />
              </label>
              <label className="field">command-line tools 路径（含 sdkmanager / avdmanager，留空使用 SDK 默认目录）
                <input value={settings.cmdlineToolsPath} placeholder="例如 D:\Android\cmdline-tools\latest" onChange={e => updateSettings({ cmdlineToolsPath: e.target.value })} />
              </label>
              <label className="field">emulator 路径（模拟器引擎目录，留空使用 SDK 默认目录）
                <input value={settings.emulatorPath} placeholder="例如 D:\Android\emulator" onChange={e => updateSettings({ emulatorPath: e.target.value })} />
              </label>
              <label className="field">platform-tools (ADB) 路径（留空使用 SDK 默认目录）
                <input value={settings.platformToolsPath} placeholder="例如 D:\Android\platform-tools" onChange={e => updateSettings({ platformToolsPath: e.target.value })} />
              </label>
              <label className="field">AAOS 镜像存放路径（留空使用 SDK 下 system-images）
                <input value={settings.imagesPath} placeholder="例如 D:\AAOS\system-images" onChange={e => updateSettings({ imagesPath: e.target.value })} />
              </label>
              <label className="field checkbox-field">
                <input type="checkbox" checked={settings.chineseInput !== false}
                  onChange={e => updateSettings({ chineseInput: e.target.checked })} />
                <span>启用中文输入（ADBKeyboard）</span>
              </label>
              <p className="muted checkbox-hint">设备启动后自动安装并启用 ADBKeyboard，通过 ADB_INPUT_TEXT 广播注入中文，默认开启。</p>

              <div className="image-section">
                <div className="section-head">
                  <h3>AAOS 系统镜像下载</h3>
                </div>
                {downloading && (
                  <div className="download-card">
                    <div className="download-card-head">
                      <Download size={15} />
                      <span>正在下载 Android {downloadingImage ? androidVersion(downloadingImage.api) : ''} 系统镜像 · {downloading.percent}%</span>
                      <span className="mono">{downloading.message}</span>
                    </div>
                    <div className="progress"><div style={{ width: `${downloading.percent}%` }} /></div>
                  </div>
                )}
                {imageError && <div className="error-box inline-error"><AlertCircle size={14} />{imageError}</div>}
                {!env?.ready && (
                  <div className="error-box inline-error"><AlertCircle size={14} />请先点击上方「一键安装依赖」后再下载系统镜像</div>
                )}
                <div className="image-cards">
                  {images.map(image => (
                    <article className="image-card" key={image.id}>
                      <div className="image-card-main">
                        <div className="image-card-title">
                          Android {androidVersion(image.api)} · {image.play ? 'Google Play' : 'Google APIs'}
                          <span className={`tag ${image.installed ? 'tag-installed' : 'tag-download'}`}>
                            {image.installed ? '已下载' : '待下载'}
                          </span>
                        </div>
                        <div className="image-card-id mono">{image.id}</div>
                        <div className="image-card-tags">
                          <span className="tag">{image.abi}</span>
                          {image.size ? <span className="tag tag-meta">{formatSize(image.size)}</span> : null}
                        </div>
                      </div>
                      <div className="image-card-action">
                        {image.installed ? (
                          <button type="button" className="btn btn-sm" disabled={Boolean(downloading)}
                            title="删除已下载的镜像" onClick={() => void handleUninstallImage(image)}>
                            <Trash2 size={14} />删除
                          </button>
                        ) : (
                          <button type="button" className="btn btn-sm" disabled={!env?.ready || Boolean(downloading)}
                            onClick={() => void handleInstallImage(image)}>
                            {downloading?.imageId === image.id ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                            {downloading?.imageId === image.id ? '下载中' : '下载'}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                  {!images.length && <div className="image-empty">{imagesLoading ? '正在获取官方镜像列表…' : '暂无可用镜像'}</div>}
                </div>
              </div>

              <div className="env-detail">
                {envRows.map(row => (
                  <div key={row.label}>
                    <span>{row.label}</span>
                    <span className="mono env-path">
                      <span className="env-path-text">{row.path || '—'}</span>
                      {row.check && <em className={`env-badge ${row.ok ? 'ok' : 'missing'}`}>{row.ok ? '已安装' : '未安装'}</em>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>

      {forwardDeviceId && (() => {
        const device = devices.find(d => d.id === forwardDeviceId);
        const active = forwards.filter(f => f.deviceId === forwardDeviceId);
        const adbForward = active.find(f => f.kind === 'adb');
        if (!device) return null;
        return (
          <div className="modal-backdrop" onClick={() => forwardBusy ? null : setForwardDeviceId(null)}>
            <div className="modal forward-modal" onClick={e => e.stopPropagation()}>
              <header className="modal-head">
                <h2>局域网端口转发</h2>
                <button type="button" className="icon-btn" disabled={forwardBusy} onClick={() => setForwardDeviceId(null)}><X size={17} /></button>
              </header>
              <div className="modal-body">
                <div className="forward-device mono">
                  <strong>{device.name}</strong>
                  <span>ADB emulator-{device.adbPort}（TCP {device.adbTcpPort}）· 虚拟 IP {device.guestIp || '10.0.2.15'} · 宿主机 {device.hostIp || '10.0.2.2'}</span>
                </div>
                <div className="forward-section">
                  <div className="forward-section-title">一键开启 ADB 局域网访问</div>
                  <p className="muted">设备启动时会自动分配一个 Windows 未占用的端口并开启转发（不保存配置）；局域网内其他电脑可直接 <span className="mono">adb connect</span> 到这台车机。</p>
                  {adbForward ? (
                    <div className="forward-active">
                      <div className="forward-active-line mono">
                        <span>{adbForward.usage}</span>
                        <div className="forward-active-actions">
                          <button type="button" className="btn btn-sm" onClick={() => void copyText(adbForward.usage)}><Copy size={13} />复制</button>
                          <button type="button" className="btn btn-sm danger-btn" disabled={forwardBusy} onClick={() => void handleStopForward(adbForward.id)}>关闭转发</button>
                        </div>
                      </div>
                      <div className="forward-active-chain mono">
                        局域网访问 {adbForward.hostIps[0] || '<本机局域网IP>'}:{adbForward.lanPort} → COSI 中继 → 127.0.0.1:{adbForward.localPort} → Emulator NAT → AAOS 系统 {device.guestIp || '10.0.2.15'}:5555
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="btn btn-primary" disabled={forwardBusy}
                      onClick={() => void handleStartForward(device.id, 5555)}>
                      {forwardBusy ? <Loader2 size={14} className="spin" /> : <Network size={14} />}一键开启 ADB 局域网访问
                    </button>
                  )}
                </div>
                <div className="forward-section">
                  <div className="grid-2">
                    <label className="field">自定义车机内端口
                      <input type="number" min={1} max={65535} value={forwardGuestPort}
                        onChange={e => setForwardGuestPort(e.target.value)} placeholder="例如 8080" />
                    </label>
                    <label className="field">局域网端口（留空自动分配）
                      <input type="number" min={1} max={65535} value={forwardLanPort}
                        onChange={e => setForwardLanPort(e.target.value)} placeholder="自动分配" />
                    </label>
                  </div>
                  <button type="button" className="btn" disabled={forwardBusy || !forwardGuestPort}
                    onClick={() => void handleStartForward(device.id, Number(forwardGuestPort), forwardLanPort ? Number(forwardLanPort) : undefined)}>
                    <Plus size={14} />添加端口转发
                  </button>
                </div>
                {active.filter(f => f.kind === 'service').length > 0 && (
                  <div className="forward-section">
                    <div className="forward-section-title">已开启的服务转发</div>
                    {active.filter(f => f.kind === 'service').map(f => (
                      <div className="forward-active" key={f.id}>
                        <div className="forward-active-line mono">
                          <span>{f.usage}</span>
                          <button type="button" className="btn btn-sm" onClick={() => void copyText(f.usage)}><Copy size={13} />复制</button>
                        </div>
                        <div className="forward-active-line">
                          <span className="muted">车机 {f.guestPort} → 0.0.0.0:{f.lanPort} → 127.0.0.1:{f.localPort}</span>
                          <button type="button" className="btn btn-sm danger-btn" disabled={forwardBusy} onClick={() => void handleStopForward(f.id)}>关闭</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="forward-hint">
                  本机局域网 IP：{lanIps.length ? lanIps.join('、') : '未检测到（请确认已连接网络）'}。
                  若外部设备无法访问，请在 Windows 防火墙中允许 COSI 通过专用网络。
                </div>
                {forwardError && <div className="error-box"><AlertCircle size={14} />{forwardError}</div>}
              </div>
              <footer className="modal-foot">
                <button type="button" className="btn" disabled={forwardBusy} onClick={() => setForwardDeviceId(null)}>关闭</button>
              </footer>
            </div>
          </div>
        );
      })()}

      {creating && (
        <div className="modal-backdrop" onClick={() => busyId ? null : setCreating(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <header className="modal-head">
              <h2>{editingId ? '编辑设备' : '新建设备'}</h2>
              <button type="button" className="icon-btn" onClick={() => setCreating(false)} disabled={Boolean(busyId)}><X size={17} /></button>
            </header>
            <div className="modal-body">
              <label className="field">设备名称
                <input value={form.name} placeholder="例如：中控屏 AAOS 15" onChange={e => setForm({ ...form, name: e.target.value })} />
              </label>
              <div className="field-label">已下载的 AAOS 系统镜像
                <button type="button" className="link-btn" disabled={imagesLoading} onClick={() => void refreshImages()}>
                  <RefreshCw size={13} className={imagesLoading ? 'spin' : ''} />刷新
                </button>
              </div>
              <div className="image-list">
                {installedImages.map(image => (
                  <button type="button" key={image.id}
                    className={`image-item${form.imageId === image.id ? ' selected' : ''}`}
                    onClick={() => setForm(prev => ({ ...prev, imageId: image.id }))}>
                    <div className="image-main">
                      <strong>Android {androidVersion(image.api)} · {image.play ? 'Google Play' : 'Google APIs'}</strong>
                      <span className="mono muted">{image.id}</span>
                    </div>
                    <div className="image-tags">
                      <span className="tag">{image.abi}</span>
                      {form.imageId === image.id && <Check size={15} className="check" />}
                    </div>
                  </button>
                ))}
                {!installedImages.length && (
                  <div className="image-empty">
                    {imagesLoading ? '正在获取已下载镜像…' : '还没有已下载的 AAOS 系统镜像'}
                    {!imagesLoading && (
                      <div><button type="button" className="link-btn" onClick={() => { setCreating(false); setTab('settings'); }}>前往「环境设置」下载</button></div>
                    )}
                  </div>
                )}
              </div>
              <div className="grid-2">
                <label className="field">分辨率
                  <select value={`${form.width}x${form.height}`} onChange={e => {
                    const preset = RESOLUTIONS.find(r => `${r.width}x${r.height}` === e.target.value);
                    if (preset) setForm({ ...form, width: preset.width, height: preset.height, dpi: preset.dpi });
                  }}>
                    {RESOLUTIONS.map(r => <option key={`${r.width}x${r.height}`} value={`${r.width}x${r.height}`}>{r.label}</option>)}
                    {!RESOLUTIONS.some(r => r.width === form.width && r.height === form.height) &&
                      <option value={`${form.width}x${form.height}`}>{form.width} × {form.height}（自定义）</option>}
                  </select>
                </label>
                <label className="field">DPI
                  <input type="number" min={120} max={480} value={form.dpi} onChange={e => setForm({ ...form, dpi: Number(e.target.value) || 160 })} />
                </label>
                <label className="field">CPU 核数
                  <div className="select-wrap"><Cpu size={14} />
                    <select value={form.cpuCores} onChange={e => setForm({ ...form, cpuCores: Number(e.target.value) })}>
                      {[1, 2, 4, 8].map(n => <option key={n} value={n}>{n} 核</option>)}
                    </select>
                    <ChevronDown size={13} />
                  </div>
                </label>
                <label className="field">运行内存
                  <div className="select-wrap"><HardDrive size={14} />
                    <select value={form.ramGb} onChange={e => setForm({ ...form, ramGb: Number(e.target.value) })}>
                      {[2, 3, 4, 6, 8].map(n => <option key={n} value={n}>{n} GB</option>)}
                    </select>
                    <ChevronDown size={13} />
                  </div>
                </label>
              </div>
              {createError && <div className="error-box"><AlertCircle size={14} />{createError}</div>}
            </div>
            <footer className="modal-foot">
              <button type="button" className="btn" disabled={Boolean(busyId)} onClick={() => setCreating(false)}>取消</button>
              {!editingId && <button type="button" className="link-btn" style={{ marginRight: 'auto' }} onClick={() => { setCreating(false); setTab('settings'); }}>去环境设置下载</button>}
              <button type="button" className="btn btn-primary" disabled={!form.imageId || Boolean(busyId)} onClick={() => void handleSubmit()}>
                {busyId ? <Loader2 size={15} className="spin" /> : null}
                {editingId ? '保存修改' : '创建设备'}
              </button>
            </footer>
          </div>
        </div>
      )}

      {inputDevice && (
        <div className="modal-backdrop" onClick={() => inputBusy ? null : setInputDeviceId(null)}>
          <div className="modal input-modal" onClick={e => e.stopPropagation()}>
            <header className="modal-head">
              <h2>中文输入 · {inputDevice.name}</h2>
              <button type="button" className="icon-btn" onClick={() => setInputDeviceId(null)} aria-label="关闭"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <p className="muted">通过 ADB_INPUT_TEXT 广播把中文注入当前聚焦的输入框，请先在车机界面点击需要输入的文本框。</p>
              <textarea className="input-textarea" rows={4} value={inputText}
                placeholder="输入要发送到车机的中文内容" onChange={e => setInputText(e.target.value)} />
              {inputError && <div className="error-box inline-error"><AlertCircle size={14} />{inputError}</div>}
            </div>
            <footer className="modal-foot">
              <button type="button" className="btn" onClick={() => setInputDeviceId(null)}>关闭</button>
              <button type="button" className="btn btn-primary" disabled={!inputText.trim() || inputBusy}
                onClick={() => void handleSendInput()}>
                {inputBusy ? <Loader2 size={14} className="spin" /> : <Keyboard size={14} />}注入文本
              </button>
            </footer>
          </div>
        </div>
      )}

      {aboutOpen && (
        <div className="modal-backdrop" onClick={() => setAboutOpen(false)}>
          <div className="modal about-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-head"><h2>关于 COSI</h2>
              <button type="button" className="icon-btn" onClick={() => setAboutOpen(false)} aria-label="关闭"><X size={16} /></button>
            </div>
            <div className="about-body">
              <div className="about-icon"><CarFront size={34} strokeWidth={1.9} /></div>
              <h3>COSI</h3>
              <p className="about-version">版本 {appVersion}</p>
              <p className="about-desc">Android Automotive 模拟器管理工具，基于官方 Android Emulator 与 AAOS 系统镜像，支持多实例管理、局域网端口转发与窗口排列。</p>
              <div className="about-links">
                <a href="https://github.com/szmingoo/COSI" target="_blank" rel="noreferrer">GitHub 仓库</a>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
