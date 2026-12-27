# Std.UI 逐项验收表

这份表把《全局控件功能完善、交互优化与动画规范》中的 1,026 项要求关联到源码和可执行测试。按小节给列表项与表格数据行连续编号，跳过表头。第十章保留九项综合要求。操作步骤、数据模型和宿主差异见[交互控件与动效](ui-interactions.md)。

| 章节 | 项数 | 章节 | 项数 |
| --- | ---: | --- | ---: |
| [按钮](#1-所有-button按钮) | 38 | [滑块](#6-所有-slider滑动选择器) | 35 |
| [勾选和单选](#2-所有-checkbox-和-radiobutton复选框与单选框) | 28 | [数字输入](#7-完整实现-numberbox数字输入框) | 185 |
| [滚动条](#3-所有-scrollbar滚动条) | 39 | [表格](#8-完整实现所有-datagrid数据表格) | 490 |
| [图表](#4-所有-chart图表) | 25 | [全局规则](#9-全局动画与交互统一规范) | 50 |
| [滑动操作](#5-所有-swipeaction滑动操作) | 127 | [综合要求](#10-最终实现与验收要求) | 9 |

## 如何使用

- 实现位置链接到定义所在模块。以 `_` 开头的是内部实现，应用优先使用公开入口。
- 测试名后面的 # 给出 JAL 测试返回的失败码。比如 `motion-state` #4-7 对应 [ui-motion-state.jal](../tests/ui-motion-state.jal) 的四个分支，成功返回 0。可用 `node tests/ui-library.mjs motion-state` 单独重跑。脚本链接指向集成、渲染、性能或平台测试。
- 同一条要求可以有多种证据。算法测试检查值和状态，帧测试检查命令和绘制，窗口脚本检查用户操作。结果只覆盖实际执行的环境和用例。1,026 是文档条目数，多条要求可以共用一个测试场景。
- `node tests/ui-acceptance.mjs` 校验编号、源码、文件与断言引用。`--quick` 额外执行可独立运行的脚本，`--run` 再执行双编译器回归。`--library-log <文件>` 核对一次完整运行的测试记录和输入摘要。测试源码、标准库、离线 Gallery 或编译器变更后需重新运行全库。实际窗口与截图另按[运行说明](ui-interactions.md)复测。
- 位置、曲线、字形、动画不做整像素吸附。尺寸、裁剪区、纹理和资源分配保留平台要求的整数边界。对应[亚像素回归](../tests/ui-subpixel.mjs)、[渲染器回归](../tests/ui-render.mjs)与[按压效果](../tests/ui-bloom.mjs)。

## 1 所有 Button（按钮）

### 1.1 磁吸效果

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 1.1-01 | 当鼠标逐渐靠近按钮时，按钮产生轻微的磁吸效果，向鼠标所在方向产生自然的视觉偏移 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #4-7<br>感应范围外静止，靠近边缘时位移递增 |
| 1.1-02 | 磁吸强度根据鼠标与按钮之间的距离动态变化，距离越近，磁吸效果越明显 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #4-7<br>感应范围外静止，靠近边缘时位移递增 |
| 1.1-03 | 磁吸过程采用非线性插值，避免机械式跟随 | [`Motion._progress`][s-Motion] | [`motion-state`][t-motion-state] #4-7 |
| 1.1-04 | 限制最大偏移距离，防止按钮产生过度位移 | [`Motion._spring`][s-Motion] | [`motion-state`][t-motion-state] #5-6 |
| 1.1-05 | 鼠标离开磁吸范围后，按钮通过带有轻微弹性的动画恢复原位 | [`Motion._spring`][s-Motion] | [`motion-state`][t-motion-state] #9-10,17-18 |
| 1.1-06 | 相邻按钮之间的磁吸效果应相互协调，避免多个按钮同时产生明显位移 | [`Motion._sample`][s-Motion] | [`choice-motion`][t-choice-motion] #20-21<br>相邻目标交替进入时抑制跟随 |
| 1.1-07 | 磁吸效果仅影响视觉渲染，不改变实际布局及点击区域 | [`Motion.project`][s-Motion] [`controls.mjs`][s-controls] | [`button-motion`][t-button-motion] #4-6 · [`studio.mjs`][t-studio.mjs]<br>比较实际变换与命中边界 |

### 1.2 悬停效果

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 1.2-01 | 鼠标悬停时，按钮整体轻微放大 | [`Motion.project`][s-Motion] [`controls.mjs`][s-controls] | [`button-motion`][t-button-motion] #3-6 · [`interactions.mjs`][t-interactions.mjs] · [`studio.mjs`][t-studio.mjs] |
| 1.2-02 | 放大动画应具有自然的加速、减速过程 | [`Motion._progress`][s-Motion] | [`motion-state`][t-motion-state] #7-10 |
| 1.2-03 | 鼠标在按钮内部移动时，可根据位置产生细微的动态反馈 | [`Motion._magnet`][s-Motion] | [`motion-state`][t-motion-state] #5-7 · [`choice-motion`][t-choice-motion] #20-21<br>两侧位移方向相反 |
| 1.2-04 | 鼠标移出时，平滑恢复至初始尺寸及位置 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #7-10,18 |
| 1.2-05 | 快速移入、移出时，应从当前动画进度自然过渡，避免动画重复播放或出现跳变 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #7-10,18 |

### 1.3 按下与释放动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 1.3-01 | 鼠标按下时，从实际点击位置触发动画 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #11-15 · [`button-motion`][t-button-motion] #7 · [`materials.mjs`][t-materials.mjs] |
| 1.3-02 | 动画应根据按钮尺寸、形状及点击位置动态计算 | [`Motion.bloom`][s-Motion] [`Controls._bloomInk`][s-Controls] [`Shapes.svgPath`][s-Shapes] | [`bloom.mjs`][t-bloom.mjs] · [`contours.mjs`][t-contours.mjs] · [`materials.mjs`][t-materials.mjs] · [`button-motion`][t-button-motion] #38-46 · [`interactions.mjs`][t-interactions.mjs]<br>对照 BloomTaper.c 的 60、280、420、700 ms 背景采样。另测中文、SVG 和矢量前景共用落点、嵌套裁剪、双侧明暗过渡和释放复原。 |
| 1.3-03 | 按住期间保持对应的按压状态 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #12,16 · [`button-motion`][t-button-motion] #10 |
| 1.3-04 | 鼠标松开时，执行自然的释放、衰减及恢复动画 | [`Motion.bloom`][s-Motion] | [`motion-state`][t-motion-state] #17-18 · [`button-motion`][t-button-motion] #11 |
| 1.3-05 | 支持快速点击、连续点击及长按 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #12,16,19-22 · [`button-motion`][t-button-motion] #25-33 · [`intervals.mjs`][t-intervals.mjs]<br>选中动画中反向按下，核对新落点、目标高亮和释放后状态 |
| 1.3-06 | 支持按下后移出、重新移入及在控件外释放等操作 | [`Motion._sample`][s-Motion] | [`button-motion`][t-button-motion] #9-11 |
| 1.3-07 | 动画应正确适配圆角、圆形、胶囊形及自定义形状 | [`Widgets.pathButton`][s-Widgets] [`Drawing.clipPolygon`][s-Drawing] | [`button-motion`][t-button-motion] #7-8,20 · [`bloom.mjs`][t-bloom.mjs] · [`contours.mjs`][t-contours.mjs] · [`intervals.mjs`][t-intervals.mjs]<br>检查轮廓内外像素和多边形裁剪 |
| 1.3-08 | 所有内部动画均应正确裁剪，避免超出按钮边界 | [`Widgets.pathButton`][s-Widgets] [`Drawing.clipPolygon`][s-Drawing] | [`button-motion`][t-button-motion] #7-8,20 · [`bloom.mjs`][t-bloom.mjs] · [`contours.mjs`][t-contours.mjs] · [`intervals.mjs`][t-intervals.mjs] · [`materials.mjs`][t-materials.mjs] · [`presenters.mjs`][t-presenters.mjs]<br>检查轮廓内外像素和多边形裁剪 |
| 1.3-09 | 键盘触发按钮时，以按钮中心作为动画起点 | [`Motion._sample`][s-Motion] | [`button-motion`][t-button-motion] #13 · [`motion-state`][t-motion-state] #19 · [`intervals-win32.py`][t-intervals-win32.py] |

### 1.4 自适应颜色

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 1.4-01 | 支持独立配置正常、悬停、按下、高亮、选中及禁用状态的颜色 | [`Widgets.colorButton`][s-Widgets] [`Widgets._buttonLight`][s-Widgets] [`Theme._highlight`][s-Theme] | [`button-motion`][t-button-motion] #2-3,7-12,15,25-37 · [`bloom.mjs`][t-bloom.mjs] |
| 1.4-02 | 若未明确指定悬停、按下或高亮颜色，则根据按钮原始颜色自动推导 | [`Widgets._face`][s-Widgets] [`Theme._feedback`][s-Theme] | [`button-motion`][t-button-motion] #17-18 · [`motion-state`][t-motion-state] #31-32 · [`intervals.mjs`][t-intervals.mjs] · [`theme`][t-theme] #19-22 · [`theme-reference.mjs`][t-theme-reference.mjs] |
| 1.4-03 | 根据背景亮度、饱和度及透明度动态调整反馈颜色 | [`Widgets._face`][s-Widgets] [`Theme._feedback`][s-Theme] | [`button-motion`][t-button-motion] #17-18 · [`motion-state`][t-motion-state] #31-32 · [`intervals.mjs`][t-intervals.mjs] · [`theme`][t-theme] #19-22 · [`theme-reference.mjs`][t-theme-reference.mjs] |
| 1.4-04 | 浅色按钮与深色按钮应具备合适的视觉反馈强度 | [`Widgets._face`][s-Widgets] [`Theme._feedback`][s-Theme] | [`button-motion`][t-button-motion] #17-18 · [`motion-state`][t-motion-state] #31-32 · [`intervals.mjs`][t-intervals.mjs] · [`theme`][t-theme] #19-22 · [`theme-reference.mjs`][t-theme-reference.mjs] |
| 1.4-05 | 透明按钮应正确结合前景色、背景色及主题色生成交互颜色 | [`Widgets._face`][s-Widgets] [`Theme._feedback`][s-Theme] | [`button-motion`][t-button-motion] #17-18 · [`motion-state`][t-motion-state] #31-32 · [`intervals.mjs`][t-intervals.mjs] · [`theme`][t-theme] #19-22 · [`theme-reference.mjs`][t-theme-reference.mjs] |
| 1.4-06 | 避免高亮后文字、图标与背景之间的对比度不足 | [`Widgets.buttonInk`][s-Widgets] [`Theme._feedback`][s-Theme] | [`motion-state`][t-motion-state] #31-32 · [`intervals.mjs`][t-intervals.mjs] · [`theme`][t-theme] #19-23 · [`theme-reference.mjs`][t-theme-reference.mjs] · [`gallery-contrast.mjs`][t-gallery-contrast.mjs]<br>逐个灰阶及彩色样本对照浮点 sRGB 公式。Gallery 另外检查悬停、按下和释放后的实际底色。显式指定的高光保留原值 |
| 1.4-07 | 自定义颜色优先于自动生成的颜色 | [`Widgets.colorButton`][s-Widgets] | [`button-motion`][t-button-motion] #2-3,8-12,15 |
| 1.4-08 | 主题切换后自动重新计算相关状态颜色 | [`Widgets._face`][s-Widgets] | [`button-motion`][t-button-motion] #17-18 · [`intervals.mjs`][t-intervals.mjs] · [`gallery-contrast.mjs`][t-gallery-contrast.mjs]<br>运行时切换主题 |

### 1.5 完整状态支持

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 1.5-01 | Normal：正常状态 | [`Widgets._face`][s-Widgets] | [`button-motion`][t-button-motion] #2 |
| 1.5-02 | Near：鼠标靠近状态 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #4-6 |
| 1.5-03 | PointerOver：鼠标悬停状态 | [`Motion._sample`][s-Motion] | [`button-motion`][t-button-motion] #3-5 |
| 1.5-04 | Pressed：按下状态 | [`Motion._sample`][s-Motion] | [`button-motion`][t-button-motion] #7-8 |
| 1.5-05 | Released：释放过渡状态 | [`Motion.bloom`][s-Motion] | [`button-motion`][t-button-motion] #11 · [`motion-state`][t-motion-state] #17-18 |
| 1.5-06 | Focused：焦点状态 | [`Widgets.colorButton`][s-Widgets] | [`button-motion`][t-button-motion] #4 · [`intervals.mjs`][t-intervals.mjs] |
| 1.5-07 | Checked：选中状态 | [`Widgets.toggleButton`][s-Widgets] | [`button-motion`][t-button-motion] #12 · [`intervals.mjs`][t-intervals.mjs] |
| 1.5-08 | Disabled：禁用状态 | [`Widgets._face`][s-Widgets] | [`button-motion`][t-button-motion] #15-16 · [`motion-state`][t-motion-state] #21 |
| 1.5-09 | Loading：加载状态，适用于支持异步操作的按钮 | [`Widgets.colorButton`][s-Widgets] | [`button-motion`][t-button-motion] #19 · [`intervals.mjs`][t-intervals.mjs] · [`intervals-win32.py`][t-intervals-win32.py] |

## 2 所有 CheckBox 和 RadioButton（复选框与单选框）

### 2.1 视觉表现

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 2.1-01 | 移除控件外围额外添加的高亮背景层 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #1-6,41-42<br>检查选择标记以外没有高亮层 |
| 2.1-02 | 不再使用覆盖整个控件或文本区域的矩形、圆形高亮背景 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #1-6,41-42<br>检查选择标记以外没有高亮层 |
| 2.1-03 | 所有磁吸、悬停、缩放、按压及状态切换动画仅作用于选择框本身 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #1-6,41-42<br>检查选择标记以外没有高亮层 |
| 2.1-04 | 旁边的文本保持原有位置、尺寸及排版 | [`Widgets._mark`][s-Widgets] | [`choice-motion`][t-choice-motion] #1,14,42 · [`interactions.mjs`][t-interactions.mjs] |
| 2.1-05 | 保留文本区域原有的点击能力，点击文本仍可切换选择状态 | [`Widgets._mark`][s-Widgets] | [`choice-motion`][t-choice-motion] #2-5 · [`intervals.mjs`][t-intervals.mjs] · [`intervals-win32.py`][t-intervals-win32.py] |
| 2.1-06 | 文本区域触发操作时，动画应在选择框本身播放 | [`Widgets._mark`][s-Widgets] | [`choice-motion`][t-choice-motion] #2-5 · [`intervals.mjs`][t-intervals.mjs] · [`intervals-win32.py`][t-intervals-win32.py] |

### 2.2 通用交互动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 2.2-01 | 只有指针进入可见的选择标记时才触发跟随。磁吸与缩放以静止标记的中心为锚点，经过文字、空白或被裁剪的部分时标记保持静止 | [`Motion.sampleIndicator`][s-Motion] [`Motion._projectIndicator`][s-Motion] | [`choice-motion`][t-choice-motion] #3-4,22-39 · [`grid-motion`][t-grid-motion] #24-27<br>核对绘制后的中心和各方向的偏移，包括奇数尺寸的开关轨道 |
| 2.2-02 | 鼠标悬停时，选择框轻微放大 | [`Motion.checkScale`][s-Motion] | [`choice-motion`][t-choice-motion] #4-7 · [`intervals.mjs`][t-intervals.mjs] |
| 2.2-03 | 鼠标按下时产生适当的按压反馈 | [`Motion.checkScale`][s-Motion] | [`choice-motion`][t-choice-motion] #4-7 · [`intervals.mjs`][t-intervals.mjs] |
| 2.2-04 | 鼠标释放时自然回弹 | [`Motion.checkScale`][s-Motion] | [`choice-motion`][t-choice-motion] #4-7 · [`intervals.mjs`][t-intervals.mjs] |
| 2.2-05 | 选中状态变化时，背景、边框及内部图形同步过渡 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #6-13 |
| 2.2-06 | 快速连续切换时，动画应支持中断及反向播放 | [`Motion._sample`][s-Motion] | [`choice-motion`][t-choice-motion] #7-8,17-18 |

### 2.3 CheckBox 专属动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 2.3-01 | Unchecked：未选中 | [`Widgets.triCheckBox`][s-Widgets] | [`choice-motion`][t-choice-motion] #1-2,13 |
| 2.3-02 | Checked：已选中 | [`Widgets.triCheckBox`][s-Widgets] | [`choice-motion`][t-choice-motion] #9 |
| 2.3-03 | Indeterminate：不确定状态 | [`Widgets.triCheckBox`][s-Widgets] | [`choice-motion`][t-choice-motion] #10-11 · [`portable.mjs`][t-portable.mjs] |
| 2.3-04 | 未选中到选中时，边框及填充颜色平滑变化 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #6-9<br>核对笔画数量和底色 |
| 2.3-05 | 勾选图标采用路径绘制动画，呈现自然的勾选过程 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #6-9<br>核对笔画数量和底色 |
| 2.3-06 | 取消选中时，勾选图标自然收回或渐隐 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #8,12-13 |
| 2.3-07 | 切换至不确定状态时，内部横线平滑展开 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #10-13 |
| 2.3-08 | 勾选图标与横线之间支持自然的形态过渡 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #10-13 |
| 2.3-09 | 状态切换时加入轻微的弹性缩放反馈 | [`Motion.checkScale`][s-Motion] | [`choice-motion`][t-choice-motion] #5-9 · [`intervals.mjs`][t-intervals.mjs] |
| 2.3-10 | 支持双态、三态模式及对应的状态循环逻辑 | [`Widgets.nextCheck`][s-Widgets] | [`track-input`][t-track-input] #18 · [`intervals.mjs`][t-intervals.mjs] · [`portable.mjs`][t-portable.mjs] |

### 2.4 RadioButton 专属动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 2.4-01 | 选中时，内部圆点从中心自然放大 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #16-19 · [`intervals.mjs`][t-intervals.mjs]<br>逐帧比较同组两个标记的进度 |
| 2.4-02 | 取消选中时，内部圆点向中心收缩消失 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #16-19 · [`intervals.mjs`][t-intervals.mjs]<br>逐帧比较同组两个标记的进度 |
| 2.4-03 | 外圈边框颜色、粗细及内部填充同步过渡 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #16-19 · [`intervals.mjs`][t-intervals.mjs]<br>逐帧比较同组两个标记的进度 |
| 2.4-04 | 同一分组内切换选项时，旧选项退出动画与新选项进入动画协调播放 | [`Widgets._markGlyph`][s-Widgets] | [`choice-motion`][t-choice-motion] #16-19 · [`intervals.mjs`][t-intervals.mjs]<br>逐帧比较同组两个标记的进度 |
| 2.4-05 | 正确处理互斥选择、默认选中、分组管理及禁用状态 | [`Widgets.radioGroup`][s-Widgets] | [`track-input`][t-track-input] #17,22-25 · [`intervals.mjs`][t-intervals.mjs] · [`intervals-win32.py`][t-intervals-win32.py] |
| 2.4-06 | 支持方向键在同组可用选项之间切换 | [`Widgets.radioGroup`][s-Widgets] | [`track-input`][t-track-input] #17,22-25 · [`intervals.mjs`][t-intervals.mjs] · [`intervals-win32.py`][t-intervals-win32.py] · [`portable.mjs`][t-portable.mjs] |

## 3 所有 ScrollBar（滚动条）

### 3.1 默认显示方式

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 3.1-01 | 默认隐藏，进入所属内容区时滑块淡入，移出淡出，快速移回时平滑反向 | [`Bars._thumbView`][s-Bars] [`ScrollViewer.scrollTrackArea`][s-ScrollViewer] | [`bar-motion`][t-bar-motion] #1,52,56-66 · [`track-input`][t-track-input] #1-2 |
| 3.1-02 | 默认滑块保持较细、简洁的视觉表现 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #1 · [`track-input`][t-track-input] #1-2<br>默认仅绘制 4 DIP 的滑块 |
| 3.1-03 | 默认不显示两端滚动按钮 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #1 · [`track-input`][t-track-input] #1-2<br>默认仅绘制 4 DIP 的滑块 |
| 3.1-04 | 键盘操作时显示焦点滑块，切回鼠标后只显示所在面板的滑块 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #35-36,67-69 |
| 3.1-05 | 支持自动隐藏、始终显示及按需显示等模式 | [`Bars.appearance`][s-Bars] | [`scroll-motion`][t-scroll-motion] #26-30 · [`scroll-document`][t-scroll-document] #11-12 |

### 3.2 滑块交互

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 3.2-01 | 鼠标靠近滑块时产生轻微的磁吸反馈 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #2 |
| 3.2-02 | 滑块悬停时平滑增厚，全程保持胶囊形。键盘焦点环随滑块移动 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #3-4,27-28,35-36 · [`ranges.mjs`][t-ranges.mjs] |
| 3.2-03 | 按下时胶囊滑块进一步增大，并显示 2 DIP 细轨道 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #5-6,29-30 · [`motion-state`][t-motion-state] #25-26 |
| 3.2-04 | 拖动期间保持放大状态及轨道可见状态 | [`Bars._thumbView`][s-Bars] [`Window._captureBlur`][s-Window] [`Bars.railStep`][s-Bars] | [`bar-motion`][t-bar-motion] #5-6 · [`motion-state`][t-motion-state] #25-26 · [`scroll-document`][t-scroll-document] #28-30 · [`samples.mjs`][t-samples.mjs] |
| 3.2-05 | 拖动结束后，根据鼠标位置恢复至悬停或默认状态 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #7-8 · [`motion-state`][t-motion-state] #27-30 |
| 3.2-06 | 放大过程中保持滑块与鼠标抓取位置的对应关系，避免拖动跳变 | [`Bars.railStep`][s-Bars] [`Window._captureBlur`][s-Window] | [`bar-motion`][t-bar-motion] #9,17-18 · [`scroll-document`][t-scroll-document] #28-30 · [`samples.mjs`][t-samples.mjs]<br>任意抓取点按下、原地移动、释放不改变偏移 |
| 3.2-07 | 支持快速拖动、反向拖动及拖出控件边界后继续拖动 | [`Bars.railStep`][s-Bars] [`Window._captureBlur`][s-Window] | [`track-input`][t-track-input] #6-9 · [`ranges.mjs`][t-ranges.mjs] · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`scroll-document`][t-scroll-document] #24-27 · [`scroll-document`][t-scroll-document] #28-30 · [`samples.mjs`][t-samples.mjs] |

### 3.3 轨道显示机制

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 3.3-01 | 默认隐藏轨道 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #1-4 · [`motion-state`][t-motion-state] #24 |
| 3.3-02 | 单纯悬停或滚动时，无须强制显示轨道 | [`Bars._thumbView`][s-Bars] | [`bar-motion`][t-bar-motion] #1-4 · [`motion-state`][t-motion-state] #24 |
| 3.3-03 | 按下滑块时，轨道从滑块两端展开，方向按钮出现和按下时对应端动态缩短 | [`Motion._sample`][s-Motion] [`Bars._track`][s-Bars] | [`bar-motion`][t-bar-motion] #5,29,47-50 · [`motion-state`][t-motion-state] #25 |
| 3.3-04 | 滑块释放后，轨道保留一小段时间 | [`Motion._sample`][s-Motion] | [`bar-motion`][t-bar-motion] #7-8 · [`motion-state`][t-motion-state] #27-28 |
| 3.3-05 | 若鼠标仍位于滚动条或其附近区域，则持续保持轨道可见 | [`Motion._sample`][s-Motion] | [`bar-motion`][t-bar-motion] #7-8 · [`motion-state`][t-motion-state] #27-28 |
| 3.3-06 | 鼠标离开检测范围后，轨道延迟向滑块收回并隐藏 | [`Motion._sample`][s-Motion] [`Bars._track`][s-Bars] | [`bar-motion`][t-bar-motion] #7-8,51 · [`motion-state`][t-motion-state] #27-28 |
| 3.3-07 | 鼠标在隐藏动画期间重新进入时，立即取消隐藏并自然恢复 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #28-30 |
| 3.3-08 | 拖动期间禁止自动隐藏轨道 | [`Motion._sample`][s-Motion] | [`bar-motion`][t-bar-motion] #6 · [`motion-state`][t-motion-state] #26 · [`ranges.mjs`][t-ranges.mjs] |

### 3.4 两端滚动按钮

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 3.4-01 | 鼠标靠近垂直滚动条顶部或底部时，动态弹出对应方向的滚动按钮 | [`Bars._ends`][s-Bars] | [`bar-motion`][t-bar-motion] #10-12 · [`ranges.mjs`][t-ranges.mjs]<br>水平和垂直起止端，核对图标方向 |
| 3.4-02 | 水平滚动条采用相同逻辑，分别显示向左及向右按钮 | [`Bars._ends`][s-Bars] | [`bar-motion`][t-bar-motion] #10-12 · [`ranges.mjs`][t-ranges.mjs]<br>水平和垂直起止端，核对图标方向 |
| 3.4-03 | 四向箭头先放大再向所指方向飞出 30 DIP，空间不足时缩短行程，轨道同步伸缩 | [`Bars._arrowState`][s-Bars] [`Bars._arrow`][s-Bars] | [`bar-motion`][t-bar-motion] #10-11,70-79<br>检查起点、中点、终点、飞出途中按下和减少动态效果 |
| 3.4-04 | 靠近与悬停时只显示方向图标，无背景和边框 | [`Bars._arrow`][s-Bars] | [`bar-motion`][t-bar-motion] #10-11,26 |
| 3.4-05 | 悬停时可轻微放大图标 | [`Bars._arrow`][s-Bars] | [`bar-motion`][t-bar-motion] #10-11 |
| 3.4-06 | 按住时圆框从 20 放大到 24 DIP，箭头到内边框至少 5 DIP，背景高亮和箭头同步渐变 | [`Bars._arrowState`][s-Bars] [`Bars._arrow`][s-Bars] [`Bars._arrowWave`][s-Bars] | [`bar-motion`][t-bar-motion] #13,22,31-34,37,39,42-46,53-55 |
| 3.4-07 | 松开、移出或取消时立即隐藏背景与边框，箭头平滑复原 | [`Bars._arrow`][s-Bars] | [`bar-motion`][t-bar-motion] #14-15,38,40-41 |
| 3.4-08 | 鼠标离开对应区域后，按钮自然收回 | [`Bars._arrow`][s-Bars] | [`bar-motion`][t-bar-motion] #14-15 |
| 3.4-09 | 到达滚动边界时，对应方向的按钮应禁用或降低视觉强调程度 | [`Bars._arrow`][s-Bars] | [`bar-motion`][t-bar-motion] #16 · [`bar-motion`][t-bar-motion] #21-24 · [`selector`][t-selector] #19-23 · [`bar-motion`][t-bar-motion] #25-26 |
| 3.4-10 | 按钮出现与消失时不得导致滑块位置或内容布局发生跳变 | [`Bars.thumb`][s-Bars] | [`bar-motion`][t-bar-motion] #1,9,17-18 · [`ranges.mjs`][t-ranges.mjs] |

### 3.5 滚动逻辑

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 3.5-01 | 单击方向按钮进行一次小步长滚动 | [`Bars.scrollSteps`][s-Bars] | [`track-input`][t-track-input] #3-4 · [`scroll-motion`][t-scroll-motion] #20,25 · [`scroll-document`][t-scroll-document] #18-19 · [`bar-motion`][t-bar-motion] #25-26 |
| 3.5-02 | 长按方向按钮持续滚动 | [`Bars.scrollSteps`][s-Bars] [`TreeSelector.update`][s-TreeSelector] [`Bars.railStep`][s-Bars] | [`scroll-motion`][t-scroll-motion] #20-23 · [`ranges.mjs`][t-ranges.mjs] · [`bar-motion`][t-bar-motion] #21-24 · [`selector`][t-selector] #19-23 · [`scroll-document`][t-scroll-document] #18-23 · [`bar-motion`][t-bar-motion] #25-26 · [`scroll-document`][t-scroll-document] #31-32<br>首次触发、等待时间、加速及取消 |
| 3.5-03 | 支持长按初始延迟及连续滚动间隔配置 | [`Bars.scrollSteps`][s-Bars] | [`scroll-motion`][t-scroll-motion] #20-23 · [`ranges.mjs`][t-ranges.mjs]<br>首次触发、等待时间、加速及取消 |
| 3.5-04 | 支持长按加速 | [`Bars.scrollSteps`][s-Bars] | [`scroll-motion`][t-scroll-motion] #20-23 · [`ranges.mjs`][t-ranges.mjs]<br>首次触发、等待时间、加速及取消 |
| 3.5-05 | 支持点击轨道进行分页滚动 | [`Bars.railStep`][s-Bars] | [`track-input`][t-track-input] #5 |
| 3.5-06 | 支持鼠标滚轮、触控板、触摸拖动及键盘滚动 | [`ScrollViewer.scrollGesture`][s-ScrollViewer] [`Bars.trackInput`][s-Bars] | [`scroll-motion`][t-scroll-motion] #1-7,11-16 · [`ranges.mjs`][t-ranges.mjs] · [`scroll-document`][t-scroll-document] #11-17 · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`scroll-document`][t-scroll-document] #24-27 · [`scroll-document`][t-scroll-document] #33 · [`samples.mjs`][t-samples.mjs] |
| 3.5-07 | 支持平滑滚动、惯性滚动及滚动边界处理 | [`ScrollViewer._clock`][s-ScrollViewer] [`Reader.documentGesture`][s-Reader] | [`scroll-motion`][t-scroll-motion] #1-7,14-19 · [`scroll-document`][t-scroll-document] #1-6,13-15 |
| 3.5-08 | 正确处理内容尺寸动态变化、视口变化及嵌套滚动 | [`ScrollViewer.wheel`][s-ScrollViewer] | [`scroll-motion`][t-scroll-motion] #8-10,24 · [`bar-motion`][t-bar-motion] #19-20 · [`scroll-document`][t-scroll-document] #7-10 · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`scroll-document`][t-scroll-document] #24-27<br>子滚动到边缘后交给父级 |
| 3.5-09 | 当内容不足以产生滚动时，正确隐藏或禁用滚动条 | [`Bars.scrollBar`][s-Bars] | [`scroll-motion`][t-scroll-motion] #26-30 · [`bar-motion`][t-bar-motion] #20 · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`scroll-document`][t-scroll-document] #24-27 |

## 4 所有 Chart（图表）

### 4.1 初始化动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 4.1-01 | 折线图采用路径逐步绘制动画 | [`Plots.trace`][s-Plots] [`ChartView.chartSeries`][s-ChartView] | [`plot-motion`][t-plot-motion] #1,5,13 · [`gallery-samples.mjs`][t-gallery-samples.mjs] |
| 4.1-02 | 面积图采用路径绘制与区域填充动画 | [`ChartView._area`][s-ChartView] [`Charts.area`][s-Charts] [`ChartView.chartSeries`][s-ChartView] | [`plot-motion`][t-plot-motion] #1,5-6,13 · [`series.mjs`][t-series.mjs] · [`chart-view`][t-chart-view] #39-41 · [`subpixel.mjs`][t-subpixel.mjs] · [`materials.mjs`][t-materials.mjs] · [`gallery-samples.mjs`][t-gallery-samples.mjs] |
| 4.1-03 | 柱状图、条形图从基准线逐渐生长至目标数值 | [`Plots.horizontalBars`][s-Plots] [`Plots.gantt`][s-Plots] [`ChartView.chartSeries`][s-ChartView] | [`plot-motion`][t-plot-motion] #2,7,14 · [`chart-view`][t-chart-view] #37 · [`chart-animation`][t-chart-animation] #16-26 · [`gallery-chart-motion.mjs`][t-gallery-chart-motion.mjs] · [`gallery-samples.mjs`][t-gallery-samples.mjs]<br>甘特图在三种缩放比例下逐帧核对起点、反向修改和静止画面 |
| 4.1-04 | 饼图、环形图采用角度展开动画 | [`Plots.ring`][s-Plots] | [`plot-motion`][t-plot-motion] #8,15 |
| 4.1-05 | 散点图采用缩放及透明度过渡动画 | [`Charts.scatter`][s-Charts] | [`plot-motion`][t-plot-motion] #3,9,16 |
| 4.1-06 | 雷达图从中心向各个数据点展开 | [`Plots.radar`][s-Plots] | [`plot-motion`][t-plot-motion] #3,10,17 · [`chart-view`][t-chart-view] #36 |
| 4.1-07 | 仪表盘采用指针旋转及进度变化动画 | [`Charts.gauge`][s-Charts] | [`plot-motion`][t-plot-motion] #4,11,17 |
| 4.1-08 | 支持多个数据系列错峰播放 | [`Motion.chartKey`][s-Motion] [`Motion._samples`][s-Motion] | [`plot-motion`][t-plot-motion] #12,18-19 · [`chart-animation`][t-chart-animation] #16-21 |
| 4.1-09 | 支持自定义动画时长、延迟及缓动曲线 | [`Motion.timeline`][s-Motion] [`ChartView.timing`][s-ChartView] | [`plot-motion`][t-plot-motion] #18-20 · [`chart-view`][t-chart-view] #31-35 · [`chart-animation`][t-chart-animation] #1-15,27-34 |

### 4.2 数据更新动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 4.2-01 | 数值变化时，从当前显示值平滑过渡至目标值 | [`ChartView.sync`][s-ChartView] | [`chart-view`][t-chart-view] #1-4 · [`series.mjs`][t-series.mjs] |
| 4.2-02 | 新增数据时执行进入动画 | [`ChartView._target`][s-ChartView] | [`chart-view`][t-chart-view] #1-2,10,31-33 |
| 4.2-03 | 删除数据时执行退出动画 | [`ChartView._advance`][s-ChartView] | [`chart-view`][t-chart-view] #8-9 |
| 4.2-04 | 数据排序变化时，已有数据项平滑移动至新位置 | [`ChartView.position`][s-ChartView] | [`chart-view`][t-chart-view] #6-7 · [`series.mjs`][t-series.mjs] · [`portable.mjs`][t-portable.mjs] |
| 4.2-05 | 数据系列显示或隐藏时，相关元素同步过渡 | [`ChartView.opacity`][s-ChartView] | [`chart-view`][t-chart-view] #12-14 · [`series.mjs`][t-series.mjs] |
| 4.2-06 | 坐标轴范围变化时，刻度、网格线及数据图形协调变化 | [`ChartView.chartAxes`][s-ChartView] [`ChartView.chartCategories`][s-ChartView] | [`chart-view`][t-chart-view] #11 · [`series.mjs`][t-series.mjs] · [`chart-view`][t-chart-view] #42-44 · [`gallery-samples.mjs`][t-gallery-samples.mjs] · [`samples.mjs`][t-samples.mjs] |
| 4.2-07 | 正负数切换时，正确经过基准线 | [`ChartView._advance`][s-ChartView] [`ChartView._area`][s-ChartView] | [`chart-view`][t-chart-view] #2-4 · [`chart-view`][t-chart-view] #39-41 · [`subpixel.mjs`][t-subpixel.mjs] · [`materials.mjs`][t-materials.mjs]<br>正值经过 0，再到负值 |
| 4.2-08 | 高频数据更新时，从当前动画状态继续过渡，避免反复从零开始 | [`ChartView.sync`][s-ChartView] | [`chart-view`][t-chart-view] #1-4,10,31-35 · [`series.mjs`][t-series.mjs] |

### 4.3 图表交互

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 4.3-01 | 鼠标悬停时高亮对应数据项 | [`ChartView.chartSeries`][s-ChartView] [`ChartView._glyph`][s-ChartView] | [`chart-view`][t-chart-view] #19-24 · [`series.mjs`][t-series.mjs] |
| 4.3-02 | 数据点支持放大及强调效果 | [`ChartView.chartSeries`][s-ChartView] [`ChartView._glyph`][s-ChartView] | [`chart-view`][t-chart-view] #19-24 · [`series.mjs`][t-series.mjs] |
| 4.3-03 | 非当前数据系列支持适当降低视觉强调程度 | [`ChartView.chartSeries`][s-ChartView] [`ChartView._glyph`][s-ChartView] | [`chart-view`][t-chart-view] #19-24 · [`series.mjs`][t-series.mjs] |
| 4.3-04 | Tooltip 支持淡入、淡出及平滑跟随 | [`ChartView.chartTip`][s-ChartView] | [`chart-view`][t-chart-view] #25,38 · [`series.mjs`][t-series.mjs] |
| 4.3-05 | 图例支持悬停联动、点击显示及隐藏数据系列 | [`ChartView.hotLegend`][s-ChartView] | [`chart-view`][t-chart-view] #12-14 · [`series.mjs`][t-series.mjs] · [`portable.mjs`][t-portable.mjs] |
| 4.3-06 | 支持数据项选择、取消选择及多选 | [`ChartView.selectItem`][s-ChartView] [`ChartView.chartInput`][s-ChartView] | [`chart-view`][t-chart-view] #5,20-22,30 · [`series.mjs`][t-series.mjs] · [`samples.mjs`][t-samples.mjs] |
| 4.3-07 | 支持图表缩放、平移及视图恢复，适用于具备对应能力的图表 | [`ChartView.chartInput`][s-ChartView] | [`chart-view`][t-chart-view] #15-17,26-29 · [`series.mjs`][t-series.mjs] · [`gallery-samples.mjs`][t-gallery-samples.mjs] · [`samples.mjs`][t-samples.mjs] · [`accessibility-win32.py`][t-accessibility-win32.py] · [`gtk.py`][t-gtk.py] · [`android.py`][t-android.py] |
| 4.3-08 | 正确处理空数据、缺失值、异常值及数据范围变化 | [`ChartView.sync`][s-ChartView] | [`chart-view`][t-chart-view] #9-11,18,34-35 · [`portable.mjs`][t-portable.mjs] |

## 5 所有 SwipeAction（滑动操作）

### 5.1 滑动方向

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.1-01 | Left · 向左滑动，显示右侧操作项 | [`SwipeAction.layer`][s-SwipeAction] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #1-10<br>四向位移与裁剪 |
| 5.1-02 | Right · 向右滑动，显示左侧操作项 | [`SwipeAction.layer`][s-SwipeAction] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #1-10<br>四向位移与裁剪 |
| 5.1-03 | Up · 向上滑动，显示底部操作项 | [`SwipeAction.layer`][s-SwipeAction] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #1-10<br>四向位移与裁剪 |
| 5.1-04 | Down · 向下滑动，显示顶部操作项 | [`SwipeAction.layer`][s-SwipeAction] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #1-10<br>四向位移与裁剪 |
| 5.1-05 | 支持单方向、双方向及多方向配置 | [`SwipeItems.configure`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1-6 · [`inbox.mjs`][t-inbox.mjs] |
| 5.1-06 | 每个方向均可独立设置操作项、尺寸、颜色及触发模式 | [`SwipeItems.configure`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1-6 · [`inbox.mjs`][t-inbox.mjs] |
| 5.1-07 | 未配置操作项的方向默认禁止滑动 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #13 · [`swipe-session`][t-swipe-session] #31 |
| 5.1-08 | 支持水平及垂直方向锁定 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #1-4 · [`swipe-session`][t-swipe-session] #31 |
| 5.1-09 | 正确适配 RTL 从右向左布局 | [`SwipeAction._physical`][s-SwipeAction] | [`swipe`][t-swipe] #14 · [`swipe-session`][t-swipe-session] #21 · [`inbox.mjs`][t-inbox.mjs] |

### 5.2 滑动操作模式

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.2-01 | 滑动内容区域，逐渐露出底部操作按钮 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #7-13,17-21 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-02 | 达到展开阈值后松手，自动吸附至完全展开状态 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #7-13,17-21 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-03 | 未达到阈值时松手，自动回弹至关闭状态 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #7-13,17-21 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-04 | 展开后允许用户点击指定操作项 | [`SwipeItems.swipeCommand`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1-4 · [`swipe-session`][t-swipe-session] #12 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-05 | 支持再次滑动、点击内容区域或点击外部区域关闭 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #17 · [`swipe-routing`][t-swipe-routing] #20-21 |
| 5.2-06 | 支持多个操作项同时显示 | [`SwipeItems.swipeCommand`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1-4 · [`swipe-session`][t-swipe-session] #12 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-07 | 滑动达到指定距离后进入待触发状态 | [`SwipeItems._paint`][s-SwipeItems] [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #11-12 · [`swipe-session`][t-swipe-session] #2 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-08 | 达到触发阈值时，操作区域产生明显的视觉反馈 | [`SwipeItems._paint`][s-SwipeItems] [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #11-12 · [`swipe-session`][t-swipe-session] #2 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-09 | 松手后自动执行对应操作 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe`][t-swipe] #4,12 · [`swipe-session`][t-swipe-session] #18-19 |
| 5.2-10 | 达到阈值后反向滑回，应允许取消触发 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #2-3,11 · [`swipe-items`][t-swipe-items] #12,17-19 |
| 5.2-11 | 未达到触发条件时，自动恢复原位 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #2-3,11 · [`swipe-items`][t-swipe-items] #12,17-19 |
| 5.2-12 | 支持执行后自动关闭、保持展开或移除当前项 | [`SwipeSession.resolve`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #16,20-27 |
| 5.2-13 | 持续滑动超过普通展开范围时，主要操作区域逐渐扩展 | [`SwipeItems._slot`][s-SwipeItems] [`SwipeItems._align`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #9-12 · [`swipe-routing`][t-swipe-routing] #22-27 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-14 | 其他操作项根据剩余空间逐渐收缩、移动或淡出 | [`SwipeItems._slot`][s-SwipeItems] [`SwipeItems._align`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #9-12 · [`swipe-routing`][t-swipe-routing] #22-27 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-15 | 主要操作图标及文本动态调整位置 | [`SwipeItems._slot`][s-SwipeItems] [`SwipeItems._align`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #9-12 · [`swipe-routing`][t-swipe-routing] #22-27 · [`inbox.mjs`][t-inbox.mjs] |
| 5.2-16 | 达到完全滑动阈值后，进入主要操作待执行状态 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #18-19 · [`swipe`][t-swipe] #2-4 |
| 5.2-17 | 松手后执行主要操作 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #18-19 · [`swipe`][t-swipe] #2-4 |
| 5.2-18 | 支持独立指定每个方向的主要操作项 | [`SwipeItems.configure`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1-6,14-16 |
| 5.2-19 | 删除等破坏性操作应允许配置二次确认或撤销机制 | [`SwipeSession.answer`][s-SwipeSession] [`SwipeSession.undo`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #10-11,18-25 · [`inbox.mjs`][t-inbox.mjs] · [`editors-win32.py`][t-editors-win32.py] |

### 5.3 滑动显示样式

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.3-01 | **Behind**：操作项固定在内容下方，内容移动后逐渐露出 | [`SwipeItems.source`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #7-11<br>比较五种模式的可见范围和源位置 |
| 5.3-02 | **Drag**：操作项跟随内容同步移动 | [`SwipeItems.source`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #7-11<br>比较五种模式的可见范围和源位置 |
| 5.3-03 | **Drawer**：操作项随滑动距离逐渐展开 | [`SwipeItems.source`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #7-11<br>比较五种模式的可见范围和源位置 |
| 5.3-04 | **Stretch**：操作区域根据滑动距离动态拉伸 | [`SwipeItems.source`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #7-11<br>比较五种模式的可见范围和源位置 |
| 5.3-05 | **Parallax**：操作项与内容采用不同的移动速度，形成视差效果 | [`SwipeItems.source`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #7-11<br>比较五种模式的可见范围和源位置 |

### 5.4 SwipeActionItem 操作项

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.4-01 | 文本 | [`SwipeItems._title`][s-SwipeItems] [`SwipeItems._glyph`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #3-6 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-02 | 图标 | [`SwipeItems._title`][s-SwipeItems] [`SwipeItems._glyph`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #3-6 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-03 | 图片 | [`SwipeItems._glyph`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #3-6 |
| 5.4-04 | 自定义内容 | [`SwipeItems._glyph`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`swipe-items`][t-swipe-items] #3-6 |
| 5.4-05 | 前景色 | [`SwipeItems._paint`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-06 | 背景色 | [`SwipeItems._paint`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-07 | 悬停颜色 | [`SwipeItems._paint`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-08 | 按下颜色 | [`SwipeItems._paint`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-09 | 禁用颜色 | [`SwipeItems._paint`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-10 | 字体及字号 | [`SwipeItems._title`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39<br>支持字号和宿主提供的字形样式 |
| 5.4-11 | 宽度及高度 | [`SwipeItems.put`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1,3,5-6 · [`swipe-routing`][t-swipe-routing] #34-39 |
| 5.4-12 | 最小尺寸及最大尺寸 | [`SwipeItems.put`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1,3,5-6 · [`swipe-routing`][t-swipe-routing] #34-39 |
| 5.4-13 | 内边距及外边距 | [`SwipeItems.put`][s-SwipeItems] [`SwipeItems.slot`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1,3,5-6 · [`swipe-routing`][t-swipe-routing] #34-39 |
| 5.4-14 | 圆角及边框 | [`SwipeItems._paint`][s-SwipeItems] [`SwipeItems._align`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #3-6 |
| 5.4-15 | 图标与文本排列方式 | [`SwipeItems._paint`][s-SwipeItems] [`SwipeItems._align`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #3-6 |
| 5.4-16 | 内容对齐方式 | [`SwipeItems._paint`][s-SwipeItems] [`SwipeItems._align`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #3-6 |
| 5.4-17 | 可见性 | [`SwipeItems.canInvoke`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #4,14-16 |
| 5.4-18 | 启用及禁用状态 | [`SwipeItems.canInvoke`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #4,14-16 |
| 5.4-19 | 点击事件 | [`SwipeSession.job`][s-SwipeSession] | [`swipe-items`][t-swipe-items] #2 · [`swipe-session`][t-swipe-session] #12 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-20 | Command 及 CommandParameter | [`SwipeSession.job`][s-SwipeSession] | [`swipe-items`][t-swipe-items] #2 · [`swipe-session`][t-swipe-session] #12 · [`inbox.mjs`][t-inbox.mjs] |
| 5.4-21 | 是否为主要操作 | [`SwipeItems.configure`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1,11,14-16 |
| 5.4-22 | 是否允许完全滑动触发 | [`SwipeItems.configure`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #1,11,14-16 |
| 5.4-23 | 执行后的关闭行为 | [`SwipeSession.resolve`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #16,24-27 |
| 5.4-24 | 自定义模板及动画 | [`SwipeItems.actionLayer`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #22-27 · [`inbox.mjs`][t-inbox.mjs] |

### 5.5 滑动手势识别

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.5-01 | 支持鼠标拖动、触摸操作及适用的触控板手势 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #33-36 · [`inbox.mjs`][t-inbox.mjs]<br>真实浏览器触摸输入，触控板按滚轮增量测试 |
| 5.5-02 | 设置最小滑动识别距离，避免普通点击被误识别为滑动 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #1-3 · [`swipe-items`][t-swipe-items] #7 · [`swipe-session`][t-swipe-session] #31 |
| 5.5-03 | 根据起始移动方向判断主要滑动轴 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #1-3 · [`swipe-items`][t-swipe-items] #7 · [`swipe-session`][t-swipe-session] #31 |
| 5.5-04 | 确认方向后锁定滑动轴，避免斜向抖动 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #1-3 · [`swipe-items`][t-swipe-items] #7 · [`swipe-session`][t-swipe-session] #31 |
| 5.5-05 | 支持滑动速度、距离及加速度判断 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 |
| 5.5-06 | 快速短距离甩动可根据速度触发展开或关闭 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 |
| 5.5-07 | 慢速拖动根据实际距离决定最终状态 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 |
| 5.5-08 | 滑动过程中允许反向拖动 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #2-3,9-11 · [`swipe-items`][t-swipe-items] #12,18 |
| 5.5-09 | 方向切换时应先正确关闭当前方向的操作区域 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #2-3,9-11 · [`swipe-items`][t-swipe-items] #12,18 |
| 5.5-10 | 正确区分点击、长按、拖动、滑动及滚动操作 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #28-36 |
| 5.5-11 | 支持鼠标移出控件范围后继续追踪当前手势 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 · [`inbox.mjs`][t-inbox.mjs] |
| 5.5-12 | 手势取消、失去捕获或窗口失去焦点时，正确恢复状态 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #32 · [`swipe-routing`][t-swipe-routing] #17-19 |

### 5.6 滑动阻尼与回弹

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.6-01 | 正常滑动范围内，内容应紧密跟随鼠标或手指 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 · [`swipe-routing`][t-swipe-routing] #1-10 |
| 5.6-02 | 超过正常展开距离后逐渐增加阻力 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 · [`swipe-routing`][t-swipe-routing] #1-10 |
| 5.6-03 | 超出范围的位移采用非线性阻尼计算 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 · [`swipe-routing`][t-swipe-routing] #1-10 |
| 5.6-04 | 支持最大滑动距离限制 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 · [`swipe-routing`][t-swipe-routing] #1-10 |
| 5.6-05 | 松手后结合当前位置及速度确定目标位置 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #17-21 · [`swipe-routing`][t-swipe-routing] #1-10 |
| 5.6-06 | 使用弹簧或非线性缓动动画完成吸附及回弹 | [`SwipeAction._settle`][s-SwipeAction] | [`swipe`][t-swipe] #7,10 · [`swipe-items`][t-swipe-items] #13 |
| 5.6-07 | 回弹过程中允许再次抓取并继续拖动 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #13,18 · [`inbox.mjs`][t-inbox.mjs]<br>中途重新抓取并核对下一帧 |
| 5.6-08 | 避免回弹过度、边界穿透及持续振荡 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #13,18 · [`inbox.mjs`][t-inbox.mjs]<br>中途重新抓取并核对下一帧 |
| 5.6-09 | 动画中断时保留当前视觉位置及合理的运动连续性 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #13,18 · [`inbox.mjs`][t-inbox.mjs]<br>中途重新抓取并核对下一帧 |

### 5.7 操作项交互

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.7-01 | 操作按钮应具备独立的悬停、按下、释放及禁用反馈 | [`SwipeItems._paint`][s-SwipeItems] | [`swipe-routing`][t-swipe-routing] #34-39 · [`swipe-items`][t-swipe-items] #14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.7-02 | 滑动尚未结束时，不应误触底部操作项 | [`SwipeItems.swipeCommand`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #3,7-8 |
| 5.7-03 | 完全展开后，操作项应具有准确的命中测试区域 | [`SwipeItems.swipeCommand`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #3,7-8 |
| 5.7-04 | 禁用操作项不可通过点击或完全滑动触发 | [`SwipeItems.canInvoke`][s-SwipeItems] | [`swipe-items`][t-swipe-items] #14-16 · [`swipe`][t-swipe] #20 |
| 5.7-05 | 支持操作前取消、操作成功、操作失败及操作完成反馈 | [`SwipeSession.finish`][s-SwipeSession] [`SwipeSession.swipeFeedback`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #9-16 · [`swipe-routing`][t-swipe-routing] #28-33 · [`inbox.mjs`][t-inbox.mjs] |
| 5.7-06 | 支持异步操作及加载状态 | [`SwipeSession.finish`][s-SwipeSession] [`SwipeSession.swipeFeedback`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #9-16 · [`swipe-routing`][t-swipe-routing] #28-33 · [`inbox.mjs`][t-inbox.mjs] |
| 5.7-07 | 异步执行期间防止重复触发 | [`SwipeSession.finish`][s-SwipeSession] [`SwipeSession.swipeFeedback`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #9-16 · [`swipe-routing`][t-swipe-routing] #28-33 · [`inbox.mjs`][t-inbox.mjs] |
| 5.7-08 | 操作失败时允许恢复原状态并显示错误提示 | [`SwipeSession.finish`][s-SwipeSession] [`SwipeSession.swipeFeedback`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #9-16 · [`swipe-routing`][t-swipe-routing] #28-33 · [`inbox.mjs`][t-inbox.mjs] |
| 5.7-09 | 执行删除操作时，可先播放滑出动画，再执行行高收缩及列表重排动画 | [`SwipeSession.displacement`][s-SwipeSession] [`SwipeSession.rowHeight`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #20-25 · [`inbox.mjs`][t-inbox.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 5.7-10 | 支持自定义操作完成行为 | [`SwipeSession.resolve`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #26-27 |

### 5.8 自动关闭与互斥管理

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.8-01 | 默认同一列表或同一分组内仅允许一个 SwipeAction 展开 | [`SwipeSession.group`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #40-42 · [`swipe`][t-swipe] #16-17 |
| 5.8-02 | 展开新的 SwipeAction 时，自动关闭之前展开的项目 | [`SwipeSession.group`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #40-42 · [`swipe`][t-swipe] #16-17 |
| 5.8-03 | 支持配置多个项目同时展开 | [`SwipeSession.group`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #40-42 · [`swipe`][t-swipe] #16-17 |
| 5.8-04 | 点击操作区域以外的位置时自动关闭 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #17 · [`swipe-routing`][t-swipe-routing] #20-21 |
| 5.8-05 | 点击内容区域时支持优先关闭已展开的操作区域，避免误触内容 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #17 · [`swipe-routing`][t-swipe-routing] #20-21 |
| 5.8-06 | 支持滚动列表时自动关闭 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #36 |
| 5.8-07 | 支持按下 Esc 关闭 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe`][t-swipe] #15 · [`swipe-session`][t-swipe-session] #8 |
| 5.8-08 | 支持失去焦点时关闭 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe`][t-swipe] #18-19 · [`swipe-routing`][t-swipe-routing] #17-19<br>同组内焦点转移延迟一个时钟判定 |
| 5.8-09 | 支持程序主动展开、关闭及切换状态 | [`SwipeAction.toggle`][s-SwipeAction] | [`swipe`][t-swipe] #7-10,14 · [`inbox.mjs`][t-inbox.mjs] |
| 5.8-10 | 虚拟化列表复用项目时，应正确重置旧的滑动状态 | [`SwipeSession.bind`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #1,37 |

### 5.9 与其他控件的交互协调

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.9-01 | 正确处理与 ListView、TreeView、DataGrid、ScrollViewer 等控件之间的手势冲突 | [`SwipeSession.swipeChild`][s-SwipeSession] | [`swipe-routing`][t-swipe-routing] #11-13 · [`swipe-session`][t-swipe-session] #31<br>子控件命中与手势让渡 |
| 5.9-02 | 水平滑动操作与垂直列表滚动应能够自然区分 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #31,33-36 · [`inbox.mjs`][t-inbox.mjs] |
| 5.9-03 | 支持嵌套按钮、复选框、输入框及其他可交互控件 | [`SwipeSession.swipeChild`][s-SwipeSession] | [`swipe-routing`][t-swipe-routing] #11-13 |
| 5.9-04 | 拖动 Slider、选择文本等操作时，不应错误触发 SwipeAction | [`SwipeSession.swipeChild`][s-SwipeSession] | [`swipe-routing`][t-swipe-routing] #11-13 |
| 5.9-05 | 列表项选择、双击及右键菜单等操作应正常工作 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #28-30 · [`swipe-routing`][t-swipe-routing] #14-16 · [`inbox.mjs`][t-inbox.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 5.9-06 | 支持键盘导航及无需滑动即可访问的等效操作入口 | [`SwipeSession._keyDirection`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #6-10 · [`swipe-routing`][t-swipe-routing] #14-16 · [`inbox.mjs`][t-inbox.mjs] · [`portable.mjs`][t-portable.mjs] |

### 5.10 状态管理与事件

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 5.10-01 | Closed：已关闭 | [`SwipeSession.bind`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #1,5,39 |
| 5.10-02 | Dragging：正在拖动 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #2-3 |
| 5.10-03 | Opening：正在展开 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #4-7 |
| 5.10-04 | Opened：已展开 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #4-7 |
| 5.10-05 | Closing：正在关闭 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #8,17 |
| 5.10-06 | Armed：已达到执行阈值 | [`SwipeAction.updateWith`][s-SwipeAction] | [`swipe-items`][t-swipe-items] #11 |
| 5.10-07 | Executing：正在执行 | [`SwipeSession.job`][s-SwipeSession] | [`swipe`][t-swipe] #5 · [`swipe-session`][t-swipe-session] #12-13 |
| 5.10-08 | Cancelled：已取消 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #5,8-9,32 |
| 5.10-09 | Disabled：已禁用 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #38-39 |
| 5.10-10 | SwipeStarted · 开始滑动 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #2-4,18 |
| 5.10-11 | SwipeChanging · 滑动距离或进度发生变化 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #2-4,18 |
| 5.10-12 | SwipeCompleted · 滑动结束 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #2-4,18 |
| 5.10-13 | Opening · 即将展开，允许取消 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #4-7 |
| 5.10-14 | Opened · 展开完成 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #4-7 |
| 5.10-15 | Closing · 即将关闭，允许取消 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #8,17 |
| 5.10-16 | Closed · 关闭完成 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #8,17 |
| 5.10-17 | ThresholdReached · 达到执行阈值 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #2-3 |
| 5.10-18 | ThresholdExited · 离开执行阈值 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #2-3 |
| 5.10-19 | Invoking · 即将执行操作，允许取消 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #9-12,18-19 |
| 5.10-20 | Invoked · 已触发操作 | [`SwipeSession.decide`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #9-12,18-19 |
| 5.10-21 | ExecutionCompleted · 操作执行完成 | [`SwipeSession.finish`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #14-16 · [`swipe-routing`][t-swipe-routing] #28-33 |
| 5.10-22 | ExecutionFailed · 操作执行失败 | [`SwipeSession.finish`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #14-16 · [`swipe-routing`][t-swipe-routing] #28-33 |
| 5.10-23 | SwipeCancelled · 滑动被取消 | [`SwipeSession.preview`][s-SwipeSession] | [`swipe-session`][t-swipe-session] #32 |

## 6 所有 Slider（滑动选择器）

### 6.1 滑块视觉表现

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 6.1-01 | 默认滑块尺寸适当缩小，避免显得过于厚重 | [`Sliders._thumb`][s-Sliders] | [`slider-motion`][t-slider-motion] #1<br>16 DIP 外径，24 DIP 命中框 |
| 6.1-02 | 默认滑块保持清晰可见，并保留足够的实际命中区域 | [`Sliders._thumb`][s-Sliders] | [`slider-motion`][t-slider-motion] #1<br>16 DIP 外径，24 DIP 命中框 |
| 6.1-03 | 鼠标靠近时产生轻微磁吸效果 | [`Motion._sample`][s-Motion] | [`slider-motion`][t-slider-motion] #2<br>仅沿横截面吸附 |
| 6.1-04 | 鼠标悬停时，滑块自然放大 | [`Motion.thumbScale`][s-Motion] | [`slider-motion`][t-slider-motion] #3-4 |
| 6.1-05 | 鼠标按下或拖动时，滑块进一步放大 | [`Sliders._thumb`][s-Sliders] | [`slider-motion`][t-slider-motion] #5-8 · [`ranges.mjs`][t-ranges.mjs] |
| 6.1-06 | 拖动期间始终保持放大状态 | [`Sliders._thumb`][s-Sliders] | [`slider-motion`][t-slider-motion] #5-8 · [`ranges.mjs`][t-ranges.mjs] |
| 6.1-07 | 松开后根据鼠标位置恢复至悬停或默认尺寸 | [`Sliders._thumb`][s-Sliders] | [`slider-motion`][t-slider-motion] #9-10 |
| 6.1-08 | 所有缩放围绕滑块中心进行，避免数值位置发生视觉偏移 | [`Widgets._thumb`][s-Widgets] [`Sliders._thumb`][s-Sliders] | [`slider-motion`][t-slider-motion] #4-6,14-20<br>核对缩放矩阵与滑块中心，含旧接口 |

### 6.2 轨道及进度反馈

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 6.2-01 | 已选择区域与未选择区域采用不同颜色 | [`Sliders._paint`][s-Sliders] | [`slider-motion`][t-slider-motion] #21-22 |
| 6.2-02 | 数值变化时，已填充区域同步变化 | [`Sliders._fill`][s-Sliders] [`Drawing._span`][s-Drawing] | [`slider-motion`][t-slider-motion] #14-22<br>填充末端与中心保留小数位置 |
| 6.2-03 | 悬停或拖动时可适当增加轨道厚度 | [`Sliders._paint`][s-Sliders] | [`slider-motion`][t-slider-motion] #24 |
| 6.2-04 | 支持渐变轨道、分段轨道及自定义颜色 | [`Sliders._gradient`][s-Sliders] | [`slider-motion`][t-slider-motion] #21-23 · [`ranges.mjs`][t-ranges.mjs] |
| 6.2-05 | 支持刻度线、刻度标签及关键位置标记 | [`Sliders._ticks`][s-Sliders] | [`slider-motion`][t-slider-motion] #23 · [`sliders`][t-sliders] #30 |
| 6.2-06 | 支持吸附至指定刻度 | [`Sliders._quantize`][s-Sliders] | [`sliders`][t-sliders] #28 · [`ranges.mjs`][t-ranges.mjs] |
| 6.2-07 | 支持显示当前数值 Tooltip | [`Sliders._tips`][s-Sliders] [`Sliders.tipPosition`][s-Sliders] | [`sliders`][t-sliders] #30-33 · [`slider-motion`][t-slider-motion] #24 · [`ranges.mjs`][t-ranges.mjs]<br>靠近边界换侧，重叠合并 |
| 6.2-08 | Tooltip 应跟随滑块移动，并自动避开控件及窗口边界 | [`Sliders._tips`][s-Sliders] [`Sliders.tipPosition`][s-Sliders] | [`sliders`][t-sliders] #30-33 · [`slider-motion`][t-slider-motion] #24 · [`ranges.mjs`][t-ranges.mjs]<br>靠近边界换侧，重叠合并 |

### 6.3 完整交互逻辑

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 6.3-01 | 支持点击轨道跳转至目标值 | [`Sliders._begin`][s-Sliders] | [`sliders`][t-sliders] #1-3,11-12 |
| 6.3-02 | 支持点击轨道按指定步长调整数值 | [`Sliders._begin`][s-Sliders] | [`sliders`][t-sliders] #4-5 |
| 6.3-03 | 支持鼠标、触摸、键盘及滚轮操作 | [`Sliders.sliderInput`][s-Sliders] [`Sliders._key`][s-Sliders] | [`sliders`][t-sliders] #8-10 · [`ranges.mjs`][t-ranges.mjs] · [`sliders`][t-sliders] #34-37 · [`samples.mjs`][t-samples.mjs] · [`portable.mjs`][t-portable.mjs] |
| 6.3-04 | 支持连续数值及离散数值 | [`Sliders._quantize`][s-Sliders] | [`sliders`][t-sliders] #1-3,6,28 |
| 6.3-05 | 支持最小值、最大值、小步长及大步长 | [`Sliders._key`][s-Sliders] | [`sliders`][t-sliders] #4-5,8-10 · [`ranges.mjs`][t-ranges.mjs] · [`sliders`][t-sliders] #34-37 · [`samples.mjs`][t-samples.mjs] |
| 6.3-06 | 支持水平及垂直布局 | [`Sliders._flip`][s-Sliders] | [`sliders`][t-sliders] #10-14 · [`track-input`][t-track-input] #10-13 · [`ranges.mjs`][t-ranges.mjs] |
| 6.3-07 | 支持反向数值范围显示 | [`Sliders._flip`][s-Sliders] [`Sliders._key`][s-Sliders] | [`sliders`][t-sliders] #10-14 · [`track-input`][t-track-input] #10-13 · [`ranges.mjs`][t-ranges.mjs] · [`sliders`][t-sliders] #34-37 · [`samples.mjs`][t-samples.mjs] |
| 6.3-08 | 支持拖动期间实时更新或释放后提交 | [`Sliders._drag`][s-Sliders] | [`sliders`][t-sliders] #1-3,6-7,17 · [`ranges.mjs`][t-ranges.mjs] |
| 6.3-09 | 支持程序修改数值时的平滑过渡动画 | [`Motion.position`][s-Motion] | [`slider-motion`][t-slider-motion] #11-12 |
| 6.3-10 | 拖动期间应紧密跟随输入位置，避免动画导致明显延迟 | [`Motion.position`][s-Motion] | [`slider-motion`][t-slider-motion] #5-8,13 · [`ranges.mjs`][t-ranges.mjs] |
| 6.3-11 | 正确处理边界值、浮点精度及动态范围变化 | [`Sliders.resizeRange`][s-Sliders] | [`sliders`][t-sliders] #24,29,33 · [`slider-motion`][t-slider-motion] #14-20<br>有符号定点，最多 12 位小数 |

### 6.4 RangeSlider（范围选择器）

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 6.4-01 | 双滑块独立交互 | [`Sliders._semantics`][s-Sliders] [`Sliders._key`][s-Sliders] | [`sliders`][t-sliders] #15-17,25-27,30 · [`ranges.mjs`][t-ranges.mjs] · [`sliders`][t-sliders] #34-37 · [`samples.mjs`][t-samples.mjs]<br>独立焦点和可访问范围 |
| 6.4-02 | 最小值及最大值选择 | [`Sliders._semantics`][s-Sliders] | [`sliders`][t-sliders] #15-17,25-27,30 · [`ranges.mjs`][t-ranges.mjs] · [`portable.mjs`][t-portable.mjs]<br>独立焦点和可访问范围 |
| 6.4-03 | 选中区间高亮 | [`Sliders._paint`][s-Sliders] | [`slider-motion`][t-slider-motion] #16-17 · [`sliders`][t-sliders] #30 · [`ranges.mjs`][t-ranges.mjs] |
| 6.4-04 | 区间整体拖动 | [`Sliders._set`][s-Sliders] | [`sliders`][t-sliders] #18-19 · [`track-input`][t-track-input] #14-16 · [`ranges.mjs`][t-ranges.mjs] |
| 6.4-05 | 最小及最大区间跨度限制 | [`Sliders._set`][s-Sliders] | [`sliders`][t-sliders] #16,23-24 · [`track-input`][t-track-input] #19-21 |
| 6.4-06 | 滑块重叠时的命中判断 | [`Sliders._begin`][s-Sliders] | [`sliders`][t-sliders] #25-27<br>根据移动方向决定端点 |
| 6.4-07 | 滑块接近时的层级及 Tooltip 避让 | [`Sliders._tips`][s-Sliders] [`Sliders._paint`][s-Sliders] | [`sliders`][t-sliders] #30-32 · [`ranges.mjs`][t-ranges.mjs] |
| 6.4-08 | 滑块交叉策略及边界处理 | [`Sliders._set`][s-Sliders] | [`sliders`][t-sliders] #16,20-24<br>阻挡、交换、推动与撤销 |

## 7 完整实现 NumberBox（数字输入框）

### 7.1 基础属性

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.1-01 | Value · 当前有效数值 | [`DecimalModel._assign`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #6-9 |
| 7.1-02 | Text · 当前编辑文本 | [`DecimalModel._save`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #2-5,12-13<br>草稿与已提交值分开 |
| 7.1-03 | Minimum · 最小允许值 | [`DecimalModel.setRange`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #25-28 · [`number-editor`][t-number-editor] #6,8 |
| 7.1-04 | Maximum · 最大允许值 | [`DecimalModel.setRange`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #25-28 · [`number-editor`][t-number-editor] #6,8 |
| 7.1-05 | SmallChange · 小步长 | [`DecimalModel._step`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #18-22 · [`number-editor`][t-number-editor] #3-5 |
| 7.1-06 | LargeChange · 大步长 | [`DecimalModel._step`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #18-22 · [`number-editor`][t-number-editor] #3-5 |
| 7.1-07 | DecimalPlaces · 小数位数 | [`DecimalText.spec`][s-DecimalText] | [`decimal-text`][t-decimal-text] #18-19,21-22 |
| 7.1-08 | Precision · 数值精度 | [`DecimalMath.significant`][s-DecimalMath] | [`decimal-math`][t-decimal-math] #1,9 · [`decimal-text`][t-decimal-text] #5-8 · [`decimal-reference.mjs`][t-decimal-reference.mjs]<br>定点精度 0～30 位，最多 34 位有效数字 |
| 7.1-09 | PlaceholderText · 占位文本 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #43 · [`quantities.mjs`][t-quantities.mjs] |
| 7.1-10 | Header · 标题 | [`NumberEditor.numberEditor`][s-NumberEditor] | [`number-editor`][t-number-editor] #42 · [`quantities.mjs`][t-quantities.mjs] |
| 7.1-11 | Description · 描述信息 | [`NumberEditor.numberEditor`][s-NumberEditor] | [`number-editor`][t-number-editor] #42 · [`quantities.mjs`][t-quantities.mjs] |
| 7.1-12 | Prefix · 前缀 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9,11,22-25 |
| 7.1-13 | Suffix · 后缀 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9,11,22-25 |
| 7.1-14 | Unit · 单位 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9,11,22-25 |
| 7.1-15 | FormatString · 数值格式化规则 | [`DecimalText.pattern`][s-DecimalText] | [`decimal-text`][t-decimal-text] #21-31 |
| 7.1-16 | IsReadOnly · 是否只读 | [`DecimalModel.locked`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #35 · [`number-editor`][t-number-editor] #18,37 · [`quantities.mjs`][t-quantities.mjs] · [`text-box.mjs`][t-text-box.mjs] · [`text-box-win32.py`][t-text-box-win32.py] |
| 7.1-17 | IsEnabled · 是否启用 | [`DecimalModel.locked`][s-DecimalModel] | [`number-editor`][t-number-editor] #35-36 · [`quantities.mjs`][t-quantities.mjs] |
| 7.1-18 | AllowNull · 是否允许空值 | [`DecimalModel._parse`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #16-17,38-39 · [`quantities.mjs`][t-quantities.mjs] |
| 7.1-19 | AllowNegative · 是否允许负数 | [`DecimalText._literal`][s-DecimalText] | [`decimal-text`][t-decimal-text] #18-19 |
| 7.1-20 | AllowDecimal · 是否允许小数 | [`DecimalText._literal`][s-DecimalText] | [`decimal-text`][t-decimal-text] #18-19 |
| 7.1-21 | AcceptsExpression · 是否支持数学表达式 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #1-3,19 |
| 7.1-22 | IsWrapEnabled · 是否允许边界循环 | [`DecimalModel._step`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #18-20 · [`quantities.mjs`][t-quantities.mjs] |
| 7.1-23 | ValidationMode · 输入校验模式 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #2-5,10-17 |
| 7.1-24 | SpinButtonPlacementMode · 步进按钮显示方式 | [`NumberEditor._buttons`][s-NumberEditor] | [`number-editor`][t-number-editor] #28-32 · [`editors-win32.py`][t-editors-win32.py] |
| 7.1-25 | UpdateSourceTrigger · 数值提交时机 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`decimal-model`][t-decimal-model] #12 · [`number-editor`][t-number-editor] #9-12 |

### 7.2 数字输入

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.2-01 | 支持整数、负数、小数及零 | [`DecimalText._literal`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2,4-5 · [`decimal-model`][t-decimal-model] #17 · [`catalogue.mjs`][t-catalogue.mjs] |
| 7.2-02 | 支持指定精度的浮点数及高精度十进制数 | [`DecimalMath.ratio`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #6-8 · [`decimal-reference.mjs`][t-decimal-reference.mjs] |
| 7.2-03 | 支持科学计数法，例如 `1.25e3`、`2E-5` | [`DecimalText._exp`][s-DecimalText] | [`decimal-text`][t-decimal-text] #4-5 · [`quantities.mjs`][t-quantities.mjs] |
| 7.2-04 | 支持正负号输入 | [`DecimalText._unaryNegative`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2-5 |
| 7.2-05 | 支持小数点输入及小数位数限制 | [`DecimalText._literal`][s-DecimalText] | [`decimal-text`][t-decimal-text] #18-20 |
| 7.2-06 | 支持前导零处理及尾随零显示 | [`DecimalText._plain`][s-DecimalText] | [`decimal-text`][t-decimal-text] #21,24,28,30 · [`quantities.mjs`][t-quantities.mjs] |
| 7.2-07 | 支持千位分隔符 | [`DecimalText.parse`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9-11,20,25,29 · [`decimal-reference.mjs`][t-decimal-reference.mjs]<br>英式、欧式、印度式分组 |
| 7.2-08 | 支持不同区域设置下的小数点及分组符号 | [`DecimalText.parse`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9-11,20,25,29 · [`decimal-reference.mjs`][t-decimal-reference.mjs]<br>英式、欧式、印度式分组 |
| 7.2-09 | 支持全角数字规范化 | [`DecimalText._normalize`][s-DecimalText] | [`decimal-text`][t-decimal-text] #4-5 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] · [`portable.mjs`][t-portable.mjs] |
| 7.2-10 | 支持空值及清空操作 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #15-17,38-41 · [`quantities.mjs`][t-quantities.mjs] |
| 7.2-11 | 正确区分空值、零值及无效值 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #15-17,38-41 · [`quantities.mjs`][t-quantities.mjs] |
| 7.2-12 | 正确处理 `-`、`.`、`-.`、`1e` 等尚未完成的编辑状态 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-text`][t-decimal-text] #12-13 · [`decimal-model`][t-decimal-model] #2-3,11 · [`quantities.mjs`][t-quantities.mjs] |
| 7.2-13 | 编辑过程中允许合法的中间状态，避免用户尚未完成输入就被强制修改 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-text`][t-decimal-text] #12-13 · [`decimal-model`][t-decimal-model] #2-3,11 · [`quantities.mjs`][t-quantities.mjs] |
| 7.2-14 | 阻止或提示非法字符，并正确处理输入法组合输入 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-text`][t-decimal-text] #17 · [`decimal-model`][t-decimal-model] #10 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py]<br>合成期间保留原文，完成后校验 |

### 7.3 文本编辑能力

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.3-01 | 支持光标定位及移动 | [`NumberEditor._field`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.3-02 | 支持鼠标拖动选择文本 | [`NumberEditor._field`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs]<br>鼠标拖出局部选区，切换主题后保持 |
| 7.3-03 | 支持双击选择数值 | [`NumberEditor._field`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.3-04 | 支持全选、复制、剪切及粘贴 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs]<br>浏览器实际剪贴板 |
| 7.3-05 | 支持撤销及重做 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py]<br>Windows EDIT 保留一组可逆编辑 |
| 7.3-06 | 支持 Delete、Backspace 等标准编辑操作 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.3-07 | 支持选中文本后直接输入替换 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.3-08 | 支持右键编辑菜单 | [`Widgets.textBox`][s-Widgets] | [`editors-win32.py`][t-editors-win32.py] · [`quantities.mjs`][t-quantities.mjs]<br>Windows 检测菜单和焦点，Web 检查未拦截菜单 |
| 7.3-09 | 支持获取焦点时自动全选 | [`NumberEditor._field`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.3-10 | 支持通过配置决定是否自动全选 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #28,42 |
| 7.3-11 | 格式化及自动修正后保持合理的光标位置 | [`NumberEditor._field`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs]<br>提交后按光标到文末的距离恢复 |
| 7.3-12 | 粘贴文本时执行统一的解析及校验逻辑 | [`DecimalText.parseFormatted`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9-11 · [`decimal-model`][t-decimal-model] #40-41 · [`quantities.mjs`][t-quantities.mjs] |
| 7.3-13 | 正确处理带有单位、分组符号及前后空格的粘贴内容 | [`DecimalText.parseFormatted`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9-11 · [`decimal-model`][t-decimal-model] #40-41 · [`quantities.mjs`][t-quantities.mjs] |

### 7.4 步进按钮

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.4-01 | **Hidden**：隐藏步进按钮 | [`NumberEditor._buttons`][s-NumberEditor] | [`number-editor`][t-number-editor] #28-32,52-54 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-02 | **Inline**：步进按钮内嵌于输入框 | [`NumberEditor._buttons`][s-NumberEditor] | [`number-editor`][t-number-editor] #28-32,52-54 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-03 | **Compact**：通过紧凑按钮展开步进操作区域 | [`NumberEditor._buttons`][s-NumberEditor] | [`number-editor`][t-number-editor] #28-32,52-54 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-04 | 支持自定义布局，包括右侧上下排列、左右分布及独立按钮 | [`NumberEditor.spinButton`][s-NumberEditor] | [`number-editor`][t-number-editor] #29-31 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-05 | 单击增加按钮，数值增加一个 SmallChange | [`NumberEditor._spin`][s-NumberEditor] | [`number-editor`][t-number-editor] #38-39 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-06 | 单击减少按钮，数值减少一个 SmallChange | [`NumberEditor._spin`][s-NumberEditor] | [`number-editor`][t-number-editor] #38-39 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-07 | 长按按钮持续调整数值 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #19-23 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-08 | 支持长按初始等待时间 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #19-23 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-09 | 支持持续调整间隔 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #19-23 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-10 | 支持长按逐渐加速 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #19-23 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-11 | 支持按住后移出暂停、重新移入继续 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #21-22 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-12 | 松开鼠标或失去捕获后立即停止连续调整 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #24-27,36-37 · [`editors-win32.py`][t-editors-win32.py] |
| 7.4-13 | 按钮交互采用统一的 Button 动画规范 | [`NumberEditor._button`][s-NumberEditor] [`Widgets.iconButton`][s-Widgets] | [`button-motion`][t-button-motion] #1-5 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-14 | 点击步进按钮时保持输入框合理的焦点状态 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #38-39 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-15 | 当前存在尚未提交的文本时，应先按校验规则处理，再执行步进操作 | [`DecimalModel.commit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #22 · [`number-editor`][t-number-editor] #40-41 |
| 7.4-16 | 到达最大值时禁用增加按钮 | [`NumberEditor._off`][s-NumberEditor] | [`number-editor`][t-number-editor] #34 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-17 | 到达最小值时禁用减少按钮 | [`NumberEditor._off`][s-NumberEditor] | [`number-editor`][t-number-editor] #34 · [`quantities.mjs`][t-quantities.mjs] |
| 7.4-18 | 启用循环模式时，超过最大值后回到最小值，反之亦然 | [`DecimalModel._step`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #18-20 · [`quantities.mjs`][t-quantities.mjs] |

### 7.5 键盘操作

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.5-01 | ↑ · 增加一个小步长 | [`NumberEditor._key`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #3-4 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] · [`catalogue.mjs`][t-catalogue.mjs] · [`android.py`][t-android.py] · [`portable.mjs`][t-portable.mjs] |
| 7.5-02 | ↓ · 减少一个小步长 | [`NumberEditor._key`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #3-4 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] · [`android.py`][t-android.py] |
| 7.5-03 | PageUp · 增加一个大步长 | [`NumberEditor._key`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #4-5 · [`quantities.mjs`][t-quantities.mjs] · [`android.py`][t-android.py] |
| 7.5-04 | PageDown · 减少一个大步长 | [`NumberEditor._key`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #4-5 · [`quantities.mjs`][t-quantities.mjs] · [`android.py`][t-android.py] |
| 7.5-05 | Ctrl + Home · 跳转至最小值 | [`NumberEditor._key`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #6,8 · [`quantities.mjs`][t-quantities.mjs] · [`android.py`][t-android.py] |
| 7.5-06 | Ctrl + End · 跳转至最大值 | [`NumberEditor._key`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #6,8 · [`quantities.mjs`][t-quantities.mjs] · [`android.py`][t-android.py] |
| 7.5-07 | Home / End · 移动至文本开头或末尾 | [`NumberEditor._key`][s-NumberEditor] | [`number-editor`][t-number-editor] #5 · [`quantities.mjs`][t-quantities.mjs] |
| 7.5-08 | Enter · 校验并提交当前数值 | [`NumberEditor.numberProposal`][s-NumberEditor] [`NumberEditor.editNumber`][s-NumberEditor] | [`number-editor`][t-number-editor] #9-10 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] · [`android.py`][t-android.py] |
| 7.5-09 | Esc · 取消编辑并恢复上一次有效值 | [`DecimalModel.restore`][s-DecimalModel] | [`number-editor`][t-number-editor] #11 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.5-10 | Tab · 提交有效数值并移动焦点 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #12 · [`quantities.mjs`][t-quantities.mjs] · [`portable.mjs`][t-portable.mjs]<br>双向移动焦点并验证表达式提交 |
| 7.5-11 | Shift + Tab · 提交有效数值并反向移动焦点 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #12 · [`quantities.mjs`][t-quantities.mjs]<br>双向移动焦点并验证表达式提交 |
| 7.5-12 | Ctrl + A · 全选 | [`Widgets.textBox`][s-Widgets] [`NumberEditor.editNumber`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs] · [`android.py`][t-android.py] |
| 7.5-13 | Ctrl + C · 复制 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] |
| 7.5-14 | Ctrl + X · 剪切 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] |
| 7.5-15 | Ctrl + V · 粘贴 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] |
| 7.5-16 | Ctrl + Z · 撤销 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.5-17 | Ctrl + Y · 重做 | [`Widgets.textBox`][s-Widgets] | [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |

### 7.6 鼠标滚轮及触控板

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.6-01 | 支持鼠标滚轮增加或减少数值 | [`NumberEditor._wheel`][s-NumberEditor] | [`number-editor`][t-number-editor] #13-16 · [`quantities.mjs`][t-quantities.mjs] |
| 7.6-02 | 默认仅在输入框具有焦点时响应滚轮，避免页面滚动导致误修改 | [`NumberEditor._spin`][s-NumberEditor] | [`number-editor`][t-number-editor] #1-3 |
| 7.6-03 | 支持配置悬停时响应滚轮 | [`NumberEditor._spin`][s-NumberEditor] | [`number-editor`][t-number-editor] #13-14 |
| 7.6-04 | 支持高精度滚轮及触控板增量累积 | [`NumberEditor._wheel`][s-NumberEditor] | [`number-editor`][t-number-editor] #13-14 · [`quantities.mjs`][t-quantities.mjs]<br>小增量跨事件累计，未连接实体触控板 |
| 7.6-05 | 支持通过修饰键切换大步长或精细调整 | [`NumberEditor._wheel`][s-NumberEditor] | [`number-editor`][t-number-editor] #15-16 · [`quantities.mjs`][t-quantities.mjs] |
| 7.6-06 | 到达边界时正确处理滚轮事件传递 | [`NumberEditor._wheel`][s-NumberEditor] | [`number-editor`][t-number-editor] #7,17<br>remaining 返回未消费量 |
| 7.6-07 | 禁用及只读状态下不允许通过滚轮修改数值 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #18,35-37 · [`quantities.mjs`][t-quantities.mjs] |

### 7.7 数学表达式计算

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.7-01 | 加法 `+` | [`DecimalMath.calculate`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #1-2 |
| 7.7-02 | 减法 `-` | [`DecimalMath.calculate`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #1-2 |
| 7.7-03 | 乘法 `*` | [`DecimalMath.calculate`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #1-2 |
| 7.7-04 | 除法 `/` | [`DecimalMath.calculate`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #1-2 |
| 7.7-05 | 取模 `%` | [`DecimalMath.calculate`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #3 |
| 7.7-06 | 幂运算 `^` | [`DecimalMath.power`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #2-3 · [`decimal-math`][t-decimal-math] #7-8 · [`portable.mjs`][t-portable.mjs] |
| 7.7-07 | 括号及嵌套括号 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2,13,16 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-08 | 一元正负号 | [`DecimalText._unaryNegative`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2-5 |
| 7.7-09 | 正确的运算优先级及结合性 | [`DecimalText._reduce`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2-3<br>乘幂右结合，负号、负指数分别覆盖 |
| 7.7-10 | `10+20` · 30 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #1 |
| 7.7-11 | `100-25` · 75 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #1 |
| 7.7-12 | `12*5` · 60 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #1 |
| 7.7-13 | `100/4` · 25 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #1 |
| 7.7-14 | `(10+5)*2` · 30 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-15 | `2^3` · 8 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-16 | `-5+12` · 7 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-17 | `1.5*2+3` · 6 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #2 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-18 | 输入表达式期间保留原始编辑文本 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #12,30 · [`number-editor`][t-number-editor] #9 |
| 7.7-19 | 按下 Enter 或失去焦点时执行计算 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #9-12 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-20 | 计算完成后显示格式化结果 | [`DecimalText.format`][s-DecimalText] | [`decimal-model`][t-decimal-model] #13 · [`quantities.mjs`][t-quantities.mjs] |
| 7.7-21 | 正确处理除零、括号不匹配、非法运算符及数值溢出 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #13-16 · [`quantities.mjs`][t-quantities.mjs] · [`portable.mjs`][t-portable.mjs] |
| 7.7-22 | 运算失败时保留上一次有效值，并提供错误反馈 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #3-5 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.7-23 | 限制表达式长度及嵌套深度 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #16 · [`decimal-model`][t-decimal-model] #40 · [`quantities.mjs`][t-quantities.mjs]<br>归一化表达式不超过 256 字节，括号不超过 16 层 |
| 7.7-24 | 使用专用数学表达式解析逻辑，禁止执行任意脚本或代码 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #17,19 · [`quantities.mjs`][t-quantities.mjs]<br>算符栈拒绝函数和脚本 |

### 7.8 数值范围及精度处理

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.8-01 | 支持最小值及最大值限制 | [`DecimalModel._fit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #14,42 |
| 7.8-02 | 支持无上下限模式 | [`DecimalModel._extent`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #28,36-37<br>无业务边界时限制在当前精度的可表示值内 |
| 7.8-03 | 支持整数、小数及指定精度模式 | [`DecimalText.spec`][s-DecimalText] | [`decimal-math`][t-decimal-math] #1,9 · [`decimal-text`][t-decimal-text] #18-19 · [`decimal-model`][t-decimal-model] #36-37 |
| 7.8-04 | 支持四舍五入、向上取整、向下取整及截断等舍入策略 | [`DecimalMath.increment`][s-DecimalMath] | [`decimal-math`][t-decimal-math] #4-5,11 · [`decimal-reference.mjs`][t-decimal-reference.mjs] |
| 7.8-05 | 支持步长对齐 | [`DecimalMath.align`][s-DecimalMath] | [`decimal-math`][t-decimal-math] #10 · [`decimal-model`][t-decimal-model] #23 |
| 7.8-06 | 避免连续进行 `0.1` 等小数步进时出现明显的浮点累计误差 | [`DecimalModel._step`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #18,43-44<br>连续 83 次独立提交，每步核对 |
| 7.8-07 | 正确处理极大值、极小值、溢出及下溢 | [`DecimalMath.ratio`][s-DecimalMath] | [`decimal-text`][t-decimal-text] #6,15 · [`decimal-math`][t-decimal-math] #2-4,12 · [`decimal-reference.mjs`][t-decimal-reference.mjs] |
| 7.8-08 | 正确处理动态修改 Minimum、Maximum 后的当前值 | [`DecimalModel.setRange`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #26,38-39 |
| 7.8-09 | 当最小值等于最大值时保持稳定的固定值状态 | [`DecimalModel.setRange`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #26-27 |
| 7.8-10 | 当最小值大于最大值时，应提供明确的配置错误处理 | [`DecimalModel.setRange`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #25 |
| 7.8-11 | 对 NaN、Infinity 等特殊数值提供明确的处理策略 | [`DecimalText.evaluate`][s-DecimalText] | [`decimal-text`][t-decimal-text] #17 · [`quantities.mjs`][t-quantities.mjs]<br>拒绝非有限值 |

### 7.9 输入校验模式

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.9-01 | 超出最大值时自动修正至最大值 | [`DecimalModel._fit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #14 · [`quantities.mjs`][t-quantities.mjs] |
| 7.9-02 | 低于最小值时自动修正至最小值 | [`DecimalModel._fit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #42 |
| 7.9-03 | 无效输入恢复至最近一次有效值 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #15 |
| 7.9-04 | 小数位数超出限制时按指定策略处理 | [`DecimalModel._fit`][s-DecimalModel] | [`decimal-text`][t-decimal-text] #19 · [`decimal-model`][t-decimal-model] #24 |
| 7.9-05 | 保留用户输入的原始文本 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #3-4 · [`quantities.mjs`][t-quantities.mjs] |
| 7.9-06 | 显示错误边框及错误提示 | [`NumberEditor._error`][s-NumberEditor] | [`number-editor`][t-number-editor] #33,47-48 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.9-07 | Value 保持最近一次有效值 | [`DecimalModel.commit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #3-4 · [`number-editor`][t-number-editor] #41 |
| 7.9-08 | 用户修正输入后自动清除错误状态 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #5,41 · [`number-editor`][t-number-editor] #48 |
| 7.9-09 | 阻止明确无效的输入 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #10,40 · [`quantities.mjs`][t-quantities.mjs] |
| 7.9-10 | 保留尚未完成但可能成为合法数字的中间编辑状态 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #2,11 · [`decimal-text`][t-decimal-text] #12-13 |
| 7.9-11 | 粘贴及表达式计算结果同样经过校验 | [`DecimalModel._parse`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #5-8,22 · [`quantities.mjs`][t-quantities.mjs] |

### 7.10 数值格式化

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.10-01 | 普通数字格式 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #23,28 |
| 7.10-02 | 固定小数位格式 | [`DecimalText._plain`][s-DecimalText] | [`decimal-text`][t-decimal-text] #22,28 |
| 7.10-03 | 千位分隔格式 | [`DecimalText._plain`][s-DecimalText] | [`decimal-text`][t-decimal-text] #21,25,29 |
| 7.10-04 | 百分比格式 | [`DecimalText.pattern`][s-DecimalText] | [`decimal-text`][t-decimal-text] #22 · [`quantities.mjs`][t-quantities.mjs]<br>50 对应 50% |
| 7.10-05 | 货币格式 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #21 · [`quantities.mjs`][t-quantities.mjs] |
| 7.10-06 | 科学计数法格式 | [`DecimalText._sci`][s-DecimalText] | [`decimal-text`][t-decimal-text] #26-27 |
| 7.10-07 | 前缀及后缀格式 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9,25 |
| 7.10-08 | 单位格式，例如 `px`、`%`、`kg`、`ms`、`°` | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #9,11,22,24 |
| 7.10-09 | 自定义格式字符串 | [`DecimalText.pattern`][s-DecimalText] | [`decimal-text`][t-decimal-text] #23-24,31 |
| 7.10-10 | 本地化数字格式 | [`DecimalText.format`][s-DecimalText] | [`decimal-text`][t-decimal-text] #25,29 · [`decimal-reference.mjs`][t-decimal-reference.mjs] |
| 7.10-11 | `1,234.50` · `1234.5` | [`DecimalText.editable`][s-DecimalText] | [`decimal-text`][t-decimal-text] #21,30 · [`quantities.mjs`][t-quantities.mjs] |
| 7.10-12 | `¥128.00` · `128` | [`DecimalText.editable`][s-DecimalText] | [`decimal-text`][t-decimal-text] #21 · [`quantities.mjs`][t-quantities.mjs] |
| 7.10-13 | `50%` · `50` | [`DecimalText.editable`][s-DecimalText] | [`decimal-text`][t-decimal-text] #22 · [`quantities.mjs`][t-quantities.mjs] |
| 7.10-14 | `120 px` · `120` | [`DecimalText.editable`][s-DecimalText] | [`decimal-text`][t-decimal-text] #22 · [`quantities.mjs`][t-quantities.mjs] |

### 7.11 数值提交机制

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.11-01 | 支持输入时实时更新 | [`DecimalModel.typed`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #12 |
| 7.11-02 | 支持按下 Enter 后提交 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #9-10 · [`quantities.mjs`][t-quantities.mjs] |
| 7.11-03 | 支持失去焦点后提交 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #12 · [`quantities.mjs`][t-quantities.mjs] |
| 7.11-04 | 支持显式调用提交方法 | [`DecimalModel.commit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #6-9 |
| 7.11-05 | 支持取消当前编辑 | [`DecimalModel.restore`][s-DecimalModel] | [`number-editor`][t-number-editor] #11 · [`decimal-model`][t-decimal-model] #31 · [`quantities.mjs`][t-quantities.mjs] |
| 7.11-06 | 支持恢复上一次有效值 | [`DecimalModel.restore`][s-DecimalModel] | [`number-editor`][t-number-editor] #11 · [`decimal-model`][t-decimal-model] #31 · [`quantities.mjs`][t-quantities.mjs] |
| 7.11-07 | 支持外部数据绑定更新 | [`DecimalModel.bind`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #29 · [`quantities.mjs`][t-quantities.mjs] |
| 7.11-08 | 正确处理编辑期间外部修改 Value 的情况 | [`DecimalModel.bind`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #30-33 |
| 7.11-09 | 避免 Text 与 Value 相互更新导致递归触发 | [`DecimalModel.bind`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #29-34 |
| 7.11-10 | 相同数值不应重复触发有效值变化事件 | [`DecimalModel._assign`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #9,34 |

### 7.12 视觉反馈及动画

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.12-01 | 鼠标悬停时边框颜色自然变化 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #44-45 |
| 7.12-02 | 获取焦点时显示焦点动画 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #46 · [`quantities.mjs`][t-quantities.mjs] |
| 7.12-03 | 步进按钮显示及隐藏时平滑过渡 | [`NumberEditor._buttons`][s-NumberEditor] | [`number-editor`][t-number-editor] #52-54 · [`quantities.mjs`][t-quantities.mjs] |
| 7.12-04 | 数值通过按钮或滚轮变化时，可提供轻微的方向性反馈 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #49-51 |
| 7.12-05 | 输入错误时显示错误边框、提示文本或轻微的错误反馈动画 | [`NumberEditor._error`][s-NumberEditor] | [`number-editor`][t-number-editor] #33,47 · [`quantities.mjs`][t-quantities.mjs] · [`portable.mjs`][t-portable.mjs] |
| 7.12-06 | 恢复有效输入后平滑退出错误状态 | [`NumberEditor._field`][s-NumberEditor] | [`number-editor`][t-number-editor] #48 |
| 7.12-07 | 支持正常、悬停、聚焦、编辑、只读、禁用、空值及错误状态 | [`NumberEditor.numberEditor`][s-NumberEditor] | [`number-editor`][t-number-editor] #28,33-37,42-48 · [`quantities.mjs`][t-quantities.mjs] · [`editors-win32.py`][t-editors-win32.py] |
| 7.12-08 | 数值变化动画不得干扰光标位置及文本选择 | [`NumberEditor._field`][s-NumberEditor] | [`quantities.mjs`][t-quantities.mjs]<br>动画和主题变化期间选区不变 |

### 7.13 事件支持

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 7.13-01 | ValueChanging：数值即将变化，允许取消 | [`DecimalModel.approve`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #6-8 |
| 7.13-02 | ValueChanged：有效数值发生变化 | [`DecimalModel._assign`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #8-9,34 |
| 7.13-03 | TextChanged：编辑文本发生变化 | [`DecimalModel.typed`][s-DecimalModel] | [`number-editor`][t-number-editor] #9 · [`decimal-model`][t-decimal-model] #2 |
| 7.13-04 | EditingStarted：开始编辑 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #2 |
| 7.13-05 | EditingCompleted：编辑完成 | [`NumberEditor.numberProposal`][s-NumberEditor] | [`number-editor`][t-number-editor] #12 |
| 7.13-06 | ValueCommitted：数值提交 | [`DecimalModel.commit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #8,43 · [`number-editor`][t-number-editor] #10 |
| 7.13-07 | EditCancelled：取消编辑 | [`DecimalModel.restore`][s-DecimalModel] | [`number-editor`][t-number-editor] #11 |
| 7.13-08 | ValidationFailed：校验失败 | [`DecimalModel._error`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #3,10,15 |
| 7.13-09 | ValidationSucceeded：校验成功 | [`DecimalModel.commit`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #8 |
| 7.13-10 | SpinStarted：开始步进 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #3,19 |
| 7.13-11 | SpinCompleted：步进结束 | [`NumberEditor._hold`][s-NumberEditor] | [`number-editor`][t-number-editor] #24-27,36-37 |
| 7.13-12 | MinimumReached：到达最小值 | [`DecimalModel._limits`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #19,26 · [`number-editor`][t-number-editor] #6 |
| 7.13-13 | MaximumReached：到达最大值 | [`DecimalModel._limits`][s-DecimalModel] | [`decimal-model`][t-decimal-model] #14,26 · [`number-editor`][t-number-editor] #8 |

## 8 完整实现所有 DataGrid（数据表格）

### 8.1 数据源及数据绑定

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.1-01 | 支持普通数组、列表、集合及可观察集合 | [`GridBinding.project`][s-GridBinding] [`GridBinding.notify`][s-GridBinding] | [`grid-binding`][t-grid-binding] #14-16,20-21 · [`grid-source`][t-grid-source] #1-5<br>标量数组、记录切片和按稳定键推送的属性通知。集合订阅由宿主接入 |
| 8.1-02 | 支持对象属性绑定 | [`GridBinding.project`][s-GridBinding] | [`grid-binding`][t-grid-binding] #2,4-7<br>对象、嵌套字段、数组下标和带转义的点号 |
| 8.1-03 | 支持嵌套属性路径 | [`GridBinding.project`][s-GridBinding] | [`grid-binding`][t-grid-binding] #2,4-7<br>对象、嵌套字段、数组下标和带转义的点号 |
| 8.1-04 | 支持动态数据结构 | [`GridBinding.discover`][s-GridBinding] | [`grid-binding`][t-grid-binding] #1-5,7<br>合并不同记录出现的字段，缺失值留空 |
| 8.1-05 | 支持字典及键值对数据 | [`GridBinding.pairs`][s-GridBinding] | [`grid-binding`][t-grid-binding] #17-19<br>扁平字典转换为键值行，转义与重排不影响标识 |
| 8.1-06 | 支持自动生成列 | [`GridBinding.discover`][s-GridBinding] | [`grid-binding`][t-grid-binding] #1-3<br>保留手工列，空槽用于自动列 |
| 8.1-07 | 支持手动定义列 | [`GridState.configure`][s-GridState] | [`grid-state`][t-grid-state] #3-6,15 · [`grid-binding`][t-grid-binding] #1-3 |
| 8.1-08 | 支持自动列与手动列混合使用 | [`GridBinding.discover`][s-GridBinding] | [`grid-binding`][t-grid-binding] #1-3<br>保留手工列，空槽用于自动列 |
| 8.1-09 | 支持单向及双向数据绑定 | [`GridBinding.patch`][s-GridBinding] [`GridBinding.notify`][s-GridBinding] | [`grid-binding`][t-grid-binding] #8-11,14-16<br>保留未修改字段和词法格式，单向列允许来源更新并拒绝回写 |
| 8.1-10 | 支持数据转换器及格式化器 | [`GridRules.convert`][s-GridRules] [`GridFormat.render`][s-GridFormat] | [`grid-binding`][t-grid-binding] #5-10 · [`grid-format`][t-grid-format] #1-9 |
| 8.1-11 | 支持数据源动态新增、删除、修改、移动及重置 | [`GridSource.insert`][s-GridSource] [`GridSource.move`][s-GridSource] [`GridSource.erase`][s-GridSource] [`GridState.put`][s-GridState] | [`grid-source`][t-grid-source] #1-5,12-16 · [`grid-state`][t-grid-state] #9-12 |
| 8.1-12 | 支持数据项属性变化后局部刷新 | [`GridBinding.notify`][s-GridBinding] [`GridState.invalidate`][s-GridState] | [`grid-binding`][t-grid-binding] #14-16 · [`grid-state`][t-grid-state] #9-12<br>相同值不重发，失效范围含物理行、列和修订号 |
| 8.1-13 | 支持数据源整体替换 | [`GridSource.replace`][s-GridSource] | [`grid-source`][t-grid-source] #6-14<br>拒绝坏记录或重复键，保留原数据 |
| 8.1-14 | 支持异步加载及增量加载 | [`GridPaging.resolve`][s-GridPaging] [`GridPaging.prefetch`][s-GridPaging] | [`grid-paging`][t-grid-paging] #8-10,13-19,201-204,21<br>令牌拒收迟到结果，尾部预取追加 |
| 8.1-15 | 支持空数据、加载中、加载失败及重试状态 | [`GridPaging.retry`][s-GridPaging] [`GridView.input`][s-GridView] | [`grid-actions`][t-grid-actions] #18-19 · [`grid-paging`][t-grid-paging] #11-14,202-204 · [`grid-source`][t-grid-source] #16<br>绘制空表、加载和失败帧，点击重试并更新令牌 |
| 8.1-16 | 数据刷新时尽可能保留选择项、当前单元格、滚动位置及列状态 | [`GridSource.replace`][s-GridSource] [`GridState.find`][s-GridState] | [`grid-source`][t-grid-source] #8-16 · [`grid-binding`][t-grid-binding] #13,18,20<br>按键复用原槽位，保留编辑、选择与滚动。键消失时修复焦点 |
| 8.1-17 | 支持通过稳定的数据项标识维护对应关系 | [`GridSource.replace`][s-GridSource] [`GridState.find`][s-GridState] | [`grid-source`][t-grid-source] #8-16 · [`grid-binding`][t-grid-binding] #13,18,20<br>按键复用原槽位，保留编辑、选择与滚动。键消失时修复焦点 |

### 8.2 完整列类型

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.2-01 | TextColumn · 普通文本展示及编辑 | [`GridEditor.open`][s-GridEditor] [`GridEdit.input`][s-GridEdit] | [`grid-templates`][t-grid-templates] #5-8 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-02 | NumberColumn · 数字展示及 NumberBox 编辑 | [`GridNumber.spin`][s-GridNumber] [`GridEditor.gridEditorInput`][s-GridEditor] | [`grid-editor`][t-grid-editor] #1,13-16,22-39 · [`workbook.mjs`][t-workbook.mjs]<br>沿用 NumberBox 的十进制计算，支持小数步长、键盘、滚轮、长按与边界禁用 |
| 8.2-03 | CheckBoxColumn · 布尔值及三态选择 | [`GridEditor.setValue`][s-GridEditor] [`GridPaint._indicator`][s-GridPaint] | [`grid-editor`][t-grid-editor] #8-9 · [`grid-view`][t-grid-view] #3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-04 | ComboBoxColumn · 下拉选择及可编辑选项 | [`GridEditor._choiceInput`][s-GridEditor] | [`grid-editor`][t-grid-editor] #2-3,17-21 · [`workbook.mjs`][t-workbook.mjs]<br>验证限定选项和可编辑选项 |
| 8.2-05 | DateColumn · 日期显示及日期选择 | [`GridEditor._pick`][s-GridEditor] | [`grid-editor`][t-grid-editor] #4-5,12 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-06 | TimeColumn · 时间显示及时间选择 | [`GridEditor._pick`][s-GridEditor] | [`grid-editor`][t-grid-editor] #6 |
| 8.2-07 | DateTimeColumn · 日期与时间编辑 | [`GridEditor._pick`][s-GridEditor] | [`grid-editor`][t-grid-editor] #7 |
| 8.2-08 | HyperlinkColumn · 超链接展示及点击 | [`GridPaint._body`][s-GridPaint] [`GridInput._invoke`][s-GridInput] | [`grid-actions`][t-grid-actions] #12 · [`grid-view`][t-grid-view] #3<br>返回链接命令，由应用控制打开目标 |
| 8.2-09 | ImageColumn · 图片加载及展示 | [`GridStyle.loadPicture`][s-GridStyle] [`GridPaint._picture`][s-GridPaint] | [`grid-actions`][t-grid-actions] #1-2 · [`grid-view`][t-grid-view] #3<br>接收宿主解码后的 RGBA 或 BGRA 像素，按可用尺寸缩放 |
| 8.2-10 | IconColumn · 图标展示 | [`GridPaint._symbol`][s-GridPaint] | [`grid-view`][t-grid-view] #3<br>图标编号与样式后备 |
| 8.2-11 | ButtonColumn · 行内操作按钮 | [`GridInput._invoke`][s-GridInput] | [`grid-actions`][t-grid-actions] #13-14<br>列按钮支持 Enter，禁用时不派发 |
| 8.2-12 | ToggleSwitchColumn · 开关状态编辑 | [`GridPaint._indicator`][s-GridPaint] [`GridEditor.setValue`][s-GridEditor] | [`grid-view`][t-grid-view] #3 · [`grid-editor`][t-grid-editor] #40-43 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-13 | ProgressColumn · 进度及状态展示 | [`GridPaint._meter`][s-GridPaint] | [`grid-view`][t-grid-view] #3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-14 | SliderColumn · 滑动数值调整 | [`GridInput._dragTo`][s-GridInput] [`GridEditor.setValue`][s-GridEditor] | [`grid-view`][t-grid-view] #3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-15 | RatingColumn · 评分展示及编辑 | [`GridPaint._rating`][s-GridPaint] [`GridEditor.setValue`][s-GridEditor] | [`grid-editor`][t-grid-editor] #10-11 · [`grid-view`][t-grid-view] #3 |
| 8.2-16 | TemplateColumn · 自定义显示及编辑模板 | [`GridTemplates.collect`][s-GridTemplates] [`GridTemplates.input`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #1-10<br>按模板编号交付显示与编辑区域，拒绝复用后的旧令牌 |
| 8.2-17 | SelectionColumn · 行选择复选框 | [`GridInput._cell`][s-GridInput] [`GridSelection.choose`][s-GridSelection] | [`grid-actions`][t-grid-actions] #15 · [`grid-view`][t-grid-view] #3 |
| 8.2-18 | IndexColumn · 自动行号 | [`GridPaint._body`][s-GridPaint] | [`grid-view`][t-grid-view] #3 · [`grid-paging`][t-grid-paging] #1-6 |
| 8.2-19 | ExpanderColumn · 行详情或层级展开 | [`GridInput._cell`][s-GridInput] [`GridDetails.show`][s-GridDetails] | [`grid-actions`][t-grid-actions] #16 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-20 | ActionColumn · 多个操作按钮及操作菜单 | [`GridActions.hit`][s-GridActions] [`GridMenu.apply`][s-GridMenu] | [`grid-actions`][t-grid-actions] #3-11,17<br>同一列最多并列三个操作，多项菜单支持键盘，数据变化后拒绝旧菜单命令 |
| 8.2-21 | 标题及标题模板 | [`GridTemplates.collect`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #1-3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-22 | 数据绑定路径 | [`GridBinding.setPath`][s-GridBinding] | [`grid-binding`][t-grid-binding] #1-7 |
| 8.2-23 | 显示模板及编辑模板 | [`GridTemplates.collect`][s-GridTemplates] [`GridTemplates.input`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #1-10<br>按模板编号交付显示与编辑区域，拒绝复用后的旧令牌 |
| 8.2-24 | 格式化与数据转换 | [`GridFormat.render`][s-GridFormat] [`GridRules.convert`][s-GridRules] | [`grid-format`][t-grid-format] #1-9 · [`grid-binding`][t-grid-binding] #8-10 |
| 8.2-25 | 宽度、最小宽度及最大宽度 | [`GridColumns.resize`][s-GridColumns] | [`grid-columns`][t-grid-columns] #1-4,7-8 · [`grid-input`][t-grid-input] #11-13 |
| 8.2-26 | 水平及垂直对齐 | [`GridRows.metrics`][s-GridRows] [`GridStyle._label`][s-GridStyle] | [`grid-columns`][t-grid-columns] #15 · [`grid-feedback`][t-grid-feedback] #1-3,6,10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-27 | 文本换行及省略 | [`GridRows.metrics`][s-GridRows] [`GridStyle._label`][s-GridStyle] | [`grid-columns`][t-grid-columns] #15 · [`grid-feedback`][t-grid-feedback] #1-3,6,10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-28 | Tooltip | [`GridView.gridViewWithTip`][s-GridView] | [`grid-templates`][t-grid-templates] #11-12 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-29 | 可见性 | [`GridColumns.show`][s-GridColumns] | [`grid-columns`][t-grid-columns] #10-13 |
| 8.2-30 | 只读状态 | [`GridState.editable`][s-GridState] | [`grid-state`][t-grid-state] #6-7 · [`grid-binding`][t-grid-binding] #14-16 |
| 8.2-31 | 排序、筛选及分组配置 | [`GridSort.set`][s-GridSort] [`GridFilter.apply`][s-GridFilter] [`GridSort.group`][s-GridSort] | [`grid-sort`][t-grid-sort] #1-4,7-9 · [`workbook.mjs`][t-workbook.mjs] |
| 8.2-32 | 是否允许调整尺寸 | [`GridColumns.resize`][s-GridColumns] | [`grid-columns`][t-grid-columns] #1-4,7-8 · [`grid-input`][t-grid-input] #11-13 |
| 8.2-33 | 是否允许拖动换位 | [`GridColumns.mayMove`][s-GridColumns] | [`grid-columns`][t-grid-columns] #9-12 · [`grid-input`][t-grid-input] #14-17 |
| 8.2-34 | 自定义样式及条件样式 | [`GridStyle.define`][s-GridStyle] [`GridStyle.decorate`][s-GridStyle] | [`grid-view`][t-grid-view] #1-3 · [`grid-templates`][t-grid-templates] #1-3 · [`workbook.mjs`][t-workbook.mjs]<br>可按值改变样式，保留权限、校验和合并标志 |
| 8.2-35 | 自定义校验规则 | [`GridColumns.templates`][s-GridColumns] [`GridEdit.reject`][s-GridEdit] | [`grid-templates`][t-grid-templates] #2 · [`grid-edit`][t-grid-edit] #7 · [`grid-rules`][t-grid-rules] #8-9<br>应用按校验编号处理，错误原因可以回送到原单元格 |

### 8.3 列宽及布局管理

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.3-01 | 固定像素宽度 | [`GridState.configure`][s-GridState] [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #1-4 |
| 8.3-02 | Auto 自动宽度 | [`GridColumns.measure`][s-GridColumns] [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #1,15<br>区分按内容、按标题和取两者较宽值 |
| 8.3-03 | SizeToCells 根据单元格内容计算 | [`GridColumns.measure`][s-GridColumns] [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #1,15<br>区分按内容、按标题和取两者较宽值 |
| 8.3-04 | SizeToHeader 根据列标题计算 | [`GridColumns.measure`][s-GridColumns] [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #1,15<br>区分按内容、按标题和取两者较宽值 |
| 8.3-05 | Star 按比例分配剩余空间 | [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #2-5 · [`grid-widths.mjs`][t-grid-widths.mjs] · [`workbook.mjs`][t-workbook.mjs]<br>连续扫描 421 个宽度，独立参考算法对照每一列的宽度和偏移 |
| 8.3-06 | Fill 填充剩余空间 | [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #2-5 · [`grid-widths.mjs`][t-grid-widths.mjs] · [`workbook.mjs`][t-workbook.mjs]<br>连续扫描 421 个宽度，独立参考算法对照每一列的宽度和偏移 |
| 8.3-07 | 拖动列边界实时调整列宽 | [`GridInput._dragTo`][s-GridInput] [`GridInput._cursor`][s-GridInput] [`GridView._drag`][s-GridView] | [`grid-input`][t-grid-input] #11-13,36 · [`workbook.mjs`][t-workbook.mjs] |
| 8.3-08 | 调整期间显示明确的鼠标指针及视觉反馈 | [`GridInput._dragTo`][s-GridInput] [`GridInput._cursor`][s-GridInput] [`GridView._drag`][s-GridView] | [`grid-input`][t-grid-input] #11-13,36 · [`workbook.mjs`][t-workbook.mjs] |
| 8.3-09 | 双击列边界自动适应内容宽度 | [`GridInput._tap`][s-GridInput] [`GridColumns.autoFit`][s-GridColumns] | [`grid-input`][t-grid-input] #39 |
| 8.3-10 | 支持一键调整所有列宽 | [`GridMenu.apply`][s-GridMenu] [`GridColumns.autoFit`][s-GridColumns] | [`grid-columns`][t-grid-columns] #15 · [`grid-menu`][t-grid-menu] #10 |
| 8.3-11 | 支持列最小宽度及最大宽度 | [`GridColumns.resize`][s-GridColumns] | [`grid-columns`][t-grid-columns] #7-8<br>联动时调整右邻列，独立调整时保持右邻列原值 |
| 8.3-12 | 窗口尺寸变化时自动重新分配比例宽度 | [`GridColumns.distribute`][s-GridColumns] | [`grid-columns`][t-grid-columns] #2-5 · [`grid-widths.mjs`][t-grid-widths.mjs] · [`workbook.mjs`][t-workbook.mjs]<br>连续扫描 421 个宽度，独立参考算法对照每一列的宽度和偏移 |
| 8.3-13 | 支持多列联动调整 | [`GridColumns.resize`][s-GridColumns] | [`grid-columns`][t-grid-columns] #7-8<br>联动时调整右邻列，独立调整时保持右邻列原值 |
| 8.3-14 | 支持列宽调整过程中保持其他列稳定 | [`GridColumns.resize`][s-GridColumns] | [`grid-columns`][t-grid-columns] #7-8<br>联动时调整右邻列，独立调整时保持右邻列原值 |
| 8.3-15 | 支持隐藏列及恢复隐藏列 | [`GridColumns.show`][s-GridColumns] | [`grid-columns`][t-grid-columns] #10-13 · [`grid-menu`][t-grid-menu] #11-12 · [`workbook.mjs`][t-workbook.mjs] |
| 8.3-16 | 支持列宽、顺序、可见性等布局状态保存及恢复 | [`GridColumns.save`][s-GridColumns] [`GridColumns.restore`][s-GridColumns] | [`grid-columns`][t-grid-columns] #6,13-14<br>校验标识，拒绝损坏的快照 |
| 8.3-17 | 正确处理高 DPI 缩放及像素对齐 | [`GridLayout.arrange`][s-GridLayout] [`Drawing._span`][s-Drawing] | [`grid-viewport.mjs`][t-grid-viewport.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`subpixel.mjs`][t-subpixel.mjs]<br>以用户最新要求为准。保留高 DPI 测试，取消强制设备像素对齐 |

### 8.4 列重新排序

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.4-01 | 拖动列标题调整列顺序 | [`GridColumns.move`][s-GridColumns] | [`grid-input`][t-grid-input] #15-17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.4-02 | 达到拖动阈值后才进入列拖动状态 | [`GridInput._beginDrag`][s-GridInput] | [`grid-input`][t-grid-input] #37-38 |
| 8.4-03 | 拖动时显示半透明列预览 | [`GridView._drag`][s-GridView] [`GridView._preview`][s-GridView] | [`grid-input`][t-grid-input] #14-16 · [`grid-motion`][t-grid-motion] #12-17 · [`workbook.mjs`][t-workbook.mjs]<br>半透明列、标题和两条预览值跟随指针，原位不重复显示 |
| 8.4-04 | 显示目标插入位置指示线 | [`GridView._drag`][s-GridView] [`GridView._preview`][s-GridView] | [`grid-input`][t-grid-input] #14-16 · [`grid-motion`][t-grid-motion] #12-17 · [`workbook.mjs`][t-workbook.mjs]<br>半透明列、标题和两条预览值跟随指针，原位不重复显示 |
| 8.4-05 | 相邻列平滑让位 | [`GridMotion.place`][s-GridMotion] | [`grid-motion`][t-grid-motion] #12-17 · [`workbook.mjs`][t-workbook.mjs]<br>取第 0、48、228 毫秒的列位置和取消后的位置 |
| 8.4-06 | 拖动至左右边缘时自动横向滚动 | [`GridInput._auto`][s-GridInput] | [`grid-input`][t-grid-input] #40-41 |
| 8.4-07 | 支持限制某些列不可移动 | [`GridColumns.mayMove`][s-GridColumns] | [`grid-columns`][t-grid-columns] #9,11,16 · [`grid-input`][t-grid-input] #14 |
| 8.4-08 | 支持冻结列与普通列之间的移动规则配置 | [`GridColumns.mayMove`][s-GridColumns] | [`grid-columns`][t-grid-columns] #9,11,16 · [`grid-input`][t-grid-input] #14 |
| 8.4-09 | 按下 Esc 可取消拖动并恢复原顺序 | [`GridInput.cancel`][s-GridInput] | [`grid-input`][t-grid-input] #17,41 · [`grid-motion`][t-grid-motion] #16-17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.4-10 | 重新排序后保留对应列的数据绑定、编辑状态及选择关系 | [`GridColumns.move`][s-GridColumns] [`GridState.reindex`][s-GridState] | [`grid-columns`][t-grid-columns] #11-12,17 · [`workbook.mjs`][t-workbook.mjs]<br>数据、编辑列和选择位保留物理标识 |
| 8.4-11 | 正确区分列拖动、点击排序及调整列宽操作 | [`GridInput._release`][s-GridInput] | [`grid-input`][t-grid-input] #11-20,36-39 · [`workbook.mjs`][t-workbook.mjs] |

### 8.5 冻结行与冻结列

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.5-01 | 支持冻结左侧列 | [`GridLayout.freeze`][s-GridLayout] | [`grid-layout`][t-grid-layout] #1-3,6-7 · [`grid-menu`][t-grid-menu] #7-8 |
| 8.5-02 | 支持冻结右侧列 | [`GridLayout.freeze`][s-GridLayout] | [`grid-layout`][t-grid-layout] #1-3,6-7 · [`grid-menu`][t-grid-menu] #7-8 |
| 8.5-03 | 支持同时冻结左右两侧列 | [`GridLayout.freeze`][s-GridLayout] | [`grid-layout`][t-grid-layout] #1-3,6-7 · [`grid-menu`][t-grid-menu] #7-8 |
| 8.5-04 | 支持冻结顶部行及底部行 | [`GridLayout.freeze`][s-GridLayout] | [`grid-layout`][t-grid-layout] #1-3,6-7 · [`grid-menu`][t-grid-menu] #7-8 |
| 8.5-05 | 支持固定列标题及行标题 | [`GridHeader._draw`][s-GridHeader] [`GridPaint._gutter`][s-GridPaint] | [`grid-layout`][t-grid-layout] #4-7 · [`workbook.mjs`][t-workbook.mjs] |
| 8.5-06 | 支持动态修改冻结数量 | [`GridLayout.freeze`][s-GridLayout] [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #7-8 · [`workbook.mjs`][t-workbook.mjs] |
| 8.5-07 | 冻结区域与普通区域之间显示适当的分隔线或阴影 | [`GridView._pins`][s-GridView] | [`grid-view`][t-grid-view] #1-3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.5-08 | 横向滚动时冻结列保持固定 | [`GridLayout.scroll`][s-GridLayout] [`GridLayout.hit`][s-GridLayout] | [`grid-layout`][t-grid-layout] #6-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.5-09 | 纵向滚动时冻结行保持固定 | [`GridLayout.scroll`][s-GridLayout] [`GridLayout.hit`][s-GridLayout] | [`grid-layout`][t-grid-layout] #6-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.5-10 | 冻结区域与普通区域的行高、列宽及内容位置保持同步 | [`GridLayout.cellBox`][s-GridLayout] | [`grid-layout`][t-grid-layout] #6-8,11-14 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |
| 8.5-11 | 正确处理冻结区域中的选择、编辑、排序、拖动及命中测试 | [`GridLayout.hit`][s-GridLayout] [`GridInput.input`][s-GridInput] | [`grid-input`][t-grid-input] #7-20 · [`grid-layout`][t-grid-layout] #3-7 · [`workbook.mjs`][t-workbook.mjs]<br>覆盖冻结区域内命中、分区移动规则与工作表实操 |
| 8.5-12 | 当冻结区域过大时提供合理的尺寸限制及剩余视口处理 | [`GridLayout._pins`][s-GridLayout] | [`grid-layout`][t-grid-layout] #15-17,22<br>缩小视口后先保留可用的滚动区域 |

### 8.6 行管理

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.6-01 | 支持固定行高 | [`GridRows.configure`][s-GridRows] [`GridRows.resize`][s-GridRows] | [`grid-layout`][t-grid-layout] #1,11-12 · [`grid-feedback`][t-grid-feedback] #7-9 |
| 8.6-02 | 支持根据内容自动计算行高 | [`GridLayout.fitStyled`][s-GridLayout] [`GridRows.measure`][s-GridRows] | [`grid-layout`][t-grid-layout] #13-14 · [`grid-feedback`][t-grid-feedback] #1,6-9<br>测量可见行与缓冲行，列宽或字号变化后更新 |
| 8.6-03 | 支持最小及最大行高 | [`GridRows.configure`][s-GridRows] [`GridRows.resize`][s-GridRows] | [`grid-layout`][t-grid-layout] #1,11-12 · [`grid-feedback`][t-grid-feedback] #7-9 |
| 8.6-04 | 支持手动拖动调整行高 | [`GridInput._dragTo`][s-GridInput] | [`grid-input`][t-grid-input] #21-22 |
| 8.6-05 | 支持双击行边界自动适应内容 | [`GridInput._tap`][s-GridInput] | [`grid-input`][t-grid-input] #47 |
| 8.6-06 | 支持交替行背景 | [`GridStyle.rowColor`][s-GridStyle] | [`grid-feedback`][t-grid-feedback] #3,5 · [`workbook.mjs`][t-workbook.mjs] |
| 8.6-07 | 支持行号显示 | [`GridPaint._gutter`][s-GridPaint] | [`grid-view`][t-grid-view] #1-3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.6-08 | 支持行标题及自定义行标题模板 | [`GridTemplates.collect`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #14 |
| 8.6-09 | 支持行选中、悬停、编辑及错误状态 | [`GridStyle.rowColor`][s-GridStyle] [`GridPaint._gutter`][s-GridPaint] | [`grid-input`][t-grid-input] #32-35 · [`grid-feedback`][t-grid-feedback] #11-12 · [`workbook.mjs`][t-workbook.mjs] |
| 8.6-10 | 支持行新增、插入、删除及复制 | [`GridSource.insert`][s-GridSource] [`GridHistory.erase`][s-GridHistory] | [`grid-source`][t-grid-source] #1-2,14-16 · [`grid-edit`][t-grid-edit] #23-29 · [`workbook.mjs`][t-workbook.mjs] |
| 8.6-11 | 支持新增行占位符 | [`GridBands._empty`][s-GridBands] | [`grid-input`][t-grid-input] #45 · [`workbook.mjs`][t-workbook.mjs] |
| 8.6-12 | 支持行拖动排序 | [`GridInput.dropRows`][s-GridInput] | [`grid-input`][t-grid-input] #23-25 · [`grid-source`][t-grid-source] #3-5 |
| 8.6-13 | 支持多行同时拖动 | [`GridInput.dropRows`][s-GridInput] | [`grid-input`][t-grid-input] #23-25 · [`grid-source`][t-grid-source] #3-5 |
| 8.6-14 | 支持行拖动目标指示及边缘自动滚动 | [`GridInput._auto`][s-GridInput] [`GridView._drag`][s-GridView] | [`grid-input`][t-grid-input] #24-27,40 |
| 8.6-15 | 支持行级右键菜单 | [`GridMenu.open`][s-GridMenu] | [`grid-menu`][t-grid-menu] #17-20 · [`workbook.mjs`][t-workbook.mjs] |
| 8.6-16 | 支持只读行、禁用行及不可选择行 | [`GridState.setFlags`][s-GridState] | [`grid-input`][t-grid-input] #48 · [`grid-edit`][t-grid-edit] #37 · [`grid-selection`][t-grid-selection] #11 |
| 8.6-17 | 支持自定义行样式及条件格式 | [`GridStyle.row`][s-GridStyle] [`GridStyle.decorate`][s-GridStyle] | [`grid-feedback`][t-grid-feedback] #2-5 |

### 8.7 单元格功能

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.7-01 | 支持单元格独立选择及聚焦 | [`GridSelection.choose`][s-GridSelection] [`GridSelection.focus`][s-GridSelection] | [`grid-selection`][t-grid-selection] #1,3,5-6,18 |
| 8.7-02 | 支持文本、图片、图标及自定义控件 | [`GridPaint._body`][s-GridPaint] [`GridTemplates.collect`][s-GridTemplates] | [`grid-actions`][t-grid-actions] #1-2 · [`grid-view`][t-grid-view] #3 · [`grid-templates`][t-grid-templates] #1-3 |
| 8.7-03 | 支持独立背景、前景、边框及字体设置 | [`GridStyle.define`][s-GridStyle] [`GridStyle.paint`][s-GridStyle] | [`grid-feedback`][t-grid-feedback] #2-4 |
| 8.7-04 | 支持单元格内边距及内容对齐 | [`GridStyle.define`][s-GridStyle] [`GridStyle.paint`][s-GridStyle] | [`grid-feedback`][t-grid-feedback] #2-4 |
| 8.7-05 | 支持自动换行 | [`GridRows.textHeight`][s-GridRows] [`GridStyle._label`][s-GridStyle] | [`grid-layout`][t-grid-layout] #13-14 · [`grid-feedback`][t-grid-feedback] #1,6 |
| 8.7-06 | 支持文本溢出省略 | [`GridView._tip`][s-GridView] [`GridStyle._label`][s-GridStyle] | [`grid-feedback`][t-grid-feedback] #10 · [`grid-templates`][t-grid-templates] #11-12 · [`workbook.mjs`][t-workbook.mjs]<br>由宿主文本控件处理省略，悬停命中完整文本 |
| 8.7-07 | 内容被截断时自动显示完整内容 Tooltip | [`GridView._tip`][s-GridView] [`GridStyle._label`][s-GridStyle] | [`grid-feedback`][t-grid-feedback] #10 · [`grid-templates`][t-grid-templates] #11-12 · [`workbook.mjs`][t-workbook.mjs]<br>由宿主文本控件处理省略，悬停命中完整文本 |
| 8.7-08 | 支持单元格提示信息 | [`GridView.gridViewWithTip`][s-GridView] | [`grid-templates`][t-grid-templates] #11-12 · [`grid-feedback`][t-grid-feedback] #11 · [`workbook.mjs`][t-workbook.mjs] |
| 8.7-09 | 支持只读、禁用、错误及编辑状态 | [`GridState.setFlags`][s-GridState] [`GridPaint._surface`][s-GridPaint] | [`grid-state`][t-grid-state] #6-7 · [`grid-feedback`][t-grid-feedback] #11-12 · [`grid-edit`][t-grid-edit] #20-22 |
| 8.7-10 | 支持条件格式、数据条及状态图标 | [`GridStyle.decorate`][s-GridStyle] [`GridPaint._symbol`][s-GridPaint] | [`grid-feedback`][t-grid-feedback] #2-4 · [`grid-view`][t-grid-view] #3 |
| 8.7-11 | 支持自定义渲染 | [`GridTemplates.gridTemplateBox`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #1-6 |
| 8.7-12 | 支持单元格跨行、跨列合并 | [`GridState.merge`][s-GridState] [`GridState.unmerge`][s-GridState] | [`grid-layout`][t-grid-layout] #17-21 · [`grid-templates`][t-grid-templates] #9-10 |
| 8.7-13 | 合并后正确处理选择、导航、编辑、复制及滚动 | [`GridState.origin`][s-GridState] [`GridPaint._spanOutline`][s-GridPaint] | [`grid-selection`][t-grid-selection] #19-20 · [`grid-navigation`][t-grid-navigation] #16-17 · [`grid-edit`][t-grid-edit] #38-39 · [`grid-clipboard`][t-grid-clipboard] #16-17 · [`grid-view`][t-grid-view] #2,4 |
| 8.7-14 | 合并区域跨越冻结边界或虚拟化边界时，应采用明确、一致的处理规则 | [`GridState.merge`][s-GridState] [`GridPaint._merged`][s-GridPaint] | [`grid-layout`][t-grid-layout] #17-21 · [`grid-view`][t-grid-view] #2,4<br>拒绝跨冻结分区合并，滚出原点后按视口裁剪绘制 |

### 8.8 选择模式

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.8-01 | Cell：单元格选择 | [`GridSelection.configure`][s-GridSelection] | [`grid-selection`][t-grid-selection] #15 |
| 8.8-02 | FullRow：整行选择 | [`GridSelection.configure`][s-GridSelection] | [`grid-selection`][t-grid-selection] #16-17 |
| 8.8-03 | FullColumn：整列选择 | [`GridSelection.configure`][s-GridSelection] | [`grid-selection`][t-grid-selection] #21 · [`grid-input`][t-grid-input] #43 |
| 8.8-04 | CellOrRowHeader：单元格与行标题选择 | [`GridSelection.configure`][s-GridSelection] | [`grid-selection`][t-grid-selection] #19-20 |
| 8.8-05 | Mixed：混合选择 | [`GridSelection.choose`][s-GridSelection] | [`grid-selection`][t-grid-selection] #1-5,7-8 |
| 8.8-06 | None：禁止选择 | [`GridSelection.focus`][s-GridSelection] | [`grid-selection`][t-grid-selection] #5,18 |
| 8.8-07 | Single：单选 | [`GridSelection.configure`][s-GridSelection] | [`grid-selection`][t-grid-selection] #15 |
| 8.8-08 | Multiple：多选 | [`GridSelection.configure`][s-GridSelection] | [`grid-selection`][t-grid-selection] #16-17 |
| 8.8-09 | Extended：扩展选择 | [`GridSelection.choose`][s-GridSelection] | [`grid-selection`][t-grid-selection] #1-5,7-8 |
| 8.8-10 | 单击选择当前单元格或行 | [`GridSelection.choose`][s-GridSelection] | [`grid-input`][t-grid-input] #1-2,42 |
| 8.8-11 | Ctrl + 单击追加或取消选择 | [`GridSelection.range`][s-GridSelection] | [`grid-selection`][t-grid-selection] #3-4,16-17 · [`grid-input`][t-grid-input] #5 |
| 8.8-12 | Shift + 单击选择连续范围 | [`GridSelection.choose`][s-GridSelection] | [`grid-selection`][t-grid-selection] #1-5,7-8 |
| 8.8-13 | Ctrl + Shift + 单击扩展已有选择区域 | [`GridSelection.range`][s-GridSelection] | [`grid-selection`][t-grid-selection] #3-4,16-17 · [`grid-input`][t-grid-input] #5 |
| 8.8-14 | 鼠标按住拖动选择矩形区域 | [`GridInput._dragTo`][s-GridInput] | [`grid-input`][t-grid-input] #7,46 |
| 8.8-15 | 拖动超出视口时自动滚动 | [`GridInput._auto`][s-GridInput] | [`grid-input`][t-grid-input] #26-27 |
| 8.8-16 | 支持跨冻结区域选择 | [`GridInput._dragTo`][s-GridInput] | [`grid-input`][t-grid-input] #7,46 |
| 8.8-17 | 点击行标题选择整行 | [`GridInput._tap`][s-GridInput] | [`grid-input`][t-grid-input] #23 · [`grid-selection`][t-grid-selection] #7 |
| 8.8-18 | 点击列标题选择整列，可与排序模式独立配置 | [`GridInput._tap`][s-GridInput] | [`grid-input`][t-grid-input] #18,43 |
| 8.8-19 | 点击左上角全选区域选择全部可选内容 | [`GridSelection.all`][s-GridSelection] | [`grid-input`][t-grid-input] #28-29 · [`grid-selection`][t-grid-selection] #11 |
| 8.8-20 | 点击空白区域可按配置取消选择 | [`GridInput._tap`][s-GridInput] | [`grid-input`][t-grid-input] #44 |
| 8.8-21 | 右键点击已选区域时保留当前多选状态 | [`GridSelection.choose`][s-GridSelection] | [`grid-input`][t-grid-input] #6 · [`grid-selection`][t-grid-selection] #5 |
| 8.8-22 | 支持当前单元格 | [`GridSelection.focus`][s-GridSelection] | [`grid-selection`][t-grid-selection] #2,5,18-19 · [`grid-navigation`][t-grid-navigation] #12 |
| 8.8-23 | 支持当前行及当前列 | [`GridSelection.focus`][s-GridSelection] | [`grid-selection`][t-grid-selection] #2,5,18-19 · [`grid-navigation`][t-grid-navigation] #12 |
| 8.8-24 | 支持选择锚点 | [`GridSelection.focus`][s-GridSelection] | [`grid-selection`][t-grid-selection] #2,5,18-19 · [`grid-navigation`][t-grid-navigation] #12 |
| 8.8-25 | 支持多个不连续选择区域 | [`GridSelection.range`][s-GridSelection] | [`grid-selection`][t-grid-selection] #3-4,16-17 · [`grid-input`][t-grid-input] #5 |
| 8.8-26 | 支持选择范围边框 | [`GridSelection.border`][s-GridSelection] [`GridPaint._outline`][s-GridPaint] | [`grid-selection`][t-grid-selection] #2 · [`grid-view`][t-grid-view] #4 · [`workbook.mjs`][t-workbook.mjs] |
| 8.8-27 | 支持选中行、选中列及选中单元格集合 | [`GridSelection.collect`][s-GridSelection] | [`grid-selection`][t-grid-selection] #9-10 |
| 8.8-28 | 支持全选、取消全选及反选 | [`GridSelection.all`][s-GridSelection] [`GridSelection.check`][s-GridSelection] | [`grid-selection`][t-grid-selection] #4,7-8,11-14 · [`grid-input`][t-grid-input] #28-29 |
| 8.8-29 | 支持表头复选框的全选、未选中及部分选中状态 | [`GridSelection.all`][s-GridSelection] [`GridSelection.check`][s-GridSelection] | [`grid-selection`][t-grid-selection] #4,7-8,11-14 · [`grid-input`][t-grid-input] #28-29 |
| 8.8-30 | 排序及筛选后按数据项标识维护选择关系 | [`GridState.find`][s-GridState] [`GridSelection.contains`][s-GridSelection] | [`grid-sort`][t-grid-sort] #4 · [`grid-filter`][t-grid-filter] #25-26 · [`grid-source`][t-grid-source] #9-10 |
| 8.8-31 | 数据删除后自动修正无效选择 | [`GridSource.erase`][s-GridSource] | [`grid-source`][t-grid-source] #10-16 |
| 8.8-32 | 区分当前焦点与选中状态 | [`GridSelection.focus`][s-GridSelection] | [`grid-selection`][t-grid-selection] #5,18 |
| 8.8-33 | 支持配置全选作用范围，包括当前页、当前筛选结果及全部数据 | [`GridSelection.all`][s-GridSelection] [`GridSelection.check`][s-GridSelection] | [`grid-selection`][t-grid-selection] #4,7-8,11-14 · [`grid-input`][t-grid-input] #28-29 |

### 8.9 键盘导航

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.9-01 | ↑ / ↓ · 移动至上一行或下一行 | [`GridNavigation.destination`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #2-3,6-7,16-17 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] |
| 8.9-02 | ← / → · 移动至相邻单元格 | [`GridNavigation.destination`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #2-3,6-7,16-17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-03 | Tab · 移动至下一个可编辑单元格 | [`GridNavigation._linear`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #4-5,9 · [`grid-editor`][t-grid-editor] #15 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] · [`portable.mjs`][t-portable.mjs] |
| 8.9-04 | Shift + Tab · 移动至上一个可编辑单元格 | [`GridNavigation._linear`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #4-5,9 · [`grid-editor`][t-grid-editor] #15 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] |
| 8.9-05 | Enter · 提交编辑并移动至下一行 | [`GridNavigation.intent`][s-GridNavigation] [`GridNavigation.navigate`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #7,22,25 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-06 | Shift + Enter · 提交编辑并移动至上一行 | [`GridNavigation.intent`][s-GridNavigation] [`GridNavigation.navigate`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #7,22,25 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-07 | Home · 移动至当前行首个可见单元格 | [`GridNavigation.destination`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #23-26<br>合并列末端回到合并区域起始格 |
| 8.9-08 | End · 移动至当前行最后一个可见单元格 | [`GridNavigation.destination`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #23-26<br>合并列末端回到合并区域起始格 |
| 8.9-09 | Ctrl + Home · 移动至表格起始位置 | [`GridNavigation.destination`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #1,8 · [`grid-input`][t-grid-input] #30 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-10 | Ctrl + End · 移动至表格末尾 | [`GridNavigation.destination`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #1,8 · [`grid-input`][t-grid-input] #30 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-11 | PageUp / PageDown · 向上或向下移动一个视口 | [`GridNavigation._page`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #2,10-11 |
| 8.9-12 | Shift + 方向键 · 扩展选择范围 | [`GridNavigation.navigate`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #12 · [`grid-selection`][t-grid-selection] #1-2 |
| 8.9-13 | Ctrl + 方向键 · 跳转至数据区域边界 | [`GridNavigation._axis`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #13-15 |
| 8.9-14 | Ctrl + A · 全选 | [`GridNavigation.intent`][s-GridNavigation] [`GridSelection.all`][s-GridSelection] | [`grid-navigation`][t-grid-navigation] #18 · [`grid-selection`][t-grid-selection] #11-14 |
| 8.9-15 | Ctrl + C · 复制 | [`GridNavigation.intent`][s-GridNavigation] [`GridClipboard.paste`][s-GridClipboard] | [`grid-navigation`][t-grid-navigation] #18 · [`grid-clipboard`][t-grid-clipboard] #1-14 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] |
| 8.9-16 | Ctrl + X · 剪切 | [`GridNavigation.intent`][s-GridNavigation] [`GridClipboard.paste`][s-GridClipboard] | [`grid-navigation`][t-grid-navigation] #18 · [`grid-clipboard`][t-grid-clipboard] #1-14 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-17 | Ctrl + V · 粘贴 | [`GridNavigation.intent`][s-GridNavigation] [`GridClipboard.paste`][s-GridClipboard] | [`grid-navigation`][t-grid-navigation] #18 · [`grid-clipboard`][t-grid-clipboard] #1-14 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] |
| 8.9-18 | Ctrl + Z · 撤销 | [`GridNavigation.intent`][s-GridNavigation] [`GridHistory.undo`][s-GridHistory] [`GridHistory.redo`][s-GridHistory] | [`grid-navigation`][t-grid-navigation] #19 · [`grid-history`][t-grid-history] #3-9 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] · [`portable.mjs`][t-portable.mjs] |
| 8.9-19 | Ctrl + Y · 重做 | [`GridNavigation.intent`][s-GridNavigation] [`GridHistory.undo`][s-GridHistory] [`GridHistory.redo`][s-GridHistory] | [`grid-navigation`][t-grid-navigation] #19 · [`grid-history`][t-grid-history] #3-9 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-20 | Ctrl + F · 查找 | [`GridNavigation.intent`][s-GridNavigation] [`GridPanel.beginFind`][s-GridPanel] | [`grid-input`][t-grid-input] #31 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-21 | F2 · 开始编辑 | [`GridNavigation.intent`][s-GridNavigation] [`GridEditor.open`][s-GridEditor] | [`grid-navigation`][t-grid-navigation] #19 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] · [`portable.mjs`][t-portable.mjs] |
| 8.9-22 | Esc · 取消编辑或关闭当前弹出层 | [`GridEditor.gridEditorInput`][s-GridEditor] [`GridMenu.input`][s-GridMenu] | [`grid-editor`][t-grid-editor] #12 · [`grid-menu`][t-grid-menu] #13 · [`workbook.mjs`][t-workbook.mjs] · [`android.py`][t-android.py] |
| 8.9-23 | Delete · 清空选中内容或删除选中行 | [`GridNavigation.intent`][s-GridNavigation] [`GridClipboard.erase`][s-GridClipboard] | [`grid-navigation`][t-grid-navigation] #20 · [`grid-clipboard`][t-grid-clipboard] #13-14<br>由应用选择清空或删除策略，采购清单默认清空 |
| 8.9-24 | Space · 切换复选框或选择状态 | [`GridInput._keys`][s-GridInput] [`GridEditor.setValue`][s-GridEditor] | [`grid-navigation`][t-grid-navigation] #20 · [`grid-actions`][t-grid-actions] #12,16 · [`grid-editor`][t-grid-editor] #8-9,40-43 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-25 | 导航时自动跳过隐藏、禁用及不可用单元格 | [`GridNavigation._valid`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #3-6 |
| 8.9-26 | 当前单元格超出视口时自动滚动至可见位置 | [`GridLayout.reveal`][s-GridLayout] | [`grid-navigation`][t-grid-navigation] #8 · [`grid-layout`][t-grid-layout] #9-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-27 | 编辑状态下优先保留编辑器自身的标准快捷键行为 | [`GridNavigation.intent`][s-GridNavigation] [`GridEditor.gridEditorInput`][s-GridEditor] | [`grid-navigation`][t-grid-navigation] #21-22 · [`grid-editor`][t-grid-editor] #2-7,22-26 · [`workbook.mjs`][t-workbook.mjs] |
| 8.9-28 | 正确处理首行、末行、首列及末列边界 | [`GridNavigation.navigate`][s-GridNavigation] | [`grid-navigation`][t-grid-navigation] #2,8-11 · [`workbook.mjs`][t-workbook.mjs] |

### 8.10 单元格编辑

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.10-01 | 单击进入编辑 | [`GridInput._cell`][s-GridInput] | [`grid-input`][t-grid-input] #42 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-02 | 双击进入编辑 | [`GridInput._twice`][s-GridInput] [`GridInput._cell`][s-GridInput] [`Window.pointerClicks`][s-Window] | [`grid-input`][t-grid-input] #2-4 · [`pointer-clicks`][t-pointer-clicks] #1-4 · [`pointer-series.mjs`][t-pointer-series.mjs] · [`pointer-series-win32.py`][t-pointer-series-win32.py] · [`gtk.py`][t-gtk.py] · [`android.py`][t-android.py] |
| 8.10-03 | 按下 F2 进入编辑 | [`GridEditor.open`][s-GridEditor] | [`grid-navigation`][t-grid-navigation] #19 · [`workbook.mjs`][t-workbook.mjs] · [`catalogue.mjs`][t-catalogue.mjs] |
| 8.10-04 | 直接输入字符进入编辑并替换原有内容 | [`GridInput._input`][s-GridInput] [`GridEditor.readDraft`][s-GridEditor] | [`workbook.mjs`][t-workbook.mjs] · [`workbook-win32.py`][t-workbook-win32.py]<br>聚焦格直接键入，Esc 恢复原值 |
| 8.10-05 | 通过程序主动进入编辑 | [`GridEdit.begin`][s-GridEdit] | [`grid-edit`][t-grid-edit] #1-4 |
| 8.10-06 | 支持整表、整列、整行及单个单元格的只读限制 | [`GridState.editable`][s-GridState] [`GridEdit.request`][s-GridEdit] | [`grid-edit`][t-grid-edit] #20,36-37 · [`grid-binding`][t-grid-binding] #14 · [`grid-state`][t-grid-state] #6-7 |
| 8.10-07 | TextBox | [`GridEditor._field`][s-GridEditor] | [`grid-editor`][t-grid-editor] #44 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-08 | NumberBox | [`GridNumber.spin`][s-GridNumber] | [`grid-editor`][t-grid-editor] #22-39 · [`workbook.mjs`][t-workbook.mjs] · [`portable.mjs`][t-portable.mjs] |
| 8.10-09 | CheckBox | [`GridEditor.setValue`][s-GridEditor] | [`grid-editor`][t-grid-editor] #8-9 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-10 | ComboBox | [`GridEditor._choiceInput`][s-GridEditor] | [`grid-editor`][t-grid-editor] #2-3,17-21 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-11 | DatePicker | [`GridEditor._pick`][s-GridEditor] | [`grid-editor`][t-grid-editor] #4-7,12 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-12 | TimePicker | [`GridEditor._pick`][s-GridEditor] | [`grid-editor`][t-grid-editor] #4-7,12 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-13 | ToggleSwitch | [`GridEditor.setValue`][s-GridEditor] | [`grid-editor`][t-grid-editor] #40-43 |
| 8.10-14 | Slider | [`GridInput._dragTo`][s-GridInput] [`GridEditor.setValue`][s-GridEditor] | [`grid-view`][t-grid-view] #3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-15 | 自定义编辑器 | [`GridTemplates.input`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #5-8 |
| 8.10-16 | 开始编辑前检查编辑权限 | [`GridState.editable`][s-GridState] [`GridEdit.request`][s-GridEdit] | [`grid-edit`][t-grid-edit] #20,36-37 · [`grid-binding`][t-grid-binding] #14 · [`grid-state`][t-grid-state] #6-7 |
| 8.10-17 | 保存原始数据及原始显示状态 | [`GridEdit.approve`][s-GridEdit] | [`grid-edit`][t-grid-edit] #2-5,13-14 · [`grid-editor`][t-grid-editor] #2 |
| 8.10-18 | 创建编辑器并设置初始值 | [`GridEdit.approve`][s-GridEdit] | [`grid-edit`][t-grid-edit] #2-5,13-14 · [`grid-editor`][t-grid-editor] #2 |
| 8.10-19 | 正确设置编辑焦点及光标位置 | [`GridEditor._field`][s-GridEditor] | [`grid-edit`][t-grid-edit] #2 · [`workbook.mjs`][t-workbook.mjs] · [`workbook-win32.py`][t-workbook-win32.py] |
| 8.10-20 | 编辑过程中执行必要的输入校验 | [`GridEdit.input`][s-GridEdit] | [`grid-edit`][t-grid-edit] #3-4,21 · [`grid-editor`][t-grid-editor] #14-16 |
| 8.10-21 | 提交前执行数据转换及完整校验 | [`GridEdit.prepare`][s-GridEdit] [`GridEdit.accept`][s-GridEdit] | [`grid-edit`][t-grid-edit] #3-8,11-14,39 · [`grid-rules`][t-grid-rules] #1-7 · [`portable.mjs`][t-portable.mjs] |
| 8.10-22 | 校验成功后更新数据源 | [`GridEdit.prepare`][s-GridEdit] [`GridEdit.accept`][s-GridEdit] | [`grid-edit`][t-grid-edit] #3-8,11-14,39 · [`grid-rules`][t-grid-rules] #1-7 |
| 8.10-23 | 提交完成后恢复显示模板 | [`GridTemplates.collect`][s-GridTemplates] [`GridEditor.submit`][s-GridEditor] | [`grid-templates`][t-grid-templates] #5-9 · [`grid-editor`][t-grid-editor] #15-16 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-24 | 取消编辑时恢复原始值 | [`GridEdit.cancel`][s-GridEdit] | [`grid-edit`][t-grid-edit] #13-16 · [`grid-editor`][t-grid-editor] #31-32 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-25 | 支持编辑开始、提交及结束事件取消 | [`GridEdit.approve`][s-GridEdit] [`GridEdit.veto`][s-GridEdit] [`GridEdit.cancel`][s-GridEdit] | [`grid-edit`][t-grid-edit] #1,5,13-14 |
| 8.10-26 | 支持单元格级及整行级编辑事务 | [`GridEdit.prepare`][s-GridEdit] [`GridBatch.validateRow`][s-GridBatch] | [`grid-edit`][t-grid-edit] #2-14 |
| 8.10-27 | 支持新增行提交及取消 | [`GridEdit.insert`][s-GridEdit] [`GridHistory.undo`][s-GridHistory] | [`grid-edit`][t-grid-edit] #15-17,23-24 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-28 | 支持异步提交、提交中状态及失败恢复 | [`GridEdit.defer`][s-GridEdit] [`GridEdit.rejectMessage`][s-GridEdit] | [`grid-edit`][t-grid-edit] #6-8,30-35<br>按令牌与修订号接收结果，失败保留草稿 |
| 8.10-29 | 滚动导致编辑单元格离开视口 | [`GridEdit.visible`][s-GridEdit] [`GridState.recycle`][s-GridState] | [`grid-edit`][t-grid-edit] #40-44<br>编辑草稿独立于视口，离屏回收后仍可提交 |
| 8.10-30 | 编辑期间切换排序或筛选 | [`GridEdit.visible`][s-GridEdit] [`GridSort.apply`][s-GridSort] [`GridFilter.apply`][s-GridFilter] | [`grid-edit`][t-grid-edit] #40-42<br>筛掉正在编辑的记录时隐藏编辑器，恢复筛选后还原草稿 |
| 8.10-31 | 编辑期间隐藏列或调整列顺序 | [`GridEdit.visible`][s-GridEdit] [`GridColumns.show`][s-GridColumns] | [`grid-edit`][t-grid-edit] #9-12 · [`grid-columns`][t-grid-columns] #17 |
| 8.10-32 | 编辑期间数据源发生变化 | [`GridEdit.unchanged`][s-GridEdit] | [`grid-edit`][t-grid-edit] #18,35 · [`grid-source`][t-grid-source] #9-10 |
| 8.10-33 | 编辑期间删除当前行 | [`GridSource.erase`][s-GridSource] | [`grid-edit`][t-grid-edit] #19 · [`grid-source`][t-grid-source] #14 |
| 8.10-34 | 编辑期间窗口失去焦点 | [`GridEditor.gridEditorInput`][s-GridEditor] [`GridEdit.blur`][s-GridEdit] | [`grid-editor`][t-grid-editor] #44-45 · [`grid-edit`][t-grid-edit] #22 |
| 8.10-35 | 编辑器内部打开下拉菜单或日期选择器 | [`GridEditor.gridEditorInput`][s-GridEditor] | [`grid-editor`][t-grid-editor] #2-7,12,45 · [`workbook.mjs`][t-workbook.mjs] |
| 8.10-36 | 虚拟化回收正在编辑的行或单元格 | [`GridEdit.visible`][s-GridEdit] [`GridState.recycle`][s-GridState] | [`grid-edit`][t-grid-edit] #40-44<br>编辑草稿独立于视口，离屏回收后仍可提交 |

### 8.11 数据校验

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.11-01 | 支持单元格级校验 | [`GridRules.check`][s-GridRules] | [`grid-rules`][t-grid-rules] #1-6 · [`grid-edit`][t-grid-edit] #3-4 |
| 8.11-02 | 支持整行校验 | [`GridBatch.validateRow`][s-GridBatch] | [`grid-edit`][t-grid-edit] #11-17 |
| 8.11-03 | 支持跨列关联校验 | [`GridRules.compare`][s-GridRules] | [`grid-rules`][t-grid-rules] #5-7 |
| 8.11-04 | 支持必填校验 | [`GridRules._check`][s-GridRules] | [`grid-rules`][t-grid-rules] #1-2 · [`grid-edit`][t-grid-edit] #15 |
| 8.11-05 | 支持数值范围校验 | [`GridRules._range`][s-GridRules] | [`grid-rules`][t-grid-rules] #4 · [`grid-feedback`][t-grid-feedback] #11 · [`workbook.mjs`][t-workbook.mjs] |
| 8.11-06 | 支持文本长度及格式校验 | [`GridRules._check`][s-GridRules] [`GridPattern.search`][s-GridPattern] | [`grid-rules`][t-grid-rules] #4-5 · [`grid-pattern.mjs`][t-grid-pattern.mjs] |
| 8.11-07 | 支持唯一性校验 | [`GridBatch.check`][s-GridBatch] [`GridFiles.inspectUnique`][s-GridFiles] | [`grid-rules`][t-grid-rules] #5 · [`grid-edit`][t-grid-edit] #13-14 · [`grid-files`][t-grid-files] #23-28 |
| 8.11-08 | 支持自定义校验规则 | [`GridEdit.info`][s-GridEdit] [`GridEdit.defer`][s-GridEdit] [`GridEdit.rejectMessage`][s-GridEdit] | [`grid-edit`][t-grid-edit] #6-8,30-35 · [`grid-rules`][t-grid-rules] #8-9<br>校验编号交给业务处理，支持错误码及最多 255 字节的来源提示 |
| 8.11-09 | 支持同步及异步校验 | [`GridEdit.info`][s-GridEdit] [`GridEdit.defer`][s-GridEdit] [`GridEdit.rejectMessage`][s-GridEdit] | [`grid-edit`][t-grid-edit] #6-8,30-35 · [`grid-rules`][t-grid-rules] #8-9<br>校验编号交给业务处理，支持错误码及最多 255 字节的来源提示 |
| 8.11-10 | 支持数据源返回的错误信息 | [`GridEdit.info`][s-GridEdit] [`GridEdit.defer`][s-GridEdit] [`GridEdit.rejectMessage`][s-GridEdit] | [`grid-edit`][t-grid-edit] #6-8,30-35 · [`grid-rules`][t-grid-rules] #8-9<br>校验编号交给业务处理，支持错误码及最多 255 字节的来源提示 |
| 8.11-11 | 校验失败时显示错误边框、错误图标及 Tooltip | [`GridPaint._surface`][s-GridPaint] [`GridView._tip`][s-GridView] | [`grid-feedback`][t-grid-feedback] #11-12 · [`grid-editor`][t-grid-editor] #14-16 · [`workbook.mjs`][t-workbook.mjs] |
| 8.11-12 | 行级错误可在行标题区域显示 | [`GridPaint._gutter`][s-GridPaint] | [`grid-feedback`][t-grid-feedback] #11-12 |
| 8.11-13 | 支持跳转至首个错误单元格 | [`GridNavigation.revealError`][s-GridNavigation] | [`grid-feedback`][t-grid-feedback] #13-17 · [`workbook.mjs`][t-workbook.mjs]<br>按排序后的顺序定位，支持本地换页，不主动改变筛选或展开折叠组 |
| 8.11-14 | 支持阻止无效数据提交 | [`GridEdit.prepare`][s-GridEdit] [`GridEdit.cancel`][s-GridEdit] [`GridRules.mark`][s-GridRules] | [`grid-edit`][t-grid-edit] #3-4,13-16 · [`grid-editor`][t-grid-editor] #13-16 · [`workbook.mjs`][t-workbook.mjs] |
| 8.11-15 | 支持取消错误编辑并恢复原值 | [`GridEdit.prepare`][s-GridEdit] [`GridEdit.cancel`][s-GridEdit] [`GridRules.mark`][s-GridRules] | [`grid-edit`][t-grid-edit] #3-4,13-16 · [`grid-editor`][t-grid-editor] #13-16 · [`workbook.mjs`][t-workbook.mjs] |
| 8.11-16 | 修正后自动清除错误状态 | [`GridEdit.prepare`][s-GridEdit] [`GridEdit.cancel`][s-GridEdit] [`GridRules.mark`][s-GridRules] | [`grid-edit`][t-grid-edit] #3-4,13-16 · [`grid-editor`][t-grid-editor] #13-16 · [`workbook.mjs`][t-workbook.mjs] |
| 8.11-17 | 过期的异步校验结果不得覆盖新的编辑结果 | [`GridEdit.active`][s-GridEdit] [`GridEdit.unchanged`][s-GridEdit] | [`grid-edit`][t-grid-edit] #8,18-19,34-35 |

### 8.12 排序功能

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.12-01 | 点击列标题进行升序排序 | [`GridSort.cycle`][s-GridSort] | [`grid-sort`][t-grid-sort] #1-5 · [`workbook.mjs`][t-workbook.mjs] · [`catalogue.mjs`][t-catalogue.mjs] |
| 8.12-02 | 再次点击切换为降序 | [`GridSort.cycle`][s-GridSort] | [`grid-sort`][t-grid-sort] #1-5 · [`workbook.mjs`][t-workbook.mjs] |
| 8.12-03 | 第三次点击可恢复原始顺序 | [`GridSort.cycle`][s-GridSort] | [`grid-sort`][t-grid-sort] #1-5 · [`workbook.mjs`][t-workbook.mjs] |
| 8.12-04 | 支持配置排序循环方式 | [`GridSort.cycle`][s-GridSort] | [`grid-sort`][t-grid-sort] #3,6 |
| 8.12-05 | 支持 Shift + 单击进行多列排序 | [`GridSort.set`][s-GridSort] [`GridHeader._heading`][s-GridHeader] | [`grid-input`][t-grid-input] #18 · [`grid-sort`][t-grid-sort] #2-3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.12-06 | 多列排序时显示排序优先级 | [`GridSort.set`][s-GridSort] [`GridHeader._heading`][s-GridHeader] | [`grid-input`][t-grid-input] #18 · [`grid-sort`][t-grid-sort] #2-3 · [`workbook.mjs`][t-workbook.mjs] |
| 8.12-07 | 表头显示升序、降序及未排序状态 | [`GridHeader._arrow`][s-GridHeader] | [`grid-motion`][t-grid-motion] #18-23 · [`workbook.mjs`][t-workbook.mjs]<br>使用 1/64 DIP 的线段端点绕同一中心旋转 |
| 8.12-08 | 排序图标采用自然的旋转或形态过渡动画 | [`GridHeader._arrow`][s-GridHeader] | [`grid-motion`][t-grid-motion] #18-23 · [`workbook.mjs`][t-workbook.mjs]<br>使用 1/64 DIP 的线段端点绕同一中心旋转 |
| 8.12-09 | 支持文本、数字、日期、布尔值及自定义类型排序 | [`GridValues.compare`][s-GridValues] [`GridSort.apply`][s-GridSort] | [`grid-values`][t-grid-values] #1-7 · [`grid-sort`][t-grid-sort] #1-2,7-10 |
| 8.12-10 | 支持大小写敏感及不敏感排序 | [`GridValues.text`][s-GridValues] | [`grid-values`][t-grid-values] #3,7 · [`grid-sort`][t-grid-sort] #1 |
| 8.12-11 | 支持自然数字排序，例如 `Item2` 排在 `Item10` 前 | [`GridValues.text`][s-GridValues] | [`grid-values`][t-grid-values] #3,7 · [`grid-sort`][t-grid-sort] #1 |
| 8.12-12 | 支持空值优先或空值置后 | [`GridValues.compare`][s-GridValues] | [`grid-values`][t-grid-values] #4 · [`grid-sort`][t-grid-sort] #4 |
| 8.12-13 | 支持稳定排序 | [`GridSort._merge`][s-GridSort] | [`grid-sort`][t-grid-sort] #1-2,4 |
| 8.12-14 | 支持自定义比较器 | [`GridSort.apply`][s-GridSort] | [`grid-sort`][t-grid-sort] #10<br>业务比较器预先生成列排序权重，按原顺序稳定处理同权值 |
| 8.12-15 | 支持本地排序及服务端排序 | [`GridSort.apply`][s-GridSort] [`GridPaging.query`][s-GridPaging] | [`grid-sort`][t-grid-sort] #4,11 |
| 8.12-16 | 支持取消排序及清除全部排序条件 | [`GridSort.clear`][s-GridSort] | [`grid-sort`][t-grid-sort] #3-5 · [`workbook.mjs`][t-workbook.mjs] |
| 8.12-17 | 排序后保持合理的选择状态及当前项定位 | [`GridSort.apply`][s-GridSort] | [`grid-sort`][t-grid-sort] #4 · [`grid-edit`][t-grid-edit] #40 |
| 8.12-18 | 排序动画应根据数据量进行性能适配 | [`GridHeader._sortFlag`][s-GridHeader] | [`grid-motion`][t-grid-motion] #18-23 · [`grid-viewport.mjs`][t-grid-viewport.mjs]<br>过渡按数据量缩短，5 万条起直接更新排序标记 |

### 8.13 筛选功能

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.13-01 | 每列支持独立筛选 | [`GridFilter.add`][s-GridFilter] | [`grid-filter`][t-grid-filter] #1-3 · [`grid-panel`][t-grid-panel] #28-29 |
| 8.13-02 | 表头支持筛选按钮及筛选状态标识 | [`GridHeader._filter`][s-GridHeader] | [`grid-filter`][t-grid-filter] #1,24 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-03 | 支持筛选弹出面板 | [`GridPanel.gridPanel`][s-GridPanel] | [`grid-panel`][t-grid-panel] #1,18-20 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-04 | 支持筛选值搜索 | [`GridPanel._list`][s-GridPanel] | [`grid-filter`][t-grid-filter] #6 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-05 | 支持唯一值列表 | [`GridFilter.values`][s-GridFilter] | [`grid-filter`][t-grid-filter] #6 · [`grid-dates`][t-grid-dates] #1 |
| 8.13-06 | 支持复选框多选筛选 | [`GridFilter.selected`][s-GridFilter] | [`grid-filter`][t-grid-filter] #7-9 · [`grid-panel`][t-grid-panel] #2-4 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-07 | 支持全选、反选及清空 | [`GridPanel._mark`][s-GridPanel] | [`grid-panel`][t-grid-panel] #2-4,21 · [`grid-dates`][t-grid-dates] #7-11 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-08 | 支持应用、取消及重置操作 | [`GridPanel.draft`][s-GridPanel] | [`grid-panel`][t-grid-panel] #2-4,16,19,24-25,28 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-09 | 等于 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #28 |
| 8.13-10 | 不等于 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #29 |
| 8.13-11 | 包含 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #4,30 |
| 8.13-12 | 不包含 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #21,30 |
| 8.13-13 | 开头为 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #1,31 |
| 8.13-14 | 结尾为 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #21,31 |
| 8.13-15 | 为空 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #12,32 |
| 8.13-16 | 不为空 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #21,32 |
| 8.13-17 | 支持大小写配置及可选正则表达式 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #4-5,8-9,28 |
| 8.13-18 | 等于、不等于 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #33 |
| 8.13-19 | 大于、大于或等于 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #34 |
| 8.13-20 | 小于、小于或等于 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #35 |
| 8.13-21 | 介于指定范围内 | [`GridFilter._operands`][s-GridFilter] | [`grid-filter`][t-grid-filter] #36 · [`grid-panel`][t-grid-panel] #6,31-33 · [`workbook.mjs`][t-workbook.mjs] |
| 8.13-22 | 不在指定范围内 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #13,36 |
| 8.13-23 | 最小值及最大值筛选 | [`GridFilter.extreme`][s-GridFilter] | [`grid-filter`][t-grid-filter] #10-11 · [`grid-panel`][t-grid-panel] #26-27<br>按列取极值，保留同值记录 |
| 8.13-24 | 指定日期 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #37 · [`grid-panel`][t-grid-panel] #34 |
| 8.13-25 | 指定日期之前或之后 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #19-20 |
| 8.13-26 | 日期范围 | [`GridFilter.test`][s-GridFilter] | [`grid-filter`][t-grid-filter] #38 |
| 8.13-27 | 今天、昨天、明天 | [`GridFilter._dateFilter`][s-GridFilter] | [`grid-filter`][t-grid-filter] #15,39 · [`grid-panel`][t-grid-panel] #5 |
| 8.13-28 | 本周、上周、本月、上月、本年 | [`GridFilter._dateFilter`][s-GridFilter] | [`grid-filter`][t-grid-filter] #16-17,40 |
| 8.13-29 | 支持按年、月、日层级选择 | [`GridDates.level`][s-GridDates] | [`grid-filter`][t-grid-filter] #18,41 · [`grid-dates`][t-grid-dates] #1-13 · [`grid-panel`][t-grid-panel] #20-24,35 · [`workbook.mjs`][t-workbook.mjs]<br>合并同日记录，父节点可半选 |
| 8.13-30 | 支持多个筛选条件 | [`GridPanel.draft`][s-GridPanel] | [`grid-panel`][t-grid-panel] #27-29 |
| 8.13-31 | 支持 AND、OR 条件组合 | [`GridFilter._row`][s-GridFilter] | [`grid-filter`][t-grid-filter] #1-3 · [`grid-panel`][t-grid-panel] #27-29<br>同组条件取或，组间取与 |
| 8.13-32 | 支持跨列组合筛选 | [`GridFilter._term`][s-GridFilter] | [`grid-filter`][t-grid-filter] #1-3 · [`grid-panel`][t-grid-panel] #6,29 |
| 8.13-33 | 支持全局搜索 | [`GridFilter._term`][s-GridFilter] | [`grid-filter`][t-grid-filter] #4 · [`grid-panel`][t-grid-panel] #30<br>搜索未隐藏列 |
| 8.13-34 | 支持自定义筛选器 | [`GridFilter._term`][s-GridFilter] | [`grid-filter`][t-grid-filter] #14<br>调用方提供每个单元格的自定义位掩码 |
| 8.13-35 | 支持本地筛选及服务端筛选 | [`GridFilter.apply`][s-GridFilter] | [`grid-filter`][t-grid-filter] #1,27<br>远程模式发出查询令牌，数据源负责返回结果 |
| 8.13-36 | 支持筛选条件保存及恢复 | [`GridFilter.copy`][s-GridFilter] | [`grid-filter`][t-grid-filter] #2-3 · [`grid-panel`][t-grid-panel] #28 |
| 8.13-37 | 支持输入防抖及异步筛选取消 | [`GridFilter.queue`][s-GridFilter] | [`grid-filter`][t-grid-filter] #22-23,27 · [`grid-panel`][t-grid-panel] #36 · [`workbook.mjs`][t-workbook.mjs]<br>后续请求使旧令牌失效 |
| 8.13-38 | 筛选后正确更新行号、选择状态、分页及汇总信息 | [`GridFilter.apply`][s-GridFilter] | [`grid-filter`][t-grid-filter] #25-26 · [`grid-summary`][t-grid-summary] #8 · [`workbook.mjs`][t-workbook.mjs] |

### 8.14 分组功能

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.14-01 | 支持按单列分组 | [`GridSort.group`][s-GridSort] | [`grid-summary`][t-grid-summary] #9-10 · [`workbook.mjs`][t-workbook.mjs] · [`workbook-win32.py`][t-workbook-win32.py] |
| 8.14-02 | 支持按多列进行层级分组 | [`GridGroups.build`][s-GridGroups] | [`grid-groups`][t-grid-groups] #1-4 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-03 | 支持拖动列标题至分组面板 | [`GridGroupPanel.target`][s-GridGroupPanel] | [`grid-group-panel`][t-grid-group-panel] #1-6,13-14 · [`grid-input`][t-grid-input] #20 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-04 | 支持调整分组优先级 | [`GridGroupPanel.action`][s-GridGroupPanel] | [`grid-sort`][t-grid-sort] #8 · [`grid-group-panel`][t-grid-group-panel] #7-8,10-12,15 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-05 | 支持移除分组条件 | [`GridGroupPanel.change`][s-GridGroupPanel] | [`grid-group-panel`][t-grid-group-panel] #9 · [`grid-groups`][t-grid-groups] #14 · [`workbook-win32.py`][t-workbook-win32.py] |
| 8.14-06 | 支持自定义分组规则 | [`GridSort.compare`][s-GridSort] | [`grid-groups`][t-grid-groups] #22-25<br>按业务键分桶，与组内排序分离 |
| 8.14-07 | 支持分组标题模板 | [`GridTemplates.collect`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #131-133 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-08 | 支持显示分组名称、数据数量及汇总值 | [`GridTotals.gridGroupTotal`][s-GridTotals] | [`grid-summary`][t-grid-summary] #9 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-09 | 支持展开及折叠单个分组 | [`GridGroups.expand`][s-GridGroups] | [`grid-groups`][t-grid-groups] #5-9,60 |
| 8.14-10 | 支持全部展开及全部折叠 | [`GridGroups.expand`][s-GridGroups] | [`grid-groups`][t-grid-groups] #12-13 · [`workbook.mjs`][t-workbook.mjs] · [`workbook-win32.py`][t-workbook-win32.py] |
| 8.14-11 | 支持分组内部排序及筛选 | [`GridFilter.apply`][s-GridFilter] | [`grid-groups`][t-grid-groups] #22-25 |
| 8.14-12 | 支持分组层级缩进 | [`GridTotals.gridGroupTotal`][s-GridTotals] | [`grid-groups`][t-grid-groups] #3-4 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-13 | 支持分组标题固定 | [`GridBands.sticky`][s-GridBands] | [`grid-groups`][t-grid-groups] #15-16 |
| 8.14-14 | 支持保存及恢复分组展开状态 | [`GridGroups.restore`][s-GridGroups] | [`grid-groups`][t-grid-groups] #10-11,25 · [`workbook.mjs`][t-workbook.mjs] |
| 8.14-15 | 展开及折叠时执行自然的高度及透明度过渡动画 | [`GridGroups.tick`][s-GridGroups] | [`grid-groups`][t-grid-groups] #5-7,60 · [`workbook.mjs`][t-workbook.mjs]<br>行高和前景淡入淡出共用进度。大批量变更直接应用终态 |
| 8.14-16 | 正确处理分组状态下的选择、编辑、导航及虚拟化 | [`GridGroups._present`][s-GridGroups] | [`grid-groups`][t-grid-groups] #8-9,17-21 · [`grid-templates`][t-grid-templates] #131-134 |

### 8.15 汇总及统计

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.15-01 | Count：数量 | [`GridSummary.calculate`][s-GridSummary] | [`grid-summary`][t-grid-summary] #1,3,6-9 · [`grid-totals`][t-grid-totals] #1 |
| 8.15-02 | Sum：求和 | [`GridSummary.calculate`][s-GridSummary] | [`grid-summary`][t-grid-summary] #1,3,6-9 · [`grid-totals`][t-grid-totals] #1 |
| 8.15-03 | Average：平均值 | [`GridSummary.calculate`][s-GridSummary] | [`grid-summary`][t-grid-summary] #1,3,6-9 · [`grid-totals`][t-grid-totals] #1 |
| 8.15-04 | Minimum：最小值 | [`GridSummary._accumulate`][s-GridSummary] | [`grid-summary`][t-grid-summary] #2,5 |
| 8.15-05 | Maximum：最大值 | [`GridSummary._accumulate`][s-GridSummary] | [`grid-summary`][t-grid-summary] #2,5 |
| 8.15-06 | DistinctCount：去重计数 | [`GridSummary.calculate`][s-GridSummary] | [`grid-summary`][t-grid-summary] #2,4<br>非空值去重，等值小数计一次 |
| 8.15-07 | 自定义统计函数 | [`GridSummary.slot`][s-GridSummary] | [`grid-summary`][t-grid-summary] #2,11-12<br>自定义投影求和，或用同一范围遍历实现自定义归约 |
| 8.15-08 | 表格底部固定汇总行 | [`GridTotals.gridTotalRow`][s-GridTotals] | [`grid-totals`][t-grid-totals] #4-6 |
| 8.15-09 | 表格顶部汇总行 | [`GridTotals.gridTotalRow`][s-GridTotals] | [`grid-totals`][t-grid-totals] #4-6 |
| 8.15-10 | 分组标题汇总 | [`GridTotals.gridGroupTotal`][s-GridTotals] | [`grid-templates`][t-grid-templates] #131-132 · [`grid-summary`][t-grid-summary] #9-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.15-11 | 分组底部汇总 | [`GridTotals.gridGroupTotal`][s-GridTotals] | [`grid-templates`][t-grid-templates] #133 · [`workbook.mjs`][t-workbook.mjs] |
| 8.15-12 | 当前选择区域统计 | [`GridSummary.selection`][s-GridSummary] | [`grid-summary`][t-grid-summary] #6,12 |
| 8.15-13 | 当前页统计 | [`GridSummary.page`][s-GridSummary] | [`grid-summary`][t-grid-summary] #7 |
| 8.15-14 | 全部数据统计 | [`GridSummary.all`][s-GridSummary] | [`grid-summary`][t-grid-summary] #1-5 |
| 8.15-15 | 当前筛选结果统计 | [`GridSummary.filtered`][s-GridSummary] | [`grid-summary`][t-grid-summary] #8 · [`workbook.mjs`][t-workbook.mjs] |

### 8.16 行详情（RowDetails）

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.16-01 | 支持为每一行设置独立的详情区域 | [`GridDetails.show`][s-GridDetails] | [`grid-details`][t-grid-details] #1,7-8,18-19 |
| 8.16-02 | 支持自定义详情模板 | [`GridTemplates.gridDetailText`][s-GridTemplates] | [`grid-templates`][t-grid-templates] #134 · [`workbook.mjs`][t-workbook.mjs] |
| 8.16-03 | 支持点击展开按钮展开及折叠 | [`GridInput._cell`][s-GridInput] | [`grid-actions`][t-grid-actions] #16 · [`workbook.mjs`][t-workbook.mjs]<br>展开器支持点击及空格键，详情内有独立收起按钮 |
| 8.16-04 | 支持选中行时自动展开 | [`GridDetails.sync`][s-GridDetails] | [`grid-details`][t-grid-details] #10 |
| 8.16-05 | 支持始终显示及按需显示 | [`GridDetails.configure`][s-GridDetails] | [`grid-details`][t-grid-details] #1,11 |
| 8.16-06 | 支持单行展开及多行同时展开 | [`GridDetails.configure`][s-GridDetails] | [`grid-details`][t-grid-details] #7-8,18-19 |
| 8.16-07 | 支持异步加载详情内容 | [`GridDetails.resolve`][s-GridDetails] | [`grid-details`][t-grid-details] #1-4,12-13,20-21<br>按行键和请求令牌识别迟到结果 |
| 8.16-08 | 支持加载中、加载失败及重新加载状态 | [`GridDetails.show`][s-GridDetails] | [`grid-details`][t-grid-details] #1-4,20 |
| 8.16-09 | 支持详情区域嵌套其他控件或 DataGrid | [`GridTemplates.collect`][s-GridTemplates] | [`grid-nested`][t-grid-nested] #1-9 · [`workbook.mjs`][t-workbook.mjs]<br>父子表分别管理焦点与选择 |
| 8.16-10 | 展开及折叠时平滑调整行高 | [`GridMotion._details`][s-GridMotion] | [`grid-motion`][t-grid-motion] #5-7 · [`workbook.mjs`][t-workbook.mjs] |
| 8.16-11 | 详情内容变化时自动重新测量 | [`GridDetails.measure`][s-GridDetails] | [`grid-details`][t-grid-details] #11,15-17,20-22 · [`workbook.mjs`][t-workbook.mjs]<br>自适应文本模板随内容和宽度重新测量 |
| 8.16-12 | 虚拟化回收后正确恢复对应数据项的详情状态 | [`GridTemplates.current`][s-GridTemplates] | [`grid-details`][t-grid-details] #9,12-13 · [`grid-nested`][t-grid-nested] #5-9 |

### 8.17 剪贴板及批量操作

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.17-01 | 支持复制单个单元格 | [`GridClipboard.copy`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #1 · [`workbook.mjs`][t-workbook.mjs] |
| 8.17-02 | 支持复制整行、整列及矩形区域 | [`GridClipboard.copy`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #2,18-19 |
| 8.17-03 | 支持复制多个不连续选择区域 | [`GridClipboard._bounds`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #3,16<br>多个区域按选定行输出，列间留空 |
| 8.17-04 | 支持选择是否包含列标题及行标题 | [`GridClipboard.encode`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #2,18-19 |
| 8.17-05 | 支持纯文本、TSV、CSV 等格式 | [`GridClipboard.encode`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #1-3,8,15,25-26 |
| 8.17-06 | 支持与 Excel 等表格软件之间进行兼容的复制及粘贴 | [`GridClipboard.paste`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #6-8,25-26 · [`workbook.mjs`][t-workbook.mjs]<br>验证 TSV、CRLF、引号转义及真实浏览器剪贴板，未联调 Excel 客户端 |
| 8.17-07 | 支持从当前单元格开始批量粘贴 | [`GridClipboard.paste`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #6-7,13,17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.17-08 | 支持按选中区域重复填充单个值 | [`GridClipboard._fill`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #4-5 |
| 8.17-09 | 支持粘贴时自动进行数据类型转换 | [`GridBatch._stage`][s-GridBatch] | [`grid-clipboard`][t-grid-clipboard] #6-7,20-22 · [`grid-history`][t-grid-history] #3<br>识别布尔值，规范化日期时间，按目标列校验数字 |
| 8.17-10 | 保留文本内部合法的换行、引号及制表符 | [`GridClipboard.paste`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #6-9,25-26 |
| 8.17-11 | 支持剪切及清空内容 | [`GridClipboard.erase`][s-GridClipboard] [`GridTransfer.send`][s-GridTransfer] [`document-transfer.hpp`][s-document-transfer] | [`grid-clipboard`][t-grid-clipboard] #14 · [`workbook.mjs`][t-workbook.mjs] · [`render.mjs`][t-render.mjs] · [`gtk.py`][t-gtk.py] · [`android.py`][t-android.py]<br>剪切在整次写入完成并收到有效回执后才修改数据。覆盖取消、拒绝、失败、重复回执和重试 |
| 8.17-12 | 支持只读单元格跳过或拒绝操作策略 | [`GridBatch._stage`][s-GridBatch] | [`grid-clipboard`][t-grid-clipboard] #10-11 · [`grid-history`][t-grid-history] #1-2 |
| 8.17-13 | 支持批量粘贴前预校验 | [`GridBatch.check`][s-GridBatch] | [`grid-clipboard`][t-grid-clipboard] #9-12 · [`grid-history`][t-grid-history] #1-3,5 |
| 8.17-14 | 支持全部成功后统一提交或部分成功策略 | [`GridBatch.check`][s-GridBatch] | [`grid-history`][t-grid-history] #1-3,7-8 |
| 8.17-15 | 错误时明确标识失败位置及原因 | [`GridNavigation.revealError`][s-GridNavigation] | [`grid-history`][t-grid-history] #7 · [`grid-feedback`][t-grid-feedback] #16-17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.17-16 | 批量操作应支持整体撤销与重做 | [`GridHistory.commit`][s-GridHistory] | [`grid-clipboard`][t-grid-clipboard] #4-5 · [`grid-history`][t-grid-history] #3-6,14-15 · [`workbook.mjs`][t-workbook.mjs] |
| 8.17-17 | 导出至电子表格时提供公式型文本的安全处理选项 | [`GridClipboard._value`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #8,23-24 · [`sheet.mjs`][t-sheet.mjs]<br>safe 标志保护公式型文本，保留数值负号 |

### 8.18 自动填充及批量编辑

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.18-01 | 支持选中区域右下角填充手柄 | [`GridInput.handle`][s-GridInput] | [`grid-input`][t-grid-input] #8 · [`workbook.mjs`][t-workbook.mjs] |
| 8.18-02 | 支持向上、向下、向左、向右拖动填充 | [`GridFill.stage`][s-GridFill] | [`grid-fill`][t-grid-fill] #2,4,7-9 · [`grid-input`][t-grid-input] #8-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.18-03 | 拖动期间显示目标区域预览 | [`GridFill.preview`][s-GridFill] | [`grid-input`][t-grid-input] #9 · [`grid-fill`][t-grid-fill] #1 · [`workbook.mjs`][t-workbook.mjs] |
| 8.18-04 | 支持复制原值 | [`GridFill._lane`][s-GridFill] | [`grid-fill`][t-grid-fill] #6,12 |
| 8.18-05 | 支持数字序列自动递增及递减 | [`GridFill._number`][s-GridFill] | [`grid-fill`][t-grid-fill] #2,4,8-9 |
| 8.18-06 | 支持日期序列填充 | [`GridFill._date`][s-GridFill] | [`grid-fill`][t-grid-fill] #5,7,13<br>含闰日及日历上限 |
| 8.18-07 | 支持根据已有数据推断步长 | [`GridFill._lane`][s-GridFill] | [`grid-fill`][t-grid-fill] #2,4-5,8-9<br>按每条序列靠近拖动方向的两个相邻值推断步长 |
| 8.18-08 | 支持批量修改选中区域 | [`GridClipboard.fillSelection`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #4-5,14 · [`grid-fill`][t-grid-fill] #5 |
| 8.18-09 | 支持批量删除及清空 | [`GridHistory.eraseSelected`][s-GridHistory] | [`grid-delete`][t-grid-delete] #1-19 · [`grid-clipboard`][t-grid-clipboard] #14 · [`grid-menu`][t-grid-menu] #21-24 · [`workbook.mjs`][t-workbook.mjs]<br>整行删除与单元格清空分别提交 |
| 8.18-10 | 填充过程中正确处理只读列、隐藏列及无效目标 | [`GridFill.stage`][s-GridFill] | [`grid-fill`][t-grid-fill] #10-13 |
| 8.18-11 | 松手后统一执行校验及提交 | [`GridInput._release`][s-GridInput] | [`grid-input`][t-grid-input] #8-10 · [`grid-fill`][t-grid-fill] #10-11 · [`workbook.mjs`][t-workbook.mjs] |
| 8.18-12 | 支持填充操作撤销 | [`GridHistory.undo`][s-GridHistory] | [`grid-fill`][t-grid-fill] #3 · [`workbook.mjs`][t-workbook.mjs] |

### 8.19 查找与替换

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.19-01 | 支持快捷键打开查找面板 | [`GridNavigation.intent`][s-GridNavigation] | [`grid-input`][t-grid-input] #31 · [`grid-navigation`][t-grid-navigation] #19 · [`workbook.mjs`][t-workbook.mjs] |
| 8.19-02 | 支持当前列、选择区域及全表查找 | [`GridFind.scan`][s-GridFind] | [`grid-find`][t-grid-find] #1,6,14 · [`grid-panel`][t-grid-panel] #9 |
| 8.19-03 | 支持查找上一个及下一个匹配项 | [`GridFind.step`][s-GridFind] | [`grid-find`][t-grid-find] #1-4 · [`grid-panel`][t-grid-panel] #9-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.19-04 | 支持匹配内容高亮 | [`GridPaint._match`][s-GridPaint] | [`grid-panel`][t-grid-panel] #9,17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.19-05 | 支持自动滚动至匹配位置 | [`GridFind.focusGrouped`][s-GridFind] | [`grid-find`][t-grid-find] #2,7,16-21 · [`workbook.mjs`][t-workbook.mjs]<br>跨本地页，按需展开匹配行所属分组 |
| 8.19-06 | 支持区分大小写 | [`GridFind.scan`][s-GridFind] | [`grid-find`][t-grid-find] #5 |
| 8.19-07 | 支持完整匹配及部分匹配 | [`GridFind.scan`][s-GridFind] | [`grid-find`][t-grid-find] #1-4,14 |
| 8.19-08 | 支持可选正则表达式 | [`GridPattern.search`][s-GridPattern] | [`grid-find`][t-grid-find] #6,12-13,15 · [`grid-panel`][t-grid-panel] #15 · [`grid-pattern.mjs`][t-grid-pattern.mjs] |
| 8.19-09 | 支持显示匹配数量及当前位置 | [`GridPanel._status`][s-GridPanel] | [`grid-panel`][t-grid-panel] #9-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.19-10 | 支持单项替换及全部替换 | [`GridFind.stage`][s-GridFind] | [`grid-find`][t-grid-find] #8-11 · [`grid-panel`][t-grid-panel] #11-13 · [`workbook.mjs`][t-workbook.mjs] |
| 8.19-11 | 替换操作必须遵循编辑权限、数据类型及校验规则 | [`GridBatch.check`][s-GridBatch] | [`grid-find`][t-grid-find] #9-13 · [`grid-panel`][t-grid-panel] #37 |
| 8.19-12 | 支持替换操作撤销 | [`GridHistory.undo`][s-GridHistory] | [`grid-find`][t-grid-find] #11 · [`grid-panel`][t-grid-panel] #14 · [`workbook.mjs`][t-workbook.mjs] |

### 8.20 分页及增量加载

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.20-01 | 支持本地分页 | [`GridPaging.configure`][s-GridPaging] | [`grid-paging`][t-grid-paging] #1-6 · [`workbook.mjs`][t-workbook.mjs] |
| 8.20-02 | 支持服务端分页 | [`GridPaging.resolve`][s-GridPaging] | [`grid-paging`][t-grid-paging] #7-16,31-32<br>由宿主执行请求，框架负责令牌和应用数据 |
| 8.20-03 | 支持首页、上一页、下一页及末页 | [`GridPaging.navigate`][s-GridPaging] | [`grid-paging`][t-grid-paging] #2-3,5-7 |
| 8.20-04 | 支持指定页码跳转 | [`GridPager.input`][s-GridPager] | [`grid-pager`][t-grid-pager] #1-11 · [`workbook.mjs`][t-workbook.mjs] · [`workbook-win32.py`][t-workbook-win32.py]<br>输入、一基页码、非法页、取消与无总数 |
| 8.20-05 | 支持动态修改每页显示数量 | [`GridPaging.resize`][s-GridPaging] | [`grid-paging`][t-grid-paging] #4 |
| 8.20-06 | 支持显示总记录数及总页数 | [`GridPager.label`][s-GridPager] | [`grid-paging`][t-grid-paging] #1,14 · [`grid-pager`][t-grid-pager] #6,9 |
| 8.20-07 | 支持总记录数未知的分页场景 | [`GridPaging.pages`][s-GridPaging] | [`grid-paging`][t-grid-paging] #7-14 · [`grid-pager`][t-grid-pager] #9-11 |
| 8.20-08 | 支持无限滚动 | [`GridPaging.prefetch`][s-GridPaging] | [`grid-paging`][t-grid-paging] #17-19,21 · [`grid-pager`][t-grid-pager] #15-23<br>调用者指定容量，到达上限或末批停止 |
| 8.20-09 | 支持滚动接近底部时预加载下一批数据 | [`GridPaging.viewport`][s-GridPaging] | [`grid-pager`][t-grid-pager] #15-19,23 |
| 8.20-10 | 支持加载占位及加载动画 | [`GridBands._empty`][s-GridBands] | [`grid-pager`][t-grid-pager] #12-16,19<br>加载条、空区占位、失败按钮 |
| 8.20-11 | 支持请求失败重试 | [`GridPaging.retry`][s-GridPaging] | [`grid-paging`][t-grid-paging] #11-13 · [`grid-pager`][t-grid-pager] #12-13,16,20-21<br>按钮或 F5 |
| 8.20-12 | 防止重复请求及过期请求覆盖新数据 | [`GridPaging.active`][s-GridPaging] | [`grid-paging`][t-grid-paging] #8-12,15-16,27-32,201-204<br>合并相同区间，查询变化或本地增删使原令牌失效 |
| 8.20-13 | 支持跨页选择及选择状态维护 | [`GridSelection.restorePage`][s-GridSelection] | [`grid-selection`][t-grid-selection] #13-14 · [`grid-paging`][t-grid-paging] #22-26<br>按稳定键保存到调用者跨页选择表 |
| 8.20-14 | 排序、筛选及分页状态应保持一致 | [`GridPaging.query`][s-GridPaging] | [`grid-sort`][t-grid-sort] #11 · [`grid-filter`][t-grid-filter] #25-27 · [`grid-paging`][t-grid-paging] #15 |

### 8.21 滚动及虚拟化

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.21-01 | 支持水平及垂直滚动 | [`GridLayout.scroll`][s-GridLayout] | [`grid-pan`][t-grid-pan] #1-2 · [`grid-layout`][t-grid-layout] #6-10 · [`workbook.mjs`][t-workbook.mjs] |
| 8.21-02 | 统一应用全局 ScrollBar 交互规范 | [`GridPan.drawRails`][s-GridPan] | [`grid-pan`][t-grid-pan] #8-10<br>沿用 Bars 与 ScrollViewer 的轨道、手势及余量 |
| 8.21-03 | 支持鼠标滚轮、触控板及触摸滚动 | [`GridPan.input`][s-GridPan] | [`grid-pan`][t-grid-pan] #2-7 · [`workbook.mjs`][t-workbook.mjs]<br>双轴滚轮与触摸事件，触控板使用像素增量输入 |
| 8.21-04 | 支持按像素滚动及按行滚动 | [`GridLayout.rowStep`][s-GridLayout] | [`grid-pan`][t-grid-pan] #2-4 |
| 8.21-05 | 支持平滑滚动及惯性滚动 | [`GridPan._pan`][s-GridPan] | [`grid-pan`][t-grid-pan] #4-7 |
| 8.21-06 | 支持滚动至指定行、列、单元格及数据项 | [`GridLayout.revealKey`][s-GridLayout] | [`grid-virtual`][t-grid-virtual] #3-4 · [`grid-layout`][t-grid-layout] #9-10 |
| 8.21-07 | 支持自动滚动至当前选择项 | [`GridSelection._follow`][s-GridSelection] | [`grid-virtual`][t-grid-virtual] #1,5 · [`grid-navigation`][t-grid-navigation] #8<br>布局前延迟定位，手动拖选不抢滚动 |
| 8.21-08 | 支持滚动位置保存及恢复 | [`GridLayout.restore`][s-GridLayout] | [`grid-layout`][t-grid-layout] #9-10 · [`grid-virtual`][t-grid-virtual] #10 |
| 8.21-09 | 表头、行标题、冻结区域及主体内容始终保持同步 | [`GridLayout.band`][s-GridLayout] | [`grid-layout`][t-grid-layout] #1-8 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |
| 8.21-10 | 支持行虚拟化 | [`GridState.realized`][s-GridState] | [`grid-virtual`][t-grid-virtual] #2,6,9 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |
| 8.21-11 | 支持列虚拟化 | [`GridLayout.columnCount`][s-GridLayout] | [`grid-virtual`][t-grid-virtual] #2,6,9 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |
| 8.21-12 | 支持行列双向虚拟化 | [`GridLayout._viewport`][s-GridLayout] | [`grid-viewport.mjs`][t-grid-viewport.mjs] · [`grid-virtual`][t-grid-virtual] #1-10 |
| 8.21-13 | 支持容器及单元格复用 | [`GridView._render`][s-GridView] | [`grid-virtual`][t-grid-virtual] #7-12 · [`grid-viewport.mjs`][t-grid-viewport.mjs]<br>复用节点、命令与内容缓冲区，转场以数据键区分 |
| 8.21-14 | 仅创建及渲染当前可见区域与必要的缓冲区域 | [`GridLayout._range`][s-GridLayout] | [`grid-virtual`][t-grid-virtual] #2,6,9,16,161-162 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |
| 8.21-15 | 支持固定行高及动态行高虚拟化 | [`GridRows.reflow`][s-GridRows] | [`grid-layout`][t-grid-layout] #11-14 · [`grid-virtual`][t-grid-virtual] #13-18<br>动态行高以树状数组维护，二分定位与单行更新 |
| 8.21-16 | 支持可配置的视口预加载范围 | [`GridLayout._range`][s-GridLayout] | [`grid-virtual`][t-grid-virtual] #2,6,9<br>分别指定行、列缓冲范围 |
| 8.21-17 | 支持异步数据虚拟化及按需加载 | [`GridPaging.viewport`][s-GridPaging] | [`grid-pager`][t-grid-pager] #14-23 · [`grid-paging`][t-grid-paging] #27-32<br>宿主异步取数，支持分页与流式追加 |
| 8.21-18 | 快速滚动时优先保证当前视口内容正确 | [`GridLayout.scroll`][s-GridLayout] | [`grid-virtual`][t-grid-virtual] #6-10 · [`grid-viewport.mjs`][t-grid-viewport.mjs]<br>跨屏跳转先显示当前范围，再恢复缓冲 |
| 8.21-19 | 避免因滚动而反复创建及销毁大量控件 | [`GridState.realizedIndex`][s-GridState] | [`grid-virtual`][t-grid-virtual] #16-18 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |
| 8.21-20 | 回收容器时彻底清理旧的数据绑定、事件及临时视觉状态 | [`GridSource._release`][s-GridSource] | [`grid-virtual`][t-grid-virtual] #7,10-12 · [`grid-source`][t-grid-source] #9-14<br>离开视口清悬停，删除数据清引用、掩码和编辑器 |
| 8.21-21 | 正确维护选择、编辑、错误、展开及悬停状态 | [`GridState._unload`][s-GridState] | [`grid-virtual`][t-grid-virtual] #7-12 · [`grid-input`][t-grid-input] #32-35 |
| 8.21-22 | 数据量较大时避免全量测量、全量重绘及无意义的布局计算 | [`GridRows._adjust`][s-GridRows] | [`grid-virtual`][t-grid-virtual] #13-18 · [`grid-viewport.mjs`][t-grid-viewport.mjs]<br>普通行测量缓存，外部样式动态行重新读取度量 |

### 8.22 右键菜单

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.22-01 | 升序排序 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #1-5 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-02 | 降序排序 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #1-5 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-03 | 清除排序 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #1-5 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-04 | 打开筛选 | [`GridMenu.command`][s-GridMenu] | [`grid-panel`][t-grid-panel] #1-5 · [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>采购清单 onMenu 路由到筛选面板与条件移除 |
| 8.22-05 | 清除筛选 | [`GridMenu.command`][s-GridMenu] | [`grid-panel`][t-grid-panel] #1-5 · [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>采购清单 onMenu 路由到筛选面板与条件移除 |
| 8.22-06 | 按当前列分组 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #6 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-07 | 取消分组 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #6 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-08 | 冻结列 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #7-8 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-09 | 取消冻结 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #7-8 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-10 | 隐藏列 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #9 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-11 | 显示列选择器 | [`GridMenu.input`][s-GridMenu] | [`grid-menu`][t-grid-menu] #11-13 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-12 | 自动调整列宽 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #10 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-13 | 自动调整所有列宽 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #10 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-14 | 恢复默认布局 | [`GridMenu.apply`][s-GridMenu] | [`grid-menu`][t-grid-menu] #9 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-15 | 复制 | [`GridTransfer.fileButton`][s-GridTransfer] | [`grid-menu`][t-grid-menu] #14-16 · [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>用浏览器剪贴板实际读回内容，剪切确认后再清空 |
| 8.22-16 | 剪切 | [`GridTransfer.fileButton`][s-GridTransfer] | [`grid-menu`][t-grid-menu] #14-16 · [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>用浏览器剪贴板实际读回内容，剪切确认后再清空 |
| 8.22-17 | 粘贴 | [`GridTransfer.fileButton`][s-GridTransfer] | [`grid-menu`][t-grid-menu] #14-16 · [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>用浏览器剪贴板实际读回内容，剪切确认后再清空 |
| 8.22-18 | 清空内容 | [`GridClipboard.erase`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #13-14 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-19 | 开始编辑 | [`GridEditor.open`][s-GridEditor] | [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-20 | 撤销及重做 | [`GridHistory.undo`][s-GridHistory] | [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-21 | 按当前值筛选 | [`GridFilter.add`][s-GridFilter] | [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-22 | 查找及替换 | [`GridPanel.beginFind`][s-GridPanel] | [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>含 Shift+F10、方向键、Esc 和 Enter |
| 8.22-23 | 自定义操作 | [`GridMenu.apply`][s-GridMenu] | [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>示例自定义操作切换标记列 |
| 8.22-24 | 新增行 | [`GridEdit.insert`][s-GridEdit] | [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>分别提交并撤销，核对复制的原值 |
| 8.22-25 | 插入行 | [`GridEdit.insert`][s-GridEdit] | [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>分别提交并撤销，核对复制的原值 |
| 8.22-26 | 复制行 | [`GridEdit.insert`][s-GridEdit] | [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>分别提交并撤销，核对复制的原值 |
| 8.22-27 | 删除行 | [`GridHistory.erase`][s-GridHistory] | [`grid-menu`][t-grid-menu] #21-24 · [`workbook-menus.mjs`][t-workbook-menus.mjs] · [`workbook.mjs`][t-workbook.mjs] |
| 8.22-28 | 展开或折叠详情 | [`GridDetails.show`][s-GridDetails] | [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.22-29 | 选择整行 | [`GridSelection.choose`][s-GridSelection] | [`grid-menu`][t-grid-menu] #19 · [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>复制整行核对跨列数据 |
| 8.22-30 | 自定义行操作 | [`GridMenu.apply`][s-GridMenu] | [`workbook-menus.mjs`][t-workbook-menus.mjs]<br>行命令转交给应用并切换标记 |

### 8.23 数据导入与导出

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.23-01 | 支持 CSV 导入及导出 | [`GridFiles.readRows`][s-GridFiles] [`GridTransfer.receive`][s-GridTransfer] [`GridTransfer.send`][s-GridTransfer] [`document-transfer.hpp`][s-document-transfer] | [`grid-files`][t-grid-files] #1-12 · [`workbook.mjs`][t-workbook.mjs] · [`transfers.mjs`][t-transfers.mjs] · [`render.mjs`][t-render.mjs]<br>上传后预览、校验、追加或替换，再下载对照 |
| 8.23-02 | 支持 TSV 导入及导出 | [`GridFiles.exportRows`][s-GridFiles] [`GridTransfer.receive`][s-GridTransfer] [`GridTransfer.send`][s-GridTransfer] [`document-transfer.hpp`][s-document-transfer] | [`grid-export`][t-grid-export] #7-8 · [`workbook.mjs`][t-workbook.mjs] · [`transfers.mjs`][t-transfers.mjs] · [`render.mjs`][t-render.mjs]<br>含引号、换行和制表符 |
| 8.23-03 | 支持 JSON 导入及导出 | [`GridFiles.readJson`][s-GridFiles] [`GridTransfer.receive`][s-GridTransfer] [`GridTransfer.send`][s-GridTransfer] [`document-transfer.hpp`][s-document-transfer] | [`grid-files`][t-grid-files] #13-16 · [`grid-export`][t-grid-export] #11-18 · [`grid-jobs.mjs`][t-grid-jobs.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`transfers.mjs`][t-transfers.mjs] · [`render.mjs`][t-render.mjs]<br>按记录校验数组语法、嵌套路径和目标类型 |
| 8.23-04 | 支持 Excel 文件导入及导出 | [`SheetReader.workbook`][s-SheetReader] [`GridTransfer.receive`][s-GridTransfer] [`GridTransfer.send`][s-GridTransfer] [`document-transfer.hpp`][s-document-transfer] | [`sheet`][t-sheet] #1-15 · [`sheet-zip`][t-sheet-zip] #1-5 · [`sheet.mjs`][t-sheet.mjs] · [`sheet-inflate.mjs`][t-sheet-inflate.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`transfers.mjs`][t-transfers.mjs] · [`render.mjs`][t-render.mjs]<br>XLSX，可指定读取的工作表，导出单工作表，不执行公式 |
| 8.23-05 | 支持导出全部数据、当前页、当前筛选结果及选中区域 | [`GridFiles.exportRows`][s-GridFiles] | [`grid-export`][t-grid-export] #1,6-8 · [`workbook.mjs`][t-workbook.mjs]<br>区分数据源、筛选结果、当前页和多段选区 |
| 8.23-06 | 支持选择导出列 | [`GridClipboard._column`][s-GridClipboard] | [`grid-clipboard`][t-grid-clipboard] #15 · [`grid-export`][t-grid-export] #8 · [`workbook.mjs`][t-workbook.mjs]<br>指定物理列及顺序，或导出可见列 |
| 8.23-07 | 支持是否包含列标题、行号、隐藏列及汇总行 | [`GridClipboard.Options`][s-GridClipboard] | [`grid-totals`][t-grid-totals] #2-3 · [`grid-export`][t-grid-export] #6-8 · [`workbook.mjs`][t-workbook.mjs] |
| 8.23-08 | 支持原始数据及格式化数据导出 | [`GridFormat.project`][s-GridFormat] | [`grid-format`][t-grid-format] #8-9 · [`workbook.mjs`][t-workbook.mjs]<br>原始表保持不变，另建格式化投影 |
| 8.23-09 | 支持字符编码及分隔符配置 | [`GridFiles.encode`][s-GridFiles] | [`grid-files`][t-grid-files] #1,10-12 · [`grid-clipboard`][t-grid-clipboard] #15 · [`workbook.mjs`][t-workbook.mjs]<br>UTF-8、UTF-16 LE / BE、BOM 和自定义分隔符 |
| 8.23-10 | 支持导入列映射及数据类型转换 | [`GridFiles.map`][s-GridFiles] | [`grid-files`][t-grid-files] #1-8 · [`grid-export`][t-grid-export] #11-13 |
| 8.23-11 | 支持导入预览及错误报告 | [`GridFiles.inspect`][s-GridFiles] | [`grid-files`][t-grid-files] #18-28 · [`grid-export`][t-grid-export] #13 · [`workbook.mjs`][t-workbook.mjs]<br>预览暂存区，校验失败不改原表 |
| 8.23-12 | 大数据量导入导出应支持异步执行、进度反馈及取消操作 | [`GridFiles.exportRows`][s-GridFiles] [`GridTransfer.receive`][s-GridTransfer] [`GridTransfer.send`][s-GridTransfer] [`document-transfer.hpp`][s-document-transfer] | [`grid-jobs.mjs`][t-grid-jobs.mjs] · [`grid-export`][t-grid-export] #1-5,9-10,17-18 · [`sheet`][t-sheet] #8-15 · [`sheet.mjs`][t-sheet.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`transfers.mjs`][t-transfers.mjs] · [`render.mjs`][t-render.mjs] · [`gtk.py`][t-gtk.py] · [`android.py`][t-android.py]<br>区分场景分块与系统写入回执。检查进度、跨块取消、重复、错序、变更格式和拒收。按宿主回调分批处理，调用方提供文件与结果缓冲区 |

### 8.24 动画及视觉反馈

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.24-01 | 行悬停背景平滑过渡 | [`GridStyle.rowColor`][s-GridStyle] | [`grid-transitions`][t-grid-transitions] #1-2,4,8 |
| 8.24-02 | 单元格悬停及焦点边框自然变化 | [`GridStyle.paint`][s-GridStyle] | [`grid-transitions`][t-grid-transitions] #1-8 |
| 8.24-03 | 行选中及取消选中时颜色平滑过渡 | [`GridStyle.rowColor`][s-GridStyle] | [`grid-transitions`][t-grid-transitions] #2-8 |
| 8.24-04 | 当前单元格指示框支持平滑移动 | [`GridMotion.focus`][s-GridMotion] | [`grid-transitions`][t-grid-transitions] #1-6 |
| 8.24-05 | 选择范围变化时边框自然更新 | [`GridPaint._surface`][s-GridPaint] | [`grid-view`][t-grid-view] #4 · [`grid-transitions`][t-grid-transitions] #3-8 |
| 8.24-06 | 列排序图标平滑旋转 | [`GridHeader._arrow`][s-GridHeader] | [`grid-motion`][t-grid-motion] #18-23 · [`workbook.mjs`][t-workbook.mjs]<br>含旋转中间帧的亚像素端点 |
| 8.24-07 | 筛选状态图标平滑出现及消失 | [`GridHeader._filter`][s-GridHeader] | [`grid-transitions`][t-grid-transitions] #1-2,4,6,8 |
| 8.24-08 | 列拖动时显示预览及插入指示动画 | [`GridView._drag`][s-GridView] | [`grid-input`][t-grid-input] #14-16,37-41 · [`grid-motion`][t-grid-motion] #12-17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.24-09 | 列换位时相邻列平滑移动 | [`GridMotion.place`][s-GridMotion] | [`grid-motion`][t-grid-motion] #12-17 · [`workbook.mjs`][t-workbook.mjs] |
| 8.24-10 | 新增行时执行进入动画 | [`GridMotion.rowTransition`][s-GridMotion] | [`grid-motion`][t-grid-motion] #1-4 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.24-11 | 删除行时执行淡出及高度收缩动画 | [`GridMotion._row`][s-GridMotion] | [`grid-motion`][t-grid-motion] #2-4,10-11 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.24-12 | 行详情展开及折叠时执行高度过渡动画 | [`GridMotion._details`][s-GridMotion] | [`grid-motion`][t-grid-motion] #5-7 · [`grid-details`][t-grid-details] #4-8 · [`workbook-menus.mjs`][t-workbook-menus.mjs] |
| 8.24-13 | 分组展开及折叠时执行自然过渡 | [`GridGroups.tick`][s-GridGroups] | [`grid-groups`][t-grid-groups] #4-8 · [`workbook.mjs`][t-workbook.mjs] |
| 8.24-14 | 数据变化时支持短暂高亮 | [`GridMotion.recent`][s-GridMotion] | [`grid-motion`][t-grid-motion] #8-9 · [`grid-transitions`][t-grid-transitions] #9-11<br>逐格标记，下一批或淡出结束时清掉前一批 |
| 8.24-15 | 数据加载时支持骨架屏或加载指示 | [`GridBands._stub`][s-GridBands] | [`grid-transitions`][t-grid-transitions] #16-18 · [`grid-pager`][t-grid-pager] #14-19 |
| 8.24-16 | 快速滚动及大规模数据更新时，自动减少非必要动画 | [`GridMotion._fast`][s-GridMotion] | [`grid-transitions`][t-grid-transitions] #12-15 · [`grid-virtual`][t-grid-virtual] #6-9 · [`grid-viewport.mjs`][t-grid-viewport.mjs] |

### 8.25 DataGrid 事件体系

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 8.25-01 | 数据源 · ItemsSourceChanged、DataLoaded、DataLoadFailed | [`GridPaging.resolve`][s-GridPaging] | [`grid-events`][t-grid-events] #1,3-4,31-32<br>覆盖重试、队列溢出及清空 |
| 8.25-02 | 行生命周期 · LoadingRow、UnloadingRow、RowAdded、RowRemoved | [`GridSource.erase`][s-GridSource] | [`grid-events`][t-grid-events] #4-6<br>删除通知保留原始键 |
| 8.25-03 | 列生命周期 · AutoGeneratingColumn、AutoGeneratedColumns | [`GridBinding.discover`][s-GridBinding] | [`grid-events`][t-grid-events] #2 |
| 8.25-04 | 选择 · SelectionChanging、SelectionChanged | [`GridSelection.choose`][s-GridSelection] | [`grid-events`][t-grid-events] #8-9 · [`grid-review`][t-grid-review] #10-12,27-28<br>拒绝后不移动焦点，失效行不再接受旧请求 |
| 8.25-05 | 当前项 · CurrentCellChanged、CurrentItemChanged | [`GridSelection.focus`][s-GridSelection] | [`grid-events`][t-grid-events] #8,29 |
| 8.25-06 | 编辑 · BeginningEdit、PreparingCellForEdit、CellEditEnding、CellEditEnded | [`GridEdit.approve`][s-GridEdit] | [`grid-events`][t-grid-events] #18,20,23-24 · [`grid-review`][t-grid-review] #23-24,30<br>核验新旧值、触发方式及迟到的批准 |
| 8.25-07 | 行编辑 · RowEditEnding、RowEditEnded | [`GridEdit.prepare`][s-GridEdit] | [`grid-events`][t-grid-events] #20,24,29<br>外部删行也成对结束编辑 |
| 8.25-08 | 校验 · CellValidating、RowValidating、ValidationFailed | [`GridBatch.validateRow`][s-GridBatch] | [`grid-events`][t-grid-events] #19-20 |
| 8.25-09 | 排序 · Sorting、Sorted | [`GridSort.set`][s-GridSort] | [`grid-events`][t-grid-events] #15 · [`grid-review`][t-grid-review] #15-16 |
| 8.25-10 | 筛选 · Filtering、Filtered | [`GridFilter.apply`][s-GridFilter] | [`grid-events`][t-grid-events] #16 · [`workbook.mjs`][t-workbook.mjs]<br>规则先暂存，应用后刷新视图 |
| 8.25-11 | 分组 · Grouping、Grouped | [`GridSort.group`][s-GridSort] | [`grid-events`][t-grid-events] #17 · [`grid-review`][t-grid-review] #17-18 |
| 8.25-12 | 列宽 · ColumnWidthChanging、ColumnWidthChanged | [`GridColumns.resize`][s-GridColumns] | [`grid-events`][t-grid-events] #12 · [`grid-review`][t-grid-review] #1-6<br>联动限宽并在批准前显示预览线 |
| 8.25-13 | 列排序 · ColumnReordering、ColumnReordered | [`GridColumns.move`][s-GridColumns] | [`grid-events`][t-grid-events] #12 · [`grid-review`][t-grid-review] #7-9 |
| 8.25-14 | 行拖动 · RowDragStarted、RowDragOver、RowDropped | [`GridInput.dropRows`][s-GridInput] | [`grid-events`][t-grid-events] #10-11 · [`grid-review`][t-grid-review] #21-22 |
| 8.25-15 | 行详情 · RowDetailsOpening、RowDetailsOpened、RowDetailsClosed | [`GridDetails.show`][s-GridDetails] | [`grid-events`][t-grid-events] #14 · [`grid-review`][t-grid-review] #13-14 |
| 8.25-16 | 剪贴板 · Copying、Pasting、Pasted | [`GridClipboard.paste`][s-GridClipboard] | [`grid-events`][t-grid-events] #26-27 · [`grid-review`][t-grid-review] #25-26<br>拒绝时释放暂存标记并保留原文 |
| 8.25-17 | 滚动 · ScrollChanged、ViewportChanged | [`GridLayout.scroll`][s-GridLayout] | [`grid-events`][t-grid-events] #13 |
| 8.25-18 | 分页 · PageChanging、PageChanged | [`GridPaging.request`][s-GridPaging] | [`grid-events`][t-grid-events] #4,7 · [`grid-review`][t-grid-review] #19-20,29 |
| 8.25-19 | 数据错误 · DataError、CommitFailed | [`GridEvents.peek`][s-GridEvents] | [`grid-events`][t-grid-events] #21-22,30<br>错误携带列、原因及相关键 |

## 9 全局动画与交互统一规范

### 9.1 动画参数建议

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 9.1-01 | 磁吸感应范围 · 12～32 DIP | [`Motion.reach`][s-Motion] | [`motion-policy`][t-motion-policy] #1,6 · [`motion-state`][t-motion-state] #4-7<br>默认 22 DIP，可设为零 |
| 9.1-02 | 最大磁吸偏移 · 1～4 DIP | [`Motion.offset`][s-Motion] | [`motion-policy`][t-motion-policy] #1,6 · [`motion-state`][t-motion-state] #4-7<br>默认 2 DIP |
| 9.1-03 | Button 悬停缩放 · 1.02～1.05 倍 | [`Motion.buttonFactor`][s-Motion] | [`motion-policy`][t-motion-policy] #2,7 · [`button-motion`][t-button-motion] #3-6<br>默认 1.03 倍 |
| 9.1-04 | CheckBox 悬停缩放 · 1.05～1.12 倍 | [`Motion.checkScale`][s-Motion] | [`motion-policy`][t-motion-policy] #2,7 · [`choice-motion`][t-choice-motion] #3-5<br>默认 1.08 倍 |
| 9.1-05 | Slider 悬停缩放 · 1.15～1.30 倍 | [`Motion.thumbScale`][s-Motion] | [`motion-policy`][t-motion-policy] #2,7 · [`slider-motion`][t-slider-motion] #3-4<br>默认 1.22 倍 |
| 9.1-06 | Slider 按下缩放 · 1.30～1.50 倍 | [`Motion.thumbScale`][s-Motion] | [`motion-policy`][t-motion-policy] #2,7 · [`slider-motion`][t-slider-motion] #5-9<br>默认 1.40 倍 |
| 9.1-07 | 悬停动画 · 120～200 ms | [`Motion.hoverTime`][s-Motion] | [`motion-policy`][t-motion-policy] #3,14<br>默认 155 ms |
| 9.1-08 | 按下反馈 · 60～120 ms | [`Motion.pressTime`][s-Motion] | [`motion-policy`][t-motion-policy] #3,19<br>默认 72 ms |
| 9.1-09 | 释放回弹 · 180～320 ms | [`Motion.releaseTime`][s-Motion] | [`motion-policy`][t-motion-policy] #3 · [`motion-state`][t-motion-state] #16-18<br>默认 210 ms |
| 9.1-10 | 颜色过渡 · 120～220 ms | [`Motion.colourTime`][s-Motion] | [`motion-policy`][t-motion-policy] #3,10 · [`choice-motion`][t-choice-motion] #6-12<br>默认 165 ms |
| 9.1-11 | 弹出动画 · 180～300 ms | [`Motion.popupTime`][s-Motion] | [`motion-policy`][t-motion-policy] #4,10 · [`bar-motion`][t-bar-motion] #10-16<br>默认 240 ms |
| 9.1-12 | SwipeAction 回弹 · 220～400 ms | [`Motion.swipeTime`][s-Motion] | [`motion-policy`][t-motion-policy] #4,9 · [`swipe`][t-swipe] #7-10<br>默认 300 ms |
| 9.1-13 | 滚动条轨道隐藏延迟 · 600～1200 ms | [`Motion.hideDelay`][s-Motion] | [`motion-policy`][t-motion-policy] #1,6 · [`motion-state`][t-motion-state] #25-30<br>默认 850 ms |
| 9.1-14 | 图表数据过渡 · 300～600 ms | [`Motion.timeline`][s-Motion] | [`motion-policy`][t-motion-policy] #4,8 · [`plot-motion`][t-plot-motion] #6-17<br>默认 440 ms |
| 9.1-15 | DataGrid 行展开 · 180～300 ms | [`Motion.detailTime`][s-Motion] | [`motion-policy`][t-motion-policy] #4,10 · [`grid-motion`][t-grid-motion] #5-7<br>默认 220 ms，分组与详情共享 |
| 9.1-16 | 长按初始延迟 · 350～500 ms | [`Motion.holdDelay`][s-Motion] | [`motion-policy`][t-motion-policy] #5,9 · [`intervals.mjs`][t-intervals.mjs]<br>默认 420 ms |
| 9.1-17 | 长按重复间隔 · 40～100 ms | [`Motion.holdInterval`][s-Motion] | [`motion-policy`][t-motion-policy] #5,9 · [`intervals.mjs`][t-intervals.mjs]<br>默认 70 ms |

### 9.2 非线性缓动

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 9.2-01 | EaseOutCubic：悬停、快速进入 | [`Animation.ease`][s-Animation] | [`motion`][t-motion] #2 · [`motion-policy`][t-motion-policy] #35-40<br>快速接近滑块目标 |
| 9.2-02 | EaseInOutCubic：颜色变化、状态切换 | [`GridMotion.rowTransition`][s-GridMotion] | [`grid-motion`][t-grid-motion] #1-4 · [`grid-transitions`][t-grid-transitions] #2-8<br>对称进入和离开 |
| 9.2-03 | EaseOutQuart：滑动吸附及自然减速 | [`ScrollViewer.scrollTo`][s-ScrollViewer] | [`scroll-motion`][t-scroll-motion] #1-7 · [`swipe`][t-swipe] #7-10<br>滚动与吸附 |
| 9.2-04 | EaseOutQuint：较大范围的位置过渡 | [`GridMotion.focus`][s-GridMotion] | [`motion-policy`][t-motion-policy] #8 · [`motion`][t-motion] #2 · [`grid-view`][t-grid-view] #1<br>焦点框横纵位置 |
| 9.2-05 | EaseOutBack：轻微弹出反馈 | [`Animation.outBack`][s-Animation] | [`motion-state`][t-motion-state] #2 · [`bar-motion`][t-bar-motion] #10-14<br>弹出和选中反馈 |
| 9.2-06 | Spring：磁吸恢复、弹性回弹及滑动释放 | [`Motion._spring`][s-Motion] | [`motion-state`][t-motion-state] #2,5-10,18<br>反向时保留当前速度 |
| 9.2-07 | 自定义 Bézier 曲线：需要精确控制的动画 | [`Motion.bezierTween`][s-Motion] | [`bezier`][t-bezier] #1-22<br>独立方程核对端点、过冲、反向与退化曲线 |

### 9.3 动画状态管理

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 9.3-01 | 动画支持中断、暂停、恢复及反向过渡 | [`Motion.pause`][s-Motion] | [`animation`][t-animation] #4-12 · [`motion-policy`][t-motion-policy] #14-18,25-30 |
| 9.3-02 | 新动画从当前实际渲染状态开始 | [`Motion.tween`][s-Motion] | [`motion-policy`][t-motion-policy] #23-27 · [`bezier`][t-bezier] #12-15 |
| 9.3-03 | 快速重复操作时不得频繁重置至初始状态 | [`Motion._sample`][s-Motion] | [`motion-state`][t-motion-state] #7-12 · [`choice-motion`][t-choice-motion] #6-13 |
| 9.3-04 | 同一属性的动画应正确管理优先级，避免互相覆盖 | [`Motion.priorityTween`][s-Motion] | [`motion-policy`][t-motion-policy] #23-27,35-40<br>同帧高优先级生效，松手后交还模型 |
| 9.3-05 | 鼠标悬停、按下、释放、选中及禁用状态之间应协调过渡 | [`Motion.sampleIn`][s-Motion] | [`motion-state`][t-motion-state] #11-23 · [`button-motion`][t-button-motion] #8-16 |
| 9.3-06 | 控件隐藏、销毁或脱离可视树后及时停止动画 | [`Motion.forget`][s-Motion] | [`motion-policy`][t-motion-policy] #20-22,28-30 · [`button-motion`][t-button-motion] #16<br>显式释放或跨帧失效，静止不申请时钟 |
| 9.3-07 | 提供全局动画开关及动画速度配置 | [`Motion.configure`][s-Motion] | [`motion-policy`][t-motion-policy] #13,31-32<br>10% 至 400%，保留小数毫秒 |
| 9.3-08 | 支持系统减少动态效果设置 | [`Motion.reduced`][s-Motion] | [`motion-policy`][t-motion-policy] #33-34 · [`grid-motion`][t-grid-motion] #7,10 · [`intervals.mjs`][t-intervals.mjs]<br>系统减少动态效果或高对比度优先 |

### 9.4 主题及样式适配

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 9.4-01 | 完整适配浅色主题及深色主题 | [`Theme.resolve`][s-Theme] | [`theme`][t-theme] #1,8 · [`intervals.mjs`][t-intervals.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`gallery-contrast.mjs`][t-gallery-contrast.mjs] |
| 9.4-02 | 支持自定义主题色 | [`Theme.setAccents`][s-Theme] [`Widgets.tint`][s-Widgets] | [`theme`][t-theme] #2-3,5-7,11 · [`theme`][t-theme] #19-23 · [`theme-reference.mjs`][t-theme-reference.mjs]<br>日夜分别设置，透明度错误时保留原值 |
| 9.4-03 | 支持运行时动态切换主题 | [`View.begin`][s-View] | [`theme`][t-theme] #8-11 · [`intervals.mjs`][t-intervals.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`gallery-contrast.mjs`][t-gallery-contrast.mjs] |
| 9.4-04 | 支持高对比度模式 | [`Theme.contrastPalette`][s-Theme] | [`theme`][t-theme] #4 · [`motion-policy`][t-motion-policy] #34 · [`workbook.mjs`][t-workbook.mjs] |
| 9.4-05 | 所有颜色、尺寸、间距、圆角及动画参数尽可能通过统一资源管理 | [`Theme.setMetrics`][s-Theme] | [`theme`][t-theme] #12-18 · [`motion-policy`][t-motion-policy] #1-13<br>通用资源覆盖字号、间距、圆角、强调色与动画，各控件仍可定义专有尺寸 |
| 9.4-06 | 保留控件自身的样式覆盖能力 | [`View.setStyle`][s-View] | [`theme`][t-theme] #8-10 |
| 9.4-07 | 不得因主题切换导致当前编辑、选择、焦点及滚动状态丢失 | [`View.begin`][s-View] [`GridView.gridView`][s-GridView] [`TextBox.templatedTextBox`][s-TextBox] [`control-region.hpp`][s-control-region] | [`workbook.mjs`][t-workbook.mjs] · [`text-box.mjs`][t-text-box.mjs] · [`text-box-win32.py`][t-text-box-win32.py] · [`presenters.mjs`][t-presenters.mjs] · [`render.mjs`][t-render.mjs] · [`android.py`][t-android.py] · [`gtk.py`][t-gtk.py] · [`portable.mjs`][t-portable.mjs]<br>已滚动且正在编辑的表格连续切换日夜与高对比度，核对草稿、选区、焦点和视口 |

### 9.5 性能及稳定性

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 9.5-01 | 优先使用渲染变换实现缩放及视觉偏移 | [`Motion._project`][s-Motion] | [`motion-policy`][t-motion-policy] #7 · [`subpixel.mjs`][t-subpixel.mjs] · [`render.mjs`][t-render.mjs] · [`materials.mjs`][t-materials.mjs]<br>同时检查字形原点与几何边界 |
| 9.5-02 | 避免动画期间频繁触发布局测量及重新排列 | [`Motion.positionIn`][s-Motion] | [`button-motion`][t-button-motion] #8-16 · [`render.mjs`][t-render.mjs] · [`frame-clock.mjs`][t-frame-clock.mjs]<br>动画复用命中区域、布局和文字度量 |
| 9.5-03 | 避免每帧创建大量临时对象 | [`runtime.mjs`][s-runtime] | [`frame-clock.mjs`][t-frame-clock.mjs] · [`render.mjs`][t-render.mjs]<br>统计内容不变的帧与缓存复用 |
| 9.5-04 | 避免重复注册事件及未释放的定时器 | [`bay.mjs`][s-bay] | [`frame-clock.mjs`][t-frame-clock.mjs] · [`clock-win32.py`][t-clock-win32.py]<br>空闲、暂停、最小化及恢复 |
| 9.5-05 | 合理管理动画资源、鼠标捕获及输入焦点 | [`Motion.forget`][s-Motion] | [`motion-policy`][t-motion-policy] #20-22,28-30 · [`ranges.mjs`][t-ranges.mjs] · [`inbox.mjs`][t-inbox.mjs] · [`presenters.mjs`][t-presenters.mjs] |
| 9.5-06 | 不可见控件应暂停非必要动画 | [`Motion.sampleIn`][s-Motion] | [`motion-policy`][t-motion-policy] #14-18,32 · [`grid-motion`][t-grid-motion] #7,10 · [`frame-clock.mjs`][t-frame-clock.mjs] |
| 9.5-07 | 高频输入及数据更新应进行合理合并及局部刷新 | [`GridMotion.recent`][s-GridMotion] | [`grid-transitions`][t-grid-transitions] #9-11,14 · [`grid-jobs.mjs`][t-grid-jobs.mjs] · [`render.mjs`][t-render.mjs]<br>增量脏区、按帧合并与局部更新 |
| 9.5-08 | 大量控件同时存在时，仍应保持稳定的交互响应 | [`DataGrid.drawPane`][s-DataGrid] | [`grid-volume.mjs`][t-grid-volume.mjs] · [`grid-viewport.mjs`][t-grid-viewport.mjs]<br>十万行、十二列，检查视口节点数与远距定位 |
| 9.5-09 | 以常规交互场景下稳定达到 60 FPS 为优化目标，并适配高刷新率显示器 | [`frame-clock.hpp`][s-frame-clock] | [`render.mjs`][t-render.mjs] · [`clock-win32.py`][t-clock-win32.py] · [`frame-clock.mjs`][t-frame-clock.mjs]<br>分开测量提交耗时、帧调度和屏幕刷新率。未测每台设备的实际呈现帧率 |
| 9.5-10 | 完整处理高 DPI、多显示器及窗口缩放 | [`bay.mjs`][s-bay] | [`render.mjs`][t-render.mjs] · [`frame-clock.mjs`][t-frame-clock.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`portable.mjs`][t-portable.mjs]<br>实测动态缩放与分数倍率。未实拖窗口跨不同 DPI 的物理屏幕 |
| 9.5-11 | 支持键盘操作、屏幕阅读器及必要的无障碍信息 | [`Accessibility.node`][s-Accessibility] | [`ranges.mjs`][t-ranges.mjs] · [`accessibility-win32.py`][t-accessibility-win32.py] · [`android.py`][t-android.py] · [`gtk.py`][t-gtk.py] · [`portable.mjs`][t-portable.mjs]<br>查询 Chromium、UIA、Android 和 AT-SPI 可访问性树，真人读屏流程待测 |

## 10 最终实现与验收要求

| 编号 | 验收目标 | 实现位置 | 复测依据 |
| --- | --- | --- | --- |
| 10-01 | 功能完整性。所有列出的功能均需具备实际可运行的实现，包括属性、方法、事件、数据绑定、输入处理、状态切换及视觉反馈 | [`View.begin`][s-View] | [`coverage.mjs`][t-coverage.mjs] · [`library.mjs`][t-library.mjs] · [`workbook.mjs`][t-workbook.mjs]<br>逐条对照前九章的 API、行为与集成测试，目录检查只验证名称 |
| 10-02 | 禁止占位实现。不允许保留空方法、无效属性、仅有声明的接口、未实现的事件、硬编码演示数据或仅用于展示外观的模拟逻辑 | [`GridEvents`][s-GridEvents] | [`grid-events`][t-grid-events] #1-16 · [`grid-binding`][t-grid-binding] #1-8 · [`sheet.mjs`][t-sheet.mjs] · [`transfers.mjs`][t-transfers.mjs]<br>通过非示例数据、事件顺序、失败路径及真实 I/O 检查行为 |
| 10-03 | 保持现有架构兼容性。优先复用现有控件体系、渲染机制、主题资源、动画框架及事件系统，避免无必要地破坏原有 API 和使用方式 | [`View`][s-View] | [`library.mjs`][t-library.mjs] · [`coverage.mjs`][t-coverage.mjs] · [`render.mjs`][t-render.mjs] · [`package-render.mjs`][t-package-render.mjs]<br>同时编译离线 Gallery，覆盖旧入口和现有宿主协议 |
| 10-04 | 统一公共逻辑。将磁吸、缩放、按压、回弹、颜色推导、缓动动画及状态管理等通用能力进行合理封装，避免各控件重复实现相同逻辑 | [`Motion`][s-Motion] | [`motion-state`][t-motion-state] #1-12 · [`motion-policy`][t-motion-policy] #1-34 · [`theme`][t-theme] #1-18 |
| 10-05 | 完整覆盖派生控件。修改应覆盖相关基类、派生类、组合控件及内部嵌套使用的控件，确保不同使用场景下行为一致 | [`Widgets`][s-Widgets] | [`button-motion`][t-button-motion] #1-16 · [`choice-motion`][t-choice-motion] #1-13 · [`interactions.mjs`][t-interactions.mjs] · [`intervals.mjs`][t-intervals.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`selector`][t-selector] #19-23 · [`scroll-document`][t-scroll-document] #1-23 · [`gallery-contrast.mjs`][t-gallery-contrast.mjs] · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] |
| 10-06 | 完善示例页面。为 SwipeAction、NumberBox、DataGrid 及其他修改后的控件提供完整的交互示例，展示不同配置、状态及使用场景，并允许实际操作验证 | [`View`][s-View] | [`interactions.mjs`][t-interactions.mjs] · [`intervals.mjs`][t-intervals.mjs] · [`ranges.mjs`][t-ranges.mjs] · [`series.mjs`][t-series.mjs] · [`quantities.mjs`][t-quantities.mjs] · [`inbox.mjs`][t-inbox.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`text-box.mjs`][t-text-box.mjs] · [`gallery-contrast.mjs`][t-gallery-contrast.mjs] · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`gallery-samples.mjs`][t-gallery-samples.mjs] · [`samples.mjs`][t-samples.mjs]<br>八个可操作示例与 Gallery 独立程序均有回归检查 |
| 10-07 | 完善边界测试。覆盖快速连续点击、频繁切换状态、反向拖动、失去焦点、控件禁用、数据动态变化、异常输入、窗口缩放及大数据量等情况 | [`Window`][s-Window] [`Window.pointerClicks`][s-Window] | [`motion-policy`][t-motion-policy] #13-40 · [`ranges.mjs`][t-ranges.mjs] · [`inbox.mjs`][t-inbox.mjs] · [`quantities.mjs`][t-quantities.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`grid-volume.mjs`][t-grid-volume.mjs] · [`pointer-clicks`][t-pointer-clicks] #1-4 · [`pointer-series.mjs`][t-pointer-series.mjs] · [`pointer-series-win32.py`][t-pointer-series-win32.py] · [`gtk.py`][t-gtk.py] · [`android.py`][t-android.py] · [`portable.mjs`][t-portable.mjs] |
| 10-08 | 完整编译与运行验证。所有修改完成后进行全量编译、运行验证、交互测试及必要的性能测试，修复新增的编译错误、运行异常、内存泄漏及明显的视觉问题 | [`View`][s-View] | [`library.mjs`][t-library.mjs] · [`render.mjs`][t-render.mjs] · [`frame-clock.mjs`][t-frame-clock.mjs] · [`clock-win32.py`][t-clock-win32.py] · [`android.py`][t-android.py] · [`gtk.py`][t-gtk.py] · [`materials.mjs`][t-materials.mjs]<br>编译、运行、动画和性能分别记录。无全平台内存泄漏证明 |
| 10-09 | 保持功能与视觉一致性。所有控件在不同主题、不同尺寸、不同输入方式及不同状态下均应具备合理、一致且自然的交互表现 | [`Theme`][s-Theme] | [`theme`][t-theme] #1-18 · [`interactions.mjs`][t-interactions.mjs] · [`ranges.mjs`][t-ranges.mjs] · [`workbook.mjs`][t-workbook.mjs] · [`intervals.mjs`][t-intervals.mjs] · [`gallery-contrast.mjs`][t-gallery-contrast.mjs] · [`gallery-scroll.mjs`][t-gallery-scroll.mjs] · [`catalogue.mjs`][t-catalogue.mjs] · [`portable.mjs`][t-portable.mjs]<br>用代表性组合检查颜色、缩放、交互及可见焦点，范围见实测说明 |

[s-Accessibility]: ../stdlib/ui/Accessibility.jal
[s-Animation]: ../stdlib/ui/Animation.jal
[s-Bars]: ../stdlib/ui/Bars.jal
[s-ChartView]: ../stdlib/ui/ChartView.jal
[s-Charts]: ../stdlib/ui/Charts.jal
[s-DataGrid]: ../stdlib/ui/DataGrid.jal
[s-DecimalMath]: ../stdlib/ui/DecimalMath.jal
[s-DecimalModel]: ../stdlib/ui/DecimalModel.jal
[s-DecimalText]: ../stdlib/ui/DecimalText.jal
[s-Controls]: ../stdlib/ui/Controls.jal
[s-Drawing]: ../stdlib/ui/Drawing.jal
[s-GridActions]: ../stdlib/ui/GridActions.jal
[s-GridBands]: ../stdlib/ui/GridBands.jal
[s-GridBatch]: ../stdlib/ui/GridBatch.jal
[s-GridBinding]: ../stdlib/ui/GridBinding.jal
[s-GridClipboard]: ../stdlib/ui/GridClipboard.jal
[s-GridColumns]: ../stdlib/ui/GridColumns.jal
[s-GridDates]: ../stdlib/ui/GridDates.jal
[s-GridDetails]: ../stdlib/ui/GridDetails.jal
[s-GridEdit]: ../stdlib/ui/GridEdit.jal
[s-GridEditor]: ../stdlib/ui/GridEditor.jal
[s-GridEvents]: ../stdlib/ui/GridEvents.jal
[s-GridFiles]: ../stdlib/ui/GridFiles.jal
[s-GridFill]: ../stdlib/ui/GridFill.jal
[s-GridFilter]: ../stdlib/ui/GridFilter.jal
[s-GridFind]: ../stdlib/ui/GridFind.jal
[s-GridFormat]: ../stdlib/ui/GridFormat.jal
[s-GridGroupPanel]: ../stdlib/ui/GridGroupPanel.jal
[s-GridGroups]: ../stdlib/ui/GridGroups.jal
[s-GridHeader]: ../stdlib/ui/GridHeader.jal
[s-GridHistory]: ../stdlib/ui/GridHistory.jal
[s-GridInput]: ../stdlib/ui/GridInput.jal
[s-GridLayout]: ../stdlib/ui/GridLayout.jal
[s-GridMenu]: ../stdlib/ui/GridMenu.jal
[s-GridMotion]: ../stdlib/ui/GridMotion.jal
[s-GridNavigation]: ../stdlib/ui/GridNavigation.jal
[s-GridNumber]: ../stdlib/ui/GridNumber.jal
[s-GridPager]: ../stdlib/ui/GridPager.jal
[s-GridPaging]: ../stdlib/ui/GridPaging.jal
[s-GridPaint]: ../stdlib/ui/GridPaint.jal
[s-GridPan]: ../stdlib/ui/GridPan.jal
[s-GridPanel]: ../stdlib/ui/GridPanel.jal
[s-GridPattern]: ../stdlib/ui/GridPattern.jal
[s-GridRows]: ../stdlib/ui/GridRows.jal
[s-GridRules]: ../stdlib/ui/GridRules.jal
[s-GridSelection]: ../stdlib/ui/GridSelection.jal
[s-GridSort]: ../stdlib/ui/GridSort.jal
[s-GridSource]: ../stdlib/ui/GridSource.jal
[s-GridState]: ../stdlib/ui/GridState.jal
[s-GridStyle]: ../stdlib/ui/GridStyle.jal
[s-GridSummary]: ../stdlib/ui/GridSummary.jal
[s-GridTemplates]: ../stdlib/ui/GridTemplates.jal
[s-GridTotals]: ../stdlib/ui/GridTotals.jal
[s-GridTransfer]: ../stdlib/ui/GridTransfer.jal
[s-GridValues]: ../stdlib/ui/GridValues.jal
[s-GridView]: ../stdlib/ui/GridView.jal
[s-Motion]: ../stdlib/ui/Motion.jal
[s-NumberEditor]: ../stdlib/ui/NumberEditor.jal
[s-Plots]: ../stdlib/ui/Plots.jal
[s-Reader]: ../stdlib/ui/Reader.jal
[s-ScrollViewer]: ../stdlib/ui/ScrollViewer.jal
[s-SheetReader]: ../stdlib/ui/SheetReader.jal
[s-Sliders]: ../stdlib/ui/Sliders.jal
[s-SwipeAction]: ../stdlib/ui/SwipeAction.jal
[s-SwipeItems]: ../stdlib/ui/SwipeItems.jal
[s-SwipeSession]: ../stdlib/ui/SwipeSession.jal
[s-TextBox]: ../stdlib/ui/TextBox.jal
[s-Shapes]: ../stdlib/ui/Shapes.jal
[s-Theme]: ../stdlib/ui/Theme.jal
[s-TreeSelector]: ../stdlib/ui/TreeSelector.jal
[s-View]: ../stdlib/ui/View.jal
[s-Widgets]: ../stdlib/ui/Widgets.jal
[s-Window]: ../stdlib/ui/Window.jal
[s-bay]: ../ui/web/bay.mjs
[s-control-region]: ../ui/native/control-region.hpp
[s-controls]: ../ui/web/controls.mjs
[s-document-transfer]: ../ui/native/document-transfer.hpp
[s-frame-clock]: ../ui/native/frame-clock.hpp
[s-runtime]: ../ui/web/runtime.mjs
[t-accessibility-win32.py]: ../tests/ui-accessibility-win32.py
[t-android.py]: ../tests/ui-android.py
[t-animation]: ../tests/ui-animation.jal
[t-bar-motion]: ../tests/ui-bar-motion.jal
[t-bezier]: ../tests/ui-bezier.jal
[t-bloom.mjs]: ../tests/ui-bloom.mjs
[t-button-motion]: ../tests/ui-button-motion.jal
[t-catalogue.mjs]: ../tests/ui-catalogue.mjs
[t-chart-animation]: ../tests/ui-chart-animation.jal
[t-chart-view]: ../tests/ui-chart-view.jal
[t-choice-motion]: ../tests/ui-choice-motion.jal
[t-clock-win32.py]: ../tests/ui-clock-win32.py
[t-contours.mjs]: ../tests/ui-contours.mjs
[t-coverage.mjs]: ../tests/ui-coverage.mjs
[t-decimal-math]: ../tests/ui-decimal-math.jal
[t-decimal-model]: ../tests/ui-decimal-model.jal
[t-decimal-reference.mjs]: ../tests/ui-decimal-reference.mjs
[t-decimal-text]: ../tests/ui-decimal-text.jal
[t-editors-win32.py]: ../tests/ui-editors-win32.py
[t-frame-clock.mjs]: ../tests/ui-frame-clock.mjs
[t-gallery-chart-motion.mjs]: ../tests/gallery-chart-motion.mjs
[t-gallery-contrast.mjs]: ../tests/gallery-contrast.mjs
[t-gallery-samples.mjs]: ../tests/gallery-samples.mjs
[t-gallery-scroll.mjs]: ../tests/gallery-scroll.mjs
[t-grid-actions]: ../tests/ui-grid-actions.jal
[t-grid-binding]: ../tests/ui-grid-binding.jal
[t-grid-clipboard]: ../tests/ui-grid-clipboard.jal
[t-grid-columns]: ../tests/ui-grid-columns.jal
[t-grid-dates]: ../tests/ui-grid-dates.jal
[t-grid-delete]: ../tests/ui-grid-delete.jal
[t-grid-details]: ../tests/ui-grid-details.jal
[t-grid-edit]: ../tests/ui-grid-edit.jal
[t-grid-editor]: ../tests/ui-grid-editor.jal
[t-grid-events]: ../tests/ui-grid-events.jal
[t-grid-export]: ../tests/ui-grid-export.jal
[t-grid-feedback]: ../tests/ui-grid-feedback.jal
[t-grid-files]: ../tests/ui-grid-files.jal
[t-grid-fill]: ../tests/ui-grid-fill.jal
[t-grid-filter]: ../tests/ui-grid-filter.jal
[t-grid-find]: ../tests/ui-grid-find.jal
[t-grid-format]: ../tests/ui-grid-format.jal
[t-grid-group-panel]: ../tests/ui-grid-group-panel.jal
[t-grid-groups]: ../tests/ui-grid-groups.jal
[t-grid-history]: ../tests/ui-grid-history.jal
[t-grid-input]: ../tests/ui-grid-input.jal
[t-grid-jobs.mjs]: ../tests/ui-grid-jobs.mjs
[t-grid-layout]: ../tests/ui-grid-layout.jal
[t-grid-menu]: ../tests/ui-grid-menu.jal
[t-grid-motion]: ../tests/ui-grid-motion.jal
[t-grid-navigation]: ../tests/ui-grid-navigation.jal
[t-grid-nested]: ../tests/ui-grid-nested.jal
[t-grid-pager]: ../tests/ui-grid-pager.jal
[t-grid-paging]: ../tests/ui-grid-paging.jal
[t-grid-pan]: ../tests/ui-grid-pan.jal
[t-grid-panel]: ../tests/ui-grid-panel.jal
[t-grid-pattern.mjs]: ../tests/ui-grid-pattern.mjs
[t-grid-review]: ../tests/ui-grid-review.jal
[t-grid-rules]: ../tests/ui-grid-rules.jal
[t-grid-selection]: ../tests/ui-grid-selection.jal
[t-grid-sort]: ../tests/ui-grid-sort.jal
[t-grid-source]: ../tests/ui-grid-source.jal
[t-grid-state]: ../tests/ui-grid-state.jal
[t-grid-summary]: ../tests/ui-grid-summary.jal
[t-grid-templates]: ../tests/ui-grid-templates.jal
[t-grid-totals]: ../tests/ui-grid-totals.jal
[t-grid-transitions]: ../tests/ui-grid-transitions.jal
[t-grid-values]: ../tests/ui-grid-values.jal
[t-grid-view]: ../tests/ui-grid-view.jal
[t-grid-viewport.mjs]: ../tests/ui-grid-viewport.mjs
[t-grid-virtual]: ../tests/ui-grid-virtual.jal
[t-grid-volume.mjs]: ../tests/ui-grid-volume.mjs
[t-grid-widths.mjs]: ../tests/ui-grid-widths.mjs
[t-gtk.py]: ../tests/ui-gtk.py
[t-inbox.mjs]: ../tests/ui-inbox.mjs
[t-interactions.mjs]: ../tests/ui-interactions.mjs
[t-intervals-win32.py]: ../tests/ui-intervals-win32.py
[t-intervals.mjs]: ../tests/ui-intervals.mjs
[t-library.mjs]: ../tests/ui-library.mjs
[t-materials.mjs]: ../tests/ui-materials.mjs
[t-motion]: ../tests/ui-motion.jal
[t-motion-policy]: ../tests/ui-motion-policy.jal
[t-motion-state]: ../tests/ui-motion-state.jal
[t-number-editor]: ../tests/ui-number-editor.jal
[t-package-render.mjs]: ../tests/ui-package-render.mjs
[t-plot-motion]: ../tests/ui-plot-motion.jal
[t-pointer-clicks]: ../tests/ui-pointer-clicks.jal
[t-pointer-series-win32.py]: ../tests/ui-pointer-series-win32.py
[t-pointer-series.mjs]: ../tests/ui-pointer-series.mjs
[t-portable.mjs]: ../tests/ui-portable.mjs
[t-presenters.mjs]: ../tests/ui-presenters.mjs
[t-quantities.mjs]: ../tests/ui-quantities.mjs
[t-ranges.mjs]: ../tests/ui-ranges.mjs
[t-render.mjs]: ../tests/ui-render.mjs
[t-samples.mjs]: ../tests/ui-samples.mjs
[t-scroll-document]: ../tests/ui-scroll-document.jal
[t-scroll-motion]: ../tests/ui-scroll-motion.jal
[t-selector]: ../tests/ui-selector.jal
[t-series.mjs]: ../tests/ui-series.mjs
[t-sheet]: ../tests/ui-sheet.jal
[t-sheet-inflate.mjs]: ../tests/ui-sheet-inflate.mjs
[t-sheet-zip]: ../tests/ui-sheet-zip.jal
[t-sheet.mjs]: ../tests/ui-sheet.mjs
[t-slider-motion]: ../tests/ui-slider-motion.jal
[t-sliders]: ../tests/ui-sliders.jal
[t-studio.mjs]: ../tests/ui-studio.mjs
[t-subpixel.mjs]: ../tests/ui-subpixel.mjs
[t-swipe]: ../tests/ui-swipe.jal
[t-swipe-items]: ../tests/ui-swipe-items.jal
[t-swipe-routing]: ../tests/ui-swipe-routing.jal
[t-swipe-session]: ../tests/ui-swipe-session.jal
[t-text-box-win32.py]: ../tests/ui-text-box-win32.py
[t-text-box.mjs]: ../tests/ui-text-box.mjs
[t-theme]: ../tests/ui-theme.jal
[t-theme-reference.mjs]: ../tests/ui-theme-reference.mjs
[t-track-input]: ../tests/ui-track-input.jal
[t-transfers.mjs]: ../tests/ui-transfers.mjs
[t-workbook-menus.mjs]: ../tests/ui-workbook-menus.mjs
[t-workbook-win32.py]: ../tests/ui-workbook-win32.py
[t-workbook.mjs]: ../tests/ui-workbook.mjs
