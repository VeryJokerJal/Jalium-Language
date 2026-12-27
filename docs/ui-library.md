# 按控件名查找 Std.UI

用 `use Std.UI.View as UI;` 引入窗口控件。下表按 Gallery 的 268 个名称分组，`View.primary` 在程序中写作 `UI.primary`。每项均列出对应示例实际使用的函数。完整参数见 [View 源码](../stdlib/ui/View.jal)和[标准库索引](../stdlib/Std.UI.index.json)。

[交互示例指南](ui-interactions.md)介绍数值编辑、双滑块、多向滑动操作、图表、工作簿、间歇计时、文本框和控件状态反馈。可按[逐项验收表](ui-acceptance.md)查找功能对应的接口与测试。

## 第一个窗口

将以下代码保存为 `settings.jal`，运行 `.\jal.ps1 package settings.jal -UI -Release -Target windows-x64 -o bin/Settings.exe`。点击复选框或用键盘切换，每次事件都会重新进入 `main`，窗口实例的 `checked` 缓冲区会保留上次的选择。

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

- `UI.receive` 取得事件。用 `UI.clicked` 匹配操作编号，用 `UI.changed` 和 `UI.readText` 读取文字。拖动和焦点路由需要上一帧的布局，应放在 `UI.begin` 之前。
- `UI.begin` 使用系统主题，`UI.styled` 接受自选样式与窗口状态。临时改色时，用 `old=UI.setStyle(s)?;` 保存原样式，再用 `do UI.setStyle(old)?;` 恢复。
- `UI.box` 创建矩形。`UI.row(b,2,0)?` 取左右两格中的左格，`UI.column(b,2,1)?` 取上下两格中的下格。两种简写都留出 6 个逻辑像素的间距。
- `UI.button(10,b,"取消")` 和 `UI.primary(11,b,"保存")` 使用默认父级与状态。需要嵌套、禁用或说明文字时用 `UI.buttonIn(11,1,A.disabled,b,true,"保存","内容为空")`。先导入 `Std.UI.Accessibility as A` 并建立编号为 1 的父节点。
- `UI.present` 提交结果。每个窗口实例各自管理 512 个语义节点与 256 KiB 的绘制命令。每帧重用这两块空间。需要离屏快照或独立容量时，仍可使用 `Controls`、`Drawing` 和 `Widgets` 显式传入缓冲区。

## 从示例开始

- [本周排期](../examples/ui/interactions/main.jal)演示数字表达式、三态选择、图表、固定行列、单元格编辑与四向滑动。[接入与验收说明](ui-interactions.md)列出了状态存储、事件顺序、运行命令及当前边界。
- [预约与输入](../examples/ui/studio/main.jal)展示候选列表、日期时间、密码、颜色选择和模态确认。
- [发布计划](../examples/ui/workspace/main.jal)演示筛选、排序、原位编辑、分栏、树、图表和文档的联动。
- [系统服务](../examples/ui/services/main.jal)展示媒体、摄像头、本地文档和通知的可用状态与异步返回。示例明确选择了[服务配置](../examples/ui/services/ui-services.json)。
- [标准控件示例](../examples/ui/catalogue/src/main.jal)与 [Jalium UI Mini](../gallery.jalproj)共用一份控件目录。Gallery 还提供逐行着色的代码、入门练习与语言教程。

[目录检查](../tests/ui-coverage.mjs)逐一验证 268 个名称、分组与公开函数。每个独立示例的程序体至少调用该行列出的一个接口。相关控件和部件可以共享同一个场景，例如表格与列标题。[编译和交互测试](../tests/gallery-samples.mjs)在四个窗口尺寸下运行每个不同的程序。

在仓库根目录用 PowerShell 检查并打包。输出路径需要尚未被占用。打包后的 Windows 程序可以直接运行，Web 版用浏览器打开生成的 `index.html`。

```powershell
.\jal.ps1 check examples/ui/workspace -UI
.\jal.ps1 package examples/ui/workspace -UI -Release -Target windows-x64 -o bin/Plan.exe
.\jal.ps1 package examples/ui/studio -UI -Release -Target wasm32 -o bin/Meeting
```

在 POSIX 终端使用 `./jal ui check examples/ui/workspace`，或执行 `node tools/ui-package.mjs examples/ui/studio --release --target wasm32 -o bin/Meeting`。用 `node tools/export-gallery.mjs bin/Examples` 导出按控件名组织的教程及可独立构建的 `gallery.jalproj` 多文件工程。单个控件示例也能直接作为打包输入，例如 `bin/Examples/controls/Heatmap.jal`。

标准库包按实际长度装载，使用旧编译器时请先[更新工具链](stdlib.md)。开发标准库时编辑 `stdlib/ui/` 中的控件实现，或在 [view.jal](../ui/scene/view.jal) 和 [ui-view.mjs](../tools/ui-view.mjs) 中维护窗口接口，再用 `node tools/pack-ui.mjs` 生成 `View.jal`、包和索引。只修改应用时可以直接使用已有包。

## 离线开发包

解压 `Std.UI.zip` 后，打开 `preview/Gallery.html` 或 Windows x64 版 `preview/JaliumGallery.exe`。包内的 `docs/ui-api.md` 列出所有公开函数与源码行号。`tutorials/controls/` 提供按控件名查找的 JAL 源码和讲解。只需示例时可单独解压 `Gallery-Examples.zip`。这两份压缩包都附带 `SHA256SUMS`。

在已完成自举、交叉编译和宿主构建的仓库中，运行 `python tools/release-ui.py bin/UI-Mini --mini` 生成这两份离线包。需要 Windows x64、Windows ARM64 和 Linux x64 的 UI 宿主资源及 Web 渲染器。运行 `python tests/ui-release.py bin/UI-Mini --mini` 会从源码复核产物，在独立目录中解包，检查导入、大包和示例，并重建 Windows Gallery 与 Web 工作区。

## 输入与重绘

用 `UI.route` 和上一帧的数据处理输入和焦点，再调用 `UI.begin`。父节点先于子节点，稳定 ID 用于重绘后保持输入法、光标和焦点。列表筛选、树展开和表格排序应保留原始模型编号。窗口关闭或取消抓取时，释放应用持有的临时状态。代码示例见[自绘控件](ui-controls.md)。

## 平台能力

应用先用 `Platform.supported(e.flags, cap)` 检查可用的系统接口。等待用户操作后，通过 `Window.serviceResult` 和 `Platform.result` 处理完成、拒绝、取消、格式不支持和失败。存在接口时仍可能没有设备或权限。预览不应主动打开文件、相机或通知。

