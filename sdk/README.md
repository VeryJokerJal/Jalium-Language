# Jalium SDK · 0.9.0-rc.1

第九阶段候选版包含`jal`、`jalc`、Std 和 Std.UI。可创建独立项目，引用本地类库和分发包，并在可选工作区中构建和测试。编译和运行 Jalium 工程无需另装 Jalium、Node.js、Python 或 C++ 工具链。显式链接 C/C++ 时需准备目标平台工具链。

浏览器、Android 和 iOS 开发宿主提供多文件编辑与离线预览。选择工程目录后，先保存工作副本，再检查或运行。控制台预览默认 10 秒后停止。界面工程在隔离的本机 Web 视图预览，实际应用使用 Vulkan 或 Metal。外部包需随目录带入锁文件和对应的包文件。桌面可用 Ctrl+C 停止 `jal run`。

## C/C++ 互操作

使用目标平台的 C/C++ 编译器与链接工具。macOS 和 Linux 默认查找 `cc`、`c++`，Windows 以及交叉目标默认使用 `clang`、`clang++`。可通过 `CC`、`CXX` 指定单个程序的路径。交叉链接还需要目标系统库。以下示例从配套源码的根目录运行。

```sh
jal run examples/interop/call.jal --ffi --link examples/interop/sum.c --link examples/interop/scale.cpp
jal build examples/interop/exports.jal --object --header jal.h -o exports.o
```

首条命令应输出 42。将 `--object` 改为 `--shared` 并指定新的动态库文件名，可导出共享库。使用 `--cxx` 指定 C++ 链接，`--link` 可重复。仅在显式请求时链接外部文件，包里的原生库请用 `jal assets` 先提取。请使用新的输出和头文件路径。互操作不支持持续构建、覆盖已有文件或一次处理整个工作区。

## 版本和组件

标准版包含本机工具链、预览、桌面及 Web 发布、iOS 离线工程导出。Android 设备额外内置 Android 打包。完整离线版包含全部 Jalium 发布组件。项目依赖、签名材料、Mac 上的 Xcode 与平台 SDK 需单独准备。发行目录中的 `SDK.json` 描述组件版本、字节数和 SHA-256，`SHA256SUMS` 校验安装树，`LICENSES.txt` 保留第三方授权。

```sh
jal sdk verify
jal sdk list
jal sdk install android android.jalpack --offline
jal sdk install ios ios.jalpack --offline
jal sdk remove android
```

`verify` 校验发行文件，`list` 核对可选组件并显示内置、可补装、已安装或损坏状态。补装时可将路径换为指向同版文件的 HTTPS 直链，去掉 `--offline` 并确保未设置 `JALIUM_OFFLINE=1`。下载或拷贝中断时重新执行同一命令即可。组件保存在当前用户的 SDK 状态目录下，按 SDK 版本隔离。重复安装不增加副本，删除命令只移除指定的可选组件。离线版无需执行补装命令。

浏览器使用“组件”导入同版 `android.jalpack`。清理站点数据后可再次导入，清理前先另存工程。iPhone 标准版在选择 Android 编译时按提示导入该文件。iOS 的最后签名步骤在 Mac 上执行。

## 安装与验证

- Windows 下载匹配处理器的 `.exe`，双击后选“安装”。程序安装到 `%LOCALAPPDATA%\Programs\Jalium\SDK` 并更新当前用户的 PATH。安装与卸载均支持 `/S` 静默模式。在系统设置的“已安装的应用”中可卸载。ARM64 版的工具为原生 ARM64，安装向导需要 Windows 11 的 x64 模拟支持。
- Apple Silicon Mac 双击 `.pkg`，安装到 `/usr/local/share/jalium`，通过 `/etc/paths.d/jalium` 注册命令。
- Ubuntu 或 Debian 使用 `sudo apt install ./Jalium-SDK-0.9.0-rc.1-standard-linux-x64.deb`，ARM64 用户将文件名中的 `x64` 换为 `arm64`。使用 `sudo apt remove jalium-sdk` 卸载。

