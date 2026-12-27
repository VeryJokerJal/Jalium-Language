# Std.UI 交互控件与动效

想直接操作控件，先打开[本周排期](../examples/ui/interactions/main.jal)。要给现有项目增加数字编辑或数据表格，可以从[采购试算](../examples/ui/quantities/main.jal)或[纸品工坊采购清单](../examples/ui/workbook/main.jal)开始。需要定位特定需求、源文件和回归用例时，使用[逐项验收表](ui-acceptance.md)。

## 运行示例

在项目根目录执行下面的命令。已有 `bin/jalc.wasm`、标准库与渲染资源时，Web 示例可以直接打包。Windows 示例额外使用 `bin/ui/windows-x64` 下的宿主和着色器。目标目录或文件应尚未创建。

```powershell
node tools/pack-ui.mjs --check
node tools/ui-package.mjs examples/ui/workbook --release --target wasm32 -o bin/WorkbookWeb
node tools/ui-package.mjs examples/ui/workbook --release --target windows-x64 -o bin/Workbook.exe
```

打开 `bin/WorkbookWeb/index.html` 或 `bin/Workbook.exe`。在离线开发包内也可以直接打开 `preview/workbook.html`。将命令中的 `workbook` 换成下表的目录名，就能构建其他示例。

| 示例 | 可复现操作 | 观察结果 |
| --- | --- | --- |
| [interactions · 本周排期](../examples/ui/interactions/main.jal) | 输入 `(１.５ + 2) * 3` 后回车，再输入 `1/0`，回车后按 Esc | 首次得到 10.50，除零显示错误，Esc 恢复已提交值。切换任务筛选时合计随之更新 |
| [intervals · 间歇计时](../examples/ui/intervals/main.jal) | 快速连续按下、移出、再移入。用 Tab 和方向键调整选项 | 波纹从按下位置展开，三态标记和单选组响应选择，禁用项不触发命令 |
| [ranges · 日光模拟器](../examples/ui/ranges/main.jal) | 拖动两个端点，相互推挤后反向拖动。拖动照度时按 Esc。滚动下方列表 | 两端受跨度约束，拖动预览可取消。滚动条在靠近时展开，长按端部会连续移动 |
| [series · 收支试算](../examples/ui/series/main.jal) | 选择数据点、改变数据顺序、切换系列和缩放视图 | 同一个数据键的标记从当前位置过渡。隐藏与显示不改变另一系列的值 |
| [inbox · 收件整理](../examples/ui/inbox/main.jal) | 短滑展开操作，换到另一行。再尝试整行滑动、取消确认与撤销 | 操作互斥，实际命令由当前行和动作标识决定。取消不会移除记录 |
| [quantities · 采购试算](../examples/ui/quantities/main.jal) | 在单价中输入表达式，切换步进按钮布局。分别试小步、翻页步长、只读和空值 | 区分草稿和已提交值，显示具体错误。只读时仍可选择文本，禁用后不可步进 |
| [workbook · 采购清单](../examples/ui/workbook/main.jal) | 按 F2 编辑、粘贴矩形区域、撤销、筛选、展开详情，将选中区域导出并重新导入 | 验证失败时保留草稿并标记位置。导入先预览，再选追加或替换。取消不会覆盖现有数据 |
| [text-box · 输入框模板](../examples/ui/text-box/main.jal) | 选中部分文字，切换模板、主题、只读状态与窗口大小 | 值、提示和选区独立。保留平台编辑器，可见范围外的点击不会落入被裁掉的输入区域 |

收件整理演示左右操作与多行会话。本周排期的“待办”还可试上下滑动与 RTL。需要查看单个小型示例时，使用[控件目录](../examples/ui/catalogue/src/main.jal)和 [Gallery](../gallery.jalproj)。目录的状态标记只描述当前预览暴露的交互。

## 接入现有窗口