| 需求 | Windows | 离线 Web | Android |
| --- | --- | --- | --- |
| 本地媒体 | 用户选择文件，Media Foundation 播放，图像提交至 D3D12 | 用户选择文件，浏览器播放对象 URL | 用户选择系统文档，MediaPlayer 播放 |
| 相机 | 打包时启用 `camera`，由系统决定访问权限 | 浏览器提供 getUserMedia 时按用户手势请求视频 | 打包时启用 `camera`，验证设备和运行时权限 |
| 应用外通知 | Shell 通知和独立托盘图标 | 浏览器有 Notification 且允许通知时可用 | 打包时启用 `notifications`，按系统版本检查权限 |
| 本地标记 | 使用 `Std.UI.WebView` 的 JAL 排版 | 过滤标签并放入禁用脚本与外部资源的隔离文档 | 有系统 WebView 时使用受限本地内容 |
| 外部组件 | 打包配置指定可信 `activeX` CLSID，组件须提供可附加的子窗口 | 无 | 无 |

Windows 仅在打包时读取固定的 CLSID，组件与应用在同一进程运行。只应使用可信组件。Gallery 默认没有绑定组件。Linux、macOS 和 iOS 当前使用通用绘制和本地预览。富文本、本地标记、流程图与终端只支持下表列出的功能，不执行网页脚本、Shell 或任意调试命令。

## 图表

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `LineChart`、`BarChart`、`ChartPlotView` | `View.chartSeries`、`View.chartAxes`、`View.chartInput`、`View.chartTip` | 点击数据点后可修改当天订单量。未选中日期时修改整周。 |
| `PieChart` | `View.ring`、`View.rect`、`View.status`、`View.nodeIn` | 按门店、外卖、自提的顺序传入订单量和颜色。 |
| `GaugeChart` | `View.gauge`、`View.button`、`View.primary` | 仪表指针和进度文字共用已出库数量。 |
| `Sparkline`、`SparklinePlotView` | `View.series`、`View.chartCursor`、`View.selectPoint`、`View.status` | 让图形与读数共用同一份每日数据。 |
| `ScatterPlot` | `View.scatter`、`View.plotGrid`、`View.status`、`View.primary` | 每组数据由横纵两个数值组成，选中项使用强调色。 |
| `CandlestickChart` | `View.candleRange`、`View.scaleAxes`、`View.rounded`、`View.chartCursor` | 每组报价依次为开盘、最高、最低、收盘。坐标轴和图形共用上下限。 |
| `Heatmap` | `View.heatmap`、`View.selectCell`、`View.chartCursor`、`View.outline` | 行表示班次，列表示周一至周日。颜色深浅随工单数量变化。 |
| `TreeMap` | `View.treeMap`、`View.rect`、`View.nodeIn`、`View.button` | 用矩形面积表示各渠道的订单量。 |
| `GanttChart` | `View.gantt`、`View.rect`、`View.labelIn`、`View.label` | 每项任务记录开始日和结束日，背景刻度间隔四天。 |
| `ChartLegend`、`ChartTooltip` | `View.legend`、`View.toggleSeries`、`View.chartCursor`、`View.tip` | 两组数据共享坐标轴与当前日期，点击图例可分别隐藏。 |

## 关系图

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `FlowchartDiagram` | `View.connector`、`View.toggleButton`、`View.primary` | 从连接关系计算节点层级，同一个模型可横排或竖排。 |
| `NetworkGraph` | `View.network`、`View.primary` | 拖动站点时同步更新与它相连的线路。 |
| `SankeyDiagram` | `View.sankey`、`View.status`、`View.primary` | 把两座仓库的出货量按目的地划分。线带越宽，货量越大。 |
| `MermaidDiagram` | `View.mermaid`、`View.primary` | 用 Mermaid 描述分支和汇合，解析后按依赖关系排版。 |
| `GeographicHeatmap`、`GeographicHeatmapView` | `View.geographicHeatmap`、`View.primary` | 用本地投影坐标和订单数按格累加热度。 |
| `MiniMap`、`MiniMapSurface` | `View.miniMap`、`View.button`、`View.primary` | 在全图上标出放大后可见的区域。 |
| `MapScaleBar` | `View.mapInput`、`View.mapRoute`、`View.markers`、`View.rect` | 绘制本地投影坐标，按视口边界裁剪路线。 |
| `Viewport3D` | `View.viewport3D`、`View.button`、`View.primary` | 用顶点和边定义立方体，按当前角度投影到画布。 |

## 按钮

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Button`、`AppBarButton`、`RibbonButton` | `View.primary`、`View.status` | 为加入购物车按钮分配稳定的操作编号。 |
| `ToggleButton`、`AppBarToggleButton`、`RibbonToggleButton` | `View.toggleButton`、`View.status` | 让选中状态和提醒文案读取同一个偏好。 |
| `RepeatButton` | `View.repeatButton`、`View.repeat`、`View.status` | 按住主区连续增加，也能用右侧加号单次增加。 |
| `SplitButton`、`RibbonSplitButton`、`RibbonApplicationSplitMenuItem`、`RibbonSplitMenuItem` | `View.splitButtonIn`、`View.menu`、`View.commandsInput`、`View.status` | 主操作直接提交，右侧箭头展开可选操作。 |
| `HyperlinkButton`、`Hyperlink` | `View.hyperlink`、`View.rect`、`View.panel`、`View.labelIn` | 用带下划线和访问状态的链接打开本地帮助内容。 |
| `SwipeActionButton` | `View.swipeCommand`、`View.layer`、`View.swipeLabelIn`、`View.toggleButton` | 向左短滑显示操作，继续滑动可直接完成。下方按钮也可以展开操作。 |
| `TitleBarButton` | `View.titleBar`、`View.plotGrid`、`View.series`、`View.panel` | 用同一组标题栏控件实现最小化、最大化、还原和关闭预览。 |

## 选择

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `CheckBox`、`RibbonCheckBox` | `View.checkBox`、`View.status` | 让选中状态和提醒文案读取同一个偏好。 |
| `RadioButton` | `View.radioButton`、`View.status` | 两种配送方式共享一个选项索引。 |
| `ToggleSwitch` | `View.toggleSwitch`、`View.status` | 让选中状态和提醒文案读取同一个偏好。 |
| `ToggleMenuFlyoutItem` | `View.menu`、`View.commandsInput`、`View.buttonIn`、`View.status` | 勾选自动保存，或进入导出子菜单选择文件格式。 |

## 数值

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Slider` | `View.slider`、`View.slide`、`View.rounded`、`View.nodeIn` | 用同一数值显示音量和滑块位置。 |
| `RangeSlider` | `View.sliderInput`、`View.valueSlider`、`View.rounded`、`View.nodeIn` | 分别调整两端，或拖动中间的色带平移价格区间。 |
| `NumberBox` | `View.editNumber`、`View.numberEditor`、`View.label`、`View.status` | 输入一至八人，也可输入 2+3。超出范围时保留已确认人数。 |
| `ProgressBar` | `View.progressBar`、`View.status`、`View.primary` | 将已完成文件数传给进度条。 |
| `SegmentedTrackBar` | `View.segmentedTrackBar`、`View.rounded`、`View.slide`、`View.nodeIn` | 十个区间共用一条轨道，拖动后吸附到最近的刻度。 |
| `Thumb` | `View.trackControl`、`View.trackInput`、`View.rounded`、`View.status` | 拖动带双线的手柄，选择 120 秒录音中的 20 秒。 |
| `TickBar` | `View.ticks`、`View.slider`、`View.rounded`、`View.slide` | 按滑块两端的圆心定位刻度，主刻度间隔为 25。 |
| `Track` | `View.trackControl`、`View.trackInput`、`View.rounded`、`View.labelIn` | 视口可容纳六张照片，轨道位置决定从第几张开始显示。 |
| `ScrollBar` | `View.scrollTrackArea`、`View.rounded`、`View.labelIn`、`View.primary` | 鼠标进入货架内容区时显示滑块，移出后淡出。 |