Windows 和 macOS 预览安装器未使用发行证书签名，macOS 版未经公证。下载后可用 PowerShell 的 `Get-FileHash`、macOS 的 `shasum -a 256` 或 Linux 的 `sha256sum` 与安装器同目录的 SHA256SUMS.txt 比对。

安装完成后重开终端，运行 `jal --version`。把下一行保存为 UTF-8 文件 `hello.jal`。

```jal
main = { print 6 * 7; 0; }
```

```sh
jal check hello.jal
jal run hello.jal
jal build hello.jal --release -o hello.exe
jal targets
```

运行应输出 `42`。Windows 下用 `.\hello.exe` 运行独立程序。macOS 和 Linux 可把输出名改为 `hello`，用 `./hello` 运行。

## 创建工程

在空目录运行以下命令。文件路径使用正斜杠，Windows 命令行也可以使用反斜杠。

```sh
jal new console App
jal new library Shared
jal new test Smoke
jal new workspace Shop
jal add reference App/App.jalproj Shared/Shared.jalproj
jal workspace add Shop.jalwork App/App.jalproj
jal workspace add Shop.jalwork Smoke/Smoke.jalproj
jal graph Shop.jalwork
jal build Shop.jalwork
jal test Shop.jalwork
jal run App/App.jalproj
```

`App` 可脱离工作区运行。将 `App/src/main.jal` 换成下面的代码即可调用类库。

```jal
use Shared;
main = { print Shared.answer(); 0; }
```

新项目递归读取 `src/`。在 `.jalproj` 写入一条或多条 `source "相对路径";` 后，只使用所列文件和目录。可用 `jal sources App/App.jalproj` 查看本地项目及引用的磁盘源码，包内单元用 `jal inspect` 查看。首次向旧清单添加项目引用时会先检查迁移结果，成功后原子替换清单。无法判断旧类库类型时可在添加引用的命令后加 `--type library`。

执行 `jal build App/App.jalproj --watch` 持续进行开发构建。按 Ctrl+C 结束。省略 `-o` 时，项目输出在各自的 `bin/<目标>/<debug 或 release>/` 下。SDK 会跳过未变的项目并保护上次成功的产物。工作区的 `-o` 指定一个输出目录。独立项目的 `-o` 指定一个文件，覆盖不同内容需要核对路径并加 `--replace`。

## 分发类库

新建类库，打包一份可跨目标使用的预编译包，再把包加入一个新应用。请在干净目录中运行。

```sh
jal new library Answers
jal pack Answers/Answers.jalproj --id Demo.Answers --version 1.0.0 --kind portable
jal inspect Demo.Answers-1.0.0.jalpkg
jal new console Client
jal add package Client/Client.jalproj Demo.Answers-1.0.0.jalpkg
```

将 `Client/src/main.jal` 改为 `use Answers; main = { print Answers.answer(); 0; }`。移走 `Answers` 目录后，执行 `jal run Client/Client.jalproj` 应输出 `42`。执行 `jal build Client/Client.jalproj --target wasm32 -o client.wasm` 可从同一包生成 Wasm。

- `--kind source` 收录选定的 Jalium 源文件和显式资源。类库可声明 `resource "assets/palette.txt";`。
- `--kind portable` 使用 JIR1 保存模块、记录、常量和函数的结构，支持泛型模块、切片、循环和原地修改。当前支持语言子集。遇到不支持的语法会停止打包，可选择源码包。实现源码不随包分发，仍可能被逆向分析。只添加确定要公开的资源。
- `--kind native` 使用无 Jalium 源文件的类库项目。每个文件写一条声明，如 `native "windows-x64" = "win/calc.dll";`。源码包和通用包也可携带原生依赖。用 `jal assets Client/Client.jalproj --target windows-x64 -o selected` 导出当前依赖图中对应的文件和资源，供外部工具链接。目标支持 Windows、macOS、Linux、Android 的 x64 与 ARM64，另有 iOS ARM64 和 wasm32。
- `jal extract Demo.Answers-1.0.0.jalpkg -o unpacked` 解出包内实际文件。输出目录必须尚未创建。加 `--target` 可筛选原生文件。检查和解包不会执行包里的代码。

