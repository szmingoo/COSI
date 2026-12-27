# COSI · Android Automotive OS 模拟器

COSI 是一个面向 Windows 的轻量 Android Automotive OS（AAOS）模拟器管理程序，基于 **Android SDK command-line tools + Google 官方 AAOS 系统镜像** 构建，界面与交互参考 MuMu 模拟器。

- 「环境配置」页集中配置依赖路径、一键安装依赖，并在 AAOS 镜像存放路径下方下载 / 删除 **官方 AAOS 系统镜像**（Android 16 ~ 11，Google Play / Google APIs 版）；入口位于右上角三横菜单（含「设置」与「关于」）
- 新建设备时从已下载镜像中选择，并配置分辨率 / DPI / CPU / 内存；设备支持 **启动 / 停止 / 编辑 / 删除**，以及 **批量操作**（全选、批量启动 / 关闭 / 删除）、**排列窗口**、**排序**（按时间 / 编号 / 名称）与 **卡片 / 列表查看方式**
- 设备启动时自动分配 Windows 未占用的局域网端口并显示 `本机局域网IP:端口`，无需手动配置或持久化，支持局域网其他设备访问车机 ADB 或车机内服务
- 不捆绑 Android Studio，也不预装依赖与镜像，按需安装；主窗口固定 860 × 580（与 MuMu 模拟器主窗口一致），不可缩放

## 环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11 x64 |
| 网络 | 首次启动与下载镜像需联网（默认使用腾讯云 Android SDK 镜像、清华 Adoptium JDK 镜像） |
| 虚拟化 | 建议开启 Windows 虚拟机平台（WHPX）或 Intel HAXM，BIOS 中开启 VT-x/AMD-V |
| 磁盘空间 | 工具链约 2 GB，每个系统镜像约 1~2 GB，AVD 数据另需空间 |
| 内存 | 建议 8 GB 及以上 |

## 安装与首次启动

1. 运行 `COSI-Setup-1.0.1.exe`，按提示安装（默认安装到当前用户目录，可自定义）。
2. 首次启动**不会自动下载依赖**。点击「启动设备」或「新建设备」时会提示「请到环境设置页面安装所需依赖」；也可直接进入「环境配置」配置各组件路径后点击「一键安装依赖」，按需补装（支持断点续传）：
   - Temurin OpenJDK 21（清华镜像，约 205 MB）
   - Android SDK command-line tools 24.0（腾讯云镜像，约 148 MB）
   - `emulator`（约 457 MB）与 `platform-tools`（含 ADB，约 8 MB）
   - 自动接受 SDK 许可证并写入 `licenses` 目录
3. 依赖就绪后即可在「环境配置」页的 AAOS 镜像存放路径下方下载系统镜像，再新建设备。依赖合计约 820 MB，单个 AAOS 系统镜像约 1.5 GB。

> 如本机已安装 Android Studio / JDK 21，可在「环境配置」页填写已有 SDK 与 JDK 路径，跳过下载直接复用。

设备列表为空时，会按依赖与 AAOS 镜像的实际安装状态动态显示提示，并引导前往「环境配置」配置路径、安装依赖或下载镜像。

## 使用说明

### 下载 / 删除系统镜像

在「环境配置」页 **AAOS 镜像存放路径** 输入框下方：

1. 列表从腾讯云 Android SDK 镜像实时同步，按 Android 版本从高到低排列，显示 ABI、压缩包体积与下载状态。
2. 点击「下载」获取所需 AAOS 系统镜像（单个约 1.5 GB，下载完成后立即自动解压并写入 `package.xml`，支持断点续传与失败自动重试）。
3. 已下载镜像可点击「删除」释放磁盘空间；若已有设备使用该镜像，需先删除对应设备。

### 新建 / 编辑设备

- 点击主界面「+ 新建设备」：输入名称、从**已下载**镜像中选择，配置分辨率（默认 `1408 × 792`，另有 `1080 × 600`、`1024 × 768`、`800 × 1280`、`1280 × 1606`）、DPI、CPU 核数与运行内存，点击「创建设备」。
- 点击设备行右侧的 ✎ 编辑按钮：表单与新建设备一致，可修改名称、已下载镜像及分辨率 / DPI / CPU / 内存，点击「保存修改」。**运行中的设备不可编辑，需先停止。**
- 点击设备行右侧的删除按钮可删除未运行的设备（同时删除对应 AVD 目录）。

### 启动 / 停止