## 输入

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `TextBox`、`RibbonTextBox` | `View.textBox`、`View.hint`、`View.page`、`View.primary` | 输入框为空时显示示例，键入后提示自动消失。 |
| `AutoCompleteBox`、`EditorCompletionList` | `View.autoCompleteBox`、`View.flyout`、`View.choicesInput`、`View.hint` | 输入时按城市名过滤候选，回车确认当前项。 |
| `ComboBox`、`ComboBoxItem`、`RibbonComboBox` | `View.comboBox`、`View.flyout`、`View.choicesInput`、`View.labelIn` | 下拉框和弹出列表共享一个选择状态。 |
| `CodeEditor`、`CodeViewport`、`EditorSyntaxPreviewView` | `View.codeView`、`View.textBox`、`View.panel`、`View.label` | 编辑第二行，预览区按整段源码重新分词。 |
| `EditorTextHint` | `View.hint`、`View.textBox`、`View.page`、`View.primary` | 输入框为空时显示示例，键入后提示自动消失。 |
| `RichTextBox`、`RichTextBoxView`、`StickyNoteControl` | `View.span`、`View.textBox`、`View.panel`、`View.label` | 第二行单独编辑，标题和正文分别使用不同样式。 |

### 单行输入框模板

[Std.UI.TextBox](../stdlib/ui/TextBox.jal) 管理单行输入框的外观和内容布局。输入值仍由应用接收并保存。更换模板时保持控件 ID、角色与输入值稳定，输入法上下文、选区和撤销历史就能继续使用。已有的 `UI.textBox`、`Widgets.textBox` 和密码框调用可以直接使用窗口默认模板。

下面的搜索框从当前主题继承配色，局部修改下划线、内边距、字号和光标宽度。

```jalium
use Std.UI.View as UI;
use Std.UI.TextBox as T;
use Std.UI.Widgets as W;
use Std.UI.Layout as L;
use Std.UI.Window as Win;

buffer input[4096];
buffer length[1]:u32;

main noalloc = {
    e=Win.receive()?;
    UI.closed(e)=>0;
    when UI.changed(e,10) {
        n=UI.readText(e,edit input)?;
        length[0]->n;
    }
    s=UI.begin(e)?;
    base=T.withChrome(T.defaults(),T.underline,0,2);
    t=T.withPadding(T.withText(base,15,2),L.Thickness(8,2,8,0));
    do UI.templatedTextBox(10,L.Box(20,20,e.width-40,38),t,W.fieldColors(s),
        0,"搜索文件",input[0..length[0]],"输入文件名")?;
    do UI.present()?;
    0;
}
```

- **窗口默认值**　调用 `T.setTemplate(t)?` 或 `T.setColors(c)?`。`T.current()` 与 `W.fieldColors(s)` 分别读取生效的几何参数和配色。`T.resetTemplate()` 和 `T.resetColors()` 恢复跟随主题的默认值。颜色随主题变化时，重新从语义色构建配色。系统高对比度优先生效。
- **局部样式**　`T.withChrome` 切换 `outline`、`underline` 或 `custom`，并设置圆角和边框厚度。`T.withPadding` 接收左、上、右、下四边内距。`T.withText` 设置字号和 1 到 8 DIP 的光标宽度。`T.withEditing` 替换占位文字、光标和选区颜色。常规文字、禁用文字和这三项颜色均使用不透明 ARGB 值。
- **前后插槽**　`T.withSlots(t,左侧宽度,右侧宽度)` 在内边距以内留出位置。用 `T.leadingSlot(b,t)?` 和 `T.trailingSlot(b,t)?` 安排图标或后缀。`T.content(b,t)?` 返回剩余文字区域，与扩展控件树中的 `contentBox` 一致。内容区需有正高度，宽度至少能容纳光标。父容器只露出部分输入框时，外框、文字、光标和选区均受可见范围约束，文字起点保持不变。自绘装饰也应使用同一可见范围裁剪。
- **自绘外框**　使用 `T.custom`，先用 `T.resolve(c,T.visualState(id,flags,clip,options))` 取得状态颜色并绘制外框，再提交 `UI.templatedTextBoxIn`。`clip` 是可见区域，`flags` 包含继承的禁用状态。禁用优先，校验错误覆盖边框，聚焦优先于悬停。`T.invalid` 只表达视觉状态，错误原因可通过 `UI.errorNote` 提供给辅助技术。
- **输入行为**　`options` 可组合 `T.readOnly`、`T.invalid` 和 `T.monospace`。`In` 版本另接收父节点和 `Accessibility` 标志。使用 `UI.textBoxHint` 为默认模板加提示。提示仅在值为空且未聚焦时显示，与可访问名称和实际内容独立。密码请使用 `UI.templatedPasswordBox` 或 `UI.passwordBox`，把原文留在应用缓冲区。
- **宿主能力**　`Win.fieldPresenter()` 表示宿主能同步文字内距、光标、选区、只读与占位提示。Windows DirectX 12 已支持。旧宿主仍接收原有字段节点，使用平台的输入内距与焦点反馈，不显示内嵌占位文字。显式只读选项在不支持的宿主上降级为禁用。

运行[可切换三种外框的示例](../examples/ui/text-box/main.jal)，输入并选中文字后点击“切换模板”，或按 Enter。示例也包含只读路径、禁用提示和等宽文字。

```powershell
.\jal.ps1 package examples/ui/text-box -UI -Target windows-x64 -Release -o bin/TextBox.exe
.\bin\TextBox.exe
```

在 Windows 桌面上检查切换模板、长文本滚动、选区、撤销、输入法组合消息和父容器裁剪，可在 SDK 根目录运行下列命令。测试仅操作自己启动的窗口。

```powershell
.\jal.ps1 package tests/ui-text-box-clip.jal -UI -Target windows-x64 -Release -o bin/TextBoxClip.exe
python -B tests/ui-text-box-win32.py bin/TextBox.exe bin/TextBoxClip.exe
```

