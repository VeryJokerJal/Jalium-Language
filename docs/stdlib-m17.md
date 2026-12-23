# Jalium 第二阶段标准库 · M17 集成验收

复验时按交付形式选择入口。离线应用见[示例包说明](../examples/phase2/README.md)，嵌入 C、C++ 或 C# 进程的库另按[原生互调测试](interop.md#构建边界与测试)验收。

> 当前构建请看 [M17 自绘窗口与单文件交付](stdlib-m17-windows.md)。Windows 直接运行 EXE，各平台使用系统字体。下文原发行目录及测量数据仅适用于当时的版本。

**结论为候选版可试用，正式发布暂缓。** 2026-12-22 在 Apple M6、16 GiB、macOS 27.4 ARM64 和 Node 26.11.1 上冻结工具链。M17 的范围是集成和验证，库格式沿用 Std2。界面包和核心包分别提供 34 和 22 个模块，前者包含后者。不能将两个模块数相加。

## 从候选包开始

`bin/releases/Std2-M17` 保存可复验的桌面与网页产物。`Std2-M17-Mobile` 是同级的移动样例目录。先在主目录校验 `SHA256SUMS`，再用 `MOBILE-SHA256SUMS` 对照移动目录。保留两个目录的文件名与层级。清单用于完整性校验，没有发布者签名。

- 直接打开 `workbench.html` 或 `workbench-system.html` 使用离线工作台，无需 Node、云服务和编译器。两页分别为 46,451 和 46,453 字节。工作台不监听网络。
- `Jalium-Apps-M17.zip` 含四份业务源码、64 份开发及发布产物、单独分发 ZIP、输入输出对、两种交互方式和本地 Node 宿主。运行说明在解压后的 README.md。命令行程序不需要安装标准库。
- `Jalium-SDK-M17.zip` 含编译器、种子、六种桌面宿主、Wasm 编译器、两份库包、移植资源、源文件、示例和验收代码。API 清单是 `stdlib/Std.index.json` 与 `stdlib/Std.UI.index.json`。先看 `docs/stdlib-m17.md`。
- `Jalium-Std-M17.zip` 和 `Jalium-Std.UI-M17.zip` 可分别安装到匹配的工具链，保留相对路径。普通项目只需核心包。`Jalium-UI-Examples-M17.zip` 含 Bay、Postcard、Prism 各七个目标的独立包及三个离线页面。
- `acceptance.json` 收录散列、回归命令与退出码、实际宿主和指令模拟记录、测量值和未通过项。`paths.csv` 列 100 条基础路径，`matrix.csv` 列 800 组应用组合。开发与发布记录在同一行。

```sh
shasum -a 256 -c SHA256SUMS
(cd ../Std2-M17-Mobile && shasum -a 256 -c ../Std2-M17/MOBILE-SHA256SUMS)
unzip -q Jalium-SDK-M17.zip -d ../M17-SDK
unzip -q Jalium-Apps-M17.zip -d ../M17-Apps
cd ../M17-SDK
shasum -a 256 -c SHA256SUMS
./jal check examples/standard/path.jalproj
./jal ui check examples/phase2/window.jal
node tools/phase2-build.mjs examples/orders/server.jalproj --release -o ../my-orders
printf '\001\177\000\000\001\000\000' | ../my-orders
```

库存服务打印回环地址上的临时端口，Ctrl+C 停止。首字节把库存设为 1。示例是明文内存服务，不要公开到互联网。Node Wasm 运行 TCP 需要 JSPI。Windows 使用 PowerShell 驱动，按宿主架构从 `bin/hosts/windows-*/` 复制 `jalc.exe` 到 `bin/jalc.exe`。macOS ARM64 是预设开发宿主。其他 POSIX 开发机在新的 SDK 副本中将对应的 `bin/hosts/<宿主>/jalc` 复制到 `bin/jalc`，需要本机种子或汇编器时再执行 `./bootstrap/self --replace`。跨平台安装步骤未在每种操作系统上实测。

## 迁移及依赖

