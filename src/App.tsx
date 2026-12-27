import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, CarFront, Check, CheckCircle2, ChevronDown, Cpu, Download,
  HardDrive, Loader2, Minus, Monitor, Play, Plus, RefreshCw, Search, Settings, Square, Trash2, X,
} from 'lucide-react';
import { api } from './api';
import type { Device, EnvStatus, ImageOption, NewDeviceInput, Progress, Settings as AppSettings } from './types';

const VERSION_MAP: Record<string, string> = {
  '36.1': '16', '35-ext15': '15', '34-ext9': '14', '33': '13',
  '32': '12', '30': '11', '29': '10', '28': '9',
};
function androidVersion(apiLevel: string) {
  return VERSION_MAP[apiLevel] || apiLevel.replace(/-\w+$/, '');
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

function CarThumbnail({ screenshot, running }: { screenshot?: string; running: boolean }) {
  if (running && screenshot) {
    return <img className="thumb-shot" src={`data:image/png;base64,${screenshot}`} alt="实时画面" />;
  }
  return (
    <div className="thumb-placeholder">
      <svg viewBox="0 0 240 140" width="100%" height="100%" aria-hidden="true">
        <defs>
          <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#2b3550" />
            <stop offset="1" stopColor="#161e30" />
          </linearGradient>
        </defs>
        <rect width="240" height="140" fill="url(#bg)" />
        <rect x="18" y="18" width="204" height="88" rx="7" fill="#111827" stroke="#4b5c82" strokeWidth="2" />
        <rect x="26" y="27" width="84" height="70" rx="4" fill="#1f2b45" />
        <rect x="118" y="27" width="96" height="22" rx="4" fill="#25355a" />
        <rect x="118" y="55" width="44" height="42" rx="4" fill="#223154" />
        <rect x="168" y="55" width="46" height="42" rx="4" fill="#223154" />
        <path d="M52 76l8-16 8 16M104 76l8-16 8 16" stroke="#4ee3ff" strokeWidth="2" fill="none" strokeLinecap="round" />
        <path d="M28 116h184" stroke="#364562" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {!running && <div className="thumb-off"><Play size={20} fill="currentColor" /><span>未开机</span></div>}
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<'devices' | 'images' | 'settings'>('devices');
  const [devices, setDevices] = useState<Device[]>([]);
  const [env, setEnv] = useState<EnvStatus | null>(null);
  const [envProgress, setEnvProgress] = useState<Progress | null>(null);
  const [envError, setEnvError] = useState('');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState('');
  const [creating, setCreating] = useState(false);
  const [images, setImages] = useState<ImageOption[]>([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [imageSearch, setImageSearch] = useState('');
  const [imageFilter, setImageFilter] = useState<'all' | 'installed'>('all');
  const [downloading, setDownloading] = useState<(Progress & { imageId: string }) | null>(null);
  const [imageError, setImageError] = useState('');
  const [selectedImage, setSelectedImage] = useState('');
  const [form, setForm] = useState<NewDeviceInput>({
    name: '', imageId: '', width: 1408, height: 792, dpi: 160, ramGb: 2, cpuCores: 2,
  });
  const [createError, setCreateError] = useState('');
  const [settings, setSettings] = useState<AppSettings>({
    sdkRoot: '', javaHome: '', cmdlineToolsPath: '', emulatorPath: '', platformToolsPath: '', imagesPath: '', repoBase: '',
  });
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [toast, setToast] = useState('');

  const notify = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(''), 3500);
  }, []);

  const refreshEnv = useCallback(async () => {
    try { setEnv(await api.envStatus()); } catch (err) { setEnvError(String(err)); }
  }, []);

  const refreshImages = useCallback(async () => {
    setImagesLoading(true);
    try {
      const list = await api.images();
      setImages(list);
      setSelectedImage(prev => {
        const installed = list.filter(i => i.installed);
        if (prev && installed.some(i => i.id === prev)) return prev;
        return installed[0]?.id || '';
      });
    } catch (err) {
      setImageError(String(err));
    } finally { setImagesLoading(false); }
  }, []);

  useEffect(() => {
    const off1 = api.onEnvProgress(p => { setEnvProgress(p); setEnvError(''); });
    const off2 = api.onEnvStatus(s => { setEnv(s); setEnvProgress(null); });
    const off3 = api.onEnvError(e => { setEnvError(e.message); setEnvProgress(null); });
    const off4 = api.onImageProgress(p => setDownloading(p));
    const off5 = api.onDevicesUpdated(payload => {
      if (Array.isArray(payload)) setDevices(payload);
    });
    void refreshEnv();
    void api.devices().then(list => { if (Array.isArray(list)) setDevices(list); }).catch(() => {});
    void api.settings().then(setSettings).catch(() => {});
    void refreshImages();
    api.ready();
    return () => { off1(); off2(); off3(); off4(); off5(); };
  }, [refreshEnv, refreshImages]);

  useEffect(() => {
    if (selectedImage) setForm(prev => ({ ...prev, imageId: selectedImage }));
  }, [selectedImage]);

  const installedImages = useMemo(() => images.filter(i => i.installed), [images]);
  const filteredImages = useMemo(() => {
    const key = imageSearch.trim().toLowerCase();
    return images.filter(i => {
      if (imageFilter === 'installed' && !i.installed) return false;
      return !key || i.label.toLowerCase().includes(key) || i.id.toLowerCase().includes(key) || i.api.includes(key);
    });
  }, [images, imageFilter, imageSearch]);
  const filtered = useMemo(() => {
    const key = search.trim().toLowerCase();
    return devices.filter(d => !key || d.name.toLowerCase().includes(key) || d.imageId.toLowerCase().includes(key));
  }, [devices, search]);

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

  const handleCreate = async () => {
    if (!form.name.trim()) { setCreateError('请输入设备名称'); return; }
    const chosen = installedImages.find(i => i.id === form.imageId);
    if (!chosen) { setCreateError('请先到「镜像」页面下载 AAOS 系统镜像'); return; }
    setCreateError('');
    setBusyId('__create__');
    try {
      await api.createDevice(form);
      setCreating(false);
      setForm({ name: '', imageId: chosen.id, width: 1408, height: 792, dpi: 160, ramGb: 2, cpuCores: 2 });
      notify('设备已创建');
    } catch (err) {
      setCreateError(String(err));
    } finally { setBusyId(''); }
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

  const handleSaveSettings = async () => {
    try {
      setSettings(await api.saveSettings(settings));
      setSettingsSaved(true);
      notify('设置已保存');
      await refreshEnv();
      await refreshImages();
      setTimeout(() => setSettingsSaved(false), 2000);
    } catch (err) { notify(`保存失败：${String(err)}`); }
  };

  const downloadingImage = downloading ? images.find(i => i.id === downloading.imageId) : null;
  const envRows = [
    { label: 'Java (JDK)', path: env?.java || '', ok: Boolean(env?.java), check: true },
    { label: 'SDK 根目录', path: env?.sdkRoot || '', ok: true, check: false },
    { label: 'command-line tools', path: env?.cmdlineToolsDir || '', ok: Boolean(env?.cmdlineTools), check: true },
    { label: 'emulator', path: env?.emulatorDir || '', ok: Boolean(env?.emulator), check: true },
    { label: 'platform-tools (ADB)', path: env?.platformToolsDir || '', ok: Boolean(env?.adb), check: true },
    { label: 'AAOS 镜像目录', path: env?.imagesDir || '', ok: true, check: false },
  ];

  return (
    <div className="app">
      <header className="titlebar">
        <div className="titlebar-left">
          <span className="brand-icon"><CarFront size={18} strokeWidth={2.2} /></span>
          <span className="brand-name">COSI</span>
          <span className="brand-sub">Android Automotive 模拟器</span>
        </div>
        <div className="titlebar-actions">
          <button type="button" onClick={() => void api.minimize()} title="最小化"><Minus size={15} /></button>
          <button type="button" className="close" onClick={() => void api.close()} title="关闭"><X size={15} /></button>
        </div>
      </header>

      <div className="body">
        <nav className="side">
          <button type="button" className={`side-item${tab === 'devices' ? ' active' : ''}`} onClick={() => setTab('devices')} title="设备">
            <Monitor size={19} strokeWidth={1.8} /><span>设备</span>
          </button>
          <button type="button" className={`side-item${tab === 'images' ? ' active' : ''}`} onClick={() => setTab('images')} title="镜像">
            <Download size={19} strokeWidth={1.8} /><span>镜像</span>
          </button>
          <button type="button" className={`side-item${tab === 'settings' ? ' active' : ''}`} onClick={() => setTab('settings')} title="设置">
            <Settings size={19} strokeWidth={1.8} /><span>设置</span>
          </button>
        </nav>

        <main className="content">
          {tab === 'devices' ? (
            <>
              <div className="toolbar">
                <button type="button" className="btn btn-primary" disabled={busyId === '__create__'}
                  onClick={() => {
                    if (!env?.ready) { notify('请到环境设置页面安装所需依赖'); return; }
                    setCreating(true); setCreateError(''); void refreshImages();
                  }}>
                  <Plus size={16} />新建设备
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => void api.devices().then(l => { if (Array.isArray(l)) setDevices(l); })} title="刷新列表">
                  <RefreshCw size={15} />
                </button>
                <div className="search-box">
                  <Search size={15} />
                  <input type="search" placeholder="搜索设备名称或系统镜像" value={search} onChange={e => setSearch(e.target.value)} />
                </div>
                <div className={`env-chip${env?.ready ? ' ok' : ''}`}>
                  {env?.ready ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  {env?.ready ? '环境已就绪' : '依赖未安装'}
                </div>
              </div>

              {!env?.ready && (
                <div className="env-banner">
                  <div className="env-banner-head">
                    <span><AlertCircle size={16} /></span>
                    <strong>{envError ? `依赖安装失败：${envError}` : '尚未安装所需依赖'}</strong>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('settings')}>前往环境设置</button>
                  </div>
                  {envProgress && <div className="progress"><div style={{ width: `${envProgress.percent}%` }} /></div>}
                  <p className="muted">首次安装 COSI 不会自动下载依赖；点击「启动设备」或「新建设备」时会提示安装，也可到「环境设置」配置路径后点击「一键安装依赖」。</p>
                </div>
              )}

              <div className="device-list">
                {filtered.map((device, index) => (
                  <article className="device-row" key={device.id}>
                    <div className="device-thumb">
                      <CarThumbnail screenshot={device.screenshot} running={device.running} />
                      <span className="thumb-index">#{index}</span>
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
                      <div className="device-sub mono">{device.tag.includes('playstore') ? 'Google Play 版' : 'Google APIs 版'} · ADB emulator-{device.adbPort}</div>
                    </div>
                    <div className="device-control">
                      <button type="button" className={`power-btn${device.running ? ' running' : ''}`}
                        title={device.running ? '停止设备' : '启动设备'} aria-label={device.running ? '停止设备' : '启动设备'}
                        disabled={busyId === device.id}
                        onClick={() => void handleToggle(device)}>
                        {busyId === device.id ? <Loader2 size={18} className="spin" /> : device.running ? <Square size={16} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                      </button>
                    </div>
                  </article>
                ))}
                {!filtered.length && (
                  <div className="empty">
                    <CarFront size={34} strokeWidth={1.4} />
                    <p>{search ? '没有匹配的设备' : '暂无设备，请先到「镜像」下载 AAOS 系统镜像，再点击「新建设备」'}</p>
                  </div>
                )}
              </div>
            </>
          ) : tab === 'images' ? (
            <>
              <div className="toolbar">
                <div>
                  <h2 className="page-title">AAOS 系统镜像</h2>
                  <p className="muted page-sub">在此下载官方 Android Automotive 系统镜像，下载完成后即可在「新建设备」中选择。</p>
                </div>
                <div className="toolbar-right">
                  <button type="button" className="btn btn-ghost" disabled={imagesLoading || Boolean(downloading)}
                    onClick={() => void refreshImages()} title="刷新镜像列表">
                    <RefreshCw size={15} className={imagesLoading ? 'spin' : ''} />
                  </button>
                  <div className={`env-chip${env?.ready ? ' ok' : ''}`}>
                    {env?.ready ? <CheckCircle2 size={14} /> : <Loader2 size={14} className="spin" />}
                    {env?.ready ? '已下载' : '环境准备中'} {installedImages.length} 个
                  </div>
                </div>
              </div>

              {!env?.ready && (
                <div className="env-banner">
                  <div className="env-banner-head">
                    <span><AlertCircle size={16} /></span>
                    <strong>尚未安装所需依赖</strong>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('settings')}>前往环境设置</button>
                  </div>
                  <p className="muted">请先到「环境设置」点击「一键安装依赖」，完成后再下载系统镜像。</p>
                </div>
              )}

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

              <div className="filter-row">
                <div className="filter-tabs">
                  <button type="button" className={`filter-tab${imageFilter === 'all' ? ' active' : ''}`} onClick={() => setImageFilter('all')}>全部 ({images.length})</button>
                  <button type="button" className={`filter-tab${imageFilter === 'installed' ? ' active' : ''}`} onClick={() => setImageFilter('installed')}>已下载 ({installedImages.length})</button>
                </div>
                <div className="image-search">
                  <Search size={15} />
                  <input type="search" placeholder="搜索 Android 版本或镜像 ID" value={imageSearch} onChange={e => setImageSearch(e.target.value)} />
                </div>
              </div>

              <div className="image-cards">
                {filteredImages.map(image => (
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
                        <button type="button" className="btn btn-primary btn-sm" disabled={!env?.ready || Boolean(downloading)}
                          onClick={() => void handleInstallImage(image)}>
                          {downloading?.imageId === image.id ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                          {downloading?.imageId === image.id ? '下载中' : '下载'}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
                {!filteredImages.length && (
                  <div className="empty">
                    <Download size={34} strokeWidth={1.4} />
                    <p>{imagesLoading ? '正在获取官方镜像列表…' : (imageSearch || imageFilter === 'installed' ? '没有匹配的镜像' : '暂无可用镜像，请检查网络')}</p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="settings-page">
              <h2>环境设置</h2>
              <p className="muted">首次安装 COSI 不会自动下载依赖；可在此配置各组件安装路径，再点击「一键安装依赖」（已安装组件会自动跳过）。留空使用默认目录。</p>
              <label className="field">Android SDK 路径（留空使用 %LOCALAPPDATA%\COSI\sdk）
                <input value={settings.sdkRoot} placeholder="例如 C:\Android\Sdk" onChange={e => setSettings({ ...settings, sdkRoot: e.target.value })} />
              </label>
              <label className="field">Java / JDK 路径（需 JDK 21 及以上，留空自动下载到默认目录）
                <input value={settings.javaHome} placeholder="例如 C:\Program Files\Java\jdk-21" onChange={e => setSettings({ ...settings, javaHome: e.target.value })} />
              </label>
              <label className="field">command-line tools 路径（含 sdkmanager / avdmanager，留空使用 SDK 默认目录）
                <input value={settings.cmdlineToolsPath} placeholder="例如 D:\Android\cmdline-tools\latest" onChange={e => setSettings({ ...settings, cmdlineToolsPath: e.target.value })} />
              </label>
              <label className="field">emulator 路径（模拟器引擎目录，留空使用 SDK 默认目录）
                <input value={settings.emulatorPath} placeholder="例如 D:\Android\emulator" onChange={e => setSettings({ ...settings, emulatorPath: e.target.value })} />
              </label>
              <label className="field">platform-tools (ADB) 路径（留空使用 SDK 默认目录）
                <input value={settings.platformToolsPath} placeholder="例如 D:\Android\platform-tools" onChange={e => setSettings({ ...settings, platformToolsPath: e.target.value })} />
              </label>
              <label className="field">AAOS 镜像存放路径（留空使用 SDK 下 system-images）
                <input value={settings.imagesPath} placeholder="例如 D:\AAOS\system-images" onChange={e => setSettings({ ...settings, imagesPath: e.target.value })} />
              </label>
              <div className="row-actions">
                <button type="button" className="btn btn-primary" onClick={() => void handleSaveSettings()}>
                  {settingsSaved ? <Check size={15} /> : null}保存设置
                </button>
                <button type="button" className="btn" disabled={Boolean(envProgress)}
                  onClick={() => void handleInstallDeps()}>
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
              {devices.length > 0 && (
                <div className="manage-devices">
                  <h3>已创建设备</h3>
                  {devices.map(d => (
                    <div className="manage-row" key={d.id}>
                      <span>{d.name}</span>
                      <span className="mono muted">{d.imageId}</span>
                      <button type="button" className="btn btn-sm" disabled={d.running}
                        onClick={async () => { await api.deleteDevice(d.id); await refreshImages(); notify('已删除设备'); }}>删除</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {creating && (
        <div className="modal-backdrop" onClick={() => busyId ? null : setCreating(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <header className="modal-head">
              <h2>新建设备</h2>
              <button type="button" className="icon-btn" onClick={() => setCreating(false)} disabled={busyId === '__create__'}><X size={17} /></button>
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
                    className={`image-item${selectedImage === image.id ? ' selected' : ''}`}
                    onClick={() => setSelectedImage(image.id)}>
                    <div className="image-main">
                      <strong>Android {androidVersion(image.api)} · {image.play ? 'Google Play' : 'Google APIs'}</strong>
                      <span className="mono muted">{image.id}</span>
                    </div>
                    <div className="image-tags">
                      <span className="tag">{image.abi}</span>
                      {selectedImage === image.id && <Check size={15} className="check" />}
                    </div>
                  </button>
                ))}
                {!installedImages.length && (
                  <div className="image-empty">
                    {imagesLoading ? '正在获取已下载镜像…' : '还没有已下载的 AAOS 系统镜像'}
                    {!imagesLoading && (
                      <div><button type="button" className="link-btn" onClick={() => { setCreating(false); setTab('images'); }}>前往「镜像」页面下载</button></div>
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
              <button type="button" className="btn" disabled={busyId === '__create__'} onClick={() => setCreating(false)}>取消</button>
              <button type="button" className="link-btn" style={{ marginRight: 'auto' }} onClick={() => { setCreating(false); setTab('images'); }}>去镜像页下载</button>
              <button type="button" className="btn btn-primary" disabled={!form.imageId || busyId === '__create__'} onClick={() => void handleCreate()}>
                {busyId === '__create__' ? <Loader2 size={15} className="spin" /> : null}
                创建设备
              </button>
            </footer>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