## 日期和时间

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Calendar`、`CalendarDayButton` | `View.rangePicker`、`View.pickRange`、`View.labelIn` | 先选开始日，再选结束日。划线的日期不可用。 |
| `DatePicker`、`DatePickerTextBox` | `View.datePickerIn`、`View.datePickerTextBox`、`View.validationMark`、`View.fieldError` | 月历与日期输入框共用日期值。输入合法的年、月、日后月历自动定位。 |
| `TimePicker` | `View.timePicker`、`View.pickTime`、`View.labelIn`、`View.primary` | 按分钟记录时间，小时和分钟分别调整。 |
| `CalendarButton`、`CalendarItem` | `View.monthView`、`View.status`、`View.primary` | 将可选日期映射到连续按钮编号。 |

## 颜色

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `ColorPicker`、`ColorPreview`、`ColorSpectrum` | `View.colorPicker`、`View.colorPickerInput`、`View.labelIn` | 拖动色板与色相条，按 HSVA 调整色相、饱和度、明度和透明度。 |
| `ColorRamp` | `View.ramp`、`View.colorPreview`、`View.primary` | 色带和预览色块共享色相角度。 |

## 表格

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `DataGrid` | `View.gridView`、`View.status` | 点表头排序，横拖表头换列，拖动分界调整列宽。勾选已核对的物料。 |
| `DataGridCell`、`DataGridRow`、`DataGridRowHeader` | `View.gridCellIn`、`View.progressBar`、`View.panel`、`View.nodeIn` | 每行由行号、物料名与自绘库存条组成。下方显示当前物料的存量。 |
| `DataGridCheckBoxColumn` | `View.rounded`、`View.columnIndicator`、`View.gridColumns`、`View.updateColumns` | 拖动列上方的圆点调整顺序，单击表头排序，点复核列打勾。 |
| `DataGridColumnDragIndicator`、`DataGridDropLocationIndicator` | `View.columnIndicator`、`View.rounded`、`View.gridColumns`、`View.updateColumns` | 拖动列上方的圆点调整顺序，单击表头排序，点复核列打勾。 |
| `DataGridColumnHeader`、`GridViewColumnHeader` | `View.updateColumns`、`View.rounded`、`View.columnIndicator`、`View.gridColumns` | 拖动列上方的圆点调整顺序，单击表头排序，点复核列打勾。 |
| `DataGridComboBoxColumn`、`DataGridHyperlinkColumn`、`DataGridTextColumn` | `View.dataGridInput`、`View.dataGrid`、`View.buttonIn`、`View.button` | 单击单元格或按 F2 编辑收件人，配送列提供两种选择，详情打开当前行的说明。 |
| `TreeDataGrid`、`TreeDataGridRow` | `View.treeDataGrid`、`View.treeDataGridInput`、`View.primary` | 按原行号把左侧目录与右侧工时关联。 |
| `Table`、`TableCell`、`TableColumn`、`TableRow`、`TableRowGroup` | `View.table`、`View.addIn`、`View.emit`、`View.status` | 表头和商品行使用同一套列宽。 |

## 树形视图

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `TreeView`、`TreeViewItem` | `View.treeView`、`View.treeViewInput`、`View.primary` | 按父子关系展开目录，只创建当前可见的节点。 |
| `TreeSelector`、`TreeSelectorItem`、`TreeSelectorSelectionItem` | `View.treeSelector`、`View.treePopup`、`View.treeSelectorInput`、`View.status` | 先画下拉按钮，最后绘制树形弹层。选中项保留原始目录编号。 |
| `JsonTreeViewer`、`JsonNode` | `View.treeView`、`View.treeViewInput`、`View.primary` | 解析对象与数组，从源文本读取标签，只显示已展开的节点。 |

## 列表

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `ListBox`、`ListBoxItem`、`ListView`、`ListViewItem` | `View.multiListBox`、`View.updateMany`、`View.pageButtonIn`、`View.toggleButton` | 每个原始条目保留一个选择标记，只在视口内创建行。 |
| `List`、`ListItem`、`GroupedList` | `View.items`、`View.status` | 用当前索引标识选中的条目。 |
| `VirtualList`、`VirtualWrap`、`ScrollViewer` | `View.scrollTrackArea`、`View.rounded`、`View.labelIn`、`View.primary` | 计算可见窗口，只创建屏幕内的货架标签。共一万格。 |

## 导航

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `TabControl`、`TabItem`、`TabStrip` | `View.navigation`、`View.navigationInput`、`View.status` | 选项卡与内容共享同一个页码。 |
| `NavigationView`、`NavigationViewItem`、`NavigationViewItemHeader`、`NavigationViewItemSeparator` | `View.navigation`、`View.status`、`View.navigationInput` | 导航包含组名、条目和分隔线。 |
| `PageHistory`、`Frame`、`Page`、`PageTransition` | `View.transition`、`View.accepts`、`View.panel`、`View.status` | 每次打开新页面写入访问历史。切换时按系统偏好减少动画。 |
| `SwipeControl` | `View.swipeCommand`、`View.layer`、`View.swipeLabelIn`、`View.toggleButton` | 向左短滑显示操作，继续滑动可直接完成。下方按钮也可以展开操作。 |

## 菜单与工具栏

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Menu`、`MenuBar`、`MenuBarItem`、`MenuFlyout`、`MenuFlyoutItem`、`MenuFlyoutSubItem`、`MenuItem`、`CommandBarFlyout`、`ContextMenu`、`Popup`、`RibbonApplicationMenu`、`RibbonApplicationMenuItem`、`RibbonMenuButton`、`RibbonMenuItem` | `View.menu`、`View.commandsInput`、`View.buttonIn`、`View.status` | 勾选自动保存，或进入导出子菜单选择文件格式。 |
| `CommandBar`、`ToolBar`、`ToolBarTray`、`WindowCommandBar` | `View.commandBar`、`View.menu`、`View.rect`、`View.commandsInput` | 缩窄窗口时，多出的工具按原顺序进入更多菜单。 |
| `Ribbon`、`RibbonContextualTabGroup`、`RibbonGroup`、`RibbonTab` | `View.tabStrip`、`View.group`、`View.toggleButton`、`View.navigationInput` | 选择图片后显示上下文选项卡，移除选择时回到常规工具。 |
| `RibbonGallery`、`RibbonGalleryCategory`、`RibbonGalleryItem` | `View.gallery`、`View.rounded` | 六种主题色组成两行，每个色样同时显示名称、颜色和选中状态。 |
| `RibbonQuickAccessToolBar` | `View.quickAccess`、`View.menu`、`View.rect`、`View.commandsInput` | 缩窄窗口时，多出的工具按原顺序进入更多菜单。 |