1. 用 `use Std.UI.View as UI;` 导入窗口接口。`UI.receive()` 每次读取一件事件。关闭事件结束窗口循环。
2. 在 `UI.begin(e)` 前，让输入函数读取上一帧登记的控件树和当前事件。保存焦点 ID、捕获信息、已提交值和草稿。复用列表项时，将状态绑定到稳定的数据键。
3. 在 `UI.begin(e)` 后绘制本帧。`UI.*In` 可明确指定父节点和标志。命中区域使用布局坐标，显示变换只改变绘制结果。盖在其他控件上的弹层需要登记遮挡区。
4. 调用 `UI.present()` 提交。动效在需要后续帧时请求时钟。长按、惯性和异步任务需要按示例转发时钟事件，不能依赖鼠标持续移动。

[排期模型](../examples/ui/interactions/00-model.jal)把输入和状态更新从绘制中分离。绘制控件时，同一帧内不要复用 ID。动态行应使用稳定键。服务返回、验证完成和文件回执都要匹配正在等待的请求。

### 动效、主题和按钮

- [Motion](../stdlib/ui/Motion.jal) 的 `configure(enabled,speed,reach,offset,hideDelay)` 调整总开关、百分比速度、磁吸距离、最大偏移和轨道隐藏延迟。默认值是 100%、22 DIP、2 DIP、850 ms。按下和释放的默认时长分别为 72 和 210 ms。用 `timing` 调整阶段时长，用 `scales` 设置千分比倍率。
- `timeline` 控制图表时间线。`priorityTween` 处理同一通道的竞争，`bezierTween` 使用[三次贝塞尔缓动](../stdlib/ui/Animation.jal)。中途改变目标时从已显示的值继续。停用或销毁对象时可用 `stopTween`、`forget` 清理。减少动态效果时仍需完成提交和事件分发。
- [Theme](../stdlib/ui/Theme.jal) 的 `setAccents` 接受浅色和深色的不透明主题色，参数 0 恢复预设。`setMetrics` 统一按钮、图标和输入框的圆角、间距与字号。临时覆盖样式时保存 `UI.setStyle` 返回值，绘制完后恢复。高对比度模式使用独立调色板。
- [Widgets](../stdlib/ui/Widgets.jal) 的 `ButtonColors(normal,hover,pressed,highlight,checked,disabled)` 用于 `UI.colorButton`。未指定的反馈色由背景、前景与主题推导，显式指定的颜色优先。自动配色留有亮度近似误差余量。自定义透明面板和任意图片背景仍应检查合成后的对比度。
- 按下后，波前从点击位置展开，键盘触发时从中心展开。不透明按钮在波前之外保留底色的 44%，波前有短暂的白色亮峰，后方保持目标高亮色。默认扩散时长为 540 ms。短按松手后波前继续前进，按住满 380 ms 后松手则停在松手位置，亮度在 900 ms 内衰减。
- `highlight` 指定扩散后的颜色。省略时，优先取 `pressed`，否则取本次操作的目标底色，向白色混合 23%。切换按钮按下时预览下一状态，命令提交后使用实际选中状态。单独设置 `pressed` 时，未到达的区域仍使用原底色压暗。两种颜色同时设置时，`pressed` 控制压暗前的底色。透明表面和指定文字颜色的自绘按钮会按对比度调节自动高亮的不透明度。减少动态效果或高对比度模式沿用静态状态反馈。
- 自绘图标按钮先用 `UI.addIn` 或 `UI.arrangeBoxIn` 登记按钮，再调用 `face=UI.beginButtonFace(id,colors,corner,text,border)?`。仅在 `face.id!=0` 时用 `face.foreground` 和 `face.background` 绘制图标，最后调用 `UI.endButtonFace(face,size,title,description)`。背景、图标和文字共享悬停与按压动画，命中范围保持不变。文字色与边框色传 0 时由按钮自动选择。
- 默认标题和使用 `face.foreground` 绘制的实色图标共用按压落点。波前逐像素扫过字形或路径，按住后统一为目标前景色。渐变会按局部底色调整对比度。其他颜色的装饰保留原色。
- 单色 SVG 图标可以直接传入一段 `path` 的 `d` 数据。在按钮绘制期间调用 `UI.svgPath(edit points,box,24,24,"M2 3 L22 12 2 21 6 12 Z",face.foreground)?`。示例对应 `viewBox="0 0 24 24"`，`points` 是调用方提供的 `u32` 数组，256 个元素可容纳 128 个顶点。支持单个填充轮廓、相对和绝对的 M、L、H、V、Q、C、Z，以及三位小数。每段曲线展开为十条线段。数据和控制点须在视口内，画框宽高至少 4 DIP。此入口不解析完整 SVG 文件、外部资源或脚本。
- `UI.svgPath` 默认按 `xMidYMid meet` 等比缩放并居中，保留视口里的留白。将 24 × 24 视口放入 100 × 40 的按钮时，图形占用中间的 40 × 40 区域。需要分别拉伸两个方向时，可用 `UI.svgPathFit(edit points,box,24,24,data,ink,true)?`。
- 反复绘制同一图标时，使用 `Std.UI.Shapes` 的 `prepareSvg` 一次性解析路径并保留返回的坐标数量 `n`。每帧调用 `UI.drawSvg(points[0..n],box,24,24,ink,false)?`。准备和绘制时传入相同的视口宽高。路径或源视口改变后再解析。位置、目标尺寸、颜色和缩放变化可以直接复用坐标。每条要保留的路径各用一段独立存储。
- `UI.triCheckBox` 用 0、1、2 表示未选中、选中和混合，`Widgets.nextCheck` 负责循环。`UI.radioMove` 按 ID 数组的导航顺序跳过不可操作项。变更选择值时同步当前焦点和辅助功能状态。
- 复选框、单选按钮和开关只在指针进入可见标记时放大并跟随指针。磁吸和缩放共用标记静止时的中心，开关以整条轨道的中心为准。指针停在中心时只放大，向任一侧移动时标记同向偏移。点击文字或同一行的空白处仍可切换选择，按压和状态反馈显示在标记上。