1. 在空目录解压 SDK，保留旧版本用于对照。宿主、编译器、包和资源必须配套。已验证编译器 SHA-256 为 `52c673848bc571238912dc5423b47356ba6ace1e3f453ba7253a79b74c66f75c`。验收期间工作区另有编译器更新。本报告限定于随包快照，新版必须重测。
2. Std 核心 API 里程碑仍是 M13，实际库为 176,608 字节。历史 M13 清单固定的是 176,284 字节，原发布脚本会拒绝当前库。在临时副本重测后通过 24 份独立重建，原 M13 记录未覆盖。Std.UI 里程碑是 M16，库为 207,332 字节。21 份 UI 样例完成独立重建。历史 M8 至 M16 数据仅用于回看。
3. 保留工程级 `use Std.Math;` 等显式导入，按模块名访问成员。界面程序使用 `./jal ui`。用 `node tools/phase2-build.mjs [--ui] 工程 --target 目标 [--release] -o 新路径` 获取编译器原始诊断、构建模式、工程路径、清单对应的源文件、行号与源码节选。仅能为带行号的编译诊断回溯，系统错误、运行时退出码和无行号陷阱没有源码栈。
4. 桌面沿用原生窗口及控件适配器。Apple 使用 Metal，Windows 使用 DirectX 12，Linux 使用 Vulkan，带控件的 Linux 示例需要 GTK 4。浏览器使用自研 Wasm 软件光栅器和 Canvas 2D。macos-system 是调用系统 osascript、JavaScriptCore 与 Foundation 的脚本路径，不能当作另一种 CPU 或完整原生 UI。
5. 保留 `stdlib/unicode/LICENSE.txt`、`ui/resources/FontLicense.txt`、`ui/mobile/LICENSE-WABT.txt` 和 `benchmarks/benchlang/LICENSE`。移动安装包内含 WABT 运行库、声明和字体许可。网页 UI 示例需随附字体许可。SDK 不分发 Xcode、Android SDK、NDK、JDK、WABT 工具、Node、Playwright、浏览器、容器和驱动。未见项目整体再分发许可或面向商店的发布签名，本候选仅供本地验证。

## 功能验证及约束

六个桌面种子的深度测试分组全部退出 0。完成 6 次模拟自举、连续两次重建及发布版自编译，编译器构建共模拟 95,480,301,238 条机器指令。另验证 48 对编译器宿主与输出目标、2,808 次应用运行、240 次发布编译器交叉构建。此处的 48 对含 macos-system 脚本输出，与下方按设备分类的 100 条基础路径口径不同。30 项标准库与工具链回归在隔离副本和解压出的 SDK 中各通过一次。

- 多文档按 A、B、C 查找“北京北”命中 4 处，限 A、B 替换成“·北京北”共 3 处，C 不变。验证容量失败全部回退、撤销、重做、存盘、重开和修改标记。工作台是单行文档样例，按 UTF-8 每份上限 4,091 字节。操作历史保留最近一次批量替换或时间线操作。保存到当前浏览器本地存储，检测外部改动后拒绝覆盖。刷新后用“重新打开”加载。浏览器可能限制本地文件持久化。
- 时间线切分后右片段编号 1，跨轨吸附后位于轨道 2、起点 40、素材偏移 120。回放了点击、框选、拖动、取消、边缘滚动、缩放、键盘微调和保存重开。自绘网格与片段由软件光栅器生成，波形用示意数据。两版都用浏览器输入和无障碍语义，分别用自定义切换按钮、缩放按钮或系统列表与滑块。两版重放同一份 Jalium 业务程序。未实现四项应用在所有原生平台的独立双套 GUI。
- `examples/phase2/frames.jal` 增加长度、序号和校验，并保留旧版 `examples/frames.jal`。验证零长度、240 字节上限、坏帧、截断续读、有效载荷内帧头、最终重同步和字节守恒。对两个输入遍历全部内部切点和 1 至 255 的分块大小。页面限制 64 KiB，旧文件回调不能覆盖后续手工输入。
- 库存从 `examples/orders/server.jalproj` 按清单合并。macOS 和 Node 的独立程序覆盖 2 和 48 客户竞争、幂等、丢回复重试、取消、守恒、短报文、150 次重连、12 次连接重置与终止后拒绝连接。库存测试由宿主终止进程。HTTP 样例另测停止接入后排空在途请求。两种 Linux 架构隔离容器双向 HTTP 互通，库存各做两次本机 TCP 冒烟。普通 Edge 无入站监听，未把 Node 的结果算给网页。
- 四版工作台在离线 Edge 159 下测试，覆盖 320、360、844、1,140 像素宽度、触控、焦点、输入法组合事件、保存冲突、文件大小错误。WebKit 回归覆盖编译器与文件授权。Prism 另测 Edge 横竖屏及软件渲染。未做读屏器人工验收或真实硬件键盘输入法全流程。

## 路径和大小

十种基础环境是 macOS、Linux、Windows 的 ARM64 与 x64，Android ARM64 与 x64、iOS ARM64 和浏览器 Wasm。iPhone 与 iPad 共用一类目标。每条基础路径有四项应用和两种实现。`debug/release` 表示优化配置，`self/system` 表示实现。每份业务源码哈希和每份产物哈希可在 JSON 对照。