`jal add package` 会写入 `package "Demo.Answers" = "1.0.0" from "../Demo.Answers-1.0.0.jalpkg";`。首个路径相对工程清单，传递依赖按包内记录的文件名放在引用包旁边。分发时请一并提供这些包。SDK 同时生成 `Client/Client.jal.lock`。从 0.3 迁移已有包引用时先执行 `jal resolve Client/Client.jalproj`。将锁文件与工程一起提交。校验和用于发现文件损坏，不能代替发布者身份验证。

## 按应用锁定依赖

以下示例使用独立的目录源。请在新的空目录中运行。

```sh
jal new library Json
jal pack Json/Json.jalproj --id Acme.Json --version 1.8.0 --kind portable -o feed/Acme.Json-1.8.0.jalpkg
jal source index feed
jal source add demo feed
jal new console Orders
jal source bind Orders/Orders.jalproj "Acme.*" demo
jal add package Orders/Orders.jalproj Acme.Json 1.x
jal restore Orders/Orders.jalproj
jal build Orders/Orders.jalproj --offline
```

- `jal source add 名称 目录或HTTPS地址` 只在本机登记。名称由小写字母、数字、下划线和连字符组成。更换地址请使用新名称。未绑定的发布者使用 `official`，此预览版需自行登记测试源。对支持审核与隔离同步的服务，改用下方的 `jal registry connect`。地址中禁止放入凭据、查询参数或片段。
- 清单中 `bind "Acme.*" = "demo";` 约束直接与间接依赖，不会匹配 `AcmeTools`。运行 `jal source unbind Orders/Orders.jalproj Acme` 可恢复默认来源。同一前缀请勿混用目录中的显式文件引用和索引源。
- `package "Acme.Json" = "1.x";` 声明版本要求，`Orders/Orders.jal.lock` 记录完整包名、版本、整包 SHA-256 与来源。只接受稳定的三段数字版本，支持 `1.x`、`1.2.x`、`^1.2.3`、`~1.2.3` 和 `">=1.0.0 <2.0.0"` 等范围。
- 手改依赖后执行 `jal resolve Orders/Orders.jalproj`，兼容时沿用原锁。用 `jal upgrade Orders/Orders.jalproj Acme.Json` 选取兼容的新版本，可再加 `2.x` 修改直接引用的范围。省略包名升级整个应用。用 `jal remove package Orders/Orders.jalproj Acme.Json` 移除直接引用。
- `restore`、`check`、`build`、`run` 和 `test` 均按已有锁文件校验包，缺锁时停止。工作区内的应用各自持有锁文件。纯本地项目无需锁。加 `--offline` 或设置 `JALIUM_OFFLINE=1` 禁止访问 HTTPS。目录源和显式文件仍从磁盘读取。
- 可用 `JALIUM_SDK_STATE` 指定本机专用状态目录。清理缓存只需移走其中的 `packages` 目录。依赖编辑中断后，请用同一配置重新打开项目，保留恢复所需的 `transactions` 目录。

## 使用隔离仓库

请向测试仓库管理员取得 HTTPS 地址和测试邮箱。以下地址仅为示例。使用自签测试证书时，在 macOS 或 Linux 将 `JALIUM_CA_BUNDLE` 设为该服务的证书路径。Windows 使用系统信任存储。建议为试用指定单独的 `JALIUM_SDK_STATE`，不要混用现有来源。

```sh
jal registry connect official https://127.0.0.1:7443
jal register alice@example.test Acme
jal verify alice@example.test
jal new library Json
jal pack Json/Json.jalproj --id Acme.Json --version 1.8.0 --kind portable
jal publish Acme.Json-1.8.0.jalpkg
jal registry status Acme.Json 1.8.0
jal search Acme.Json
jal new console App
jal add package App/App.jalproj Acme.Json 1.x
jal registry sync
jal logout
```

