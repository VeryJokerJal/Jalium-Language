# 从源码构建 Jalium SDK

[安装和使用](README.md)只需当前平台的发行安装器。以下命令供重建 SDK 的开发者使用。请使用与第九阶段候选版配套的编译器、标准库和 SDK 源码。

## macOS 和 Linux

在 macOS 或 Linux 的 ARM64 或 x86-64 主机上准备 Bash、系统文件工具、`xxd` 或 Perl、`shasum` 或 `sha256sum` 及支持 C++17 的工具链。macOS 使用系统 JavaScriptCore 和 Xcode 命令行工具，Linux 使用 glibc。两者都要有 libcurl 头文件与动态库。在 Debian 或 Ubuntu 可安装 `libcurl4-openssl-dev` 与 `ca-certificates`。Windows 版从系统 WinHTTP 提供 HTTPS。自举不需要现成的 Jalium、Node.js、Python 或标准库包。

```bash
./bootstrap/sdk
kit=bin/sdk/macos-arm64
"$kit/bin/jal" check examples/geometry/app.jalproj
"$kit/bin/jal" run examples/geometry/app.jalproj
./tests/sdk "$kit"
./tests/sdk-projects "$kit"
./tests/sdk-packages "$kit"
./tests/sdk-dependencies "$kit"
./tests/sdk-interruption "$kit"
./tests/sdk-dependency-interruption "$kit"
./tools/release-sdk "$kit"
```

按当前构建输出调整 `kit`。示例应打印 `42`。macOS 使用 `pkgbuild`、`productbuild` 和 `pkgutil` 生成并展开校验 `.pkg`。Linux 使用 `dpkg-deb` 生成 `.deb`。发布的 Linux 包在 Ubuntu 20.04 上构建。若换用其他构建环境，需同时核对 glibc、libstdc++ 依赖版本。

`tests/sdk-packages` 使用系统 C/C++ 工具构造原生测试库。若本机有 Node.js，测试框架会单独执行生成的 Wasm。安装版 `jal` 直接链接并运行选出的 C/C++ 库。常规命令使用空 PATH，显式链接需要系统工具链。`tests/sdk-interop "$kit"` 验证六个目标的对象文件，在本机运行样例。详见[包格式和验收](../docs/sdk-phase3.md)。

可选的 `tests/sdk-interruption` 在隔离目录用系统 C 编译器创建观察进程。它强制终止本次测试启动的清单迁移，验证外部文件保护、部分写入恢复和重试。

[第四阶段](../docs/sdk-phase4.md) 的目录源与双应用回归在 `tests/sdk-dependencies`。运行 `tests/sdk-dependency-interruption` 可观察清单写入和锁定之间的强制退出，并验证原文件恢复。HTTPS 开发测试可选用 `node tests/sdk-https.mjs "$kit"`，需 Node.js 和 OpenSSL 命令来启动本机测试服务器并签发临时证书。SDK 进程在空 PATH 下访问回环地址，不依赖这两个测试工具。

