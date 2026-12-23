# Jalium 控件

本文介绍依赖 Jalium.UI 的桌面兼容方案。新项目可查阅[自绘控件](../../../docs/ui-controls.md)。只需从 .NET 调用计算函数时，可直接使用 [P/Invoke](../../../docs/interop.md)。

| 用途 | 模块 | 示例 | 运行条件 |
| --- | --- | --- | --- |
| 搜索并试用本机 Jalium.UI 的公开类型 | `Std.UI.Desktop` | [控件目录](../examples/ui/catalogue/main.jal) | .NET 10 SDK、本机 Jalium.UI 程序集和匹配的原生库 |
| 订阅输入、点击和数值变化 | `Std.UI.Desktop` | [联动表单](../examples/ui/desktop/main.jal) | 同上 |
| 独立自绘、离线浏览器、Windows 单文件 | `Std.UI.Widgets` | [波形实验室](../../../examples/ui/controls/main.jal) | Jalium 编译器与 UI 扩展包 |

## 桌面目录

```sh
./jal ui desktop examples/ui/catalogue
./jal ui desktop examples/ui/desktop
./jal ui desktop examples/ui/catalogue --app "bin/Jalium 控件库.app"
```

最后一条命令创建仅供本机使用的 macOS 应用，输出路径必须尚不存在。打包工具记录本机 .NET 路径并做临时签名。默认使用相邻 Jalium.UI 仓库的 `tests/Jalium.UI.MacOS.Tests/bin/Release/net10.0` 构建目录，也可以设置 `JALIUM_UI_BIN` 指向包含 Jalium.UI.Xaml.dll、Jalium.UI.Managed.dll、依赖程序集和对应平台原生库的目录。此宿主独立于 JUI1。仅运行可信项目和可信 JALXAML。请勿将用户输入拼接为标记、类型名或属性路径。

[本机构造清单](ui-desktop-types.txt)包括 360 个公开、非抽象、有公共无参构造函数的类型。初次扫描得到 316 个 FrameworkElement，扩展扫描另含 UIElement、文档和布局元素、浮出菜单、图标源、表格列和文字效果。列表包含控件内部使用的公开部件。数量随加载的程序集变化。ActiveXHost 没有公开构造器，FocusVisualAdorner 和 DevToolsWindow 要求提供目标对象。WindowsFormsHost 只在参考库的 Windows 目标中编译。

目录按名称搜索，忽略 ASCII 大小写。首页固定八个交互示例，其余按名称排列。成员区展示运行时类型、父类、该类声明的可写属性和事件。继承成员也能通过 API 使用。控件与配套部件存在不同的使用条件。空容器、模板部件和未提供数据的视图可能没有可见内容。目录不会为预览启动终端、打开摄像头或访问外部网页。设备权限、外部服务、文件选择和媒体播放需要专门验证。

### 从 Jalium 创建窗口

```jalium
use Std.UI.Desktop as UI;
buffer payload[4096];
main noalloc = {
    do UI.open("Window")?;
    do UI.property("Title","示例")?;
    do UI.open("Button")?;
    do UI.property("Name","Hello")?;
    do UI.property("Content","点我")?;
    do UI.end();
    do UI.end();
    do UI.watch(1,"Hello","Click","")?;
    do UI.show();
    events [i=0] = {
        e=UI.receive(edit payload)?;
        e.id==0 => 0;
        when e.id==1 {do UI.set("Hello","Content","你好，Jalium")?;}
        next i+1;
    };
    events;
}
```

- `catalogue(edit dst)` 可在窗口树之前调用一次，返回以换行分隔的 UTF-8 类型名所占的字节数。会话独占标准输入和输出。
- `open`、`property`、`end` 构造树，也支持 `Grid.RowDefinitions` 等属性元素。Name 注册进名称作用域。完整模板、绑定和复杂资源可用 `markup` 提交应用自有的 JALXAML。
- 在 `show` 前调用 `watch`。回调返回事件 ID 和订阅属性的 UTF-8 快照。空属性名表示无需值。窗口关闭返回 ID 0。使用 `payload[0..e.size]`，避免读取上次事件残留。每条文本上限 1 MiB，接收缓冲区不足时先消费整条事件再返回错误。
- `show` 后可用 `set` 写标量或枚举，`get` 异步读属性，`setData` 按目标属性的 CLR 类型解码 JSON。图表数据见目录的 `feed`。用 `content` 加一个完整子树替换指定 ContentControl 的内容。用 `describe` 请求类型资料。宿主将属性更新串行送到 UI 线程。动态子树可通过 `Stage.Content` 访问。
- `dialog(id,kind,title,message)` 提供 MessageBox、FontDialog、OpenFileDialog、SaveFileDialog 和 OpenFolderDialog。文件对话框的最后一项表示筛选器，留空使用默认值。响应经 `receive` 返回，取消选取返回空文本。宿主不会自行读写选中的文件。
- 本机测试覆盖逐项构造、目录更新和事件回传。桌面模式复用 Jalium.UI 的实现与运行时。浏览器和独立单文件包支持下文的自绘子集。

### 桌面命令和工具进程

