# Jalium UI Mini

从仓库根目录打开 [gallery.jalproj](../gallery.jalproj)。[窗口入口](app/main.jal)接收事件并分发到控件库、入门示例和 JAL 教程。清单按声明顺序列出源文件，新增文件时也要把路径写入清单，放在使用它的代码之前。

控件预览和窗口示例使用 `use Std.UI.View as UI;`。先处理输入，再调用 `UI.begin(e)` 或 `UI.styled(s,state)`，用 `UI.present()` 提交。保留控件编号即可在重绘后继续处理焦点和拖动。

## 学习 JAL

「JAL 教程」有 4 章 24 课。选择章节会展开六课，窄窗口点「目录」选课，Esc 收起目录。左右方向键翻课。先读原例，再切到「练习版」查看绿色竖线标出的修改。点「查看输出」核对当前版本的预期结果和原因。查词后点「入门课程」可以回到原来的练习。

「保存源码」保存正在阅读的版本。要自行运行，把文件存为 `demo.jal`，在工具链根目录使用 `.\jal.ps1 run demo.jal -Release` 或 `./jal run demo.jal --release`。每一课都是控制台程序。第 24 课模拟按钮编号，点「按钮示例」可以继续查看实际窗口事件。

## 在哪里修改

| 内容 | 源码 |
| --- | --- |
| 深浅主题、文字与表面配色、选中态 | [app/theme.jal](app/theme.jal) |
| 顶栏导航、窗口布局和页面切换 | [app/navigation.jal](app/navigation.jal)、[app/paint.jal](app/paint.jal) |
| 控件登记、预览和事件 | [共享控件目录](../examples/ui/catalogue/)、[分隔线、纸张和二维码示例](controls/passive.jal)、[控件页](controls/page.jal) |
| 绘制代码、事件代码、语法着色和滚动 | [reader](reader/) |
| 九个入门示例和分步说明 | [tour](tour/) |
| 语言课程、关键字与符号检索 | [learn](learn/) |

共享控件位于 `examples/ui/catalogue/src/`。完整仓库中的 `examples/ui/catalogue.jalproj` 为独立控件目录指定入口。两份清单都按声明顺序引用共享文件，文件名无需数字前缀。Gallery 直接编译其中的共享文件，清单只保留 [app/main.jal](app/main.jal) 这一个入口。移动整个工程时请同时保留清单和它旁边的 `gallery/`、`examples/ui/catalogue/`。

## 滚动和键盘操作

控件目录、代码区、语法索引和小窗口的入门示例列表按逻辑像素滚动。光标所在区域独立响应滚轮。拖动滚动条可以停在一行中间，只有可见的部分接受点击。列表重新排版时会保留顶部条目的位置，已滚到底部时会保留末项。

拨动滚轮时，内容立即移动，随后逐帧减速。连续拨动会累加目标距离，反向时立即从当前位置掉头。高精度滚动输入、小幅位移和拖动滑块直接移动内容。长按箭头进入连滚后，内容随每一帧移动，松开即停。开启系统的减少动态效果选项后，滚轮直接到达目标位置。

Windows 使用系统设置的滚轮行数和水平滚动字符数，每单位换算为 16 个逻辑像素。高精度滚轮的零头会累积到下一次输入。系统设置为不滚动或按页滚动时仍按该设置执行。

列表滚动条获得焦点后，方向键每次移动 16 个逻辑像素。Page Up 和 Page Down 每次移动一个视口，Home 和 End 跳至首尾。焦点在目录条目上时，上下键会移动到相邻控件并将其完整显示。

## 拖动关系图

在 `FlowchartDiagram` 和 `NetworkGraph` 中，拖动节点会移动该节点和相连的线，拖动空白处会平移整张图。画布获得焦点后，方向键平移整图，Shift 加方向键移动选中的节点。拖动中按 Esc 取消，按 Home 恢复初始布局。「重置」还会恢复选中项和示例数据。

拖动 `SankeyDiagram` 会平移图形，流量由下方按钮调整。`MermaidDiagram` 和 `MarkdownDiagram` 会根据输入的文本自动排版，点击节点可选中步骤，拖动空白处可平移。缩略图上下拖动，`Viewport3D` 左右拖动旋转。

