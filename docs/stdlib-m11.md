# M11 · 从同一个 Jalium 工程打开窗口

在已有 .NET 窗口里复用 Jalium 计算时，可以保留原窗口和事件循环，按 [C# 示例](../examples/interop/csharp/Program.cs)加载[导出的动态库](interop.md)。

> 当前构建请看 [M17 自绘窗口与单文件交付](stdlib-m17-windows.md)。Windows 直接运行 EXE，各平台使用系统字体。下文原发行目录及测量数据仅适用于当时的版本。

[海湾示例](../examples/ui/bay/main.jal)把场景、命中检测、状态和绘制顺序都放在 Jalium 源码中。单击下方的「晨光」或「暮色」，缩放窗口，再按空格或回车切换。桌面按 Esc 或关闭窗口退出。浏览器用 Tab 聚焦画布，关闭页面时结束场景。

## 直接运行

在 `bin/releases/Std2-M12-UI` 中，浏览器可直接打开 `index.html`。原生应用请解压对应的 `Jalium-Bay-目标.zip`，保留同目录资源。macOS 运行 `./Start.command`，Windows 运行 `Jalium.exe`，Linux 运行 `./start`。应用无需安装编译器。桌面包用于开发验证，未做商城签名、公证或安装程序。

## 编译和打包

`Jalium-Std.UI-M12.zip` 是匹配 M12 工具链的可选扩展。可先解压到新目录并运行 `shasum -a 256 -c SHA256SUMS`，再把所需文件合入工具链，保留原有编译器和引导文件。扩展包含更新的 CLI、[Std.UI 库包](../stdlib/Std.UI.jalpkg)、[索引](../stdlib/Std.UI.index.json)、宿主和示例。完整工作区已具备这些文件。

```sh
./jal ui check examples/ui/bay
./jal ui package examples/ui/bay --release --target macos-arm64 -o ./BayMac
./BayMac/Start.command
./jal ui package examples/ui/bay --release --target wasm32 -o ./BayWeb
```

打开 `BayWeb/index.html` 即可离线使用，随包保留字体许可。Windows 开发机可用以下命令。

```powershell
.\jal.ps1 check examples/ui/bay -UI
.\jal.ps1 package examples/ui/bay -UI -Release -Target windows-x64 -o Bay.exe
.\Bay.exe
```

打包工具需要 Node.js，Windows 可直接指定新的 EXE 路径，其他目标使用新目录。普通 `./jal build` 读取 M12 的 16 模块核心包。`./jal ui build` 选择包含这 16 个模块及 3 个 UI 模块的 Std2 包，只生成场景程序，未引入的 UI 模块不进入程序。场景编译使用原有自举编译器。平台宿主和 Wasm 光栅器随工具链预构建，应用编译无需生成 C++、着色器或目标文件。需要单独调试时可用以下命令。

```sh
./jal ui build examples/ui/bay --release --target macos-arm64 -o ./bay-scene
bin/ui/macos-arm64/metal ./bay-scene --verify /tmp/bay
```

## 最小窗口契约

- `use Std.UI.Window;` 只导入模块名。用 `Window.receive()?` 读取事件，处理 `redraw`、`click`、`activate` 和 `closing`。宽高与指针坐标使用左上角为原点的逻辑单位，`scale` 是每逻辑单位的物理像素数乘 1000。`Window.hit` 使用左闭右开区域。焦点、降低透明度、增强对比分别使用位 1、2、4。
- `use Std.UI.Drawing as D;` 后先调用 `D.beginFrame(edit frame,state,background)?`，再依次调用 `rect`、`rounded`、`gradient`、`text`、`clip` 与 `restore`。最后用 `Window.present(frame)?` 返回一帧。输入颜色为直通 ARGB，内部按预乘透明度合成。垂直渐变与圆角在裁剪前的矩形上计算。文字使用 UTF-8，当前图集覆盖可打印 ASCII 和示例所需的一组中文，缺字显示方框。尚无完整字体回退和复杂文字排版。
- `use Std.UI.Materials;` 提供 `layer` 和 `ink`。覆盖层取自 Jalium.UI 的 `src/managed/Jalium.UI.Controls/Themes/Colors.jalxaml` 中的 `LayerOnAcrylicFillColorDefault` 和 `LayerOnMicaBaseAltFillColorDefault`，深色为 `#E62C2C2E`，浅色为 `#E6FFFFFF`。示例按平台传入的对比度或透明度偏好切换至纯色。此处只做应用内底色合成。背景模糊、Mica、Acrylic 和液态玻璃的光学效果留给 M15。
- [宿主与 JAL 场景](ui-render.md)在进程内共用事件区。每次调用 `main` 处理一个事件，再次调用 `Window.receive()` 会返回事件号 0，此时归还控制权。上帧提交的 32 位状态由 JAL 保存在当前窗口中。关闭事件不提交帧。无窗口的 Node 可调用 `createRenderer` 回放，传入 M10 的 `{platform:5}`。当前 `macos-system` 目标不支持窗口打包。
- 事件区前 8 个小端 32 位字依次为 kind、宽、高、x、y、scale、flags、文本字节数。state 单独保存在第 9 个字中。返回头为总字节数、ASCII `JUI1`、state、背景色。每条命令包含 8 个字，依次为操作、x、y、宽、高、首色、末色、半径。文字用宽高字段存字节数和字号，后接原始字节。操作号 1 至 4 对应矩形、裁剪入栈、出栈、文字。
- 单帧最多 256 KiB、16 层裁剪、16,384 个矩形或字形。单段文字最多 4096 字节。示例支持 280×240 至 4096×4096 逻辑尺寸，渲染表面每边最多 8192 像素，总计不超过 16,777,216 像素。浏览器与 Metal 对超预算的缩放进行限制。其他宿主对超预算帧报错。无效命令、栈不平衡、字节截断和无效 UTF-8 被拒绝。

## 实测范围

| 目标 | 后端和本次结果 |
| --- | --- |
| macOS ARM64 | Apple M6 真机，AppKit 和 CAMetalLayer。GPU 读回 900×560 与 360×640，窗口事件注入点击、空格和关闭。测试屏幕倍率 1，未跨不同倍率显示器复测。 |
| macOS x64 | 已交叉编译 Metal 宿主和场景，未在 Intel Mac 运行。 |
| Windows x64、ARM64 | 已交叉编译 Win32、D3D12 与 DXGI 双缓冲宿主和场景。未在 Windows 运行，HLSL 运行时编译、呈现、DPI 切换、最小化、设备移除恢复及 PowerShell 入口待验证。 |
| Linux x64、ARM64 | 两种架构均在容器中以 Vulkan WSI 呈现。Xvfb 下通过 X11 窗口输入、截图、缩放和退出。Weston 无头环境下通过 Wayland 呈现及应用层注入的点击、按键和尺寸变化。驱动为 Mesa llvmpipe，x64 在 ARM64 主机上模拟。未验证独立显卡、Wayland 真实输入或桌面高 DPI，当前 Linux 使用 1 倍逻辑坐标。 |
| 浏览器 wasm32 | Edge 无头禁用 GPU，离线打开单文件 HTML。自研 Wasm 在 CPU 完成裁剪、采样、混合和 RGBA8 输出，Canvas 仅用 putImageData 显示。900×560、360×640、768×540、360×700 分别以 1、1、1.25、2 倍运行，验证点击、焦点、空格、回车、调整尺寸与逐通道回读。未测 Safari、Firefox 或手机浏览器。 |

同一工程在调试和发布模式下，J0 种子与自举编译器对七个目标的产物分别一致。六个原生目标经指令模拟器回放同一组事件，绘制命令与 Wasm 逐字节一致。该测试覆盖场景代码，平台图形驱动需另测。

对照两帧 900×560 的浏览器截图、Metal 读回和 X11 窗口截图，在 0–255 的 RGB 通道上，暮色和晨光的最大绝对差值分别为 Metal 1、1，Vulkan 9、8。两种 Linux 架构的平均绝对差值均低于 0.12。保留光栅化与混合舍入差异。这里没有测量持续帧率或输入延迟。

发布版场景在 macOS ARM64 为 16,676 字节，Wasm 为 7,622 字节。软件光栅器为 4,893 字节，字形图集为 264,192 字节。离线 HTML 含嵌入资源，完整 UI 应用超过 10 KB。原生包只带目标后端，初始化失败会报告错误。当前交付为单窗口、按事件整帧重绘的基础设施，示例宿主的标题和辅助功能文案针对海湾场景。控件树、输入法、多窗口和完整无障碍在 M14，iOS、iPadOS 的 Metal 与 Android 的 Vulkan 窗口接入在 M16。

## 复验与维护

```sh
node tools/pack-stdlib.mjs --check
node tools/pack-ui.mjs --check
node tests/ui.mjs
node tests/stdlib-cli.mjs
node tests/stdlib.mjs
python3 -IB tools/release-ui.py bin/releases/Std2-M12-UI --check
node tests/ui-browser.mjs bin/releases/Std2-M12-UI/index.html
```

最后一项需可用的 playwright-core 和 Chromium。可用 `JALIUM_PLAYWRIGHT` 指定模块入口的绝对路径，`JALIUM_BROWSER` 指定浏览器可执行文件。可附加截图目录。Linux 需 X11、Wayland 客户端库和 Vulkan ICD，使用 `bin/ui/linux-x64/vulkan ./scene --verify` 复跑。存在 `WAYLAND_DISPLAY` 时连接 Wayland，否则连接 X11。打开 `JALIUM_UI_TRACE=1` 可记录提交尺寸和状态。

修改标准库源码后运行 `node tools/pack-ui.mjs`。离线裁剪可用 `node tools/pack-ui.mjs --select Std.UI.Window Std.UI.Drawing` 输出到新包。维护宿主时先准备 [JAL 编译器和渲染构建工具](ui-render.md)。macOS 使用 `ui/native/build-metal` 或 `ARCH=x86_64 ui/native/build-metal`。Windows 交叉构建使用 `ui/native/build-d3d12 windows-x64` 或 `windows-arm64`，浏览器用 `ui/web/build` 并需要 Binaryen 的 `wasm-merge`。两者可指定 `ZIG` 指向 Zig 0.13。Linux 的 `ui/native/build-vulkan` 需要 C++17、Vulkan 与 X11 头文件、wayland-scanner 和 xdg-shell 协议文件。修改 GLSL 后先用 glslang 将 `bay.vert` 和 `bay.frag` 更新为同名加 `.spv` 的文件。字体图集可用 Pillow 和思源黑体 SC Medium 运行 `python3 ui/font.py 字体路径` 重建，分发时附带 [OFL 许可](../ui/resources/FontLicense.txt)。更新资源后重建宿主。运行 `python3 -IB tools/release-ui.py 新目录` 生成扩展、独立应用以及 SHA256SUMS。