窗口树之前可调用 `theme("Dark")`、`theme("Light")` 或 `theme("System")`。其余命令在 `show()` 后使用。应用分配非零事件 ID，保留最高位供超限通知使用。属性快照超过 1 MiB 时宿主以原 ID 加最高位、零长度通知调用方，调用方应阻止以旧快照保存。

`command(id,target,operation,value)` 的目标是控件名或空字符串。返回值通过 `receive` 取得。无需回调时 ID 传 0。用 `set` 可更新十六进制颜色及用逗号分隔的 1、2、4 项 Thickness。

| 操作 | 参数和结果 |
| --- | --- |
| `focus`、`automationName`、`key` | 聚焦控件、设置自动化名称、订阅控件无修饰键的按键 |
| `image` | 从宿主 Assets 目录加载图片文件，目标为空时设置窗口图标 |
| `shortcut`、`delay` | 例如 Control+Enter，macOS 上 Command 映射为 Control。单次延时接受 16 到 60000 毫秒 |
| `base`、`documents`、`storage` | 返回应用目录、文档目录、按给定名称创建的应用数据子目录 |
| `folder`、`newFolder` | 创建目录并返回完整路径。后者在路径已存在时返回空字符串。写入新文件时仍应使用独占创建 |
| `closing`、`close` | 非零 ID 拦截关闭并回传，零 ID 解除拦截。`close` 直接关闭窗口 |
| `resourceBrush` | 以资源键作为目标，设置应用级 RRGGBB 或 AARRGGBB 画刷。可用于覆盖编辑器小地图颜色 |
| `syntax` | 每行一条 EditControl 规则，TokenClassification 名称与正则表达式以制表符分隔 |
| `find`、`next`、`previous`、`clearFind` | 设置搜索文本并返回匹配数量、向前或向后导航、清除匹配 |
| `line`、`scroll`、`select` | 按从 1 开始的行号定位选中或滚动，选区传入逗号分隔的偏移量和长度 |
| `undo`、`redo`、`comment`、`complete` | 转发到编辑控件，补全结果依赖控件配置的提供方 |

`process(done,failed,program,input,destination)` 仅用于可信桌面应用。program 为 Tools 目录内的单个工具文件名，或以 @ 开头的本次窗口生成文件名。标准输入允许至多 9 MiB 二进制数据。destination 非空时成功输出保存至独立临时目录，空时返回 UTF-8 文本。仅允许一个运行中的任务，可调用 `cancelProcess()`。工具进程超时为 15 秒。

`query(done,failed,program,input)` 用于可被替换的后台查询。只接受 Tools 内的工具和至多 9 MiB 输入，返回 UTF-8 文本。新查询取消旧查询，与运行任务相互独立。客户端需为每次请求分配独立事件编号，以过滤已入队的旧回复。

macOS 对生成的程序额外使用 sandbox-exec。其他平台没有等效的隔离策略。

macOS 设置 `JALIUM_DESKTOP_SELF_CONTAINED=1` 并使用 `--app` 时通过 dotnet publish 将当前架构的运行时放入应用。省略该环境变量时沿用本机 DOTNET_ROOT。

### 编辑器分类

`palette(rows)` 按行注册 `TokenClassification名称=RRGGBB`，例如 `Method=72D8D4`。颜色序号从 1 开始，0 为普通文本。先设置调色板，再调用 `classify(name,source,map)`。map 每个 UTF-8 字节对应一个 u8 序号，长度必须和 source 相同，上限 1 MiB。多字节字符使用首字节的序号。宿主按 Unicode 标量转换成 UTF-16 列，处理 CRLF，丢弃与当前 EditControl 内容不再匹配的快照。分词和语义类别由 Jal 程序决定。

### 编辑器悬停信息

在 `show()` 后对每个 EditControl 注册一次 `hoverProvider(id,name)`，并订阅文本变化。鼠标停在字符上约 340 毫秒后，宿主发送三个用空格分隔的十进制数，依次为请求序号、字符起始位置的 UTF-8 字节偏移和手动请求标志。对有焦点的编辑器调用 `hoverAtCaret(name)` 可立即请求光标或选区起点的信息，手动标志为 1。

用 `hoverInfo(name,ticket,lo,hi,rgb,title,body)` 回复。`[lo,hi)` 是包含请求位置的 UTF-8 字节区间，边界不能截断多字节字符。`rgb` 为标题色，例如 `0xFF9E96`，正文可为空。空标题关闭提示。宿主忽略失效的请求，文字变化、滚动、Esc 或补全列表打开时关闭提示。更新诊断时可收到当前悬停位置的新请求。

### 编辑器补全

在 `show()` 后对每个 EditControl 注册一次 `suggestProvider(id,name,options)`。options 首行为触发字符集，第二行可传列表的自动化名称。第三行可选填接受候选后继续补全的触发字符集。插入完成后光标紧随其中一个字符时，会为新快照再发一次请求。编辑器保留键盘焦点，Ctrl+空格或 `command(0,name,"complete","")` 可主动请求。未注册的编辑器仍使用原来的语言服务器入口。