- 点击设备右侧黑色圆形按钮：未开机为 ▶ 启动，运行中 ■ 停止。
- 启动时以独立图形窗口打开 AAOS 系统，在 ADB 自动发现范围 `5554–5584` 内分配偶数控制台端口（对应 `emulator-<端口>` 与 `端口 + 1` 的 ADB TCP 端口，共 16 对，与 MuMu 等模拟器共用）；会同时检测这一对端口是否空闲，避开 MuMuPlayer 等占用 `5555` 的软件，若已分配端口被抢占则启动时自动改分配。
- 模拟器窗口标题（含任务栏显示）自动同步为 `Android Emulator - <设备名称>:<端口>`，不显示 AVD 内部 ID。
- 运行状态按系统进程与实际端口识别，COSI 重启或重复启动后仍能正确显示「运行中 / 未开机」，并自动纠正端口，避免误判导致无法配置局域网端口转发；启动同一设备时自动复用已有实例，停止时清理同 AVD 的所有残留进程。
- 启动 / 停止 / 端口纠正等关键事件记录在 `%LOCALAPPDATA%\COSI\cosi.log`，便于后续排查。
- 默认使用 `-gpu swiftshader_indirect` 软件渲染（AVD 的 `hw.gpu.mode` 同为 `swiftshader_indirect`），避免无独立显卡的核显机器出现 OpenGL 渲染线程卡死。
- 设备左侧缩略图按设备 ID 显示稳定的随机底色 + 车机插画，不实时执行 `adb screencap`，避免频繁帧缓冲读回拖累核显环境下的模拟器稳定性。
- 启动前 / 停止时的端口进程清理只针对**当前设备自身的 AVD**，不会杀掉其他 COSI 设备、其他 COSI 实例或 MuMu 等第三方程序；若目标端口被其他实例占用，启动时会改用其他空闲端口，窗口标题同步也只按目标 AVD 的 PID 精确匹配。
- 停止时仅对 COSI 启动的设备执行 `adb emu kill`，超时后终止模拟器进程，避免误杀占用端口的其他程序。
- 关闭 COSI 主窗口时会自动停止所有正在运行的设备。

### 批量操作、排序与查看方式

- **批量操作**：点击「批量操作」进入勾选模式，支持全选 / 逐行勾选，批量「启动」「关闭」或「更多 → 删除选中设备」（自动跳过运行中的设备），点击「取消批量操作」退出。
- **排列窗口**：点击「排列窗口」将 COSI 启动的模拟器窗口按网格平铺到主屏工作区，不影响 MuMu 等其他程序的窗口。
- **排序**：工具栏右侧排序按钮支持「按时间排序」「按编号排序」「按名称排序」，再次点击当前项可切换升序 / 降序。
- **查看方式**：可在「卡片视图」（带随机色插画缩略图）与「列表视图」（紧凑行 + 更多菜单）之间切换；搜索按钮同样位于工具栏右侧。

### 设备 IP 与局域网端口转发

- 每个模拟器实例通过宿主机内的 NAT 虚拟路由获得固定虚拟 IP `10.0.2.15`，访问宿主机用 `10.0.2.2`（DNS `10.0.2.3`），**没有独立局域网 IP**；多个实例各自独立，不能直接互相访问。
- 设备启动时自动从 `15555–19999` 中挑选 Windows 当前未占用的端口，监听 `0.0.0.0:<端口>` 并中继到模拟器的 ADB TCP 端口（`adbPort + 1`）；设备名称下方直接显示 `IP <本机局域网IP>:<端口> · ADB emulator-<端口>`，停止后该端口立即释放。
- 为方便外部程序读取，`%LOCALAPPDATA%\COSI\state.json` 在 COSI 运行期间会临时写入 `adbForwardPort` / `adbForwardAddress`（如 `192.168.31.111:15555`），关闭转发、关闭 COSI 或下次启动时清除；设备名称与运行状态则持久保存在 `runtime.devices`，直到该设备从列表中删除。
- 点击运行中设备右侧的 **网络图标** 打开「局域网端口转发」：
  - **ADB 局域网访问**：复制 `adb connect <本机局域网IP>:<端口>`，无需管理员权限或 `netsh portproxy`；手动关闭后，本次运行不会自动重开，下次启动设备会重新分配端口。
  - **转发车机自定义端口**：输入自定义车机内端口（如 `8080`），通过 `adb forward` + 内置 TCP 中继映射到自动分配的局域网端口，显示 `http://<本机局域网IP>:<端口>`。
  - 停止设备或关闭 COSI 时会自动清理所有转发；若外部设备无法访问，请在 Windows 防火墙中允许 COSI 通过专用网络。

### 支持的官方镜像（x86_64）

从 Google 官方 `sys-img/android-automotive/sys-img2-*.xml` 动态获取，当前包含：

