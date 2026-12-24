# SDK 第九阶段 · 跨平台验收与发行候选版

`0.9.0-rc.1` 可用于本地试装与开发。六种开发环境到五类应用目标的 30 个组合均取得生成证据。Windows 使用 Wine，手机使用模拟器，**原生系统、真机、正式签名及商店验收尚未全部完成**。本轮不对外发布正式版。

## 取用安装介质

工作区产物统一位于 `bin/releases/Jalium-SDK-0.9.0-rc.1-` 开头的目录中。源码快照中的路径以快照根目录为准。

| 目录后缀 | 交付内容 |
|---|---|
| `installers` | 10 个桌面安装器，文件名包含 `standard` 或 `offline`。Windows x64 和 ARM64 均提供 EXE 安装向导，Apple Silicon 提供 PKG，Linux x64 和 ARM64 提供 DEB |
| `hosts/standard`、`hosts/offline` | 可断网打开的 `Jalium.html`，测试签名 Android APK，iOS 模拟器应用及未签真机应用目录。含可编辑 Geometry、Bay、Catalogue、Packages 样例 |
| `components` | `android.jalpack`、`ios.jalpack`、校验及授权文件、命令参考、Mac 和 Linux 用户目录安装工具 |
| `source` | 本轮使用的编译器、SDK、仓库、运行时、测试、文档和示例源码，包含未提交的输入 |
| `checks` | `README.md`、`release.json`、`matrix.tsv`、`formats.tsv`、`ios.tsv`、`sizes.tsv`、`inventory/`、`performance/`、`logs/`、`screens/` 及源码校验和 |

先核对从可信渠道取得的校验值。Windows 可用 `Get-FileHash -Algorithm SHA256`，Mac 在安装器目录执行 `shasum -a 256 -c SHA256SUMS.txt`，Linux 用 `sha256sum -c SHA256SUMS.txt`。本地校验值用于发现传输错误，不能代替发布者签名。Windows 和 macOS 安装器无正式发行签名，Mac 未公证。宿主 APK 使用本轮临时测试身份，两版可以互相覆盖。该身份与旧预览版或后续正式版不保证相同，换签名前先导出工程。

桌面安装、命令行、项目语法和样例参见 [SDK 手册](../sdk/README.md)。安装后重开终端，执行以下命令。最后一条在相应宿主目录下执行，预期打印 `42`。

```sh
jal --version
jal sdk verify
jal sdk list
jal run Geometry/Geometry.jalproj
```

标准版内置本机开发、预览、桌面和 Web 发布以及 iOS 离线交接能力。Android 手机上的标准版另含 Android 打包组件。完整离线版备齐本版本的 Jalium 组件。项目的外部包、原生库、证书、私钥、描述文件和 Mac 上的 Xcode 仍需另备。构建普通 Jalium 工程无需 C/C++ 编译器。显式使用 [C/C++ 互操作](interop.md) 时 SDK 以管道调用系统工具链，支持可执行程序、对象文件、共享库及头文件。

### 离线导入、升级与恢复

- 在桌面进入 `components`，执行 `jal sdk install android android.jalpack --offline`。Apple Silicon Mac 收到工程后可执行 `jal sdk install ios ios.jalpack --offline`。不带 `--offline` 时可用同版 HTTPS 文件直链。每个组件的长度和 SHA-256 固定在 CLI 中。重复安装不会注册副本，`jal sdk remove android` 只移除用户缓存。`verify` 校验安装树，`list` 同时核对组件缓存。出现 `damaged` 时重新导入。
- 浏览器打开本地 HTML 后在“组件”窗口选取 `android.jalpack`。浏览器换配置、清理站点数据或更换文件位置后，可再次导入。先另存正在编辑的工程，组件恢复无法恢复被清掉的浏览器文稿。iPhone 标准版选择 Android 编译目标后按提示导入组件，再单独选择签名文件。签名材料放在工程外。
- Android 安装 `Jalium-Android.apk`。iOS 模拟器用 `xcrun simctl install booted Jalium-iOS-Simulator.app`。`Jalium-iOS-Device-Unsigned.app` 尚不能在真机安装。发布应用时，Mac 可直接打开源项目，其他设备导出 `.jalios` 后交给同版 Mac。签名、描述文件和独立检查见[移动发布](sdk-phase8.md)。
- Windows 按当前用户覆盖安装，卸载用“已安装的应用”。Linux 可用 `sudo apt install ./文件名.deb`，同版本换版可用 `sudo dpkg -i ./文件名.deb`，卸载用 `sudo apt remove jalium-sdk`。Mac 系统安装使用 PKG。卸载时先核对 `pkgutil --files com.jalium.language.sdk`，仅移除 `/usr/local/share/jalium` 中该包登记的文件和对应 `/etc/paths.d/jalium`，不要一并删除用户文稿或个人状态目录。
- 升级前保留前版安装器和可编辑工程。安装完成后用 `sdk verify`、`sdk list` 和原工程做一次离线运行。系统安装修复失败时可重新安装保留的上一版本。Windows 安装器在临时目录校验后替换文件，报错时尝试回退。系统安装器在断电或强杀情况下的完整恢复仍待测。