## 通知与弹窗

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `InfoBar` | `View.infoBar`、`View.textBox`、`View.nodeIn`、`View.primary` | 保存完成后显示可关闭的状态提示。 |
| `ContentDialog` | `View.show`、`View.contentDialog`、`View.respond`、`View.buttonIn` | 模态框打开时，焦点只能在取消和移除之间移动。 |
| `ToolTip` | `View.toolTip`、`View.button`、`View.primary` | 提示根据锚点位置放在上方或下方，不占用键盘焦点。 |
| `ToastNotificationHost`、`ToastNotificationItem` | `View.toast`、`View.primary`、`View.button`、`View.status` | 定时通知和常驻通知共用队列。同一任务再次完成会刷新已有消息。 |
| `SplashScreen` | `View.splash`、`View.primary` | 把真实完成的工作量和本地化状态文字交给启动页。 |
| `StatusBar` | `View.statusBar`、`View.checkBox`、`View.primary` | 把本地文件列表和状态栏放在不同的布局区域。 |
| `StatusBarItem` | `View.statusItem`、`View.checkBox`、`View.primary` | 把本地文件列表和状态栏放在不同的布局区域。 |
| `Window`、`TitleBar` | `View.titleBar`、`View.plotGrid`、`View.series`、`View.panel` | 用同一组标题栏控件实现最小化、最大化、还原和关闭预览。 |
| `FontDialogWindow` | `View.fontDialog`、`View.fontDialogInput`、`View.status` | 预览独立于已应用的字号和样式。 |
| `Separator`、`SeparatorLinePanel`、`RibbonSeparator`、`MenuFlyoutSeparator`、`AppBarSeparator` | `View.divider`、`View.status`、`View.nodeIn`、`View.primary` | 用分隔线区分商品明细和付款信息。 |