`verify` 从标准输入读取一次性验证码。重新登录使用 `jal login 邮箱`，再执行 `jal verify 邮箱`。会话有效期为 24 小时，默认使用系统凭据服务，Linux 桌面需要 libsecret 和可用的密钥环。自动化可将 `verify --session-stdout` 的输出通过私有管道传给需要登录的命令，并加 `--session-stdin`。不要将该输出写入日志或源码。

声明组织使用 `jal registry org 名称`。包所有者可运行 `jal registry grant Acme.Json Nova` 委托发布，`revoke` 撤销，`transfer` 永久转让并更换后续版本的前缀。用 `jal registry help` 查看审核和申诉命令。默认操作 `official`，可用 `--source 名称` 指定仓库。

连接仓库后，SDK 在读取已锁定的缓存前检查隔离记录。断网时使用最近同步的记录。普通下架的版本可按已有锁文件还原，已隔离版本会停止下载和使用。更正隔离记录后请联网运行 `jal registry sync`。

## 发布桌面与 Web 应用

```sh
jal new ui Horizon
jal ui desktop Horizon/Horizon.jalproj
jal ui package Horizon/Horizon.jalproj --release --target windows-x64 --format exe -o Horizon.exe
jal ui package Horizon/Horizon.jalproj --release --target macos-arm64 --format app -o Horizon.app
jal ui package Horizon/Horizon.jalproj --release --target linux-x64 --format deb -o Horizon.deb
jal ui package Horizon/Horizon.jalproj --release --target wasm32 --format html -o Horizon.html
jal ui package Horizon/Horizon.jalproj --release --target wasm32 --format pwa -o Horizon-site
```

每次指定一个新文件或目录。发布沿用应用的锁文件，断网时加 `--offline`。用 `jal publish FILE.jalpkg` 向包仓库发布类库。应用包含所选平台的渲染器和程序，使用者无需 SDK。Linux 需要 GTK 4、PangoCairo、Vulkan 驱动、Wayland 或 X11，显示中文还需要中文字体。

| 目标 | `--format` |
| --- | --- |
| `windows-x64`、`windows-arm64` | `exe`、`zip`、`msi`、`msix` |
| `macos-x64`、`macos-arm64` | `app`、`zip`、`dmg`、`pkg` |
| `linux-x64`、`linux-arm64` | `appimage`、`tar.gz`、`deb`、`rpm` |
| `wasm32` | `html`、`site`、`pwa` |

`html` 可直接离线打开。`site` 和 `pwa` 需要发布整个目录，服务器应正确配置 .mjs、.wasm 和 .webmanifest 的 MIME 类型。PWA 首次需要 HTTPS 或 localhost。缓存完整后可断网重开，关闭原版页面后切换到已缓存的新版。浏览器和手机开发宿主通过“编译”选择发布目标，网站目录和 Mac 应用以 ZIP 导出。

在 `type = ui;` 之后可写 `display "海湾"; identity "org.example.horizon"; version "1.0.0"; publisher "Example"; icon "icon.png"; install "menu";`。使用 512×512 PNG。保持工程名、应用标识、架构不变并提高版本以便升级。`install "minimal";` 省略 MSI 开始菜单或 Linux 安装包的桌面入口。应用数据请放在系统提供的用户目录中。

默认产物供本地测试。Mac 对应用做临时签名，`--sign` 可指定签名身份，PKG 的安装器身份另设 `JALIUM_INSTALLER_IDENTITY`。公证需单独进行。Windows 可设 `JALIUM_SIGNTOOL` 为 signtool.exe 的绝对路径，并将证书指纹传给 `--sign`。MSIX 安装前必须使用匹配发布者的受信任证书签名。RPM 可在 Linux 上通过 `--sign` 调用 rpmsign。签名私钥不写入工程。跨主机导出和商业签名、系统安装是独立步骤。

## 发布移动应用

用 `jal ui targets` 查看界面发布目标。以 `jal new ui Bay` 创建的项目为例，编辑 Bay/Bay.jalproj。请把标识改为自己拥有的域名，升级时提高构建号。

