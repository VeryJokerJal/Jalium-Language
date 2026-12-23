# M17 增量 · 自绘窗口与单文件 Windows 应用

若 Windows 应用由现有 C# 工程启动，计算模块可[单独构建为 DLL](interop.md#windows-powershell)。进程和 DLL 的目标架构要一致，部署时还要提供所链接的原生依赖。

当前 UI 应用包在 `bin/releases/Std2-M17-Drawn`，移动端在同级 `Std2-M17-Drawn-Mobile`。原 `Std2-M17` 是冻结的历史验收快照。新包沿用 Std.UI M16 的模块接口，宿主和打包工具需要同时更新。

## 交付和启动

Windows 用户直接运行 `Jalium-Prism-windows-x64.exe` 或对应 ARM64 文件。可以单独移动和重命名。三个示例共六个 EXE，依赖系统 DirectX 12、图形驱动及本机字体。无需 Node、.NET、批处理脚本或同目录资源。产物未签署发布证书。

在有 Jalium 工具链和 Node.js 的开发机上运行以下任意一条命令。目标文件不可已存在。

```sh
./jal ui package examples/ui/prism --release --target windows-x64 -o Prism.exe
node tools/ui-package.mjs examples/ui/prism --release --target windows-arm64 -o Prism-arm64.exe
```

```powershell
.\jal.ps1 package examples/ui/prism -UI -Release -Target windows-x64 -o Prism.exe
```

若指定新目录，例如 `-o PrismWin`，目录内只有 `Jalium.exe`。省略发布选项会生成调试版单文件。`ui build` 仍可单独生成场景，用于开发调试。

## 窗口与文字

- Windows 由 Jalium 绘制标题栏、标题按钮、文字、开关、选择和焦点。系统窗口负责拖拽、缩放、输入法、剪贴板和辅助接口。语义控件位于统一绘制层之后，保留真实编辑上下文。场景和材质使用 DirectX 12。无控件场景优先直接呈现，不能创建子窗口交换链时使用同一 D3D12 离屏绘制和合成路径。
- macOS 在 Metal 场景上绘制自定义标题栏和控件，保留 AppKit 字段编辑器与 VoiceOver 语义。Linux 桌面包通过 GTK 4 窗口桥和 Vulkan 绘制，系统负责文字预编辑和 AT-SPI。需要 GTK 4、PangoCairo、可用的 Vulkan 驱动以及 X11 或 Wayland。自行去掉 GTK 桥的精简环境仅支持无控件场景，由窗口管理器负责边框。
- 桌面、移动端和浏览器均在运行时调用系统字体服务。普通文字控件走平台文字排版。低层 JUI1 `Drawing.text` 仍使用 32 像素单元和现有字符集，由本机生成字形覆盖与字宽，未收录字符使用方框。系统缺少中文字体时需要安装中文语言支持。不同设备的字重、字宽和抗锯齿可能不同。
- 旧版图集和字体许可只供历史构建使用。新包不分发字体或预制字形。无头材质回放以合成覆盖图案检查采样及混合，不用于判断实际文字质量。

## 自绘控件目录

控件发布目录为 `bin/releases/Std2-DrawnControls-2`。常见的 Intel 和 AMD 设备使用 `Jalium-Catalogue-windows-x64.exe`，Windows on Arm 使用对应的 arm64 文件。程序只使用系统字体。

PE 链接保留宿主导入地址表目录，供系统加载器定位只读节内的导入地址。场景导入地址仍位于独立可写且不可执行的节中。硬件 D3D12 设备创建失败时尝试 DXGI WARP。单文件版本进入宿主后，启动和绘制异常会显示所在阶段与错误码。系统加载器在入口点之前拒绝加载、应用控制策略或安全软件拦截时，程序自身无法弹窗。

## 打包原理与验证

`tools/ui-windows.mjs` 针对 Jalium 自身的 PE32+ 布局，在构建时链接场景代码、导入表、零初始化数据和必要的 DXBC。加载器按原生节权限映射。宿主使用同一个 EXE 的内部场景模式和私有管道，保持两个进程的生命周期隔离。启动时不会释放第二个程序。开发宿主仍可独立运行场景和离屏测试。

```sh
python3 -IB tools/release-ui.py 新发行目录
python3 -IB tests/ui-release.py 新发行目录
node tests/ui.mjs
node tests/ui-materials.mjs 新测试目录 bin/ui/macos-arm64/metal
```

独立安装回归会重建 21 个应用，检查 Windows 架构、GUI 子系统、资源裁剪、中文路径、拒绝覆盖和失败清理。Windows 交互探针 `tests/ui-prism-win32.cpp` 默认在当前目录启动打包后的 `Jalium.exe`。发布前还需真机验证 Windows 两个架构的显卡驱动、中文输入法、屏幕阅读器、多屏 DPI 和窗口管理。