请求按 id 发送三项十进制数，以空格分隔，依次是请求序号、光标前 UTF-8 字节数和手动请求标志。应用应先订阅 TextChanged，依据同一控件的最新文本生成候选。用 `suggestions(name,ticket,left,right,rows)` 回复，left 和 right 分别表示光标左、右需要替换的 UTF-8 字节数。空列表表示没有候选。宿主忽略过期请求、非标量边界、焦点或选区已改变的结果。

rows 每行依次为显示名、类别、说明、插入文本、从插入文本末尾回退的 UTF-16 单元数，字段间使用一个制表符。字段中不能有换行或制表符。比如插入 `compute()?` 时传 2 会将光标放在括号内。列表支持上下键、翻页、滚轮、Tab、回车、鼠标选择和 Esc。替换由 TextDocument 在单次更新中完成，遵循编辑器撤销栈。

### 可停靠工作区

在 `show()` 后使用 `dock(id,target,operation,value)`。同一宿主提供一个工作区。命令顺序为 init、注册面板、default、可选的 restore，最后以 suspend 传 0 允许显示浮窗。

| 操作 | 目标和参数 |
| --- | --- |
| init | 目标为 Grid 名。布局变化以 id 回传 JSON，可由程序持久化 |
| add、document | 将 Grid 下命名的工具或文档注册为独立项，value 为标签。文档初始未打开，用 select 打开 |
| grip | 目标为已注册项，value 为项内用于拖动的标题控件名。单个带标题的工具不重复显示标签条 |
| default、restore | value 为布局 JSON。无效的 restore 保留现有布局 |
| select、title、remove | 选择或显示、更新标签、释放文档槽位 |
| move | `Right,other` 等将项放到 other 所在组的一侧，`Center,other` 合并。EdgeLeft、EdgeRight、EdgeTop、EdgeBottom 指整个工作区的边 |
| float、zoom、autohide、toggle、hide | 切换浮动、组最大化、工具自动隐藏、显隐，或直接隐藏 |
| compact、suspend | 传 1 临时收起指定项或暂停所有浮窗，传 0 恢复 |
| reset、snapshot | 还原默认布局，或按 id 回传当前 JSON |

布局的 Root 必须恰好包含每项一次。叶节点含 Tabs 名称数组，可选 Active 和 Bottom。分割节点以 Axis 的 H 或 V 表示左右或上下，A 和 B 是子节点，Ratio 为 A 的比例。Hidden 和 AutoHide 是名称数组，Floating 按名称记录 X、Y、W、H。文档打开状态和临时收起状态不写入快照。

各项需预留互不冲突的事件 ID。选择通知使用注册 ID，关闭用 ID 加 100，右键用 ID 加 200。关闭文档是请求，应用确认后发送 remove。按钮、标题文字、布局文件、快捷键和保存询问由应用实现。

## 独立控件

```sh
./jal ui check examples/ui/controls
./jal ui package examples/ui/controls --target wasm32 --release -o bin/wave-web
./jal ui package examples/ui/controls --target windows-x64 --release -o bin/Wave.exe
```

`Widgets.style` 解析系统、明暗和高对比度配色。每帧先用上一帧的树分发事件，再调用 `Controls.begin` 和 `Drawing.beginFrame` 重建。每个控件使用稳定 ID、父 ID、可访问性标志、逻辑像素矩形和样式。遇到错误应丢弃未完成的帧并重建。文本通过宿主系统字体排版。

| 函数 | 行为 |
| --- | --- |
| button | 普通、主操作、选中、禁用、文字与辅助说明 |
| segment | 在等分区域绘制一个可选择按钮，选中索引从零开始 |
| toggleSwitch | 开关语义、中文标签和选中状态 |
| textBox | 单行文本、输入法、选区和剪贴板由宿主管理 |
| slider / slide | 使用 id、id+1、id+2 实现滑轨和减增按钮。按钮支持键盘，指针可拖至轨道外。每根滑块保留一个 u32 捕获槽 |
| progressBar | 进度填充和可访问的图像说明。传入当前值的可读文本 |

滑块和进度条使用 0 至 limit 的整数值，limit 为 1 至 65535。滑块步长为 1 至 limit。禁用和隐藏从父级继承。滑块通过组合按钮提供键盘操作，进度条使用现有图像语义。该实现尚未增加专用的无障碍 range 角色。

## 验证

```sh
node tools/pack-ui.mjs --check
./jal ui desktop --test
./jal ui build tests/ui-widgets.jal -o bin/widgets-test && bin/widgets-test
node tests/ui.mjs
python3 tools/release-ui.py bin/releases/Std2-Controls --controls
python3 tests/ui-release.py bin/releases/Std2-Controls --controls
node tests/ui-widgets.mjs bin/releases/Std2-Controls/index.html bin/ui/verification/controls
```

桌面测试会短暂创建真实窗口。浏览器测试使用 playwright-core，可用 JALIUM_PLAYWRIGHT 和 JALIUM_BROWSER 指定本地模块及浏览器。独立示例发布目录包含 UI 扩展包、七个目标的示例及校验和。完整桌面目录另行构建，依赖本机 Jalium.UI。