## 调试工具

Windows 与 Web 的 Debug 构建在首次收到窗口事件时调用 `Window.useDeveloperTools()`。F12 打开和关闭独立的开发者工具窗口，F3 在应用左上角显示或隐藏性能浮层。两者使用 [Std.UI.View 调试视图](../ui/scene/devtools.jal) 和各自的绘制表面。开关、移动或缩放检查器都不会改变应用的内容尺寸。Web 版需要浏览器允许打开弹出窗口。

- 「元素」左侧的可视树按控件的父子关系展开。点击箭头或按左右键展开和折叠，按上下键选择节点。Home 和 End 定位到首尾。可按名称、类型或编号筛选，匹配项会保留祖先路径。
- 鼠标悬停在可视树的一行上时，应用窗口会按实际尺寸标出该元素的四层盒模型，颜色与右栏一致。悬停期间右栏保留选中元素的属性。移出树行后恢复原来的选中提示。
- 按 Ctrl+Shift+C 后点击应用中的元素，可自动展开并定位到该节点。按 Esc 取消拾取。右侧显示相对父级的位置、窗口坐标、可见区域、尺寸和元素属性。可点击路径中的祖先或「转到父级」返回上层。
- 「布局信息」从外到内用琥珀色、紫色、绿色和青色标出 Margin、Border、Padding 和 Content。四边的数字以 DIP 为单位，中心显示内容宽高。选择 `Border` 示例，拾取边框后点击示例的加减按钮，可以观察边框、内边距和内容尺寸同时更新。
- 拖动中间的分隔线可以调整两栏宽度。鼠标滚轮和滚动条分别控制指针所在栏。
- 「事件」显示检查器打开期间最近 64 次窗口事件的类型、相对时间和焦点元素编号，不保存键值和输入内容。
- 性能浮层跟随应用的深浅色主题实时切换，显示渲染后端、帧率、节点数、布局与绘制耗时、提交耗时、应用尺寸和帧大小。鼠标和触摸事件穿透浮层，焦点保留在原控件。静止时只刷新性能数据，应用帧率可以降到零。

发布时使用 `--release` 或 PowerShell 的 `-Release`。发布构建不会注册这些调试快捷键。调试器内部部件不进入控件目录、搜索和教程。

## 颜色与对比度

深浅主题分别为页面、导航、面板、控件、正文、辅助文字、边框和操作定义不透明颜色。选中态同时使用字重、边条或实底。图表的两条数据线使用不同颜色和点形，代码阅读器按主题使用对应的语法色板。

完整仓库可运行 `node tests/gallery-contrast.mjs`。测试按 WCAG 的相对亮度公式，检查两种主题下控件预览及主要页面的文字与渲染背景，最低要求为 4.5∶1。它在文字附近采样底色，不能替代对系统控件、动效和所有交互状态的视觉检查。

## 检查与打包

在安装了 Std.UI 的工具链中，从清单所在目录运行以下命令。输出路径需要尚未使用。

```powershell
.\jal.ps1 check gallery.jalproj -UI
.\jal.ps1 package gallery.jalproj -UI -Target windows-x64 -o GalleryDebug.exe
.\jal.ps1 package gallery.jalproj -UI -Target wasm32 -o GalleryWebDebug
.\jal.ps1 package gallery.jalproj -UI -Release -Target windows-x64 -o Gallery.exe
.\jal.ps1 package gallery.jalproj -UI -Release -Target wasm32 -o GalleryWeb
```

在 Linux 或 macOS 上，使用 `./jal ui check gallery.jalproj` 检查工程。若工具链与源码分开放置，可指定工具的完整路径。

改动页面和交互代码后可以直接打包。`generated/` 保存内嵌教程与标志。完整仓库和开发包还提供教程生成工具，修改控件登记、`tools/gallery-samples.mjs`、`gallery/course.json` 或 `tools/gallery-grammar.mjs` 后，在清单所在目录运行 `node tools/pack-gallery.mjs` 更新教程。