## 容器与布局

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Grid`、`FlexPanel` | `View.panel`、`View.status`、`View.labelIn`、`View.primary` | 固定标题高度，左右栏按起始宽度、边界和增长比例分配余量。 |
| `StackPanel` | `View.panel`、`View.labelIn`、`View.primary` | 按相同间距排列各个分区。 |
| `WrapPanel` | `View.panel`、`View.labelIn`、`View.primary` | 改变条目宽度后，可用空间不足时自动换行。 |
| `UniformGrid` | `View.panel`、`View.labelIn`、`View.primary` | 均匀分配每格尺寸，最后一列处理像素余量。 |
| `DockPanel` | `View.panel`、`View.status`、`View.primary` | 先停靠顶部栏和侧边栏，余下空间留给正文。 |
| `Canvas` | `View.plotGrid`、`View.rounded`、`View.primary` | 在画布上使用相对坐标绘制取货点。 |
| `ViewBox` | `View.rounded`、`View.plotGrid`、`View.toggleButton`、`View.panel` | 在外框内按 16 比 9 等比适配，或铺满可用空间。 |
| `GroupBox` | `View.panel`、`View.expander`、`View.status` | 展开地址栏时在同组中显示收件信息。 |
| `Expander` | `View.expander`、`View.panel`、`View.status` | 展开地址栏时在同组中显示收件信息。 |
| `Border` | `View.panel`、`View.icon`、`View.rounded`、`View.checkBox` | 面板用单独的描边与填充色，图标标识已完成的事项。 |

## 停靠与拆分

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `DockLayout`、`DockIndicatorVisual`、`DockItem` | `View.dockIndicator`、`View.dockStrip`、`View.grab`、`View.panel` | 把编辑和预览放在两块区域。拖动左侧手柄时高亮目标。 |
| `DockSplitPanel`、`GridSplitter`、`ResizeGrip`、`Split` | `View.splitter`、`View.panel`、`View.status`、`View.primary` | 用同一个分隔位置绘制文件树、手柄和正文。 |
| `DockTab`、`DockTabs` | `View.dockStrip`、`View.dockIndicator`、`View.grab`、`View.panel` | 把编辑和预览放在两块区域。拖动左侧手柄时高亮目标。 |

## 文本

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `TextBlock`、`Label`、`Glyphs` | `View.labelIn`、`View.textBox` | 编辑标题后使用当前文字样式重新绘制。 |
| `Mnemonic` | `View.mnemonic`、`View.primary` | 一个下划线标出助记字符，两个下划线显示为一个普通下划线。 |
| `Bold`、`Italic`、`Underline`、`Span`、`TextRun` | `View.span`、`View.textBox` | 编辑标题后使用当前文字样式重新绘制。 |
| `LineBreak`、`Paragraph`、`Section` | `View.document`、`View.pageButtonIn`、`View.toggleButton` | 根据当前字号和可用宽度按字素换行，使用可见行数分页。 |

## 文档

### 直接读写本地项目

编辑器可以通过 `Std.UI.LocalFiles` 在当前窗口内重复读写用户选中的项目。先检查 `LocalFiles.supported()`。窗口只保存宿主发回的 `scope` 和文件的 `version`，不需要绝对路径。关闭工作区时调用 `release(scope)`，或调用 `retain(scope)` 只保留指定工作区。`retain(0)` 释放全部。请勿把授权或版本号写入项目文件。

1. 在用户的键盘或菜单操作中调用 `pick(op,preferred,tag,suggestedName,budget)`。`op` 可为 `folder`、`file` 或 `saveAs`。`preferred` 是当前目录的授权，没有时用 0。`tag` 用于把结果关联到对应编辑器。`budget` 是读取单个文件时允许的最大字节数。只有另存为需要建议文件名。也可放置 `openButton` 或 `saveButton` 让用户直接点击。
2. 在 `Window.localResult` 中用 `r=LocalFiles.result(e)?` 获取操作、状态和标识。每帧只发一个请求。对于有载荷的成功结果，从 `expected=0` 开始调用 `receive(edit dst,r,expected)`，保存返回值作为下一次的 `expected`。标准库会请求后续分块。等返回值达到 `r.total` 再解析完整数据，UTF-8 字符可能跨块。
3. 读取文件夹时，`index(data)` 给出目录名长度、条目数、跳过数量和第一个条目的偏移。循环调用 `entry(data,at)`，以 `nextOffset` 前进。`parent` 是从 1 开始的父目录编号，0 表示根。`data[item.path..item.nextOffset]` 是相对路径，目录列表只包含元数据。用 `list(scope,tag)` 刷新。
4. 文件选择结果为 UTF-8 名称、零字节和正文。另存为选择结果只含名称和零字节。目录授权下使用相对路径，单独文件授权下传空路径。`requestReadWithin(scope,path,tag,budget)` 的结果只含正文。批量索引可用 `addRead`、`requestBatch` 和 `document` 检查每个文件的独立状态。要回收目录中不用的文件基线，向 `keepVersions` 传入仍需保留的版本号，按小端 `u32` 连续排列。
5. 保存时冻结一份文本及其编辑修订号，从 `offset=0` 发送 `requestWrite(scope,version,path,src,offset,tag)`。收到 `writing` 时核对标识、总长和偏移，用同一份正文和 `r.offset` 继续发送。只有最后收到 `ok` 才能记录新版本，且仅当编辑修订号没变时才清除未保存标记。Windows 宿主会复核文件身份及原始字节，在同目录写完临时文件后再替换。原文件的 UTF-8 BOM 会被保留。要让新建的另存为目标也沿用原 BOM，可调用 `pickFromVersion` 并在最后传入原版本号。
6. 用 `change` 执行 `createFile`、`createFolder`、`rename`、`copyFile` 或 `remove`。仅在成功后更新树。删除作用于单个文件或空目录，应用应先让用户确认。遇到 `cancelled`、`conflict`、`missing` 或权限错误时保留编辑内容，由用户选择重试、重载或另存。

### 分段读取和保存

Windows 原生窗口可选用 [Std.UI.LocalStreams](../stdlib/ui/LocalStreams.jal)。它为 [Std.IO.Stream](stdlib-streams.md) 提供基于已有文件授权的访问，不给场景开放任意路径。以下操作的 `scratch` 为至少 16 字节的可写临时切片，调用返回后即可复用。

1. 首次选择文件前调用 `LocalStreams.enable(2097152,edit scratch)?`。超过该字节数的单文件选择或读取只返回名称或空正文及版本，原有 `budget` 仍限制直接传输的内容。阈值为零时恢复原行为。批量读取按原协议工作。
2. 成功接收选择或读取结果后，用 `LocalStreams.paged(scope,version,edit scratch)?` 区分分段文件和空文件。分段文件可用 `s=LocalStreams.open(scope,version,edit scratch)?` 打开只读流。配对 `defer Stream.dispose(s)`，用 `Stream.info` 和 `Stream.seek64` 定位。UTF-8 BOM 不计入正文长度。宿主只探测文件头，调用者要在解码分块时处理跨界的 UTF-8 字符和换行。
3. 第一次编辑前调用 `LocalStreams.preserve(scope,version,edit scratch)?`。宿主复核文件后，用有界缓冲将原文保存到自动删除的独占临时文件。保留完整版本需相应磁盘空间，失败时应保留当前编辑状态。尚未保留的读取会检查原文件身份和时间信息，已保留的编辑可在源文件被替换或删除后继续读取。需要保护编辑的应用应在新版本的首次修改前再次保留。
4. 取得目标版本后调用 `out=LocalStreams.beginWrite(scope,version,edit scratch)?`，用 `Stream.writeAll(LocalStreams.target(out),chunk)?` 依次发送正文。宿主检查完整 UTF-8、按原始签名写 BOM，并在同目录创建临时文件。`nextVersion=LocalStreams.commit(out,edit scratch)?` 在核对原版本并替换文件后返回新版本。无论提交是否成功都要 `Stream.dispose(LocalStreams.target(out))`，未提交的输出会被丢弃。仅清除实际写出的修订号对应的未保存标记。

关闭工作区时先关闭所有流再释放授权。旧版宿主不支持流服务，更新库后需要重新生成 Windows 原生宿主并重新打包应用。

### 监听目录

Windows 原生窗口支持监听一个已授权的文件夹及其子目录。先检查 `LocalFiles.watchSupported()`。调用 `watch(scope,tag)?` 后，首个 `Window.localResult` 的操作为 `watchStart`，包含一次初始核对，防止遗漏选择目录到开始监听之间的变化。单文件授权不允许监听父目录。

- 收到 `Window.localChanged` 时只检查 `e.x` 是否等于当前目录的 scope，记下有更新。等当前文件传输结束后再调用一次 `changes(scope,tag)?`。通知会合并，读取结果的操作为 `watchChanges`。
- 用 `receive` 收齐载荷，再调用 `changeSet(data)?`。如果 `flags` 带 `structureChanged`，用 `list(scope,tag)` 取得最新树。标志 `rescan` 表示初次核对或通知队列溢出后已重查版本。`watchLost` 表示监听已中断，应保留编辑并提供重新监听入口。
- 从 `first` 开始调用 `fileChange(data,at)?`，按 `nextOffset` 前进，共 `count` 条。按 `version` 找到原编辑器。`data[item.path..item.nextOffset]` 只有在宿主验证同一文件的改名或跨子目录移动时才非空。相邻的删除和新增事件只作为线索，宿主仍会核对文件身份和授权路径。`ok` 表示与基线相同，`conflict`、`missing` 和 `denied` 分别表示变化、消失与暂不可读。通知本身不会提交新的保存基线。
- 仅自动重读没有用户修改的文件，分块接收完成时再次检查修订号。冲突时应保留内存内容，直到用户确认重载或另存。监听不能替代保存时的版本核对。
- `unwatch(scope,tag)?` 只停止监听。释放目录授权、改为监听另一目录或销毁窗口也会停止原监听。

Windows 原生回归见 `tests/ui-local-files-win32.py`。文件选择、传输、剪贴板和输入法共用窗口时的事件回归见 `tests/ui-transfers.mjs`。

### 文件与文件夹传输

使用 `Std.UI.Documents` 在当前帧放置选择按钮。应用接收所选文件的字节和相对名称。每次读写都需要用户选择，应用不会收到磁盘绝对路径或可长期使用的访问令牌。

| 操作 | 检查宿主能力 | 创建按钮 | `Std.UI.GridTransfer` 格式 |
| --- | --- | --- | --- |
| 打开或另存 UTF-8 文本 | `Documents.sourcesSupported(flags)` | `Documents.sourceButton` | `source` |
| 读取本地目录中的源文件 | `Documents.foldersSupported()` | `Documents.folderButton` | `folder`，仅读取 |
| 打开或导出 ZIP | `Documents.zipSupported()` | `Documents.zipButton` | `zip` |

在 `Window.opened` 事件中用 `GridTransfer.reading` 识别分块读取。按顺序调用 `GridTransfer.receive`，在 `GridTransfer.last` 成立后验证完整载荷。写入时检查 `Window.documentResult` 中的 `GridTransfer.writing` 请求，用 `GridTransfer.send` 发送同一份数据。无写入请求的结果事件提供操作的最终状态。取消和错误均应保留原编辑内容。传输上限为 16 MiB，应用可设置更小的缓冲区。

- 源文件的读取载荷依次为 UTF-8 文件名、零字节和正文。`Documents.sourceNameLength` 返回文件名字节数。另存时只发送正文。
- Windows 文件夹选择器返回 `JFD1` 数据。使用 `Documents.folderHeader(data)` 取得 `first`、`count`、`skipped` 和 `nameBytes`。根目录名称从第 16 字节开始。从 `first` 起调用 `Documents.folderEntry(data,offset)`，每次前进到 `nextOffset`，最后核对输入末尾。`data[item.path..item.body]` 为相对路径，`data[item.body..item.nextOffset]` 为正文。`item.directory` 区分空文件与目录。宿主最多返回 512 项，单个文件不超过 1 MiB。应用需另外检查目录层次、同名项目和自身容量。
- ZIP 选择器传递原始字节。可通过 `Std.UI.SheetZip.directory` 取得中央目录，从 `dir.offset` 起用 `member` 读取条目名称和属性，按 `member.after` 前进。用 `memberEntry` 检查本地头，再通过 `readInto` 解码并校验。对路径和条目数量设置应用级约束，验证通过后再更新工作区。宿主不解压文件。

### 键盘、指针与关闭

支持的 Windows 宿主会在 `Window.pointerDown` 事件中提供 `Window.pointerClicks(e)`。单击、双击、三击分别返回 1、2、3。其他事件返回 0。未报告连击的宿主按单击处理。`Window.pointerModifiers(e)` 独立返回修饰键。

需要应用快捷键时，在每个相关帧调用 `Window.forwardShortcuts()`。单行输入框可转发功能键与非编辑类 Ctrl 字母组合，拖动行可区分 Ctrl+Enter 与普通 Enter，并接收 Delete。输入法组合阶段、AltGr 及原生复制、粘贴、撤销等操作仍由输入控件处理。

先检查 `Window.closeGuardSupported()`。有未保存内容或正在导出时，每帧在 `Window.present` 前调用 `Window.guardClose()`。收到 `Window.closeRequested` 后可显示保存、放弃和取消按钮。用户明确放弃，或导出成功且修订版本仍一致时，调用 `Window.finishClose()`。取消和保存失败时保持保护。`Window.closing` 表示最终关闭，不能再弹出确认框。

### 文档视图

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `DocumentViewer`、`PageLayout`、`DocumentPage`、`DocumentLink`、`Article`、`PagedDocument`、`TextReader` | `View.document`、`View.pageButtonIn`、`View.toggleButton` | 根据当前字号和可用宽度按字素换行，使用可见行数分页。 |
| `Figure`、`FloatingFigure` | `View.toggleButton`、`View.labelIn`、`View.status`、`View.primary` | 在正文旁为控件预留位置，后续段落恢复整行宽度。 |
| `PrintDocument`、`PageSequence`、`PrintPage` | `View.rect`、`View.panel`、`View.labelIn`、`View.primary` | 每一页都使用 300 × 400 坐标系，页面适配和控件缩放分开计算。 |
| `ScrollDocument` | `View.scrollDocument`、`View.documentInput`、`View.toggleButton`、`View.button` | 只绘制可见行，记录首行的字节位置。改字号或宽度后从同一段继续阅读。 |

## 标记文本

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Markdown`、`MarkdownFootnote`、`MarkdownHeading`、`MarkdownListItem`、`MarkdownList`、`MarkdownParagraph`、`MarkdownQuote`、`MarkdownRule`、`MarkdownText` | `View.markdown`、`View.primary` | 先建立块索引，再使用页面大小排版。 |
| `MarkdownCode`、`MarkdownCodeText` | `View.codeBlock`、`View.toggleButton` | 将 JAL 源码交给代码块绘制，窄屏自动按显示宽度换行。 |
| `MarkdownDiagram` | `View.flowchart`、`View.primary` | 解析 Mermaid 源码并绘制连接。 |
| `MarkdownImage` | `View.markdownImage`、`View.primary` | 传入本地像素与图片的替代文本。 |
| `MarkdownTableCell`、`MarkdownTable` | `View.tableRow`、`View.toggleButton` | 按表头确定列数，转义的竖线按普通文字显示。 |