| Android 版本 | API | 变体 |
| --- | --- | --- |
| Android 16 | 36.1 | Google Play / Google APIs / 16 KB 页版本 |
| Android 15 | 35-ext15 | Google Play / Google APIs |
| Android 14 | 34-ext9 | Google Play / Google APIs |
| Android 13 | 33 | Google APIs |
| Android 12 | 32 | Google Play |
| Android 11 | 30 | Google Play |

## 环境配置页

- **Android SDK 路径**：留空使用 `%LOCALAPPDATA%\COSI\sdk`；填写后复用已有 SDK。
- **Java / JDK 路径**：需 JDK 21 及以上，留空自动下载到 `%LOCALAPPDATA%\COSI\runtime`。
- **command-line tools 路径**：包含 `sdkmanager` / `avdmanager` 的工具目录，留空使用 SDK 下 `cmdline-tools\latest`。
- **emulator 路径**：模拟器引擎目录，留空使用 SDK 下 `emulator`。
- **platform-tools (ADB) 路径**：留空使用 SDK 下 `platform-tools`。
- **AAOS 镜像存放路径**：留空使用 SDK 下 `system-images`；自定义时会自动建立目录联接以兼容标准 SDK 目录结构（建议在下载镜像前配置，已有镜像需手动迁移）。
- **自动保存**：每个路径输入框修改后自动保存，无需手动点保存。
- **一键安装依赖**：位于说明文案右侧，只补装缺失组件，已安装组件自动跳过；不会下载 AAOS 系统镜像。
- **AAOS 系统镜像下载**：位于 AAOS 镜像存放路径下方，可下载 / 删除官方系统镜像。

## 数据目录

所有数据默认保存在 `%LOCALAPPDATA%\COSI\`：

```text
%LOCALAPPDATA%\COSI\
├── state.json          # 设备列表与设置
├── sdk\                # cmdline-tools、emulator、platform-tools、system-images
├── avd\                # 各设备 AVD 目录（<id>.avd\config.ini）
├── runtime\            # 自动下载的 JDK
└── cache\              # 安装包缓存
```

卸载 COSI 不会自动删除该目录；如需彻底清理，可手动删除。

## 常见问题

**Q：启动时报错缺少虚拟化支持 / 模拟器无法启动？**
在 Windows 功能中启用「Hyper-V」「Windows 虚拟机监控程序平台」「虚拟机平台」，并确认 BIOS 已开启 CPU 虚拟化；重启后重试。

**Q：镜像下载慢或失败？**
COSI 默认走国内镜像（`mirrors.cloud.tencent.com/AndroidSDK`、`mirrors.tuna.tsinghua.edu.cn/Adoptium`），无需代理；支持断点续传，中断后重试会接着已下载部分继续，已完成的 zip 会复用缓存。若在「设置」中指定了自定义 SDK/JDK 路径，则会直接复用本机已有环境。

**Q：能否用 ADB 连接 COSI 里的车机？**
可以。设备运行后通过 `adb connect 127.0.0.1:<adb端口+1>` 或直接对 `emulator-<端口>` 执行 ADB 命令，例如 `adb -s emulator-5554 shell getprop ro.build.version.release`。设备启动后会自动分配未占用的局域网端口并显示在设备名称下方，局域网内其他电脑直接执行 `adb connect <本机局域网IP>:<显示端口>` 即可（也可点击网络图标复制命令）。注意 AAOS 模拟器是纯软件镜像，没有真实车机的 USB VID。

**Q：command-line tools 是什么，用来干什么？**
Android SDK Command-Line Tools 是 Google 官方的命令行工具包，提供 `avdmanager`（创建/管理 AVD 设备配置）与 `sdkmanager`（查询/管理 SDK 包）。COSI 现按 AOSP 官方 `create_avd_config.sh` 格式直接生成 AVD 配置，组件与系统镜像下载也已改为国内镜像直连 + 断点续传，因此不再调用这两个命令；仍保留该组件的安装与路径配置以便与标准 Android SDK 环境兼容。

**Q：为什么设备列表只有启动/停止/编辑/删除/端口转发？**
按设计定位，COSI 只负责官方 AAOS 镜像的下载、模拟器生命周期管理与网络访问，不提供快照、多开配置、应用安装等附加功能。

## 开发构建

```bash
pnpm install
pnpm run build
pnpm exec electron-builder --win --x64
```

开发调试：

```bash
VITE_DEV_SERVER_URL=http://127.0.0.1:5173 pnpm exec electron .
```

构建产物输出到 `release/COSI-Setup-<version>.exe`。

## 许可证

MIT