[亚像素绘制](ui-render.md)保留变换后的几何、线条、波纹、字形原点和缩放比例。布局输入可继续使用整数 DIP。像素缓冲区大小、资源分配、脏区包围盒和原生窗口边界仍按平台要求取整。应用显式配置的刻度吸附只影响数值选择。

### 滚动和范围选择

- 横竖滚动条默认在鼠标进入可滚动内容区时淡入，移出时立即淡出，过渡默认持续 155 毫秒。内容与滚动条之间的间隙也算在范围内。中途移回时从当前透明度继续。键盘操作时保留滑块和焦点环，切回鼠标后按所在区域显示。
- 胶囊滑块平时宽 4 DIP，悬停时增至 7 DIP，按下时增至 10 DIP，窄栏以可用宽度为限。移出面板只改变绘制状态，拖动捕获持续到松开或取消。
- `UI.scrollTrackFor` 使用已绘制内容节点的可见范围。对于先画滚动条的虚拟列表，使用 `UI.scrollTrackArea` 或 `UI.scrollTrackAreaIn` 显式传入内容视口和关联节点。低层绘制可用 `Bars.scrollBarArea`。无所属内容的独立滚动条使用自身区域。显式设置的常显、隐藏与延迟自动隐藏模式继续生效。
- 按下滑块，居中的 2 DIP 轨道从滑块两端展开。靠近端点时，箭头先在轨道内侧由小变大，再朝所指方向飞出。默认动画为 240 毫秒，前 60 毫秒在起点放大，随后向端点移动 30 DIP。滑块离端点较近时自动缩短行程。轨道先给箭头让位，再跟随箭头伸长。离开后轨道延迟收回。
- 方向按钮的点击区域始终固定在端点。飞出途中按下时，箭头立即到位并从按下位置开始高亮，松开后不会跳回半途。动画不会改变拖动锚点。
- 靠近端点或悬停时只显示箭头。按住时圆框从直径 20 DIP 平滑放大到 24 DIP，默认耗时 240 毫秒。箭头笔画外缘与边框内缘始终至少相距 5 DIP。高亮从按下位置向外扩散，箭头与底色共用同一波前。松开、移出按钮或取消时立即隐藏圆面、边框和高亮。启用减少动态效果后直接切换状态，保留静态按压反馈与长按连滚。
- 内嵌滚动条需要在中心线两侧各留出至少 12 DIP 的绘制空间，或在相邻内容绘制完成后再绘制方向按钮。
- [Bars](../stdlib/ui/Bars.jal) 的 `trackInput` 和 `scrollTrack` 共用捕获字。可用 `scrollSteps` 设置单步、首个重复延迟和重复周期。拖动保持原抓取偏移，内容缩短后重新限制位置，越过边界时停止长按。父面板裁剪还应作用于显示和命中区域。
- [ScrollViewer](../stdlib/ui/ScrollViewer.jal) 的 `scrollGesture`、`wheel` 和 `scrollClock` 共用滚动状态。日光模拟器保留 12 个 u32。内层先消费可滚动的增量，再交给外层处理余量。文档视图可参考 [Reader](../stdlib/ui/Reader.jal) 的 `documentGesture`。
- [Sliders](../stdlib/ui/Sliders.jal) 用 18 个 i64 保存数值、预览、拖动锚点和活动手柄。`configure` 初始化单值，`configureRange` 额外接收两个端点、最小跨度和最大跨度。`Options.places` 表示十进制小数位数，例如 1250 在两位小数时显示为 12.50。
- `UI.sliderInput` 处理交互，`UI.valueSlider` 绘制并提供键盘和辅助功能节点。`defer` 可在释放时提交。键盘与滚轮按数值步长推进，像素距离只参与指针操作时的刻度吸附。`snap`、`discrete`、`push`、`swap`、`vertical` 和 `reverse` 分别控制刻度吸附、离散值、推动另一端、交换手柄、方向和反向。旧的 `scaleSlider` 与 `scaleInput` 继续可用。