| 观测方式 | 基础路径 | 应用组合 |
|---|---:|---:|
| macOS ARM64 本机编译 | 7 | 38 |
| Linux ARM64 容器编译 | 7 | 38 |
| Linux x64 翻译容器编译 | 7 | 38 |
| 离线 Edge 编译 | 7 | 38 |
| 仅指令模拟编译 | 21 | 114 |
| 缺宿主、目标或独立实现 | 51 | 534 |

编译覆盖只说明同一源码能产出对应字节。266 行有编译或模拟记录，不代表 266 行完整达标。`runtime` 描述相同哈希产物在目标侧的独立执行证据，并非逐行换机。缺失的组合留空，未将 iOS 和 Android 的 UI 示例计作四项应用。浏览器只有文档与时间线展示了两种控件选择。Windows、macOS x64 的镜像有模拟证据，缺本轮原生加载与显示确认。

每行的 `image` 是单个映像，`zip` 是应用独立交付包，`installed` 统计必需文件总长，`with_checksums` 连同校验文件。ZIP 就在应用包的 `individual/` 下。安装体积含可执行文件内的签名和对齐以及所需宿主脚本，按逻辑文件长度，不含操作系统预装组件和文件系统块取整。Node 作为另装前提列明，未把其安装体积摊入 Wasm 应用，相关数字仅作下限。`shared_html` 是三项功能合并的单页，不能除以三认定合规。`cli_size` 仅比较两项命令行体积与 10,000 字节，不是完整验收状态。

| 发布目标 | 多文档 | 时间线 | 数据帧 | 库存 |
|---|---:|---:|---:|---:|
| macOS ARM64 | 16676 | 16676 | 16676 | 16676 |
| macOS x64 | 4292 | 4292 | 4292 | 4292 |
| Linux ARM64 | 4228 | 3824 | 1988 | 4372 |
| Linux x64 | 3287 | 2849 | 1451 | 3489 |
| Wasm 加必要脚本 | 11842 | 11524 | 9835 | 20224 |

四个 macOS ARM64 原生应用的压缩包分别为 2,926、2,685、1,817、2,707 字节，安装均超标。包小不能抵销安装超标。手写计时需独立人员无 AI 从空白文件完成，每项不超过 180 秒。本轮未验证此项。移动端通过 WABT 产生临时 C 源、目标文件和签名暂存，未达零中间文件。桌面只读沙箱、文件列表对照不足以判定整个进程树从未瞬时写盘。

## 性能测量

十万行工程共 2,065,243 字节。单一宿主对七种基础输出和 macos-system 各测三项，每项 100 次。有其他验证任务并行。全量、局部、公开类型跨模块变更分别设 100、10、100 毫秒门槛，每组 100/100 通过。局部测了 100 个偏移，公开类型在一个偏移作 100 次变化，每次和全量比较。最高采样峰值及会话空闲 RSS 均为 6,701,056 字节。限编译器单进程与内存输入，未覆盖完整进程树及其余 93 条路径的实机性能。

| 输出 | 全量 P50 / P95 ms | 局部 P50 / P95 ms | 跨模块 P50 / P95 ms |
|---|---:|---:|---:|
| macOS ARM64 | 18.442 / 20.539 | 1.449 / 1.861 | 2.132 / 2.434 |
| macOS x64 | 17.354 / 19.317 | 1.334 / 1.503 | 2.016 / 2.237 |
| Linux ARM64 | 17.536 / 19.803 | 1.296 / 1.583 | 1.977 / 2.071 |
| Linux x64 | 18.255 / 20.526 | 1.294 / 1.494 | 1.992 / 2.206 |
| Windows ARM64 | 17.780 / 19.946 | 1.329 / 1.520 | 1.807 / 2.279 |
| Windows x64 | 17.569 / 20.123 | 1.281 / 1.584 | 1.981 / 2.274 |
| Wasm | 17.982 / 20.256 | 1.216 / 1.448 | 1.683 / 2.314 |
| macos-system | 18.603 / 20.793 | 1.272 / 1.578 | 1.924 / 2.397 |

macOS ARM64 发布版分层安装字节依次为无库 16,676、仅核心 16,676、文件程序 33,188、空窗口 432,854、完整材质 483,947。相邻增量为 0、16,512、399,666 和 51,093。窗口包括场景、启动器、宿主、字形图集、许可及着色器。其他平台的明细见 `runtime.layers`。`runtime.runtime` 分列应用每项 10 次启动及峰值 RSS，命令行测到输出结束，库存测到首次库存查询回复。Metal 读回测试另列，包含 PNG 写入，不用于推断首帧。

