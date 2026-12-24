# Jalium SDK 第七阶段 · 桌面和 Web 发布

`0.7.0-preview.1` 提供 Windows、macOS、Linux、Web 应用发布。随附的 [Catalogue](../examples/ui/catalogue/Catalogue.jalproj) 包含 19 个 Jalium 源文件和 360 个控件示例。每种桌面格式分别生成 x64 和 ARM64 两份，连同三种 Web 形式共 27 份。安装 SDK、发布应用、签名、系统安装和实机运行分别验收。

## 先发布一个应用

使用[当前平台的安装器](../sdk/README.md)，或从源码构建后在仓库根目录运行下面的命令。安装版把 `./jal` 换成 `jal`。选择一个尚不存在的输出路径。单文件 HTML 可直接打开，不需要服务器。

```sh
./jal --version
./jal ui check examples/ui/catalogue/Catalogue.jalproj
./jal ui package examples/ui/catalogue/Catalogue.jalproj \
  --target wasm32 --format html --release --offline -o Catalogue.html
```

创建独立应用并在桌面预览。`jal ui desktop` 在本机启动应用，结束预览时清理临时运行文件。`jal publish FILE.jalpkg` 仍用于向包仓库发布类库。

```sh
./jal new ui Horizon
./jal ui desktop Horizon/Horizon.jalproj
./jal ui package Horizon/Horizon.jalproj --target windows-x64 --format msi --release -o Horizon.msi
./jal ui package Horizon/Horizon.jalproj --target macos-arm64 --format app --release -o Horizon.app
./jal ui package Horizon/Horizon.jalproj --target linux-arm64 --format appimage --release -o Horizon.AppImage
./jal ui package Horizon/Horizon.jalproj --target wasm32 --format pwa --release -o Horizon.pwa
```

[工程清单](../examples/ui/catalogue/Catalogue.jalproj) 中的 `display` 供用户看到，`identity` 标识安装和升级，`publisher` 记录发布者，`version` 使用三段整数，范围至 `255.255.65535`。`identity` 建议使用自己控制的反向域名。`icon "icon.png"` 指向工程内不超过 2 MiB 的 512×512 PNG。缺省使用 Jalium 图标。`install "menu"` 保留菜单入口，`install "minimal"` 省去 MSI 开始菜单或 Linux 安装包的桌面入口。升级时保留应用标识、工程名和架构，提高版本号。文档和偏好设置应放在用户数据目录。

工程继续使用独立的 `.jal.lock`。发布检查依赖、目标组件摘要、图标和授权材料。清单与锁文件不符时，先显式管理依赖。应用发布支持源码包和通用预编译包，遇到需要链接外部原生库的工程会给出依赖链并停止。发布器构建好产物后才将其移入目标位置，拒绝覆盖已有文件。SDK 自身的 Windows 发行文件是 EXE 安装器，下面的 ZIP 是用户应用的可选便携格式。

## 交付与验证

| 平台 | 格式和运行条件 | 本次实际验证 | 尚未验证 |
| --- | --- | --- | --- |
| Windows | `exe`、`zip`、`msi`、`msix`，DirectX 12 | 两种架构的 PE、图标、版本、MSIX 标识、尺寸、全部分块散列及所含 EXE。Wine x64 下 MSI 安装、拒绝截断包、保留旧程序、升级、卸载、保留用户文件、重装 | 原生 Windows 的 DX12 窗口、ARM64 执行、可信证书签名和系统 MSIX 安装 |
| macOS | `app`、`zip`、`dmg`、`pkg`，Metal | 两种架构的应用临时签名、归档与映像校验。Apple Silicon 上挂载、展开、启动，输入、Tab、辅助功能按下和 900×560 至 375×640 的窗口调整。另在 Mac 检查跨主机生成的 DMG 和 PKG | Intel 硬件、系统级 PKG 安装升级卸载、Developer ID 和公证 |
| Linux | `appimage`、`tar.gz`、`deb`、`rpm`，GTK 4、PangoCairo、Wayland 或 X11、Vulkan 1.1 驱动、中文字体 | ARM64 Ubuntu 24.04 与 Fedora 43 容器中的 GTK/Vulkan、DEB 与 RPM 安装升级卸载。Ubuntu 中检查截断 DEB、用户文件保留、重装、tar.gz 权限和 AppImage 提取运行。Debian 13 x64 下验证 DEB、tar.gz 与提取后的 AppRun | 物理显卡和真实显示器、FUSE 挂载、原生 x64 机器直接启动 AppImage、发行签名 |
| Web | `html`、`site`、`pwa`，Wasm 软件渲染 | 空缓存断网打开 HTML，360 项控件路由、键盘导航、搜索和五种窗口尺寸的交互。根路径和子路径的静态部署、重载、两个 PWA 安装及离线启动、失败更新恢复和新版切换 | Safari、Firefox 和手机浏览器的系统安装体验，完整读屏审计 |