### 图表

基础图表由 [Motion](../stdlib/ui/Motion.jal) 随窗口时钟推进。默认时长为 440 毫秒，使用三次缓出。需要改动时，在每帧绘图前调用 `Motion.timeline(时长,延迟,曲线)`。绘制顺序固定时，图表按类型和顺序区分。多个同类系列可能切换、增删或重排时，在每个绘图调用前使用 `Motion.chartKey(id)` 指定稳定编号。编号为 1 到 8191，只对下一次基础图表绘制生效，0 恢复自动编号。仪表盘 `UI.gauge` 已使用自身的控件编号。

```jal
use Std.UI.Motion as Motion;
use Std.UI.Animation as Anim;
// 位于 UI.begin 和 UI.present 之间。plan 按开始、结束的顺序存放每一行。
do Motion.timeline(440,0,Anim.outCubic)?;
do Motion.chartKey(21)?;
do UI.gantt(plot,plan,110,s.accent,s.secondary)?;
```

甘特图首次绘制时，每行从自己的开始位置展开。更改排期时，两端分别从当前显示位置过渡，零时长任务保留一个逻辑像素。重绘和指针事件不推进时钟。调用 `Motion.pause()` 可暂停动效，调用 `Motion.resume()` 后需重绘一次才能继续请求帧。启用减少动态效果或高对比度时直接提交目标状态。播放结束后无需手动补画末帧。

每个系列分配独立的 [ChartView](../stdlib/ui/ChartView.jal) 状态。用 `ChartView.words(n)` 计算 u32 数量，容量范围为 1 到 512。7 个数据点需要 228 个字，包含前后两代数据的过渡空间。

