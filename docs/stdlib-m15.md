# M15 · 材质、主题与动画

> 当前构建请看 [M17 自绘窗口与单文件交付](stdlib-m17-windows.md)。Windows 直接运行 EXE，各平台使用系统字体。下文原发行目录及测量数据仅适用于当时的版本。

[光谱透镜](../examples/ui/prism/main.jal)展示同一条光谱透过云母、亚克力和液态玻璃的变化。拖动或按方向键移动透镜，点击加减按钮调整模糊，按 Tab 选择控件，用空格操作。动画默认静止。播放后可以暂停、继续，重置会恢复系统主题和初始透镜位置。

![光谱透镜在 macOS 上的窗口内容](../bin/ui/verification/m15/m15mac-900-66.png)

## 离线使用

在 `bin/releases/Std2-M15-UI` 打开 `prism.html`。海湾和山海明信片分别为 `index.html` 和 `postcard.html`。三个页面均内嵌场景、软件光栅器和字形资源，无需服务器。分发时保留 `FontLicense.txt`。

桌面端解压 `Jalium-Prism-目标.zip`，保留同目录资源，启动 `Start.command`、`Start.cmd` 或 `./start`。只运行 `scene` 会等待宿主事件。各 ZIP 及发行目录附带 SHA256SUMS。桌面包供本地开发与验证，未做发行公证或商店签名。

开发时将 `Jalium-Std.UI-M15.zip` 安装到带有匹配编译器和 M13 核心包的工具链，保留包内相对路径。UI 命令使用 [Std.UI.jalpkg](../stdlib/Std.UI.jalpkg) 和配套宿主。普通构建沿用 22 个核心模块。UI 包另含 `Std.UI` 和 10 个子模块，共 33 个模块。声明见[模块索引](../stdlib/Std.UI.index.json)。

```sh
./jal ui check examples/ui/prism
./jal ui package examples/ui/prism --release --target macos-arm64 -o PrismMac
./PrismMac/Start.command
./jal ui package examples/ui/prism --release --target wasm32 -o PrismWeb
```

输出目录需尚不存在。还可选择 `macos-x64`、`windows-arm64`、`windows-x64`、`linux-arm64`、`linux-x64`。Windows 可用 `node tools/ui-package.mjs examples/ui/prism --target windows-x64 --release -o PrismWin`。`macos-system` 没有窗口接口。

## 写一个玻璃面板

先画入背景，再提交材质，最后放语义控件。每个窗口保存自己的参数和动画状态。下例可单独保存为 `main.jal`，用上面的命令将工程路径替换为该文件。

```jal
use Std.UI.Drawing as D;
use Std.UI.Materials as M;
use Std.UI.Layout as L;
use Std.UI.Theme;
use Std.UI.Accessibility as A;
use Std.UI.Window;
buffer frame[512];
buffer mat[44]:u32;

main noalloc [state=1] = {
    e=Window.receive()?;
    e.kind==0 or e.kind==Window.closing => 0;
    p=Theme.resolve(Theme.system,e.flags)?;
    do D.beginFrame(edit frame,state,p.base)?;
    do D.gradient(edit frame,0,0,e.width,e.height,0xff166dbd,0xffec775f)?;
    do M.liquid(edit mat)?;
    do M.blurRadius(edit mat,12)?;
    do M.optics(edit mat,60,180,M.superellipse,30)?;
    do M.surface(edit frame,L.Box(24,24,220,132),26,mat,e.flags,p.control)?;
    do A.node(edit frame,1,0,A.group,0,L.Box(0,0,e.width,e.height),16,p.text,"玻璃演示","")?;
    do A.node(edit frame,2,1,A.image,0,L.Box(24,24,220,132),16,p.text,"圆角透镜","")?;
    do Window.present(frame)?;
    next state;
}
```

[Theme](../stdlib/ui/Theme.jal) 支持 `system`、`light` 和 `dark`。系统模式每次按窗口的偏好标志解析。深色正文、控件、覆盖层分别取 `#F5F5F7`、`#2C2C2E`、`#E62C2C2E`，浅色对应 `#1D1D1F`、`#FFFFFF`、`#E6FFFFFF`。高对比度使用黑白调色板。`Materials.surface` 遇到降低透明度或高对比度偏好时绘制实色替代，零不透明度保持原画面。`Materials.draw` 始终按描述执行，由调用者决定替代策略。

[Materials](../stdlib/ui/Materials.jal) 使用调用方的 44 个 `u32`，可反复初始化并提交。绘图时复制参数，随后修改缓冲区不影响前一次提交。颜色输入采用直通 ARGB8，强度用千分数。位置、半径与折射用逻辑像素。所有背景仅取当前应用内已完成的图层。云母是应用内的近似效果，不读取桌面、其他窗口或系统壁纸。