## 图形与图标

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `Ellipse` | `View.ellipse`、`View.primary` | 对齐绘图区域，使用当前主题的颜色。 |
| `Line` | `View.roundLine`、`View.primary` | 对齐绘图区域，使用当前主题的颜色。 |
| `Path` | `View.bezier`、`View.rounded`、`View.primary` | 沿二次贝塞尔曲线等距取参数，连接相邻的采样点。 |
| `Polygon` | `View.polygon`、`View.polyline`、`View.primary` | 按顺序写入六个顶点，坐标相对于绘图区域的左上角。 |
| `Polyline` | `View.polyline`、`View.primary` | 按顺序写入六个顶点，坐标相对于绘图区域的左上角。 |
| `Rectangle` | `View.rounded`、`View.primary` | 对齐绘图区域，使用当前主题的颜色。 |
| `BitmapIcon`、`Image`、`ImageIcon` | `View.scaledImage`、`View.primary` | 像素按行存放。图像保留原始宽高比，使用文字描述内容。 |
| `FontIcon` | `View.labelIn`、`View.toggleButton` | 通过宿主字体绘制星形符号，并居中对齐。 |
| `PathIcon`、`SymbolIcon` | `View.pathIcon`、`View.toggleButton` | 在 24 × 24 的坐标系中定义路径，等比缩放到图标区域。 |

## 文字动效

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `FadeInEffect`、`PulsingBlurTextEffect`、`RiseSettleEffect`、`AnimatedText`、`TypewriterEffect`、`WaveBounceEffect` | `View.animatedText`、`View.primary` | 按进度更新标题，结束后停止请求新帧。 |

## 编辑器

`Std.UI.Editors` 支持在调用方的 UTF-8 缓冲区中编辑长文档。先用 `beginBytes(edit journal,src)` 初始化历史，再把当前有效大小、选区锚点和光标的字节偏移组成 `Bytes(size,anchor,caret)`。`replaceBytes(edit journal,edit src,selection,insert)` 对齐字素边界，返回新的大小、选区和受影响字节区间。用 `canRestoreBytes` 查询可用操作，`restoreBytes(edit journal,edit src,back)` 在 `back` 为真时撤销，为假时重做。正文及历史缓冲区可以整体搬移。若直接重写正文，请重新初始化历史。

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `DiffViewer`、`DiffContentView` | `View.diffViewer`、`View.textBox` | 对齐原文与草稿中的行，绘制增删或替换。 |
| `HexEditor`、`HexEditorTextView` | `View.hexEditor`、`View.hexEditorRange`、`View.hexEditorInput` | 对照偏移量、十六进制字节与 ASCII 字符，滚动查看、选中范围并修改当前字节。 |
| `PropertyGrid`、`PropertyGridEditor`、`PropertyGridRow` | `View.propertyGrid`、`View.fieldError`、`View.labelIn` | 用数字、开关、枚举和十六进制颜色修改标题预览。 |

`View.hexEditor` 显示单字节光标，`View.hexEditorRange` 用光标与锚点表示选区，包含两端。两者均返回可见字节数。用 `HexEditor.columns(box)` 和 `HexEditor.visibleRows(box)` 计算每页容量，首字节偏移 `first` 应对齐行首。字节操作编号为 `base + 偏移量 - first`。两栏共用 `HexEditor.byteAt(box,count,x,y)` 命中测试，未命中时返回 `HexEditor.none`。