1. `reset` 初始化状态。`sync` 接收稳定键、i64 值、轴范围、可见性、时间参数和帧间隔。缺失值用 `missing()` 标记。重排时键和值一起移动。
2. 用 `chartInput`、`nearest` 和 `selectItem` 更新悬停与选择，用 `zoom`、`panView`、`resetView` 控制视图。`linkCamera` 将一个系列的视区同步到另一个系列。
3. 用 `chartAxes`、`chartCategories`、`chartSeries` 和 `chartTip` 输出本帧的轴、分类、图元和提示。带符号面积在穿越零线处按实际交点分割。基础绘图仍可直接使用 [Charts](../stdlib/ui/Charts.jal) 和 [Plots](../stdlib/ui/Plots.jal)。

### 滑动操作

[SwipeAction](../stdlib/ui/SwipeAction.jal) 提供四向手势、`reveal`、`execute`、`full` 三种模式，以及 `behind`、`drag`、`drawer`、`stretch`、`parallax` 五种显示方式。`Gesture` 的距离用 DIP，时长用毫秒。方向未确定前保留子控件和父级滚动响应的机会。

复杂列表可以按[收件整理](../examples/ui/inbox/main.jal)组织以下数据。

| 每行存储 | 初始化与生命周期 |
| --- | --- |
| 操作项，每项 10 个 u32 | [SwipeItems.put](../stdlib/ui/SwipeItems.jal) 写入动作 ID、方向、命令、参数、标志、结束策略和尺寸。绘制时传入 `Face`、文字与图标 |
| 四向配置，16 个 u32 | `SwipeItems.configure` 根据可见动作建立各方向通道。选择全滑命令时区分主动作、禁用及确认要求 |
| 会话，64 个 u32 | [SwipeSession.bind](../stdlib/ui/SwipeSession.jal) 绑定非零数据键。对象回收并换键时丢弃旧手势和待执行命令。`group` 协调多行互斥 |

`update` 自动接受正常转换。业务需要拦截时，先用 `preview` 检查事件位，再用 `decide` 同意或否决。进入确认状态后用 `answer` 回复。异步处理期间保存 `job` 返回的令牌，完成和取消分别调用 `finish`、`abort`。自定义结束策略使用 `resolve`。移除动画用 `rowHeight` 参与布局，撤销使用仍然匹配的行键。命令真正执行的工作由应用完成。

### 数字输入

[DecimalModel](../stdlib/ui/DecimalModel.jal) 将已提交值、草稿、待确认值和源版本分开保存。[DecimalMath](../stdlib/ui/DecimalMath.jal) 使用带符号 i128 系数，最多 34 位十进制有效数字。[DecimalText.Spec](../stdlib/ui/DecimalText.jal) 的 `precision` 为内部十进制小数位数，范围为 0 到 30。`places` 是显示位数，不能超过内部精度。例如 `precision=2` 时，系数 1234 表示 12.34。

- 每个实例保留 8 个 i128、36 个 u32 和独立草稿。采购试算为每个草稿分配 4096 字节，并在三个编辑器间顺序复用 128 个 i128 的求值栈和临时字节区。业务可按表达式长度限制容量。
- 用 `DecimalModel.init` 传入初值、上下界、小步、大步、细步和空值状态。`Options` 选择校验策略、提交时机、按钮排列、只读、禁用、允许为空、循环、步长对齐、首个重复延迟与周期。`bind` 接收外部版本。需要优先采用来源值时使用 `preferSource`。
- `UI.editNumber` 处理输入和通常的提交。需要在写入前检查业务约束时用 `UI.numberProposal` 和 `DecimalModel.approve`。读取 [NumberEditor.Result](../stdlib/ui/NumberEditor.jal) 的 `events`、`handled` 与 `remaining`，区分文字改变、值改变、校验失败与剩余滚轮输入。绘制入口为 `UI.numberEditor`。
- `preserve` 保留可修正草稿，`correct` 按配置修正，`reject` 拒绝无效变更。按 Enter 提交、Esc 撤销草稿。手动提交、边输入边更新和失去焦点提交可分别设置。`hidden`、`inline`、`compact`、`split`、`stack`、`standalone` 表示六种步进按钮布局。
- 格式支持固定小数、分组、货币、百分数、科学计数和自定义数字占位。百分数值 50 对应 50%。小数点、分组符、前缀、后缀和单位由调用方传入。启用表达式后可以输入括号与算术运算。中间值溢出、除零及不完整表达式有独立错误结果。简化场景仍可用 [NumberBox](../stdlib/ui/NumberBox.jal)。