| 接口 | 用法和边界 |
| --- | --- |
| `init`、`acrylic`、`mica`、`liquid` | 通用类型为 Gaussian、Box、Frosted、Glass、Shadow。预设模糊半径依次为亚克力 24、云母 40、玻璃 8 |
| `blurRadius`、`tintColor`、`finish` | 半径 0–64。`finish` 设置不透明度、噪声、种子和标准差。标准差单位为千分之一逻辑像素，0 表示自动。高斯核下限为物理半径的三分之一和 0.5 物理像素中的较大者 |
| `filters` | 模糊后依次应用亮度、对比度、饱和度、色相、灰度、褐色、反相、染色、明度、噪声。色相 0–360 度，亮度、对比度、饱和度和明度 0–4000，其他混合比例 0–1000 |
| `optics`、`rotate` | 默认玻璃折射 60，RGB 各约 0.08，染色约 0.3，融合半径 30。`rounded` 选择圆角，`superellipse` 对应指数 4，可指定 2–8。色散 0–1000，折射与融合半径 0–128。绕面板中心旋转 0–360 度 |
| `lightAt`、`neighbor` | 光源用窗口坐标，按压增强 0–1000，`off` 关闭点光。每块玻璃最多 4 个邻居，分别登记对方在窗口中的未旋转圆角框。融合区按距离划分，带内阴影、外阴影和边缘反光 |

[Animation](../stdlib/ui/Animation.jal) 的每条时间线使用 5 个 `u32`。`start` 接受单程 1–3,600,000 毫秒、迭代数、往返开关和减少动态效果标志。0 次表示无限循环。`pause`、`resume`、`seek`、`cancel` 控制进度，`advance` 一次可以跨过多个周期。`progress` 返回 0–1000，支持 `linear`、`easeIn`、`easeOut`、`smooth`，配合 `mix` 和 `color` 插值。减少动态效果时，有限动画直接到达最终端点，无限动画回到起点。

播放期间每帧只调用一次 `Animation.request(edit frame)?`。它请求一次 `Window.tick`，事件的 `x` 为距离上次更新的毫秒数。无需继续时停止请求。浏览器隐藏后停止定时，重新可见时刷新。系统降低动态效果后，示例停止播放，拖动和方向键仍可使用。

## 命令与渲染

沿用 [M11 帧格式](stdlib-m11.md)和 [M14 语义控件](stdlib-m14.md)。M15 新增事件 17、偏好位 8（减少动态效果）和 16（深色）。旧场景没有主动请求就不会接到事件 17。使用新命令的工程需同时更新 UI 包、宿主及其资源。

- 命令 7 记录材质矩形、颜色、类型、圆角，随后是 22 个参数字和每个邻居的 5 个字。命令 8 请求一次动画时钟。命令 9 是 `Drawing.mesh`，按列存放垂直位置和 ARGB 色标，最多 256 列、每列 32 个单调色标。位置 10000 表示框高，允许色标伸到框外，相同位置形成硬边。
- 帧上限 256 KiB，最多 512 个语义控件、16 层裁剪、16,384 个四边形、32 个材质或网格命令。帧缓冲单边最多 8192 像素，总计最多 16,777,216 像素，还受设备缓冲区上限约束。参数或格式错误通常返回 65，写入容量不足返回 75。接收端独立校验长度、范围、嵌套及重复请求。
- [分层记录](../ui/layers.hpp)比较同一窗口前后两帧的几何和参数，合并新旧覆盖区。先沿绘制顺序扩展受影响范围，再逆序计算嵌套模糊和折射所需的取样区。临时平面与上一帧成品分开。移动或缩放后重新确定有效范围。文字和焦点环由上层控件提供，避免再次模糊。
- [共享材质计算](../ui/shaders/materials.inc)使用预乘 sRGB RGBA8，边缘夹取，横纵两次滤波。对称权重总和为 65536，超宽卷积最多 129 个采样点。玻璃支持七点色散采样，同一双线性单元内可按二次函数合并计算。离屏比较和 Canvas 输出均转为直通 RGBA8。
- macOS 使用 Metal 计算与 AppKit。Windows 使用 DirectX 12，纯绘图窗口走 DXGI。带 Win32 控件时将 GPU 结果读回同一张位图，再合成子控件与焦点，避免透明标签出现黑底。Linux 使用 Vulkan，控件窗口由 GTK 4 的 Vulkan 渲染器显示 GPU 生成的内存纹理。需要相应驱动和中文字体。缺失指定后端时报告失败。
- Metal 从随包源码创建计算管线。DirectX 12 读取工具链预编译的 Shader Model 5 DXBC，Windows 示例无需 `D3DCompiler_47.dll`。Linux 带 SPIR-V。打包器按目标和源码选择资源，遇到 `draw`、`mesh`、`surface`、`command`、`write`、`le32`、`JUI1` 或缺少标准 `beginFrame` 时保留完整实现。此检查会保留部分不可达代码。手写命令流时应使用 `Drawing.command` 或 `le32` 格式写入。海湾和明信片没有额外材质着色器。浏览器的完整软件光栅器使用 Wasm SIMD，Canvas 2D 只提交受影响的像素，HTML 控件提供语义和焦点。没有 WebGL、WebGPU 或网络依赖。

