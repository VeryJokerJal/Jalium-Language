# Jalium 自绘控件

在已有 C# 窗口里调用 Jalium 计算逻辑，可从 [P/Invoke 示例](../examples/interop/csharp/Program.cs)开始。控件对象留在宿主一侧，跨库传递[标量或数组](interop.md#函数签名)。

控件逻辑、状态、布局与绘图命令由 Jalium 源码实现。[JAL 渲染器](ui-render.md)接收 JUI1 帧，计算几何、裁剪、局部重绘范围和绘制顺序。原生平台由 JAL 调用 C++ 接口，使用 DirectX 12、Metal 或 Vulkan。离线网页将 JAL 与像素内核链接成一个 Wasm 渲染模块。窗口、输入法、系统字体和辅助功能仍由平台提供。编译和运行示例无需 .NET 或 Jalium.UI 程序集。

## 开始使用

从[按控件名查找 Std.UI](ui-library.md)查公开函数、平台能力和组合方式。打包源码和渲染宿主需要使用同一版工具链。更新前若编译器仍限制独立库包大小，请先按[编译器构建说明](../GUIDE.zh-CN.md)重新自举。

```sh
./jal ui desktop examples/ui/catalogue
./jal ui desktop examples/ui/catalogue --app "bin/Jalium 自绘控件库 2.app"
./jal ui package examples/ui/catalogue --release --target windows-x64 -o bin/Catalogue.exe
./jal ui package examples/ui/catalogue --release --target wasm32 -o bin/catalogue-web
```

构建命令需要未占用的输出路径。`--app` 在 macOS 上生成本机临时签名的应用。Windows 直接运行生成的单文件 EXE。浏览器可直接打开输出目录的 index.html。