### DataGrid

仅有少量固定列时可以继续用 [DataGrid](../stdlib/ui/DataGrid.jal) 和 `UI.dataGrid`。需要稳定键、历史、冻结、分组、筛选或导入导出时，参考[采购清单的初始化、事件分发和绘制](../examples/ui/workbook/main.jal)。以下模块都由现有窗口循环驱动。

#### 数据与容量

定义 `t = DataGrid.Table(capacity,columns,stride,page)`。容量不含表头，`page` 是每页行数。状态区用 [GridState.words(t)](../stdlib/ui/GridState.jal) 计算，当前为 `1024 + 32 × columns + capacity × (30 + columns)` 个 u32。用 `GridState.init(edit s,t,count)` 指定当前行数。模块上限是 100 万行、128 列、每页 510 行，实际可用容量还受应用内存、缓冲区和目标架构限制。

单元格区需要 `(capacity + 1) × columns × stride` 个字节，每格含一个长度字节和 UTF-8 正文，`stride` 范围为 2 到 256。首行保留表头。用 `GridState.at` 获取正文所在单元格的起始偏移，排序、过滤与行移动后不要把屏幕行号当成存储位置。采购清单的容量为 256 行、13 列、每格 64 字节，状态区为 12,544 个 u32，单元格区为 213,824 字节。示例初始数据可编辑，用户导入时可以替换或追加。

#### 更新顺序

1. [GridBinding](../stdlib/ui/GridBinding.jal) 配置属性路径、动态列、键值对和投影。外部数据变更后调用通知或补丁接口。用 [GridSource](../stdlib/ui/GridSource.jal) 插入、删除、移动或替换。直接修改缓冲区的调用方需要使相关缓存失效。
2. [GridColumns](../stdlib/ui/GridColumns.jal) 处理测量、列宽分配、可见性、重排及布局保存和恢复。[GridRows](../stdlib/ui/GridRows.jal) 维护行高与位置索引。[GridLayout](../stdlib/ui/GridLayout.jal) 负责冻结区、表头、单元格范围、命中与定位。[GridPan](../stdlib/ui/GridPan.jal) 把内容与横纵滚动条放到同一个视口。
3. 用 [GridView.input](../stdlib/ui/GridView.jal) 或 [GridInput.input](../stdlib/ui/GridInput.jal) 分派指针、滚轮、按键、上下文菜单和时钟。处理返回的命令。[GridSelection](../stdlib/ui/GridSelection.jal) 与 [GridNavigation](../stdlib/ui/GridNavigation.jal) 支持行、列、单元格及非连续选择。编辑器优先处理文字输入、选区、撤销和输入法组合。
4. [GridEditor](../stdlib/ui/GridEditor.jal) 将草稿与已提交数据分离。[GridRules](../stdlib/ui/GridRules.jal) 检查类型、范围与跨字段规则。批量写入按 [GridBatch](../stdlib/ui/GridBatch.jal) 的 `begin`、`add`、`check` 顺序构建暂存区，验证通过后用 [GridHistory.commit](../stdlib/ui/GridHistory.jal) 统一提交。撤销、重做的深度取决于历史缓冲区大小。
5. [GridReview](../stdlib/ui/GridReview.jal) 提供写入前可拒绝的请求。`current` 检查请求是否仍有效，`resolve` 记录处理决定。[GridEvents](../stdlib/ui/GridEvents.jal) 记录变更结果。用 `take` 取事件，队列容量为 64，消费者可用 `dropped` 检测未及时读取的事件。
6. 用 `UI.gridView` 或 `UI.gridViewWithTip` 绘制可见区域。[GridTemplates](../stdlib/ui/GridTemplates.jal) 给出自定义内容的位置和标识。[GridDetails](../stdlib/ui/GridDetails.jal) 管理详情高度和异步结果。[GridMenu](../stdlib/ui/GridMenu.jal) 与 [GridPanel](../stdlib/ui/GridPanel.jal) 处理菜单、筛选、查找和列选择。弹出层应限制底层控件响应。