Mac 和 Linux 如需并存多版，可在空目录展开可信安装器，再用随附的 `activate-sdk` 管理私有目录。它使用系统 Perl 核心模块。以下示例在 `components` 下执行，`media` 指向所选安装器。首次安装时省略最后的回滚命令。

```sh
work=$(mktemp -d)
dest="$HOME/.local/jalium"
case "$(uname -s)" in
  Darwin) pkgutil --expand-full "$media" "$work/pkg"
          kit="$work/pkg/sdk.pkg/Payload/usr/local/share/jalium" ;;
  Linux)  dpkg-deb -x "$media" "$work/deb"
          kit="$work/deb/usr/lib/jalium" ;;
esac
./activate-sdk "$kit" "$dest"
"$dest/current/bin/jal" sdk verify
./activate-sdk --rollback "$dest"
```

工具在私有目录内校验固定文件清单，再切换 `current` 符号链接，`previous` 保留前一份安装。中断后原命令可重试。强行停止可能留下未激活的 `versions/.incoming-*` 暂存目录。只在确认没有安装任务时清理这些目录。不会自动迁移项目、重写依赖锁或复制密钥。此工具面向带组件清单的 0.9 发行树，0.8 回退用保留的 0.8 安装器。

## 交接文档与仓库恢复

- [多文件和旧项目迁移](sdk-phase2.md)、[JPK1 包与预编译分发](sdk-phase3.md)、[锁文件和按前缀绑定源](sdk-phase4.md)。升级 SDK 本身不触发工程升级。首次添加包或引用时先生成候选清单，失败自动恢复。不同应用各自锁定，日常构建与还原不代替显式依赖管理。
- [仓库部署与审核](sdk-phase5.md)、[六端开发](sdk-phase6.md)、[桌面与 Web 发布](sdk-phase7.md)、[Android 和 iOS](sdk-phase8.md)、[构建发行介质](../sdk/SOURCE.md)。仓库服务使用 .NET 10，开发机使用 SDK 无需启动服务。
- 仓库当前仅监听本机 HTTPS，使用隔离测试信箱。准备独立私有目录，按第五阶段说明构建 `registry`，指定 `JALIUM_REGISTRY_CLI` 为已验证的 `jal`，用 `tools/registry-local` 启动。发布前测试注册、授权、自动审核、下载和清空缓存后的还原。
- 备份时停止写入并等待服务正常退出，复制整个数据目录，连同 `registry.sqlite`、存在的 SQLite 辅助文件和子目录一并保存。以独立受限方式保管证书和私钥。恢复到新的仅所有人可访问目录，保留原目录，核对数据库摘要，使用匹配版本和隔离端口启动，复核权限、撤权与下架状态。再通过保留的原源地址和信任配置验证两份锁文件的冷还原及运行结果。若验证失败则停止新实例并切回原目录。`tests/sdk-registry.mjs` 已验证本地停服快照恢复。生产域名、真实邮件、运维授权和生产恢复演练尚未验证。

## 跨平台验收结果

每个环境对同一份 Catalogue 工程生成以下文件。Linux 分 x64、ARM64 两次执行，每次共 31 个应用发布项和一个 iOS 交接文件，共 7 × 32 = 224 项。`matrix.tsv` 按六种环境汇总，`formats.tsv` 按宿主、架构、格式分别列出字节数、摘要、签名、安装、启动和升级状态。