## 验收结果

三个示例各有七个目标，共 21 个应用包。独立目录安装 UI 包并补齐匹配的编译器与核心包后，重建结果与应用包内容一致。发行目录的 26 项 SHA-256 校验通过。海湾、明信片和光谱透镜分别完成 4、4、6 组离线浏览器测试。缺少材质文件时，Metal、DirectX 12 与 Vulkan 离屏回放均报告错误并返回 69。DirectX 12 另验证了截断的字节码。

### 同一批命令的后端一致性

[回放测试](../tests/ui-materials.mjs)生成 76 帧，含 42 帧局部更新、9 帧无像素变化，另有 25 帧整屏更新。测试覆盖固定彩条、锐边、滤镜链、零透明度、固定和变化噪声种子、旋转、滚动、裁剪、阴影中两层玻璃、放大再缩回，以及编译后光谱透镜的实际交互。所有后端的输入字节相同。

每个原生后端先连续保留前一帧，再从头强制全帧回放，逐字节比较两次输出。Wasm 用两个独立实例进行相同验证，另通过 805 帧固定随机种子的局部与全帧比较。跨后端表格以 Wasm 强制全帧为基准，按 RGBA 四个通道的 0–255 数值统计。离屏测试不包含平台控件字体。

| 实际运行环境 | 同设备局部与整帧 | 最差单帧平均绝对误差 | 单通道峰值 |
| --- | --- | ---: | ---: |
| macOS ARM64，Apple M6，Metal | 76/76 一致 | 0.00013334 | 2 |
| Linux ARM64，Mesa llvmpipe，Vulkan | 76/76 一致 | 0.00001270 | 1 |
| Linux x64，Mesa llvmpipe，Vulkan | 76/76 一致 | 0.00000391 | 1 |
| Windows x64 程序，Wine 10 与 vkd3d，DirectX 12 | 76/76 一致 | 0.00000391 | 1 |

### 与 Jalium.UI 的独立比较

[参考探针](../tests/ui-reference.mm)通过本地 Jalium.UI 的原生接口，用 Metal 离屏绘制 18 组 320×200 的场景。两次参考输出逐字节一致。[报告](../bin/ui/verification/m15/report.json)记录当时的参考源码修订、实际加载的两个本地动态库摘要、各后端输入输出摘要、逐场景 RGB 误差和尾部分布。修订号标识参考工作树，实际执行文件以动态库摘要为准。应用不链接这些参考库。

[参考图](../bin/ui/verification/m15/reference.png) · [当前 Metal 输出](../bin/ui/verification/m15/actual.png) · [绝对差放大四倍](../bin/ui/verification/m15/delta.png)

每行从左到右对应以下场景。括号内是当前 Metal 相对参考库的 RGB 平均绝对误差，仍按 0–255 计。

| 行 | 左 | 中 | 右 |
| --- | --- | --- | --- |
| 1 | 原始彩条（1.57） | Gaussian 12（0.88） | Box 12（0.88） |
| 2 | 磨砂（2.59） | 反相（1.58） | 灰度（1.56） |
| 3 | 红色染色 50%（1.26） | 零不透明度（1.57） | 默认玻璃（0.95） |
| 4 | 半径 12、标准差 2（0.88） | 褐色（1.40） | 色相 90 度（1.49） |
| 5 | 滤镜组合（0.92） | 点光源（0.95） | 超椭圆指数 4（0.93） |
| 6 | 色散 0.6（0.95） | 相邻融合（1.35） | 蓝色染色与部分透明（1.34） |

参考库的彩条边缘带抗锯齿，磨砂采样和噪声分布也有差异。上表反映视觉近似程度。各自比较零不透明度和原始彩条时，图像完全相同。跨后端的峰值 2 不能用作对参考库的误差上限。

