# Jalium SDK 第一阶段 · 独立命令行工具链

`0.1.0-preview.1` 支持从源码检查、运行、构建命令行程序，接受单文件、目录和逐行列出路径的旧版 `.jalproj`。本阶段发行包不依赖 Node.js、Python、现成 Jalium 或 C++ 编译器。这里的应用代码与控制台命令仍以可信本地工程为前提。

## 安装预览版

前往 [GitHub Release](https://github.com/VeryJokerJal/Jalium-Language/releases/tag/v0.1.0-preview.1) 选择当前开发设备的安装程序。Windows 使用 `.exe`，Apple Silicon Mac 使用 `.pkg`，Ubuntu 或 Debian 使用 `.deb`。重新打开终端后执行 `jal --version`。详见[安装、验证及卸载](../sdk/README.md)。

## 在当前工作树中使用

```sh
./bootstrap/sdk
./jal --version
./jal check examples/geometry/app.jalproj
./jal run examples/geometry/app.jalproj
./jal build examples/geometry/app.jalproj --release -o geometry
./geometry
```

[几何工程](../examples/geometry/app.jalproj)由四个文件组成，清单先列入口，最后列类型声明。运行命令和独立程序都应打印 `42`。可用 `--` 传递运行参数。目录取当前层可见的 `.jal` 文件，按文件名字节序排列。清单支持 UTF-8 BOM、LF、CRLF 和无末尾换行的最后一条路径。显式传单文件不会搜索相邻文件。工程最多 16,384 个编译单元，清单最多 4 MiB，源码含分隔符总长受现有编译器 32 MiB 减 8 字节限制。

从源码构建和测试时，以下以 Apple Silicon 为例。Linux 上把目录名改为 `linux-arm64` 或 `linux-x64`。

```sh
kit=bin/sdk/macos-arm64
"$kit/bin/jal" targets
"$kit/bin/jal" build examples/geometry --target windows-x64 -o geometry.exe
"$kit/bin/jal" build examples/geometry --target wasm32 -o geometry.wasm
"$kit/bin/jal" ui check examples/ui/controls
./tests/sdk "$kit"
./tools/release-sdk "$kit"
```

相同内容可重复构建，输出不同则退出 73。确认路径后使用 `--replace` 更新。先在内存中完成编译，更新现有产物时将完整结果写到同目录的临时文件再改名。拒绝链接目标和输入源码。检查与运行不会向工程写入编译中间文件。应用自己执行的文件写入不受这条约束。

## 自举和分发

1. [bootstrap/sdk](../bootstrap/sdk) 将种子、汇编器和编译器源码复制到新的工作目录，运行现有 J0 自举流程并比较两轮结果。不复制仓库 `bin/` 或预生成的包。
2. 新编译器直接编译 [Std2 打包器](../sdk/pack.jal)和[固定 ABI 适配器](../sdk/bridge.jal)。打包器展开数值与容器专用函数，校验模块依赖，按确定顺序写出长度及校验值。分别生成 Std 和 Std.UI。编译 CLI 时仅提取 `Std.IO.Path` 及其传递依赖。发行包保存两份完整包。
3. [CLI](../sdk/cli.jal) 使用 Jalium 处理参数、清单、选源与目标。由 `jalc` 生成 JFF1，适配器仅接收一个已知的宿主函数签名。[平台层](../sdk/host.cpp) 负责文件、进程与输出，复用 [现有编译协议](projects.md) 的 `S`、`P`、`R` 和目标字节。CLI 与编译器之间只传内存中的数据和管道字节。
4. 从源码链接时需 C++17 工具链和系统汇编器。macOS 的 [Wasm 宿主](../sdk/wasm-macos.cpp) 通过系统 JavaScriptCore 执行程序，按最多 64 KiB 传递一段数据。Linux 通过密封的匿名内存文件执行本机程序。两端均支持标准输入、退出码和终止。程序能观察到的系统与处理器类型会随运行后端变化。
5. 比较两轮打包器、适配器、标准库包和 CLI 的字节，验证版本命令后才安装。更新使用 `./bootstrap/sdk --replace`，原目录保存在 `bin/sdk/previous-*`。源码工作树中的 [jal](../jal) 对已实现的命令优先选择该安装。修改编译器或库源码后需重新构建 SDK。标准自举、旧启动器、原生互调和旧 UI 打包工具仍可单独使用。

6. [Windows 交叉构建](../bootstrap/sdk-windows) 使用同一套 CLI 和自举编译器，链接 Win32 平台层。`jal run` 在系统临时目录中创建唯一子目录，写入并运行独立的本机 EXE，正常结束后清理。强制终止进程可能留下临时文件。Windows 原生标准库的参数与环境变量支持范围见 [Std.System](stdlib-m10.md)。

构建环境还需 Bash、常见系统文件工具、`xxd` 或 Perl 和 SHA-256 文件校验工具。各平台安装器构建方法见[源码说明](../sdk/SOURCE.md)。各包都包括 README、校验清单、CLI、编译器、两份标准库包和 Unicode 许可。

## 已验证的范围

发布基线为 `v0.1.0-preview.1`，包括工程解析器、几何工程、原生 CLI 和安装器源码。预览版未使用 Windows 代码签名或 Apple Developer ID Installer 证书，未经 Apple 公证。

| 安装包 | 环境 | 验收结果 |
| --- | --- | --- |
| Windows x64 | Wine 9，x64 转译容器 | 中英文安装、命令查找、静默重装、超长 PATH 保留、编译器重建和卸载通过。见 [Windows 测试](../tests/sdk-windows) |
| Windows ARM64 | LLVM-MinGW 交叉构建 | 校验两轮构建和 PE 架构，验证错误架构拦截。未在 ARM64 Windows 运行 |
| macOS ARM64 | Apple M6，macOS 27.4，Apple Clang 21 | 展开 PKG 后核对安装路径、文件、沙箱运行及编译器重建。未执行系统级安装 |
| Linux ARM64 | ARM64 Ubuntu 20.04 容器，GCC 9.4 | 断网构建、DEB 安装、验收与卸载通过 |
| Linux x64 | ARM64 上的 x64 转译容器，GCC 9.4 | DEB 安装、验收与卸载通过，未在物理 x64 主机验证 |

- 三套 SDK 解压后均通过 [tests/sdk](../tests/sdk)。故意破坏 `area.jal` 第 2 行会定位原文件并返回 65，旧产物保持不变。修改有效表达式后结果变为 `43`，修复后恢复为 `42`。另测了中文路径、空行、超出 64 KiB 的工程、二进制输入、参数、文件、目录、损坏包、UI 编译和终止后重新运行。
- Mac 沙箱允许执行的文件只有解压目录里的 `jal` 与 `jalc`。重建编译器时采样到父进程 `jal` 和子进程 `jalc`，重建文件与包内编译器 SHA-256 同为 `254b63e86e8e372539d82deb086d2be496286259f5e7096c67941ca8a19968d1`。独立执行的 TCP 回环测试在开发与发布模式均通过。
- 新打包器输出的 Std 176,608 字节、Std.UI 254,923 字节以及 `Std.IO.Path` 依赖子集 71,711 字节都与旧工具输出逐字节一致。Std.UI 距 262,144 字节上限仅余 7,221 字节。
- 三套 SDK 各生成 9 个目标选项的开发版与发布版，共 54 个文件，均与对应的几何工程基线相同。9 个选项包括 6 个桌面原生目标、Wasm、macOS 系统脚本和页大小测试目标。这项检查只验证生成结果。Windows 主机、macOS Intel 真机、移动端和浏览器开发环境未在本阶段验收。
- Windows x64 的安装器将命令目录加在当前用户 PATH 开头。测试在已有 2,339 字符的 PATH 中完成重复安装并还原原值，保留用户文件与预先配置的等效路径。
- 仓库已有的 `tests/projects.mjs --hosts`、`tests/stdlib-cli.mjs` 和 `tests/verify.mjs` 均在独立副本通过。综合测试包含 3,276 次会话结果对照、48 组编译器宿主与目标组合和 2,808 次模拟执行。未启用可选的 `--deep`。这些维护测试使用 Node.js，实际 SDK 自举和验收入口不调用它。

## 多文件性能基线

使用[现有测量程序](../tools/measure-projects.mjs)对独立 SDK 运行 31 轮。在隔离副本中把 `./jal` 指向解压的原生 CLI，`bin/jalc` 与同一安装包逐字节相同。仅计时工具使用 Node.js v26.11.1，安装包和 `tests/sdk` 均不使用它。机器为 Apple M6、macOS 27.4、arm64。每组预热 2 次，未清理系统缓存。共 100,000 行、1,000 个模块、2,216,753 字节。每次以新进程执行 `jal build DIR --target wasm32 -o NEW_FILE`，不加 `--release`，包含目录读取、编译器进程和文件写入。每次输出都与单文件参考结果逐字节相同。

| 文件数 | CLI P50 毫秒 | CLI P95 毫秒 | 常驻编译器单文件等长编辑 P50 毫秒 |
| ---: | ---: | ---: | ---: |
| 1 | 16.147 | 22.255 | 1.398 |
| 10 | 20.975 | 22.269 | 1.550 |
| 100 | 18.914 | 20.421 | 1.304 |
| 1,000 | 27.475 | 29.182 | 1.291 |

最后一列单独测量常驻编译会话 `editFile` 修改 Stage499 并返回完整镜像，至少复用 1,001 个函数中的 1,000 个。它不代表每次启动 CLI 的耗时。本轮没有单独测量峰值内存。原始样本见 [JSONL](sdk-phase1-performance.jsonl)。

## 后续边界

本阶段仅支持旧清单和命令行 SDK。声明式工程、工作区和自动迁移属于第二阶段。包仓库、移动及浏览器开发宿主、图形运行组件、安装包和商店发布还需后续阶段验证。未安装 SDK 的源码目录仍有旧版 Node.js 运行路径，仓库的原生互调、旧 UI 打包和部分维护测试仍有外部依赖。这些脚本不随本阶段二进制 SDK 交付。