应用可以脱离 SDK 运行。Linux 仍需平台库和可用的驱动。Ubuntu 的 GTK 检查使用 Xvfb 与软件 Vulkan，Fedora 和 Debian 也在虚拟显示中运行。Debian 13 x64 的 DEB 安装、GTK 启动和卸载通过。ARM Mac 的容器转译环境直接执行 x64 AppImage 返回 `Exec format error`。使用 QEMU 10.0.13 执行同一个 x64 启动器的 `--appimage-extract` 成功，内容与 tar.gz 对应文件一致。另用 unsquashfs 独立提取，执行 `AppRun --verify` 返回 0。容器没有可用的辅助功能总线。跨主机导出能生成对应文件，实际安装与签名取决于目标平台。

### 签名与分发

- 本次 Windows SDK 和示例均未提供受信任的代码签名。MSIX 需要签名证书与清单发布者匹配。可在 Windows 将 `JALIUM_SIGNTOOL` 指向 signtool.exe 的绝对路径，对 EXE、MSI 或 MSIX 使用 `--sign` 指定证书指纹。
- 在 Mac 本地导出会对应用做临时签名。`--sign` 可指定应用签名身份。签发 PKG 还需设置 `JALIUM_INSTALLER_IDENTITY`，公证需单独进行。从其他主机导出的 Mac 文件需在 Mac 上检查并签名。
- Linux 的 RPM 签名使用 `rpmsign` 和 `--sign`。本次 Linux 样例未签名。摘要文件可校验字节一致性，不能证明发行者身份。

### Web 部署

部署 `site` 或 `pwa` 时完整复制输出目录，保留末尾的目录斜杠。配置 `.mjs` 为 `application/javascript`，`.wasm` 为 `application/wasm`，`.webmanifest` 为 `application/manifest+json`。首次加载 PWA 使用 HTTPS 或 localhost。避免长期缓存 `sw.js`。更新时先部署完整资源，再切换服务工作线程文件。

清单使用相对的 `start_url` 和 `scope`，由浏览器按最终启动地址确定安装标识。同一个域名下的两个目录有各自的应用身份和缓存。新版本校验每个资源的 SHA-256，遇到 503 或摘要错误就放弃新缓存，已有页面继续使用旧版本。旧页面全部关闭后才切换。迁移目录会更改安装身份。

- Edge 的持久化配置测试在两个目录部署 1.0.0，使其中一个升级 1.1.0 时的 `scene.wasm` 请求返回 503。确认旧版本仍可断网打开，再完成升级。彻底退出浏览器、停止服务器、用原配置断网重启后，两个目录分别打开 1.1.0 和 1.0.0。
- Fedora 43 的独立 Chromium 158 会话把同一份 PWA 安装到 `/catalogue/` 和 `/other/`。分别选择独立窗口，关闭服务器，启动第一个并检查搜索控件，卸载后再启动另一个，最后清理两个安装。通过浏览器自动化接口执行。未检查系统菜单图标。

## 开发宿主和回归

浏览器、Android、iOS 的开发宿主都提供目标和格式选择。单文件按原格式导出，多个文件组成的网站与 Mac 应用可导出为 ZIP。移动宿主的编译器在本机运行。Android 和 iOS 应用自身的商店打包属于后续阶段。