**实际窗口** 使用同版 Metal 源码临时插入计时点，显示模式 165 Hz，900 × 560，倍率 1，预算约 6.06 ms。新进程启动前到首个有效 drawable 呈现时间，10 次 P50 / P95 为 243.13 / 491.20 ms。模拟方向键分派至呈现为 10.21 / 13.72 ms，30 次中 29 次有有效呈现时间。以同一 QuartzCore 时钟为准。动画主线程 CPU 为 0.228 / 0.316 ms，GPU 为 0.735 / 0.998 ms，315 帧。CPU 不含场景子进程。相邻呈现间隔 314 次，P50 / P95 为 6.07 / 12.14 ms。以显示模式和间隔四舍五入估算漏过 46 个刷新时隙，不是硬件掉帧计数。空闲 2.10 秒无重绘，主进程中断唤醒 28 次。Metal 分配采样峰值 43,646,976 字节，不等于物理显存峰值。连续 6 次开关副窗口，主窗口数、文件描述符、子进程均回到 1、9、1。原始包另做 10 次验证，含读回的 195 帧 GPU 为 0.801 / 1.198 ms。

**浏览器与移动** 离线 Edge 下 900 × 560、倍率 1，Prism 场景、光栅与提交分段之和为 3.8 / 4.0 ms，倍率 2 为 15.3 / 16.0 ms，不含 OS 呈现。iOS 27.3 模拟器的 iPhone 17 Pro、iPad Pro 11 英寸 M5 均安装三个样例，XCTest 各验证明信片取消打开、拖动、播放暂停、恢复与旋转。Android API 36 ARM64 模拟器使用 Vulkan SwiftShader，触控、挂起恢复与旋转有记录。11 次时钟帧宿主工作 P50 / P95 达 544.8 / 904.5 ms，4 次输入宿主完成为 220 / 460 ms，不能当作流畅或真机性能证据。Android x64 只做打包和签名检查，iOS 设备 ZIP 缺分发描述文件及正式签名。无真机、商店验收或物理触控到显示的证明。

## 复现

从本次 SDK 解压目录运行。先保留原始 SDK 用于字节复建，测量放在新的副本。包目录请位于源码目录之外。独立安装测试还要求 macOS 的 sandbox-exec。它会在临时目录展开 SDK，拒绝读取原源码树，再执行 64 份重建、42 次输入输出比较、6 组库存 TCP 测试、两种构建的错误定位、损坏检测、拒绝覆盖与整包复建。

```sh
python3 -IB tools/release-phase2.py ../Std2-M17 --check
python3 -IB tests/phase2-release.py ../Std2-M17
node tools/pack-stdlib.mjs --check
node tools/pack-ui.mjs --check
./bootstrap/self
./bootstrap/cross
node tests/verify.mjs --deep
python3 -IB tests/phase2-regression.py ../new-suite
node tests/phase2.mjs ../new-images
node tools/phase2-web.mjs ../new-images ../new-web
node tests/phase2-web.mjs "$PWD/../new-web" ../new-shots
```

完整复测使用 `python3 -IB tools/verify-phase2.py ../fresh --arm-image 本机ARM镜像 --x64-image 本机x64镜像`，需本地已有 Docker 镜像、Node、Edge 和 Playwright Core。指定 `JALIUM_PLAYWRIGHT` 为 index.mjs 绝对路径、`JALIUM_BROWSER` 为 Edge 可执行文件。脚本将测试工作区与日志隔离，按 6 个桌面种子分别运行深度自举。测量不应覆盖历史清单。报告需对照新 JSON 更新后再打包。

加入 `--mobile` 还要求 WABT 1.0.42 的 `WABT` 目录、Xcode 与 iOS 模拟器、Android NDK r27c、JDK 和本地 Android SDK。沿用 M16 的 `ANDROID_HOME`、`ANDROID_NDK_HOME`、`JALIUM_BUILD_TOOLS`。本轮使用 JDK 21、Build Tools 36.0.0、`JALIUM_ANDROID_PLATFORM=android-36`，清单目标仍是 35。未设置时继续使用 android-35。iOS 用 `tests/phase2-ios.py` 创建并回收独立模拟器。Android 另行在专用模拟器安装，启用 `log.tag.Jalium=DEBUG` 后操作并按 `tests/ui-mobile-profile.py` 处理日志。APK 使用临时测试证书，无法保证覆盖旧版本，重建也不保证签名字节相同。请使用独立测试设备，保留旧数据。