- [Jalium Gallery](../GUIDE.zh-CN.md#jalium-gallery) 与独立控件目录共享 268 项。每页都能操作并查看可独立编译的 JAL 绘制和事件代码。另有九个入门示例、[24 节带对照练习的 JAL 语言课](jal-course.zh-CN.md)和[关键字与符号手册](jal-grammar.zh-CN.md)。
- [控件目录](../examples/ui/catalogue/src/main.jal)支持按英文类型名或中文分组检索。搜索结果优先显示精确匹配。小屏通过左上角切换目录和预览。右侧展示选中的控件，支持切换深浅色和重置。
- [预约与输入](../examples/ui/studio/main.jal)走一遍自动完成、日期时间、颜色、口令和对话框。
- [发布计划](../examples/ui/workspace/main.jal)演示树、表格、图表、分栏、文档与键盘操作。
- [系统服务](../examples/ui/services/main.jal)根据宿主能力显示本地媒体、相机、受限文档和通知入口。
- [联动示例](../examples/ui/desktop/main.jal)展示输入、滑块、进度、勾选与实时预览。
- [波形实验室](../examples/ui/controls/main.jal)展示图形、分段选择、实时参数和按需动画。

### 小窗口与输入反馈

默认的窄窗口最小尺寸是 280 × 480 个逻辑像素。应用的所有页面都能在 280 × 306 下显示时，在收到首次绘制事件后、提交第一帧前调用 `do Window.allowCompact();`。该设置在窗口存续期内有效，旧宿主会沿用原有尺寸。Web 和移动端宽度达到 520 时已有 306 的最小高度。桌面系统有可能对窗口再施加额外限制。

`UI.fieldError` 关联输入框与错误说明。其状态节点用 `Accessibility.errorFor` 标记，值是补齐到五位的十进制输入框编号。Web 宿主据此同步 `aria-invalid` 和 `aria-errormessage`，纠正输入时移除关联。选择按钮用 `Accessibility.comboButton` 连接下一编号的候选列表。使用 `Choices.comboBox` 与 `Choices.flyout` 可以自动生成这对节点。示例见[会议安排](../examples/ui/studio/main.jal)。

## Windows 绘制与缩放

[Windows 宿主](../ui/native/windows.cpp)使用系统标题栏，保留 DWM 圆角、最大化按钮和贴靠布局。初始客户区最大为 1200 × 780 个逻辑像素。拖动边缘时优先按物理像素呈现，父窗口裁剪预留的绘制面。超出容量时才扩大交换链，松手后同步输入窗口并回收过大的缓冲区。仅在系统不接受无缩放交换链时改用与客户区同尺寸的子窗口和 `SetSourceSize`。

窗口线程按顺序向 JAL 传递输入。系统调整大小期间，窗口线程把最新的客户区尺寸、DPI、焦点和选区交给[渲染线程](../ui/native/windows-worker.hpp)。渲染线程按需请求 JAL 布局，跳过尚未开始处理的旧尺寸。上一次布局请求完成后，窗口线程可以继续调用同一个 JAL 实例处理输入。关闭或重建设备时，窗口线程仍可处理 DXGI 的同步消息。

Windows 宿主从首帧开始使用 D3D12 硬件设备。若所有活动显示路径都指向同一块显卡，宿主通过 [DXCore](../ui/native/windows-adapter.hpp) 读取该适配器并确认它支持 D3D12 硬件图形。渲染线程随即创建设备，系统线程池同时准备 DXGI 工厂。两项工作都完成后，再核对适配器并创建交换链。

多个显卡分别驱动显示器、系统缺少 DXCore 或快速初始化失败时，窗口按 DXGI 的系统顺序尝试硬件适配器。离屏重放直接使用 DXGI。两条路径都跳过软件适配器。没有可用的硬件设备时报告初始化错误。每次启动都在当前进程内重新初始化，关闭时释放设备和 JAL 场景的内存，随后进程退出。

启动时，[渲染线程](../ui/native/windows-worker.hpp)在创建设备和命令队列期间临时请求高执行速度，随后恢复系统调度。窗口线程同时加载系统字体、初始化进程内的 JAL 场景、准备输入控件，并按首帧的尺寸、DPI 和焦点状态排版文字。窗口线程在相同的布局更新中同步辅助功能节点，操作完成后即可读取当前页面的标签。最大化启动提前按最大化后的客户区布局。

字形纹理上传和首帧绘制共用一次命令提交。渲染线程等首帧围栏完成，再通知窗口线程调用 `ShowWindow`。DWM 按系统设置播放原生动画。窗口从第一帧开始使用同一个绘制面，后续绘制按交换链缓冲区复用资源。

切页时，窗口线程先把新的绘制指令和输入快照交给渲染线程，再同步[系统子窗口](../ui/native/windows-controls.hpp)。焦点或选区在同步期间发生变化时会补交一次快照。宿主批量提交子窗口的位置和可见性变更。暂时离开的子窗口会被隐藏并清除对话框编号，返回时按编号和角色复用。每个宿主窗口最多缓存 512 个子窗口，足以保留一整页控件，超出时优先回收最久未使用的窗口。编辑框、正在处理回调的窗口、焦点窗口和捕获鼠标的窗口都不进入缓存。

[JAL 绘制与提交](../ui/render/windows.jal)调用 [D3D12 接口](../ui/native/dx-commands.hpp)。两个交换链缓冲区分别持有命令分配器和上传内存，按各自的围栏值复用。场景、材质、文字、悬停效果、选区和焦点环在同一份命令列表中提交。系统子窗口提供输入法、剪贴板、键盘焦点和辅助功能。

`UI.fitLabelIn(id,parent,role,flags,slot,pt,ink,title)` 适用于单行标题和标签。Windows 使用 DirectWrite，Web 使用浏览器字体度量。宽高不超过 `slot`，行框在垂直方向居中，`Accessibility.centered` 同时让它水平居中。首次排版时宿主在显示前收紧边界，下一次 `UI.receive()` 会在处理输入和 F12 查询之前同步控件树。当前帧提交前查询新文本仍可能读到分配的区域。没有字体测量服务的宿主保留原区域。

Windows 的[文字布局](../ui/native/windows-text.hpp)保留分数字距，按 1/8 物理像素记录字形横向位置，基线对齐设备像素。宿主按字体、字号、字形、位置和抗锯齿模式缓存覆盖率，只上传[字形图集](../ui/native/windows-glyphs.hpp)的改动区域。着色器逐像素读取灰度或 RGB 覆盖率。`Accessibility.label` 可用 `Accessibility.monospace` 请求等宽排版。

在 Windows Gallery 中打开 **TextBlock**，可以切换整个窗口的文字抗锯齿模式。程序可调用 `do Window.setTextRenderingMode(Window.textClearType)?;` 或使用 `Window.textGrayscale`。调用 `Window.textRenderingMode()` 读取当前选择。`Window.textAuto` 默认采用灰度，启动前可用环境变量 `JALIUM_TEXT_RENDERING=cleartype` 指定偏好。ClearType 按 Windows 的 RGB 或 BGR 顺序混合三个通道。F3 等透明表面始终使用灰度。其他平台沿用各自的文字渲染方式。

`UI.Plots.segment` 把折线的起止点、列数、边界和渐变基线写入一条 32 字节的 JUI1 指令。共享解码器按原有覆盖率展开并检查裁剪和图元数量。使用这条指令的应用需要同步更新标准库、宿主和网页渲染器。

Gallery 用 [Std.UI.Syntax](../stdlib/ui/Syntax.jal) 分词后按 UTF-8 字节记录样式，再决定换行和分页。每行仍然是一个等宽标签，名称保留原文。可选的值由 `JAL1`、16 个六位大写 RGB 十六进制颜色和每字节一个 `A` 到 `P` 的索引组成。一个 Unicode 字符的所有字节使用相同索引。[原生宿主](../ui/native/code-runs.hpp)把同色区间转换为 UTF-8 和 UTF-16 范围。识别失败时使用标签的默认颜色。保存源码时只写原始程序。

Windows 按源码内容复用最近的 DirectWrite 行布局。样式、字号、着色或裁剪范围变化时会更新布局。超过 120 帧未使用的行会被清理，缓存超过 512 行时优先清理当前帧未使用的行。

[代码阅读器](../gallery/reader/source.jal)将当前页不超过 4096 字节的原始源码放进一个带 `monospace` 标记的组。组内有可见的 `JAL1` 标签时，Windows 使用第一个源码标签的编号，将整页文本作为一个辅助功能对象公开。这样可保留原文换行，排除行号和自动折行。超出长度限制时仍按行公开。渲染线程仍按行绘制行号、语法颜色和高亮。

修改 HLSL 后，在 `ui/shaders` 目录运行由 [compile-hlsl.cpp](../ui/native/compile-hlsl.cpp) 构建的工具。用 [build-d3d12](../ui/native/build-d3d12) 为 Windows x64 和 ARM64 更新宿主和匹配的着色器，再打包应用。修改标准库后运行 `node tools/pack-ui.mjs`。[Gallery 清单](../gallery.jalproj)直接引用控件源码。更改控件登记、内嵌示例、课程或语法数据后运行 `node tools/pack-gallery.mjs`。

## 实现范围

[逐项状态表](ui-catalogue.tsv)列出控件、部件和文档节点。关联部件共用实际场景，268 个入口对应 139 个不同的示例程序。

| 状态 | 数量 | 含义 |
| --- | ---: | --- |
| 基础实现 | 69 | 已实现主要绘制或交互，尚未验证参考库的全部选项 |
| 部分行为 | 194 | 有专用内容或交互，尚未覆盖全部选项、键盘操作或数据源 |
| 本地预览 | 5 | 无对应能力时的 CameraView、MediaElement、NotifyIcon、WebBrowser、WebView。接入宿主后可显示“系统接口” |

目录保留可独立操作的控件和可组合的部件。焦点环使用 `UI.focusRing`，字段错误使用 `UI.fieldError`。布局直接用 `UI.row`、`UI.column` 和 `Layout` 函数，列表与页面用普通 JAL 函数组合，状态由应用持有。

状态表描述的是离线目录的默认预览。单独开发应用时，请从[标准库接口表](ui-library.md)选择控件和组合函数，按需分配内容、记录、选择和工作缓冲区。

- 表格支持按列排序、移动、调整相邻列宽、按行号取回数据和原位编辑。目录里的单元格示例接受 1 到 63 字节 UTF-8，超出容量不覆盖原值。列表和树可只绘制可见行。
- 文档支持按页和按字素续读。Markdown 支持部分行内样式、链接、表格、JAL 代码块和流程图。文本编辑使用系统单行输入法服务，应用管理多行文本和撤销记录。
- 地图使用本地坐标和点图层。媒体表面可由应用提交 ARGB 帧，或由可用的系统接口选择本地文件。相机需要宿主支持和用户许可。托盘图标与通知分别检查能力。
- WebBrowser 和 WebView 读取受限本地标记。Terminal 解析 UTF-8 和部分 ANSI 序列，命令执行与远程会话由应用自行处理。
- 在 Windows 和 Web 的调试构建中，先调用 `UI.receive()`，在首次绘制时调用 `Window.useDeveloperTools()`，用 `UI.present()` 提交。F12 控制独立的检查器窗口，F3 控制左上角的只读性能浮层。两者复用 `Std.UI.View`，由宿主在应用帧之间请求各自的绘制命令和控件树，不占用应用的布局空间。Gallery 和独立控件目录默认启用。Web 版打开检查器需要浏览器允许弹出窗口。
- 检查器左栏按 `Controls.add` 注册的父子关系显示可视树。可筛选名称、类型和编号，按左右键展开或折叠，按上下键选择节点。用 Ctrl+Shift+C 在应用中拾取后，检查器会展开目标的祖先并滚动至该节点。右栏的实际尺寸来自 `Controls.bounds`，可见尺寸来自 `Controls.visibleBox`，单位为 DIP。输入框和文档内容不会复制到树中。
- 盒模型按四边显示 Margin、Border、Padding。中心显示 `Controls.contentBox` 的宽高，外边距只在分配布局槽时扣除一次。祖先裁剪改变可见区域，不改变内容尺寸。图中的色带宽度为读数留出空间，具体厚度以数字为准。

## 编程接口

建议使用 `Std.UI.View`。调用 `UI.checkBox`、`UI.radioButton`、`UI.toggleButton` 和 `UI.toggleSwitch` 时传入编号、位置、状态和标签即可。双滑块使用 `UI.rangeSlider` 配合 `UI.rangeInput`。日期计算使用 `Std.UI.Calendar`。

```jalium
use Std.UI.View as UI;

buffer checked[1]:u32;

main noalloc = {
    e=UI.receive()?;
    UI.closed(e) => 0;
    when UI.clicked(e,1) {checked[0] -> checked[0]^1;}
    do UI.begin(e)?;
    do UI.checkBox(1,UI.box(24,24,210,44),checked[0]==1,"自动保存")?;
    do UI.present()?;
    0;
}
```

每个窗口实例独立保存控件树、主题和帧缓冲。先处理上一帧的输入，再调用 `UI.begin`。控件使用稳定的非零 ID，父项先于子项创建。收到 changed 或 opened 事件要先消费文本。绘制失败时可用 `UI.rewind` 回到 `UI.mark` 保存的位置，或用 `UI.begin` 重新开始一帧。已提交的帧禁止继续写入。模块签名见 [Std.UI 索引](../stdlib/Std.UI.index.json)。

| 模块 | 公开能力 |
| --- | --- |
| [View](../stdlib/ui/View.jal) | 事件、主题、布局、窗口绘制与提交 |
| [Feedback](../stdlib/ui/Feedback.jal) | 焦点环和输入错误提示 |
| [Widgets](../stdlib/ui/Widgets.jal) | 按钮、切换按钮、单选、复选、选择行、分段选择、开关、输入框、进度、单滑块与双滑块 |
| [Layout](../stdlib/ui/Layout.jal) | 行列、网格、换行布局与裁剪 |
| [Calendar](../stdlib/ui/Calendar.jal) | 月视图、日期和星期计算 |
| [Components](../stdlib/ui/Components.jal) | 条目组、菜单、页签、对话框、弹出定位、位图、帧索引和按住连发 |
| [DataViews](../stdlib/ui/DataViews.jal) | 稳定排序、表格、树条目、拆分、停靠、行差异 |
| [Workspace](../stdlib/ui/Workspace.jal) | 历史前进与回退、单元格存取、重排、拖动和可关闭的停靠标签 |
| [Panels](../stdlib/ui/Panels.jal) | 加权布局、等比缩放、选框、标题栏与分隔线 |
| [Surfaces](../stdlib/ui/Surfaces.jal) | 坐标转换、地图图层、帧显示、本地标记文本 |
| [Inspector](../stdlib/ui/Inspector.jal) | 帧统计、无障碍节点名称、树元素和事件记录 |
| [Bars](../stdlib/ui/Bars.jal) | 支持抓取和翻页的水平与垂直滚动条、分段取整、主次刻度、分隔线和可关闭的信息条 |
| [Editing](../stdlib/ui/Editing.jal) | 字素掩码与退格、十六进制编辑、数值步进、文本历史、按字素计算分页索引和标记行 |
| [Graphics](../stdlib/ui/Graphics.jal) | HSV 色板、色相条、墨迹记录和撤销、关系图、椭圆 |
| [Plots](../stdlib/ui/Plots.jal) | 数值序列、面积、柱状、散点、热力、K 线、甘特、矩形树图和环形图 |
| [QRCode](../stdlib/ui/QRCode.jal) | Model 2 版本 1、L 级纠错、字节模式、UTF-8 ECI。ASCII 至多 17 字节，非 ASCII 输入至多 16 字节 |

单滑块占用连续三个 ID，范围和进度为 0 至 limit，limit 为 1 至 65535。日历从周一开始，按当月日期生成按钮。坐标以逻辑像素计，墨迹和图节点支持随视口缩放。文字由系统字体呈现。二维码保留四模块静区。

## 验证和分发

```sh
node tools/pack-ui.mjs --check
node tools/pack-gallery.mjs --check
node tests/stdlib-capacity.mjs --wide
node tests/ui-coverage.mjs
node tests/ui-library.mjs
node tests/gallery-project.mjs
node tests/gallery-samples.mjs
node tests/ui-samples.mjs
node tests/ui-render.mjs
node tests/ui.mjs
python3 tools/release-ui.py bin/releases/Std2-DrawnControls-2 --controls
python3 tests/ui-release.py bin/releases/Std2-DrawnControls-2 --controls
node tests/ui-catalogue.mjs bin/releases/Std2-DrawnControls-2/index.html bin/ui/verification/drawn2
node tests/ui-widgets.mjs bin/releases/Std2-DrawnControls-2/wave.html
```

控件目录测试在 520×306、900×560、280×480、1280×768 下检查每个条目的检索、边界、节点 ID 和操作分派，并对内容区像素与语义节点做联合去重，排除目录、标题、状态和底部操作区。此检查只能发现完全相同的初始输出。离线浏览器另测 375×640，覆盖键盘焦点、主题切换、行编辑、菜单、页签、文档历史等交互路径。

调试工具另用 `node tests/ui-developer-tools.mjs DEBUG/index.html RELEASE/index.html` 对照测试两种构建。Windows 可编译 `tests/ui-developer-tools-win32.cpp`，链接 user32 后依次传入调试和发布版的 Gallery 可执行文件。

浏览器验收使用本地 playwright-core，可用 JALIUM_PLAYWRIGHT 和 JALIUM_BROWSER 指定模块和浏览器。发布目录另含 desktop.html、每个示例的七种目标产物、UI 扩展包与 SHA256SUMS。桌面命令只启动自绘窗口。