#### 检索、分页和文件

- [GridSort](../stdlib/ui/GridSort.jal)、[GridFilter](../stdlib/ui/GridFilter.jal)、[GridGroups](../stdlib/ui/GridGroups.jal) 更新显示顺序与分组。统计时通过 [GridSummary](../stdlib/ui/GridSummary.jal) 指定全部、当前页、筛选结果、分组或选择范围。用 [GridFind](../stdlib/ui/GridFind.jal) 查找与暂存替换内容，用 [GridFill](../stdlib/ui/GridFill.jal) 预览和暂存填充内容。
- [GridPaging](../stdlib/ui/GridPaging.jal) 管理页码、增量加载、预取、取消和重试。应用从 `pending` 取得请求并调用自己的数据服务，返回时将同一令牌、行键和字节数据传给 `resolve`。可以用 `active` 过滤旧结果。服务端地址、权限和传输协议由应用管理。
- [GridClipboard](../stdlib/ui/GridClipboard.jal) 负责矩形及多选区域编码与粘贴。对来自外部的文本可启用 `safe` 处理可能被电子表格解释为公式的字段。剪切先生成待删除批次，系统确认写入后才提交。失败、取消和迟到的成功回执不得清空单元格。
- [GridFiles](../stdlib/ui/GridFiles.jal) 负责 CSV、TSV、JSON、字符编码、列映射、预览、分批导入与导出。[SheetReader](../stdlib/ui/SheetReader.jal) 和 [SheetWriter](../stdlib/ui/SheetWriter.jal) 负责 XLSX 工作表数据。按步执行时每次限制处理量并更新进度。数据交换范围不包括旧版二进制 XLS、宏执行、公式计算或保留原工作簿的全部版式。
- [GridTransfer](../stdlib/ui/GridTransfer.jal) 将系统文件和剪贴板操作限制在用户发起的请求内。先检查 `supported()`。每次传输最多 16 MiB，每个事件最多 4096 字节，UTF-8 字符可以跨块。按请求 ID、格式、偏移和末包标记校验。`receive`、`send` 成功后才前进。采购清单为文件分配 2 MiB，解码正文为 1 MiB。大数据算法测试使用单独容量，不能据此推断示例可接收同样大小的文件。
- 旧版 `UI.gridPane`、`UI.gridPaneInput`、`UI.gridColumns` 以及 `DataGrid.Table` 保持原有调用方式。表格展示与外部数据源之间的映射仍由应用定义。

## 复测

在已生成编译器和标准库的根目录运行。更改 `stdlib/ui` 或 `ui/scene` 后先执行 `node tools/pack-ui.mjs`，由模板生成 `View.jal` 和包索引。`--check` 只核对已有产物。

```powershell
node tools/pack-ui.mjs --check
node tests/ui-acceptance.mjs
node tests/ui-acceptance.mjs --quick
node tests/ui-library.mjs
node tests/ui.mjs
node tests/ui-workbook.mjs bin/WorkbookWeb/index.html bin/WorkbookShots
python tests/ui-workbook-win32.py bin/Workbook.exe
```

