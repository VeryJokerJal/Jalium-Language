# Jalium SDK 第六阶段 · 六端开发与预览

`0.6.0-preview.1` 在三种桌面系统保留本机 CLI，新增浏览器单文件 SDK 和 Android、iOS 原生编辑器。移动端真机断网流程仍待验收。本阶段提供控制台工程预览，图形应用发布、商店包和签名工具链不在本次交付范围内。

## 同一个工程

使用 [Geometry](../examples/preview) 复测。`Geometry.jalproj` 默认扫描 `src/`。`main.jal` 导入 Std.Math 和 Geometry，`area.jal` 定义面积计算。默认输出 `42`，把高度改成 `9` 后应得到 `54`。

| 操作 | 桌面 CLI | 浏览器与手机 |
| --- | --- | --- |
| 打开 | 使用本机编辑器打开 `Geometry.jalproj` 所在目录 | 选择“打开”，选取工程目录。多个清单可在工程名处切换 |
| 保存 | 编辑器写入目录中的源文件 | “保存”将工作副本写入浏览器 IndexedDB 或应用私有目录。不会回写原目录 |
| 检查 | `jal check Geometry.jalproj` | “检查”按当前编辑内容检查，诊断含文件名和文件内行号 |
| 编译与导出 | `jal build Geometry.jalproj --target wasm32 -o Geometry.wasm` | 选择目标后点“编译”，成功后点“导出”。修改代码后须重新编译 |
| 运行与停止 | `jal run Geometry.jalproj`，Ctrl+C 中断 | “运行”始终在本机用 Wasm 预览。运行期间同一位置可“停止” |
| 恢复 | 重新打开磁盘上的工程 | 重开宿主会自动加载最后保存的副本。浏览器点“已保存的工程”，手机点工程名切换副本 |

浏览器可直接打开 `Jalium.html`，无需服务器或首次联网。Ctrl 或 ⌘ 配合 S 保存，配合 Enter 运行，Esc 停止。用同一浏览器配置和同一文件路径重开。清除站点数据或使用临时配置会影响持久化。权限或存储报错时保留编辑中的内容。保存的浏览器副本与原始文件独立，原目录撤销权限不会删除副本。

Android 用系统文档选择器授权目录，应用不声明网络或整盘读取权限。iOS 在“打开”中可直接选择本机文稿中的工程目录，或选择“从文件选取目录”走系统选择器。首次启动将示例复制到“我的 iPhone / Jalium SDK / Geometry”。在模拟器重装应用后遇到系统选择器显示空目录时，可在本机文稿入口选取。卸载应用前请另行保留重要源码。当前“导出”只输出目标程序。

## 编译与权限

- [构建脚本](../tools/build-preview) 从同一份 `compiler/self` 生成 Wasm 编译器，内含 Std。桌面和预览共用 [Jalium 清单解析器](../sdk/manifest.jal)、JPK1 解码与校验、JIR1 降级和版本范围实现。输入按真实多文件协议传入编译器，诊断映射回文件。
- [Android](../sdk/preview/Editor.java) 使用原生 Activity 和 EditText，[iOS](../sdk/preview/Editor.swift) 使用 UIKit 和 UITextView。宿主只把选取文件的快照传入本地 WebView 或 WKWebView 中的专用 Worker。浏览器使用同一 [Worker](../sdk/preview/worker.mjs)。使用系统 WebAssembly 引擎，执行进程和 JIT 策略由系统决定。
- 工程导入上限 16 MiB、1024 个相关文件。支持逐行旧清单、声明式项目、默认或显式源码、所选目录内的库引用。预览针对单个应用，工作区调度、包管理与原生动态库使用桌面 SDK。资源文件不会暴露给预览程序。
- Worker 限制编译 30 秒，运行 10 秒，程序线性内存 64 MiB，输出 64 KiB。标准输入返回 EOF。预览不提供文件、系统、网络或自定义原生导入。停止或超时直接终止本次 Worker，丢弃过期消息。程序内存上限不包含编译器、浏览器和编辑器。桌面 CLI 按本机用户权限运行可信程序。
- 预览宿主支持导出 macOS、Linux、Windows 的 x64 和 ARM64 程序以及 wasm32。浏览器下载的 Unix 文件可能需恢复执行权限。不同目标产物应在匹配的环境中运行。

## 离线包

在桌面显式管理依赖并携带每个应用自己的 `.jal.lock`。工作副本按锁定包源和摘要读取，不联网，不更新锁文件，不自动改用其他包源。支持源码包和通用预编译包。通过 `from` 指定的本地文件须在所选树内。绑定包源的离线文件放在应用目录下 `packages/<源名>/<发布者.包名>-<版本>.jalpkg`。锁定快照只校验本地内容，无法获取后续隔离公告，分发快照前应由桌面 SDK 同步并核验。