### 窗口和输入

- macOS ARM64 验证真实 AppKit 控件、三种材质、主题、定时器、播放暂停、重置、缩放及关闭。截图由 GPU 读回与控件层合成。[窄窗焦点](../bin/ui/verification/m15/m15mac-375-66.png)
- Linux 两个架构在 Xvfb 上验证 GTK 4、GSK Vulkan、帧时钟和 AT-SPI。ARM64 另在 Weston 13 无头 Wayland 会话中验证三个窗口，并通过光谱透镜和明信片的 AT-SPI 操作测试。辅助接口可识别中文按钮、互斥选中状态、模糊上限、播放暂停与重置。[键盘焦点](../bin/ui/verification/m15/gtk-focus.png)
- Win32 x64 在隔离的 Wine 桌面上调用真实按钮和窗口尺寸接口，检查模糊上限、继续播放、双行布局与退出。最终窗口与离屏回放均禁用 Wine 的 `D3DCompiler_47`。微软 SDK 编译器只用于生成工具链资源，未随包分发。[亚克力](../bin/ui/verification/m15/win32-acrylic.png) · [375×640](../bin/ui/verification/m15/win32-compact.png)
- Edge 159 离线验证 900×560、375×640、768×540、375×700、708×480、280×480，覆盖 1、1.25、1.5、2 倍像素。每组检查 Canvas 实际提交、Tab、空格、回车、方向键、指针拖动、按钮名称、状态、暂停后停帧、减少动态效果、强制颜色和窗口变化。初始按钮至少 44×44，文字中心采样最低对比度 7.05。该采样仅覆盖这些布局和位置。[浅色](../bin/ui/verification/m15/prism-375-light.png) · [最窄窗口](../bin/ui/verification/m15/prism-280-dark.png) · [强制颜色](../bin/ui/verification/m15/prism-900-contrast.png)

### 原生材质管线计时

[测试程序](../tests/ui-pipeline.py)对每个宿主启动七个独立进程，回放同一张 900×560 光谱透镜首帧。每个进程只创建一次材质计算管线，局部与全帧两次输出相同。下表计入材质文件读取、着色器加载和管线创建，排除设备初始化、首次派发、窗口与控件创建。资源列只统计该材质着色器。[原始记录](../bin/ui/verification/m15/pipelines.json)含各次计时、资源大小和 SHA-256。

| 环境 | 材质资源字节 | 七次中位数，毫秒 |
| --- | ---: | ---: |
| Apple M6，Metal | 18,069 | 0.851 |
| Linux ARM64，Vulkan，llvmpipe | 150,492 | 24.999 |
| Linux x64，Vulkan，llvmpipe | 150,492 | 47.421 |
| Windows x64 程序，DirectX 12，Wine 与 vkd3d | 73,752 | 42.022 |

每组均保留系统及驱动缓存。回放前后宿主目录文件大小和修改时间未变，测试工作目录未残留额外文件。未追踪驱动自己的缓存目录。修改着色器后，Apple M6 首次回放的材质管线耗时为 168.777 毫秒，换用新应用目录的 AppKit 窗口另测得 64.676 毫秒。上表中位数不能代表首次安装的冷启动时间。

同一 Wine 环境的早期版本在运行时编译 HLSL，七次中位数为 979.227 毫秒。改用预编译资源并整理着色器分支后，76 帧 DirectX 12 输出逐字节保持一致。x64 在 ARM64 主机上运行，Wine 与软件 Vulkan 的数值不能外推到 Windows 真机。

### 软件渲染计时

在 Apple M6、macOS ARM64 上，使用无头 Edge 159.0.4402.72，关闭 GPU 并离线打开发布页。先取 20 个空闲 requestAnimationFrame 间隔，中位数 16.7 毫秒。每组预热 10 次后取 96 次时钟事件，仅统计画面变化的帧。计时合计为场景与命令生成、软件光栅和材质合成、像素封装、Canvas 提交。[原始统计](../bin/ui/verification/m15/browser.json)列出各段耗时、提交间隔及首次提交时间。

| 逻辑尺寸和倍率 | P50 毫秒 | P95 毫秒 | 超过空闲间隔的变化帧 | 光栅器 Wasm 内存 MiB |
| --- | ---: | ---: | ---: | ---: |
| 900×560，1 倍 | 3.8 | 4.0 | 0 / 96 | 14.44 |
| 375×640，1 倍 | 2.2 | 2.4 | 0 / 95 | 8.44 |
| 375×640，2 倍 | 8.7 | 9.1 | 0 / 94 | 24.88 |
| 900×560，2 倍 | 15.7 | 16.0 | 0 / 96 | 49.06 |

