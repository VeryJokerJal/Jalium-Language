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

- 当前 Windows 宿主使用标准可调整大小的顶层窗口，系统处理标题栏、最大化按钮命中、拖动和贴靠。宿主请求 DWM 圆角并根据客户区背景更新标题栏明暗。具体效果由系统版本、窗口状态和用户设置决定。旧的冻结发布包需要重新打包才有这些更新。
- 客户区使用 DirectX 12，焦点环和开关按物理像素的圆角距离混合。系统语义控件位于绘制层后方，保留文字编辑、输入法、剪贴板和辅助接口。调整大小时合并连续尺寸消息，结束时提交待处理的最终尺寸。DirectWrite 生成字形覆盖率，D3D12 负责在交换链上合成全部客户区内容。绘制线程按后台缓冲区复用上传内存，只有无头材质验证需要读回像素。
- macOS 在 Metal 场景上绘制自定义标题栏和控件，保留 AppKit 字段编辑器与 VoiceOver 语义。Linux 桌面包通过 GTK 4 窗口桥和 Vulkan 绘制，系统负责文字预编辑和 AT-SPI。需要 GTK 4、PangoCairo、可用的 Vulkan 驱动以及 X11 或 Wayland。自行去掉 GTK 桥的精简环境仅支持无控件场景，由窗口管理器负责边框。
- 桌面、移动端和浏览器均在运行时调用系统字体服务。普通文字控件走平台文字排版。低层 JUI1 `Drawing.text` 仍使用 32 像素单元和现有字符集，由本机生成字形覆盖与字宽，未收录字符使用方框。系统缺少中文字体时需要安装中文语言支持。不同设备的字重、字宽和抗锯齿可能不同。
- 旧版图集和字体许可只供历史构建使用。新包不分发字体或预制字形。无头材质回放以合成覆盖图案检查采样及混合，不用于判断实际文字质量。

## 自绘控件目录

控件发布目录为 `bin/releases/Std2-DrawnControls-2`。常见的 Intel 和 AMD 设备使用 `Jalium-Catalogue-windows-x64.exe`，Windows on Arm 使用对应的 arm64 文件。程序只使用系统字体。

PE 链接保留宿主导入地址表目录，供系统加载器定位只读节内的导入地址。场景导入地址仍位于独立可写且不可执行的节中。当前宿主仅支持 D3D12 硬件设备。若系统没有可用的硬件适配器，启动会报告错误。单文件版本进入宿主后，启动和绘制异常会显示所在阶段与错误码。系统加载器在入口点之前拒绝加载、应用控制策略或安全软件拦截时，程序自身无法弹窗。

## 打包原理与验证

`tools/ui-windows.mjs` 把预编译的 `JSC2` 场景放入只读可执行的 `.jaltext` 节，把着色器放入只读的 `.jalui` 节。`Jalium.UI/2` 宿主直接调用 JAL 入口，每个窗口持有独立的状态和输入区。应用沿用宿主的导入表。开发宿主可以加载单独编译的场景文件或运行离屏测试。

```sh
python3 -IB tools/release-ui.py 新发行目录
python3 -IB tests/ui-release.py 新发行目录
node tests/ui.mjs
node tests/ui-materials.mjs 新测试目录 bin/ui/macos-arm64/metal
```

独立安装回归会重建 21 个应用，检查 Windows 架构、GUI 子系统、资源裁剪、中文路径、拒绝覆盖和失败清理。Windows 交互探针 `tests/ui-prism-win32.cpp` 默认在当前目录启动打包后的 `Jalium.exe`。`tests/ui-gallery-win32.cpp` 接受一个已打包的 Gallery EXE 路径，在虚拟桌面外以非激活方式显示窗口，验证按钮长按、最大化按钮命中、DWM 圆角偏好、连续尺寸消息、切换教程和正常退出。合成消息的耗时无法代表显示器上的拖动帧率。发布前还需真机验证 Windows 两个架构的显卡驱动、中文输入法、屏幕阅读器、多屏 DPI 和窗口管理。