打开 `examples/packages` 整个目录，选择 `Plot/Plot.jalproj`，预期输出 `42`。从干净源码检出时先生成示例包。

```sh
jal pack examples/packages/Charts/Charts.jalproj --kind portable --id Acme.Charts --version 1.0.0 -o examples/packages/Acme.Charts-1.0.0.jalpkg
```

## 验收记录

| 环境 | 实际覆盖 | 未覆盖 |
| --- | --- | --- |
| macOS ARM64 | 自举、CLI、工程、依赖、中断、HTTPS、仓库回归及 PKG 解包运行 | Intel Mac、发行签名与公证 |
| Linux ARM64 / x64 | Ubuntu 20.04 容器、两架构 CLI 与 DEB 解包、工程和依赖回归 | 物理 Linux 设备 |
| Windows | x64 和 ARM64 原生 CLI 与 EXE 安装器，x64 在 Wine 中静默安装、重装、运行、卸载，独立测试进程停止后重跑 | 原生 Windows 系统、ARM64 运行、真实控制台 Ctrl+C |
| 浏览器 | macOS 上 Edge 159.0.4402.72 无头模式，断网、真实目录选择、保存重开、报错定位、停止重跑、下载，七目标字节与 CLI 相同 | 其他浏览器、真实磁盘耗尽和系统撤销授权，后两项使用 API 异常注入 |
| Android | API 36 ARM64 模拟器，飞行模式，系统目录授权、原生编辑、诊断、停止、重启、切换副本、外部包和导出 | 真机，其他系统 WebView 版本 |
| iOS | iOS 27.3 ARM64 模拟器，原生选择本机文稿、编辑、诊断跳转、停止、持久化、外部包、系统导出，设备版编译 | 物理 iPhone 离线流程、设备签名安装、商店审核 |

最终浏览器测试用独立进程启动 Edge，每 100 毫秒采样主进程与后代 RSS 总和。170 个样本，首样本 256800 KiB，最高 776704 KiB（758.5 MiB）。统计包含浏览器、渲染器、Worker 和辅助进程，可能重复计算共享页并漏掉短暂峰值。宽度 375、768、844、1140 像素均复核了截图，另测了焦点、键盘和诊断跳转。

高度改为 9 的 Geometry 在 macOS、两个 Linux 架构、Windows x64 Wine 和 Android 系统导出的 Wasm 具有相同 SHA-256 `0447322b6548d6ebfa778090f21483f00482dc46451898f68eb942957f0e07cc`。Plot 在 iOS 系统文件存储、浏览器下载和桌面 CLI 的 Wasm 一致，SHA-256 为 `5a2475f211327d63fefb1e357c8bb1b2dbc9c694fd7ed21dc3a02f80bde16595`。

[Apple 审核指南 2.5.2](https://developer.apple.com/app-store/review/guidelines/#software-requirements) 对执行额外代码有限制，教育场景例外有适用条件和源码可见、可编辑要求。本地开发测试无法证明通用开发工具或闭源包预览满足例外。当前没有提交 App Store，不能将模拟器结果视为审核结论。

## 复测

按 [构建说明](../sdk/SOURCE.md) 生成各端产物。测试使用独立目录，浏览器测试可通过 `JALIUM_PLAYWRIGHT` 和 `JALIUM_BROWSER` 指定 Playwright Core 和 Edge。iOS 脚本创建测试模拟器，退出时删除该测试设备。Android 脚本用于安装了全新 APK、启用飞行模式的专用 API 36 模拟器，需设置 `ANDROID_SERIAL`，屏幕 720 × 1440、320 dpi、硬件键盘开启。

```sh
kit=bin/sdk/macos-arm64
./tests/sdk-preview-desktop "$kit"
# Windows x64 的独立 Wine 测试需要图形显示和 timeout。
./tests/sdk-preview-wine bin/sdk/windows-x64
node tests/sdk-preview-core.mjs bin/preview/Jalium.html "$kit/bin/jal"
node tests/sdk-preview.mjs bin/preview/Jalium.html "$kit/bin/jal" bin/edge-check
./tests/sdk-preview-ios bin/Preview.app "$kit/bin/jal" bin/ios-check
./tests/sdk-preview-android
```

真机补验时，先通过系统文件应用放入 Geometry 和完整的 packages 目录，断开 Wi-Fi 与蜂窝网络。验证选取工程、42、改值、制造错误、跳转、修复、保存、54、停止长循环、重启和再次运行 54。再切换到 Plot，验证 42，导出并比对 Wasm 摘要。单独记录设备型号、系统版本、权限行为和签名方式。