[第五阶段](../docs/sdk-phase5.md) 使用独立的仓库服务。开发服务端需要 .NET 10 SDK。执行 `dotnet restore registry --locked-mode` 和 `dotnet build registry -c Release --no-restore` 后，可用 `node tests/sdk-registry.mjs "$kit"` 运行 HTTPS 端到端回归。Linux 交互凭据使用 libsecret，macOS 使用钥匙串，Windows 使用凭据管理器。SDK 的构建与使用均不要求安装仓库服务。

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
for file in bin/releases/Jalium-SDK-0.9.0-rc.1-installers/*-windows-x64.exe; do
    ./tests/sdk-windows "$file"
done
```

## 产物和源码

安装器在 `bin/releases/Jalium-SDK-0.9.0-rc.1-installers/`。打包只复制清单列出的文件，校验内容后再构建。发布前在仅含本次安装器的目录内执行 `shasum -a 256 *.exe *.pkg *.deb > SHA256SUMS.txt`。

入口 [cli.jal](cli.jal) 负责命令和目标选择。[manifest.jal](manifest.jal) 解析声明，[project.jal](project.jal) 排序并调度项目，[projects.hpp](projects.hpp) 负责收集文件、生成迁移候选及核验输出。[project-files.hpp](project-files.hpp) 管理原子写入与恢复，[session.hpp](session.hpp) 保持开发构建会话。[host.cpp](host.cpp) 与 [windows.hpp](windows.hpp) 处理文件及编译器进程。[pack.jal](pack.jal) 是标准库打包器。[package-format.hpp](package-format.hpp) 读写 JPK1，[portable.hpp](portable.hpp) 处理 JIR1，[packages.hpp](packages.hpp) 选择目标并提取文件。[versions.hpp](versions.hpp) 定义范围，[package-feed.hpp](package-feed.hpp) 读写索引并取包，[dependencies.hpp](dependencies.hpp) 解析依赖与验证锁定结果，[dependency-edits.hpp](dependency-edits.hpp) 管理清单与锁文件的成对提交和中断恢复。修改源码后运行 `./bootstrap/sdk --replace` 或 `./bootstrap/sdk-windows --replace`，原安装保留在 `bin/sdk/previous-*`。

## 浏览器与移动开发宿主

第六阶段的开发宿主随包携带编译器和 Std。重建时使用已验证的本机 SDK 以及 WASI SDK 25 的 clang++。在同一份编译器源码快照上先构建桌面套件，再运行以下命令。新目录和新产物都需选用空闲路径。

```sh
export WASI_SDK_PATH=/path/to/wasi-sdk
kit=bin/sdk/macos-arm64
./tools/build-preview "$kit" bin/preview
./tools/build-preview-ios bin/preview iphonesimulator bin/Preview.app
./tools/build-preview-ios bin/preview iphoneos bin/Device.app
./tools/build-preview-android bin/preview bin/Jalium.apk
```

浏览器直接打开 `bin/preview/Jalium.html`。`engine.html` 为移动端私有资源，只通过宿主加载。iOS 使用 Xcode 和 ARM64 目标，最低部署版本为 iOS 16。默认设备构建未签名。指定 `JALIUM_SIGN_IDENTITY`、`JALIUM_PROFILE`、`JALIUM_ENTITLEMENTS` 可用匹配的开发证书和描述文件签名。Android 使用 JDK 21、`ANDROID_HOME` 下的 android-36 与 Build Tools 36.0.0，可用 `JALIUM_ANDROID_PLATFORM` 和 `JALIUM_BUILD_TOOLS` 覆盖。默认生成临时开发证书。需要覆盖安装时指定同一份 `JALIUM_KEYSTORE`、`JALIUM_KEY_ALIAS` 和环境变量 `JALIUM_STORE_PASS`。

自动化测试见[第六阶段验收](../docs/sdk-phase6.md)。Node.js 仅用于仓库中的浏览器测试，构建和使用开发宿主均无需 Node.js 或 Python。

## 第七阶段发布组件

`sdk/cli.jal`、`sdk/manifest.jal` 和 `sdk/project.jal` 处理命令、工程字段和目标选择。`sdk/projects.hpp` 把现有项目解析、依赖锁和编译结果接入 [发布器](publish/publish.hpp)。桌面宿主使用 [文件与签名适配器](publish/host.hpp)，浏览器和手机从同一套发布代码导出内存中的文件。`tools/build-publish-pack` 以固定顺序写入每个组件的 SHA-256、文件名、字节数和原始数据。`bootstrap/sdk` 与 `bootstrap/sdk-windows` 将它安装到 `stdlib/Publish.jalpack`。

```sh
shasum -a 256 -c sdk/publish/SHA256SUMS
./tools/build-publish-pack | cmp - "$kit/stdlib/Publish.jalpack"
./tests/sdk-publish "$kit"
```

发布组件更新后重新核对来源和许可证，再在仓库根目录运行 `shasum -a 256 sdk/publish/runtime/* sdk/publish/vendor/* > sdk/publish/SHA256SUMS`。这些摘要用于发现文件变化。安装器和应用签名另行验证。重建桌面 SDK 后再重建开发宿主，保证两端使用相同的发布组件。

- [Metal](../ui/native/build-metal) 通过 `ARCH=arm64` 和 `ARCH=x86_64` 分别构建，复制 `metal` 到 `runtime/metal-arm64` 和 `runtime/metal-x64`。在两种 Linux 架构执行 [Vulkan 构建](../ui/native/build-vulkan)，保留 `vulkan` 和 `controls.so`。使用 [DirectX 12 构建](../ui/native/build-d3d12) 的 `windows-x64`、`windows-arm64` 参数得到两个 `d3d12.exe`。对应二进制文件保存在 `sdk/publish/runtime`，与工程中的着色器配套。0.7 预览版沿用已有 DirectX 和 Vulkan 主程序，更新了 Metal 与 GTK 控件。默认图标来自 `docs/assets/jalium.svg`，栅格尺寸为 512×512。
- [LodePNG](https://github.com/lvandeve/lodepng) 20261207 的源码和授权声明在 `sdk/publish/vendor`。两个 [AppImage Type 2 运行时](https://github.com/AppImage/type2-runtime) 分别来自 continuous 发布的 `runtime-aarch64` 和 `runtime-x86_64`，固定内容见摘要，授权声明在 `AppImage-LICENSE.txt`。运行 SDK 时无需下载这些文件。
- MSI 使用 [setup.wxs](publish/setup.wxs) 与 msitools 0.103 生成模板。对占位程序不保留文件散列，旧产品移除排在安装事务初始化之后。跨主机 PKG 的 BOM 模板由 macOS 的 `mkbom` 生成。模板中的名称长度、文件路径、数值标记和数据布局与 `installer.hpp`、`apple.hpp` 配套，变更模板后须重做双架构安装验证。

在单独的临时目录中复制 `setup.wxs`、`application.files` 后，分别使用相应平台的工具生成以下模板。检查结果后再更新 `runtime`。

```sh
printf MZ >Program.exe
wixl -a x64 -o setup.msi setup.wxs
msibuild setup.msi -q "UPDATE \`InstallExecuteSequence\` SET \`Sequence\` = 1501 WHERE \`Action\` = 'RemoveExistingProducts'" \
  -q 'DELETE FROM `MsiFileHash`'
mkbom -i application.files application.bom
```

应用发布测试、可复现命令和平台限制见[第七阶段验收](../docs/sdk-phase7.md)。

## 第八阶段移动发布组件

日常自举直接使用 `sdk/publish/runtime/mobile` 中的启动文件和模板，先在仓库根目录执行 `shasum -a 256 -c sdk/publish/SHA256SUMS`。使用者打 APK、AAB 和导出 iOS 工程不需要安装下列维护工具。制作 IPA 另外需要 Mac、Xcode 和本机签名配置。

- `tools/build-signing` 由桌面与浏览器构建脚本调用。源码目录 `sdk/publish/vendor/bearssl` 保留了 [BearSSL 0.6](https://bearssl.org/bearssl-0.6.tar.gz) 的许可证、头文件、PEM 和 X.509 解码器以及所需 RSA 例程，`rsa.c` 为本地编译入口。原始归档 SHA-256 为 `6705bba1714961b41a728dfc5debbe348d2966c117649392f8c8139efc83ff14`。
- 移动运行组件链接 [Wasm3 源码](https://codeload.github.com/wasm3/wasm3/tar.gz/28ecb9af6d2040e474a70f7cb7f43666740141fb)，原始归档 SHA-256 为 `5ecbb8851bd9acb54a83be10f0536167cb0da13b007406578761672b0bd94b18`。将 `WASM3_ROOT` 指向解压目录，脚本会保留 MIT 许可证。
- 重建 Android 目标需 JDK 21、Android SDK 36、Build Tools 36.0.0、NDK r27c、bundletool 1.17.0、zip 和 unzip。设置 `ANDROID_HOME`、`ANDROID_NDK_HOME` 和指向 JAR 文件的 `BUNDLETOOL`。iOS 构建使用 Xcode 的 iphoneos 和 iphonesimulator 工具链。两者可单独重建。

```sh
tools/build-mobile-pack android
tools/build-mobile-pack ios
# 审核变更，更新并复核发布组件清单
LC_ALL=C find sdk/publish/runtime sdk/publish/vendor/lodepng.cpp sdk/publish/vendor/lodepng.h -type f ! -name '.DS_Store' | LC_ALL=C sort | while read -r file; do
    shasum -a 256 "$file"
done > sdk/publish/SHA256SUMS
shasum -a 256 -c sdk/publish/SHA256SUMS
./bootstrap/sdk
```

修改模板或启动代码后，重建各桌面 SDK、浏览器和手机宿主，再执行[移动发布验收](../docs/sdk-phase8.md)。Mac 侧的 `bin/jal-ios` 由自举脚本从 `sdk/publish/ios.swift` 编译并随安装器分发。

## 第九阶段候选版

`tools/release-sdk` 默认输出标准版和完整离线版，也可将第二个参数指定为 `standard` 或 `offline`。分发前检查每个安装器的独立校验和。用同一份源码生成可选组件、浏览器及移动宿主。

```sh
kit=bin/sdk/macos-arm64
./tools/sdk-layout prepare bin/rc-components
for edition in standard android-host offline; do
    ./tools/build-preview "$kit" "bin/rc-$edition" "$edition"
done
```

仅将 `android.jalpack` 和 `ios.jalpack` 作为独立可选组件。标准版 iOS 使用 `bin/rc-standard`，标准版 Android 使用 `bin/rc-android-host`。两种完整离线版都使用 `bin/rc-offline`。Android 两版必须使用同一个自管密钥才能相互覆盖安装。用 `tests/sdk-preview-release "$kit" HOSTS_DIR standard` 或最后一个参数为 `offline` 的命令核对浏览器和手机引擎。桌面安装、依赖、升级恢复、性能及签名验收步骤见[第九阶段报告](../docs/sdk-phase9.md)。