`ui-acceptance.mjs` 默认只检查条目、文件、符号与失败码引用。`--quick` 还运行独立算法、图形与原生测试。`--run` 额外启动全库测试。`ui-library.mjs` 使用种子编译器和自举编译器，检查调试及发布构建，在 Wasm 和六种指令集观察器上执行。单独重跑时传入文件名中间的部分，例如 `node tests/ui-library.mjs theme grid-input`。[文本历史测试](../tests/ui-editor-history.mjs)用 `Intl.Segmenter` 计算字素边界，逐步用完整文本快照核对 [Editors](../stdlib/ui/Editors.jal) 的 UTF-8 选区、替换、撤销、重做和历史容量。

全库测试默认串行执行，多核环境可用 `JALIUM_UI_JOBS` 指定 1 到 8 个工作线程。各线程使用同一份源码和编译器快照。指令集观察器不等同于对应平台的原生窗口。完整运行时，可将输出重定向到单独日志，再用 `node tests/ui-acceptance.mjs --library-log <日志文件>` 核对测试清单与输入摘要。

| 环境 | 测试入口与依赖 |
| --- | --- |
| 网页 | `tests/ui-<示例名>.mjs` 接收离线 HTML 和截图目录。使用 Playwright 与 Chromium，`JALIUM_PLAYWRIGHT` 可指定模块地址，`JALIUM_BROWSER` 可指定浏览器程序。工作簿设置 `JALIUM_NO_BROWSER=1` 时只测离线渲染与协议。帧时钟见 [ui-frame-clock](../tests/ui-frame-clock.mjs) |
| 跨浏览器 | 解压离线包，在包根目录运行 `node tests/ui-portable.mjs preview bin/shots chromium firefox webkit edge`。默认跑前三个引擎。指向特定版本时设置 `JALIUM_CHROMIUM`、`JALIUM_FIREFOX`、`JALIUM_WEBKIT` 以及 Edge 使用的 `JALIUM_BROWSER`。每个引擎分别验证九个示例的触摸、键盘或焦点行为，并按引擎和示例保存截图 |
| 原生与渲染 | [ui-render](../tests/ui-render.mjs) 在 Windows 需要 Zig，可用 `ZIG` 指向可执行文件。Linux 与 macOS 使用 C++17 编译器。XLSX 互操作测试需要 Python 和 openpyxl。[ui-materials](../tests/ui-materials.mjs) 比较软件与设备回放，GPU 测试需要相应平台的宿主和着色器 |
| Windows | [工作簿](../tests/ui-workbook-win32.py)、[编辑器](../tests/ui-editors-win32.py)、[辅助功能](../tests/ui-accessibility-win32.py)和[高刷新率](../tests/ui-clock-win32.py)使用各自构建的程序。窗口自动化会操作测试窗口的焦点、鼠标和剪贴板。[指针切换](../tests/ui-cursor-win32.py)用单独的非活动桌面启动打包后的 `tests/ui-cursor.jal`，只读取该测试窗口的输入队列。[本地文件](../tests/ui-local-files-win32.py)在隔离桌面上打开系统选择器，验证取消、恢复编辑焦点、跨块读取、版本冲突和目录批量读取。运行 `python -B tests/ui-local-files-win32.py` 时只读写本次生成的临时样本 |
| Linux | [ui-gtk](../tests/ui-gtk.py) 在独立的 X11 显示会话中运行，需要 GTK 4、Vulkan、D-Bus、AT-SPI 和脚本所用的 Python 绑定。按示例名称选择场景 |
| Android | [ui-android](../tests/ui-android.py) 通过 adb 操作已安装的测试包与系统选择器。使用专用设备或独立模拟器。剪贴板和文档用例会改变测试环境中的数据 |
| Apple | [Metal 构建](../ui/native/build-metal) 需要 macOS 和 Xcode。[移动打包](../ui/mobile/package.py) 需要目标 SDK。必须在目标系统另行核对输入法、触摸、文件选择、VoiceOver 和 Metal 呈现 |

[逐项验收表](ui-acceptance.md)提供复测入口。实际设备、窗口尺寸、主题、输入方式和渲染后端决定某次测试的适用范围。测试时应区分语法检查、无窗口计算、浏览器或原生窗口、实体设备和辅助技术用户体验。