内容超过一屏时，右侧显示垂直滚动条。为每个编辑器保留一个初值为零的 `u32` 存放拖动状态，并留出 `HexEditor.scrollId(base)` 对应的控件编号。在 `View.begin` 之前将属于编辑区的事件传给 `View.hexEditorInput(edit grab,base,box,bytes.size,first,e,focused)`，用返回的字节偏移更新 `first`，保留原有光标和选区。滚动条获得焦点后支持方向键、Page Up、Page Down、Home 和 End。

建议提供 32 字节的临时缓冲区，以便显示不可打印字符的中点和辅助技术可读的偏移量。标记表可为空，也可和原数据等长，用 `HexEditor.amber`、`HexEditor.blue` 标注字节，其余填零。范围模式下将方向键和翻页键交给 `HexEditor.move`，用 Shift 保持锚点，移动后将 `focus` 设为真一帧。控件库示例只把输入的两位十六进制数写入光标所在字节。

点击左侧地址可以添加或移除书签。添加时，当前行记录光标所在字节，其他行记录行首。按 Ctrl+F2 可单独切换光标所在字节的书签。点击 Offset 或按 F2 跳到下一处，按住 Shift 反向跳转。到达末尾后循环查找。窗口变宽时同一行只显示一枚书签图标，仍可逐个跳转到该行的书签。控件库示例将书签保存在当前示例中，重置时恢复初始书签。

在 `View.begin` 之前调用 `HexEditor.bookmarkInput(edit marks,edit press,box,first,cursor.index,e,keyboard)`。传入与数据等长的标记表、独立的单元素 `u32` 缓冲区和是否处理快捷键的布尔值。返回值为跳转的绝对字节偏移，没有跳转时为 `HexEditor.none`。书签占用标记表的最高位，`HexEditor.toggleBookmark` 保留原有颜色和字节内容。`HexEditor.bookmarked`、`HexEditor.bookmarkCount` 和 `HexEditor.nextBookmark` 可用于显示当前状态、统计书签和查找跳转目标。

## 二维码

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `QRCode`、`QRCodeView` | `View.qrCode`、`View.textBox`、`View.status` | 把有效的短取件码编码到矩阵，再绘制二维码。 |

## 墨迹

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `InkCanvas` | `View.ink`、`View.rounded`、`View.primary`、`View.button` | 把已记录的签名笔画裁剪到签收区域。 |

## 平台接口

| 控件或部件 | Std.UI 接口 | 示例用法 |
| --- | --- | --- |
| `CameraView` | `View.cameraView`、`View.labelIn`、`View.button`、`View.primary` | 先读取系统能力位，当前宿主未提供服务时禁用对应按钮。 |
| `MapView`、`MapViewSurface` | `View.mapRoute`、`View.markers`、`View.mapInput`、`View.rect` | 绘制本地投影坐标，按视口边界裁剪路线。 |
| `MediaElement` | `View.mediaElement`、`View.labelIn`、`View.button`、`View.primary` | 先读取系统能力位，当前宿主未提供服务时禁用对应按钮。 |
| `MediaVideoSurface` | `View.videoSurface`、`View.status`、`View.primary`、`View.button` | 将 8 帧本地像素依次存入缓冲区。视频表面保持画幅比例，按索引选择其中一帧。 |
| `NotifyIcon` | `View.action`、`View.labelIn`、`View.button`、`View.primary` | 先读取系统能力位，当前宿主未提供服务时禁用对应按钮。 |
| `PasswordBox`、`PasswordBoxView` | `View.passwordBox`、`View.hint`、`View.nodeIn`、`View.primary` | 私有缓冲区保存口令，绘制只使用遮罩。 |
| `Terminal`、`TerminalView` | `View.terminal`、`View.primary` | 用环形缓冲区保留最近 16 行，按终端调色板显示文本。 |
| `WebBrowser`、`WebView` | `View.webView`、`View.webViewInput`、`View.webSurface`、`View.nodeIn` | 用本地标记排版，或在支持隔离文档的宿主中手动打开预览。 |

## 调试工具

Gallery 和独立控件目录在 Windows 与 Web 的 Debug 构建中启用窗口调试工具。按 F12 打开独立检查器。左栏显示可展开、可筛选的可视树，右栏显示所选元素的属性、四边盒模型和内容尺寸。按 Ctrl+Shift+C 可在当前应用中拾取元素。「事件」记录近期窗口事件。按 F3 可单独切换性能浮层。发布构建将这些按键留给应用和系统。

悬停可视树中的任意一行，原窗口会按实际布局标出外边距、边框、内边距和内容区。高亮沿用右栏盒模型的配色，受祖先可见区域和窗口边界裁剪。厚度为零的边不占空间。预览只追加绘制命令，保留原窗口的命中区域和检查器的当前选择。滚动或筛选时预览跟随指针下的行，移出后恢复选中提示。

### 记录盒模型

`Layout.Thickness(left,top,right,bottom)` 以 DIP 表示四边厚度，`Layout.uniform(8)` 将四边设为同一数值。用 `UI.arrangeBoxIn` 注册容器时，框架从分配的矩形中扣除 Margin 得到外框，再扣除 Border 和 Padding 得到返回的内容矩形。绘制边框时使用 `UI.bounds(id)`，内容矩形可直接用于排列子元素。

```jal
slot=L.Box(20,20,240,120);
inner=UI.arrangeBoxIn(42,1,A.group,0,slot,L.uniform(8),L.uniform(2),L.Thickness(12,8,12,8))?;
do UI.border(UI.bounds(42)?,2,8,s.border,s.control)?;
do UI.emit(42,14,s.text,"容器","")?;
do UI.labelIn(43,42,A.label,0,inner,14,s.text,"内容")?;
```

这里的 `UI`、`L`、`A` 分别是 `Std.UI.View`、`Std.UI.Layout`、`Std.UI.Accessibility`。示例在已开始的帧中使用样式 `s` 和父节点 1。外框为 224 × 104，内容区为 196 × 84。

已注册的控件可调用 `UI.setBoxModel(id,margin,border,padding)` 记录样式并取得内容矩形。这个调用保留已安排的外框和命中区域。用 `marginOf`、`borderOf`、`paddingOf` 和 `contentBox` 查询。未设置的边默认为零，绘制命令和相邻控件的距离不会自动写入这些属性。

`Std.UI.View` 自带布局存储。直接使用 `Std.UI.Controls` 时，用 12289 个 `u32`（`Controls.layoutWords`）保存 512 个控件及其四边数据。原有紧凑表的控件行和命中测试保持兼容，`arrangeBox` 仍返回内容矩形。在紧凑表上读取四边数据或调用 `setBoxModel` 会返回 `System.exhausted`。
