# 从源码构建 Jalium SDK

[安装和使用](README.md)只需当前平台的发行安装器。以下命令供重建 SDK 的开发者使用。请检出本次发布的 `v0.1.0-preview.1` 标签。

## macOS 和 Linux

在 macOS 或 Linux 的 ARM64 或 x86-64 主机上准备 Bash、系统文件工具、`xxd` 或 Perl、`shasum` 或 `sha256sum` 及支持 C++17 的工具链。macOS 使用系统 JavaScriptCore 和 Xcode 命令行工具，Linux 使用 glibc。自举不需要现成的 Jalium、Node.js、Python 或标准库包。

```bash
./bootstrap/sdk
kit=bin/sdk/macos-arm64
"$kit/bin/jal" check examples/geometry/app.jalproj
"$kit/bin/jal" run examples/geometry/app.jalproj
./tests/sdk "$kit"
./tools/release-sdk "$kit"
```

按当前构建输出调整 `kit`。示例应打印 `42`。macOS 使用 `pkgbuild`、`productbuild` 和 `pkgutil` 生成并展开校验 `.pkg`。Linux 使用 `dpkg-deb` 生成 `.deb`。发布的 Linux 包在 Ubuntu 20.04 上构建。若换用其他构建环境，需同时核对 glibc、libstdc++ 依赖版本。

## Windows x64 和 ARM64

在上述自举主机安装 LLVM-MinGW。设置 `MINGW_ROOT` 指向含 `bin` 目录的工具链根目录，或把两种架构的交叉编译器放入 PATH。

```bash
./bootstrap/sdk-windows
./tools/release-sdk bin/sdk/windows-x64
./tools/release-sdk bin/sdk/windows-arm64
```

第一条命令会先完成本机自举，随后分别生成两次 Windows 编译器和 CLI 并比较字节。打包需要带 amd64-unicode 支持的 NSIS 3、`rsvg-convert` 和 ImageMagick 6 的 `convert`。可将 `bin/sdk/windows-x64`、`bin/sdk/windows-arm64` 和 `bin/sdk/windows-installer` 一起复制到同一标签的 Linux 工作树中打包。最后一个目录只提供安装和卸载时使用的 PATH 工具。

在 Linux 的 x64 Wine 环境中配合 Xvfb 或已有显示器，执行以下检查。可以用 `WINE` 和 `WINESERVER` 指定可执行文件。测试会新建临时 Wine 环境并在退出时清理。

```bash
./tests/sdk-windows bin/releases/Jalium-SDK-0.1.0-preview.1-installers/*-windows-x64.exe
```

## 产物和源码

安装器在 `bin/releases/Jalium-SDK-0.1.0-preview.1-installers/`。打包只复制清单列出的文件，校验内容后再构建。发布前在仅含本次安装器的目录内执行 `shasum -a 256 *.exe *.pkg *.deb > SHA256SUMS.txt`。

入口 [cli.jal](cli.jal) 负责命令、工程清单和目标选择，[host.cpp](host.cpp) 与 [windows.hpp](windows.hpp) 处理文件及编译器进程。[pack.jal](pack.jal) 是标准库打包器。修改源码后运行 `./bootstrap/sdk --replace` 或 `./bootstrap/sdk-windows --replace`，原安装保留在 `bin/sdk/previous-*`。