计时不包含 DOM 后续布局与系统呈现。内存列仅计光栅器的线性内存页，场景实例、浏览器进程、显示缓冲等另占内存。这次采样的分段耗时之和都在空闲帧间隔内，900×560、2 倍像素下连续两次时钟事件的完成间隔 P95 为 17.9 毫秒。完整光栅器 38,097 字节，精简版 9,824 字节，本次光谱透镜的场景 Wasm 23,638 字节，内嵌资源后的 HTML 为 456,847 字节。

### 复验

在含编译器、引导产物和测试工具的源码树执行。下列命令使用新建输出目录。浏览器测试需要 Playwright Core 和 Chromium 系浏览器，可用 `JALIUM_PLAYWRIGHT` 与 `JALIUM_BROWSER` 指定模块和可执行文件。

```sh
node tools/pack-stdlib.mjs --check
node tools/pack-ui.mjs --check
node tests/stdlib-cli.mjs
node tests/ui.mjs
node tests/ui-materials.mjs out-metal bin/ui/macos-arm64/metal
python3 -IB tests/ui-pipeline.py out-metal bin/ui/macos-arm64/metal
python3 -IB tools/release-ui.py out-ui
python3 -IB tests/ui-release.py out-ui
node tests/ui-browser.mjs out-ui/index.html
node tests/ui-postcard.mjs out-ui/postcard.html
node tests/ui-prism.mjs out-ui/prism.html
node tests/ui-prism-profile.mjs out-ui/prism.html
```

`tests/ui-materials.mjs` 省略宿主路径时仅生成 Wasm 帧和基准。可复制 `frames.bin` 到目标机，用对应宿主执行 `--replay frames.bin device.rgba`，将结果放回该输出目录后用 `node tests/ui-materials.mjs 目录 --compare` 比较。各设备使用独立目录。Linux GTK 会话中可执行 `python3 tests/ui-atspi.py --prism`。Windows 上编译 `tests/ui-prism-win32.cpp` 后从 Prism 解压目录运行测试程序。

如有单独构建的 Jalium.UI，可用下面的 macOS 命令复验参考图。`JALIUM_UI_ROOT` 为参考源码根目录，`JALIUM_UI_LIB` 包含参考动态库。比较脚本需要 Pillow，可继续传入更多 `名称=回放目录`。

```sh
mkdir reference-a reference-b
xcrun clang++ -std=c++17 -O2 -fobjc-arc -framework AppKit \
  -I"$JALIUM_UI_ROOT/src/native/jalium.native.core/include" tests/ui-reference.mm \
  -L"$JALIUM_UI_LIB" -Wl,-rpath,"$JALIUM_UI_LIB" \
  -ljalium.native.core -ljalium.native.metal -o reference-probe
./reference-probe reference-a
./reference-probe reference-b
python3 -IB tests/ui-compare.py comparison reference-a reference-b Metal=out-metal
```

修改标准库后用 `node tools/pack-ui.mjs` 更新包和索引。修改共享材质文件后用 `glslangValidator -V -D -S comp -e materials ui/shaders/materials.inc -o ui/shaders/materials.spv` 重新生成 Vulkan 资源，再用 `spirv-val ui/shaders/materials.spv` 校验。Windows 资源由 [compile-hlsl.cpp](../ui/native/compile-hlsl.cpp) 生成。在带 Windows SDK 的开发人员命令行中用 `cl /EHsc /std:c++17 ui\native\compile-hlsl.cpp d3dcompiler.lib` 编译维护程序，进入 `ui\shaders` 后运行 `..\..\compile-hlsl.exe`。它从同目录的 `bay.hlsl` 和 `materials.inc` 生成三份 DXBC，适用于两个 Windows 架构。

运行 `ui/web/build` 和各平台的 `ui/native/build-metal`、`ui/native/build-d3d12 windows-x64`、`ui/native/build-vulkan` 生成配套宿主。`ARCH=x86_64` 用于 Intel Mac，Windows ARM64 参数是 `windows-arm64`。应用打包不调用这些维护工具。

### 本次未覆盖

Windows 真机、Windows PowerShell 构建入口、Linux 硬件 GPU、Intel Mac 和 Windows ARM64 未实机验证。Intel Mac 和 Windows ARM64 有交叉构建与场景指令验证。读屏接口检查未覆盖实际语音。未验证各生产驱动的设备丢失恢复。iOS、iPadOS、Android 及多浏览器实机输入和显示延迟属于 M16。
