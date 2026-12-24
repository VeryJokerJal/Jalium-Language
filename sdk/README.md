# Jalium SDK · 0.1.0-preview.1

第一阶段预览版包含 `jal`、`jalc`、Std 和 Std.UI。使用时无需另装 Jalium、Node.js、Python 或 C++ 工具链。

## 安装与验证

- Windows 下载匹配处理器的 `.exe`，双击后选“安装”。程序安装到 `%LOCALAPPDATA%\Programs\Jalium\SDK` 并更新当前用户的 PATH。安装与卸载均支持 `/S` 静默模式。在系统设置的“已安装的应用”中可卸载。ARM64 版的工具为原生 ARM64，安装向导需要 Windows 11 的 x64 模拟支持。
- Apple Silicon Mac 双击 `.pkg`，安装到 `/usr/local/share/jalium`，通过 `/etc/paths.d/jalium` 注册命令。
- Ubuntu 或 Debian 使用 `sudo apt install ./Jalium-SDK-0.1.0-preview.1-linux-x64.deb`，ARM64 用户将文件名中的 `x64` 换为 `arm64`。使用 `sudo apt remove jalium-sdk` 卸载。

Windows 和 macOS 预览安装器未使用发行证书签名，macOS 版未经公证。下载后可用 PowerShell 的 `Get-FileHash`、macOS 的 `shasum -a 256` 或 Linux 的 `sha256sum` 与 Release 上的 SHA256SUMS.txt 比对。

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

## 使用范围

输入可以是单文件、目录或旧版逐行列出路径的 `.jalproj`。目录只取当前层可见的 `.jal` 文件。相同输出可重复构建。更新不同的产物请先核对路径，再显式加 `--replace`。构建默认目标为当前机器，其他目标可用 `--target` 选择。跨平台生成的文件需在对应系统上运行。

`jal run` 在 macOS 通过系统 JavaScriptCore 在内存中运行 Wasm，在 Linux 通过匿名内存文件执行本机程序，在 Windows 使用独立临时目录运行本机 EXE 并在正常结束后清理。用 `--` 将参数传给程序。Windows 原生标准库暂不提供参数和环境变量读取，请先查询 `System.supports`。仅运行可信源码，程序拥有当前用户的文件和网络权限。

`jal ui check` 和 `jal ui build` 选择包含 UI 模块的标准库。当前 SDK 不含图形宿主、应用安装包生成器、原生互调链接器或远程包服务。Unicode 数据许可见 `stdlib/UNICODE-LICENSE.txt`。
