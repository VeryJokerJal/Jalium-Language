# Jalium 自绘控件

在已有 C# 窗口里调用 Jalium 计算逻辑，可从 [P/Invoke 示例](../examples/interop/csharp/Program.cs)开始。控件对象留在宿主一侧，跨库传递[标量或数组](interop.md#函数签名)。

控件逻辑、状态、布局与绘图命令由 Jalium 源码实现。平台宿主负责窗口、事件、系统字体排版、输入法、辅助功能和提交画面。Apple 平台使用 Metal，Windows 使用 DirectX 12，Linux 使用 Vulkan，离线网页使用 Wasm 软件光栅器。编译和运行这些示例无需 .NET、Jalium.UI 程序集或外部字体。宿主沿用既有的 JUI1 协议，仍包含各平台的原生代码。

## 开始使用

```sh
./jal ui desktop examples/ui/catalogue
./jal ui desktop examples/ui/catalogue --app "bin/Jalium 自绘控件库 2.app"
./jal ui package examples/ui/catalogue --release --target windows-x64 -o bin/Catalogue.exe
./jal ui package examples/ui/catalogue --release --target wasm32 -o bin/catalogue-web
```

构建命令需要未占用的输出路径。`--app` 在 macOS 上生成本机临时签名的应用。Windows 直接运行生成的单文件 EXE。浏览器可直接打开输出目录的 index.html。

- [控件目录](../examples/ui/catalogue/main.jal)支持按英文类型名或中文分组检索。搜索结果优先显示精确匹配。小屏通过左上角切换目录和预览。右侧展示选中的控件，支持切换深浅色和重置。
- [联动表单](../examples/ui/desktop/main.jal)展示输入、滑块、进度、勾选与实时预览。
- [波形实验室](../examples/ui/controls/main.jal)展示图形、分段选择、实时参数和按需动画。

## 实现范围

[逐项状态表](ui-catalogue.tsv)按参考库的类型名记录 360 个目录条目。包括内部部件、文档节点和诊断工具，条目数量不能当成功能验收数量。

| 状态 | 数量 | 含义 |
| --- | ---: | --- |
| 基础实现 | 67 | 已实现主要绘制或交互，尚未验证参考库的全部选项 |
| 部分行为 | 246 | 有专用内容或交互，尚未覆盖全部选项、键盘操作或数据源 |
| 诊断子集 | 42 | 读取本窗口的节点、帧、布局或事件，尚缺完整调试器 |
| 待接宿主 | 5 | CameraView、MediaElement、NotifyIcon、WebBrowser、WebView 的系统服务尚未接入 |

每个目录条目都可以通过搜索和选择单独打开。它们复用 Jalium 的绘图、布局、输入和状态管理函数。目录中的类型名也包含部件、示例和内部节点，可直接导入的 API 以本页模块表和源码为准。

- 表格支持编辑、提交、按行取回、切换列、排序与调整列顺序。单元格示例接受 1 到 63 字节的 UTF-8，超出容量不会覆盖原值。停靠标签可以关闭、恢复和移动。页面历史在后退后访问新页面时丢弃前进分支。
- 文档支持分页，Markdown 只识别部分行级语法。富文本示例按整段设置样式，表单使用系统输入法的单行文本服务。树、表格和弹窗仍缺完整虚拟化编辑和模态焦点管理。
- 地图使用本地坐标和点图层。视频表面接收 ARGB 帧，目录内用四帧图像验证播放、暂停、逐帧和填充。摄像头未采集图像，媒体未接入音视频解码，通知只维护应用内未读数。
- WebBrowser 和 WebView 只读取本地标记文本，没有网络、脚本或浏览器引擎。RazorItemsHost 使用 Jalium 的 `{}` 字段替换，不能执行 Razor 代码。Terminal 只回显本地文本。
- 检查器截取最多 40 个节点的元数据，记录帧指令和事件。ReplView 只查找节点，XamlView 只读。未提供表达式执行、完整绑定跟踪或源文件回写。

## 编程接口

```jalium
use Std.UI.Window;
use Std.UI.Controls as C;
use Std.UI.Forms as F;
use Std.UI.Widgets as W;
use Std.UI.Layout as L;
use Std.UI.Theme;
use Std.UI.Drawing as D;
buffer tree[25]:u32;
buffer frame[2048];
main noalloc [checked=0] = {
    e=Window.receive()?;
    e.kind==0 or e.kind==Window.closing => 0;
    on={e.kind==Window.action and e.x==1=>checked^1;checked;};
    style=W.style(Theme.system,e.flags)?;
    do C.begin(edit tree)?;
    do D.beginFrame(edit frame,1,style.base)?;
    do F.choice(edit tree,edit frame,1,0,0,L.Box(24,24,210,44),style,F.checkBox,on==1,"自动保存")?;
    do Window.present(frame)?;
    next on;
}
```

应用为每个窗口保留状态、树表、事件数据和帧缓冲。先用上一帧的树处理输入，再调用 `Controls.begin` 和 `Drawing.beginFrame`。控件使用稳定的非零 ID，父项先于子项创建。收到 changed 或 opened 事件要先消费文本。发生错误时丢弃未完成的帧并重建。控件数据按参数提供，可独立于目录使用。模块签名见 [Std.UI 索引](../stdlib/Std.UI.index.json)。

| 模块 | 公开能力 |
| --- | --- |
| [Widgets](../stdlib/ui/Widgets.jal) | 按钮、分段选择、开关、输入框、进度、滑块与指针捕获 |
| [Forms](../stdlib/ui/Forms.jal) | 复选、单选、切换、选择行、双滑块、日历和换行布局 |
| [Presenters](../stdlib/ui/Presenters.jal) | 条目组、菜单、页签、对话框、弹出定位、位图、帧索引和按住连发 |
| [DataViews](../stdlib/ui/DataViews.jal) | 稳定排序、表格、树条目、拆分、停靠、行差异 |
| [Workspace](../stdlib/ui/Workspace.jal) | 历史前进与回退、单元格存取、重排、拖动和可关闭的停靠标签 |
| [Panels](../stdlib/ui/Panels.jal) | 加权布局、等比缩放、选框、标题栏与分隔线 |
| [Surfaces](../stdlib/ui/Surfaces.jal) | 坐标转换、地图图层、帧显示、本地标记文本与条目模板 |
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
./jal ui build tests/ui-catalogue.jal --release -o bin/ui-catalogue-tests && bin/ui-catalogue-tests
node tests/ui.mjs
python3 tools/release-ui.py bin/releases/Std2-DrawnControls-2 --controls
python3 tests/ui-release.py bin/releases/Std2-DrawnControls-2 --controls
node tests/ui-catalogue.mjs bin/releases/Std2-DrawnControls-2/index.html bin/ui/verification/drawn2
node tests/ui-widgets.mjs bin/releases/Std2-DrawnControls-2/wave.html
```

控件目录测试在 520×306、900×560、280×480、1280×768 下检查每个条目的检索、边界、节点 ID 和操作分派，并对内容区像素与语义节点做联合去重，排除目录、标题、状态和底部操作区。此检查只能发现完全相同的初始输出。离线浏览器另测 375×640，覆盖键盘焦点、主题切换、行编辑、菜单、页签、文档历史等交互路径。

浏览器验收使用本地 playwright-core，可用 JALIUM_PLAYWRIGHT 和 JALIUM_BROWSER 指定模块和浏览器。发布目录另含 form.html、每个示例的七种目标产物、UI 扩展包与 SHA256SUMS。旧项目使用的桌面桥接器保存在源码树的 compat 目录，标准 UI 包、示例和分发物均不包含该桥接器。