| 目标 | 每个宿主 | 细分 |
|---|---:|---|
| Windows | 8 | x64、ARM64 × EXE、MSI、MSIX、便携应用 ZIP |
| macOS | 6 | x64、ARM64 × 含 .app 的 ZIP、DMG、PKG。CLI 另测 .app 目录 |
| Linux | 8 | x64、ARM64 × AppImage、tar.gz、DEB、RPM |
| Web | 3 | wasm32 离线 HTML、静态站、PWA |
| Android | 6 | ARM64、x64、通用 × APK、AAB |
| iOS 交接 | 1 | 对比 .jalios，Mac 本地用原工程重编，其余通过文件交接 |

此处 ZIP 只用于用户应用的便携发布。Windows SDK 本身只交付 EXE 安装器。

- 桌面使用已打包的离线版 CLI，Mac 为 Apple Silicon，Linux 为断网 Ubuntu 20.04 容器，Windows 为 Wine x64。浏览器为断网 Edge。Android 模拟器使用标准版引擎，iOS 模拟器使用离线版引擎。手机批测只在临时副本中替代重复点按与文件保存，保留实际加载、编译、签名和结果处理。另测正式测试宿主中的交互与文件导出。模拟器和 Wine 的证据单列。
- 同一目标的确定性文件逐字节比较。静态站和 PWA 将 ZIP 还原为逐文件摘要后比较。非 Mac 宿主的 macOS 包互比。Mac 原生封装单独验应用签名、DMG、PKG 和资源。ARM64 的两个程序去签后相同，x64 比较代码段。测试签名的 42 个 Android 文件均匹配独立验签通过的样本。
- Android 模拟器验证 APK 首装、启动、同密钥 1.0.0 升级到 1.0.1、首次安装时间保留和 AAB 拆分安装。开发宿主标准版覆盖成离线版后编辑结果仍为 `54`。iOS 标准版从界面导入组件，保存 Bay 和 Catalogue 的 APK、AAB 与交接文件。七条 Mac 重编记录的场景和图标相同，模拟器的编辑、旋转、输入、恢复通过。无 Apple Distribution 身份或描述文件，未生成可提交商店的 IPA。
- 浏览器覆盖错误导入、刷新、移除、缓存丢失和重导入、窄宽屏与键盘焦点、静态站子路径、PWA 中断更新和离线重开。真机辅助技术、其他浏览器及商店安装仍待验证。
- Linux 两种架构和 Wine x64 验证从 0.8 升至标准版再到离线版，项目和锁定依赖保持原样。Mac 在用户目录展开安装介质。私有安装切换验证损坏拒绝、强杀、重试、重复安装及回滚。还测试组件 HTTPS 断流、校验失败、缓存修复、不可用源、撤权、迁移中断、构建取消、签名材料缺失及恢复。
- 安装树清单、Linux 动态装载日志和 Mac 沙箱见 `checks`。Mac 在禁止执行 Node.js 和 Python 的条件下完成全新自举、校验、运行、互操作、签名、打包和两版 PKG 生成。Node.js 在仓库里承担浏览器自动化和性能测量。历史兼容脚本仍在源码中，发行 SDK 未携带这些脚本。全平台完整进程追踪、原生 Windows、系统级 Mac 安装及断电恢复、实体手机、正式签名与商店审核保留为未验证。

## 规模测试和复现

在 Apple M6、macOS 27.4 上对比已安装的 0.8.0-preview.1 与 0.9.0-rc.1。相同的 10 万行、1,000 个模块分别拆为 1、10、100、1,000 个文件。目标 wasm32，开发模式，未清除操作系统文件缓存。编译器文件摘要在两版间相同。每次检查输出与参考产物，并验证增量结果。

每组预热 2 次，测 31 次，首轮先基线，第二轮先候选版。性能目录内两份 README 给出中位数、P95、独立进程峰值 RSS、复用数和产物字节数。1000 文件的函数体样本首轮 CLI 中位数分别为 45.938、46.878 ms，P95 为 60.642、111.027 ms。反向复测中同一编译器的完整编译中位数也从 14.764 到 33.856 ms，存在明显时段波动。

追加交替测试，每轮两个版本使用同一目录、新输出、相同的已锁定本地依赖，轮换启动顺序。各预热 2 次，测 61 次。下表列出 1,000 文件 CLI 耗时，单位 ms。

| 输入 | 0.8 中位数 | 0.9 中位数 | 0.8 P95 | 0.9 P95 |
|---|---:|---:|---:|---:|
| 函数体样本 | 47.517 | 48.110 | 67.042 | 57.569 |
| 共享接口样本 | 51.324 | 53.250 | 70.435 | 73.888 |