- 五个桌面 SDK 各有独立安装器。对应 Windows x64 和 ARM64 的 EXE、macOS ARM64 的 PKG、Linux x64 和 ARM64 的 DEB。Windows ARM64 版包含原生 ARM64 的 jal 和 jalc，安装向导为 x64，需 Windows 11 的 x64 模拟支持。安装器构建使用同一 SVG 经 librsvg 生成图标。未在 GitHub 上传或发布。
- 在清空 PATH 的 macOS 测试中创建 UI 工程，检查 27 种目标和格式组合，覆盖中文路径、重复输出、无效目标与版本、签名不可用、损坏的图标与组件、过期锁及锁文件不变。Linux 两种架构自举并在隔离容器中运行 SDK，Windows x64 使用 Wine。未在 PowerShell 主机执行仓库的 `jal.ps1` 包装脚本。
- 浏览器离线选取控件目录，取消任务、重试并导出 HTML、静态站点、PWA、Windows MSI、Linux AppImage、Mac ZIP、PKG 和 DMG。独立的 Geometry 和 Plot 回归测试验证保存、重开、停止及导出。Edge 进程树每 100 毫秒采样一次，共 359 次，RSS 基线 268,336 KiB，采样峰值 596,688 KiB。数值包括浏览器进程和共享页，不能视为编译器独占内存或 Catalogue 的单次构建开销。
- Android API 36 模拟器处于飞行模式。通过系统目录选择器打开 19 文件工程，导出的 PWA 与浏览器下载逐字节一致，九个文件的内容也分别与桌面输出一致。iOS 模拟器上的编辑、错误定位、停止、重启、HTML 编译和系统导出使用单独用例验证，Plot 的 Wasm 与命令行一致。最终版 iOS 在独立 iPhone 模拟器内另测 PWA。系统选择器没有可靠暴露“保存”按钮的标识，自动化在竖屏按坐标点按，再从系统文件目录取回副本。iOS、Android 和浏览器三份 PWA 均为 348,859 字节，SHA-256 同为 `c8dd04333e0f88312f5ea950caa90b387b994d71aa31727a4ff0c89d7d1c2ee5`。
- Android 测试包使用临时开发证书，iOS 模拟器应用使用临时签名，设备应用未签名。两者均未做真机验收。构建快照单独保留，桌面 SDK 和开发宿主使用同一份编译器源码。验证时从快照重建了浏览器 HTML 和移动端引擎，并与安装材料逐字节比较。

## 复跑

在仓库根目录执行。前两个命令只需要本机 SDK 和测试脚本所用的系统工具。浏览器回归使用 Node.js 与 Playwright 测试驱动。SDK 和发布的应用无需安装 Node.js 或 Python。[构建说明](../sdk/SOURCE.md) 包含开发宿主、模板和资源的来源。

```sh
kit=bin/sdk/macos-arm64
./tests/sdk-publish "$kit"
./tests/sdk-preview-desktop "$kit"
base=bin/releases/Jalium-SDK-0.7.0-preview.1
node tests/sdk-publish-windows.mjs "$base-applications"
node tests/sdk-publish-web.mjs "$kit/bin/jal" "$base-hosts/Jalium.html"
node tests/ui-catalogue.mjs "$base-applications/wasm32/Catalogue.html"
```

用已安装的本机套件和本次保存的源码快照核对自举编译器、发布组件、浏览器页面和移动端引擎。此项需要 WASI SDK。Mac 上可在临时 iPhone 模拟器中另测系统文件导出。

```sh
"$base-source/tests/sdk-preview-release" "$kit" "$base-hosts"
./tests/sdk-preview-ios "$base-hosts/Jalium-iOS-Simulator.app" "$kit/bin/jal" bin/ios-check-pwa pwa
```

本地交付目录使用同一版本前缀。`-installers` 存放 SDK 安装包，`-hosts` 存放浏览器和移动开发宿主及可编辑的例子，`-applications` 存放发布样例，`-source` 存放对应源码，`-checks` 存放测试记录和截图。可在前三个目录运行 `shasum -a 256 -c SHA256SUMS.txt` 复核文件。