```jal
project Bay {
    type = ui;
    display "海湾";
    identity "org.example.bay";
    version "1.2.0";
    build "12";
    permissions "vibrate";
}
```

`build` 是 1 至 2100000000 的十进制正整数。无权限需求时省略 `permissions`。Android 支持 `internet` 和 `vibrate`，多项用英文逗号连接。声明权限不会自动增加调用权限的代码。可用 `resource "data/info.json";` 显式携带资源。手机和浏览器导入支持 PNG、JPG、JPEG、SVG、JSON、TXT 和 BIN。图标用 `icon "icon.png";` 指定 512×512 PNG，iOS 会用白色底图生成不透明图标。

### Android

```sh
jal ui package Bay/Bay.jalproj --target android-universal --sign ../credentials/upload.pem --offline -o Bay.apk
jal ui package Bay/Bay.jalproj --target android-arm64 --sign ../credentials/upload.pem --offline -o Bay.aab
```

支持 `android-arm64`、`android-x64` 和同时含两种 ABI 的 `android-universal`。手机和浏览器选择“编译”，选定 Android 架构、APK 或 AAB，再单独选取一个 PEM 文件。它须包含一把 2048 至 4096 位 RSA 私钥和对应的有效 X.509 证书，支持未加密 PKCS#8 或 PKCS#1。将它保存在项目目录外，限制访问权限，妥善备份，不要加入版本库或共享。当前不支持 JKS、加密 PEM、硬件密钥或直接读取 P12。SDK 本地生成并核对签名，拒绝密钥不匹配，也不会自动生成替代密钥。同一应用的 APK 升级必须使用原签名。商店发布请使用应用配置的上传密钥。

### iOS

```sh
jal ui package Bay/Bay.jalproj --target ios-arm64 --offline -o Bay.jalios
jal ui package Bay.jalios --target ios-simulator-arm64 --format simulator -o Bay.app
jal ui package Bay.jalios --target ios-arm64 --format development --profile dev.mobileprovision --sign "$DEV_ID" -o Bay-dev.ipa
jal ui package Bay.jalios --target ios-arm64 --format ipa --profile store.mobileprovision --sign "$DIST_ID" -o Bay-store.ipa
```

第一行可在任一开发环境执行。手机和浏览器选择“iOS 离线工程”导出。在装有同版 SDK、Xcode 和相应平台组件的 Apple Silicon Mac 上执行其余命令。也可直接用原工程清单作为输入。在 Mac 钥匙串中准备有效证书及其私钥，以完整名称或指纹指定签名身份。测试使用 Apple Development 和包含设备的描述文件，发行使用 Apple Distribution 和匹配标识的 App Store 描述文件。当前实现支持基础应用权限。SDK 不上传商店。交接包包含可编辑源文件和依赖，应通过可信渠道传递。摘要只用于验证完整性和重编译结果，不能证明来源。

## 使用范围

仍可输入单文件、目录或旧版逐行列出路径的 `.jalproj`。直接传目录时只取当前层可见的 `.jal` 文件。构建单文件或目录时需要 `-o`。构建默认目标为当前机器，其他目标可用 `--target` 选择。跨平台生成的文件需在对应系统上运行。

`jal run` 在 macOS 通过系统 JavaScriptCore 在内存中运行 Wasm，在 Linux 通过匿名内存文件执行本机程序，在 Windows 使用独立临时目录运行本机 EXE 并在正常结束后清理。用 `--` 将参数传给程序。Windows 原生标准库暂不提供参数和环境变量读取，请先查询 `System.supports`。仅运行可信源码，程序拥有当前用户的文件和网络权限。

`jal ui check` 和 `jal ui build` 选择包含 UI 模块的标准库。应用打包支持源码与通用预编译包。含有外部原生实现的依赖仍需单独链接。仓库服务独立运行，本阶段没有公开生产端点。Unicode 数据许可见 `stdlib/UNICODE-LICENSE.txt`。