首轮候选版 1,000 文件本地编辑中位数 1.889 ms，至少复用 1,000 / 1,001 个函数。调整所有模块依赖的记录字段顺序时中位数 13.425 ms，复用 0 / 1,001。这里的增量延迟来自持续运行的编译器，CLI 数据包括文件读取和写出。依赖还原单独使用 Plot 样例，不代表千模块网络还原。两版结果接近且存在波动，本轮未证实编译提速。

从交付源码根目录使用已解开的发行树复现。将 `BASE`、`RC`、`HOSTS` 指向两个安装根及浏览器离线版宿主目录，`out` 指向新建测试目录。测试观察器使用 Node.js，SDK 进程本身不需要它。

```sh
export JALIUM_BENCH_RESTORE="$HOSTS/Packages/Plot/Plot.jalproj"
export JALIUM_BENCH_RSS=1 JALIUM_OFFLINE=1 JALIUM_SDK_STATE="$out/state"
for name in baseline candidate; do
  export JALIUM_BENCH_SDK="$BASE"
  if [ "$name" = candidate ]; then export JALIUM_BENCH_SDK="$RC"; fi
  node tools/measure-projects.mjs 31 >"$out/$name-body.jsonl"
  node tools/measure-projects.mjs 31 --types >"$out/$name-types.jsonl"
done
node tools/report-sdk-performance.mjs "$out"
export JALIUM_BENCH_SDK="$BASE" JALIUM_BENCH_PAIR="$RC"
node tools/measure-projects.mjs 61 >"$out/pair-body.jsonl"
node tools/measure-projects.mjs 61 --types >"$out/pair-types.jsonl"
```

## 验收命令

下列测试在源码根目录执行，脚本内列有输入约束。STD 和 RC 代表标准版及离线版的已验证安装根目录，PACKS 指向可选组件目录。TEST_PEM 仅为一次性测试凭据，勿使用正式发布私钥。手机批量测试会把测试凭据放入隔离模拟器。运行浏览器测试前设置 JALIUM_BROWSER 和 JALIUM_PLAYWRIGHT。请勿在生产设备上运行模拟器测试。

```sh
tests/sdk-components "$STD" "$RC" "$PACKS" "$TEST_PEM"
tests/sdk-activation "$STD" "$RC"
tests/sdk-processes "$RC" "$TEST_PEM"
tests/sdk-interop "$STD"
JALIUM_TEST_CLI="$STD/bin/jal" node tests/interop.mjs --dotnet
node tests/sdk-https.mjs "$STD" "$PACKS/android.jalpack"
node tests/sdk-registry.mjs "$STD"
tests/sdk-matrix "$RC/bin/jal" "$TEST_PEM" "$matrix/macos"
tests/sdk-windows "$WIN_X64_OFFLINE_EXE" "$TEST_PEM" "$matrix/windows"
node tests/sdk-matrix-web.mjs "$WEB_STD/Jalium.html" "$PACKS/android.jalpack" "$TEST_PEM" "$matrix/browser" "$matrix/macos"
tests/sdk-matrix-mobile android "$PREVIEW_ANDROID_HOST" "$TEST_PEM" "$matrix/android"
tests/sdk-matrix-mobile ios "$PREVIEW_OFFLINE" "$TEST_PEM" "$matrix/ios"
tests/sdk-matrix-mac "$STD" "$PACKS/ios.jalpack" "$matrix" "$out/rebuilt" >"$out/mac-routes.log"
node tests/sdk-matrix-verify.mjs "$matrix" "$out" "$out/results"
```

命令分平台执行。Linux 用第一条桌面矩阵命令分别写到 `linux-x64`、`linux-arm64`。Windows 脚本需要 Wine x64 与显示环境。手机矩阵接收 [构建指南](../sdk/SOURCE.md) 生成的预览目录，包含内部引擎。Mac 原始工程无需先传输。汇总脚本按目录读取证据，缺少原始证据时签名和设备运行保持未验。独立验签需要把 `tests/sdk-mobile` 的结果放在 `$out/mobile`，记录 `tests/sdk-android-verify` 输出为 `$out/independent.log`。使用同一份测试身份以便逐字节核对。补充的运行日志为 `web-app.log`、`mac-bundle.log` 和 `android-runs.log`。测试签名私钥不随结果交付。
