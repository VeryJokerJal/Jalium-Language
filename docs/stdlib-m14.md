# M14 · 窗口、控件与中文输入

本页所列截图和报告是本地验证产物，文件名相对于 `bin/ui/verification/m14/`。当前控件的源码和运行入口见[自绘控件指南](ui-controls.md)。

> 当前构建请看 [M17 自绘窗口与单文件交付](stdlib-m17-windows.md)。Windows 直接运行 EXE，各平台使用系统字体。下文原发行目录及测量数据仅适用于当时的版本。

[山海明信片](../examples/ui/postcard/main.jal)是一个实时预览编辑器。输入题字，选择晨雾、落日或蓝夜，切换飞鸟。按 Tab、Shift+Tab 移动焦点，按空格操作按钮。恢复默认会将题字和光线一起重置。内容只保存在当前窗口中。

明信片编辑器（`edited-900.png`）

## 运行和安装

在 `bin/releases/Std2-M14-UI` 打开 `postcard.html` 可离线使用。原有海湾示例仍是 `index.html`。原生平台解压对应的 `Jalium-Postcard-目标.zip`，保留资源和宿主，运行 `Start.command`、`Jalium.exe` 或 `./start`。发行目录和 ZIP 内均有 SHA256SUMS。桌面包用于开发验证，未公证或签署商店证书。

M14 扩展使用 M13 核心包和匹配的编译器。将 `Jalium-Std.UI-M14.zip` 解压到新目录，核对摘要后安装其中的 CLI、宿主和配套文件。单独替换 `Std.UI.jalpkg` 无法更新旧宿主。普通构建仍只使用 22 个核心模块。UI 构建使用 [Std.UI.jalpkg](../stdlib/Std.UI.jalpkg) 中的 31 个模块，公开声明见[模块索引](../stdlib/Std.UI.index.json)。

```sh
./jal ui check examples/ui/postcard
./jal ui package examples/ui/postcard --release --target macos-arm64 -o PostcardMac
./PostcardMac/Start.command
./jal ui package examples/ui/postcard --release --target wasm32 -o PostcardWeb
```

输出目录必须尚不存在。Windows 也可执行 `node tools/ui-package.mjs examples/ui/postcard --release --target windows-x64 -o PostcardWin`。

## 一帧如何工作

1. 用 `Window.receive()?` 读取事件。窗口尺寸、命中坐标和布局使用相同的左上角逻辑坐标。遇到关闭或事件号 0 时从 `main` 返回。每个窗口有独立的场景存储区或 Wasm 实例。空闲时由宿主事件循环等待。
2. 遇到 `Window.changed` 立即用 `Window.readText(e,edit bytes)?` 读取控件提交的完整 UTF-8 值，空值表示删除全部内容。用 `e.x` 区分输入框。宿主维护选区、预编辑、候选位置、字体回退、双向文本、复制与粘贴。场景应保留已提交的文本，下一帧回传相同值，避免破坏光标或撤销栈。
3. 用 `Controls.begin` 重置本帧控件表，调用 `Controls.add` 时先父后子。同一控件跨帧使用稳定的非零编号。每行占 12 个 u32，另需一个字保存数量。用 `Drawing.beginFrame` 开始场景，绘制背景和内容，再由 `Controls.emit` 写入语义控件，用 `Window.present` 提交。
4. 用 `Window.action` 的 `e.x` 处理按钮和切换操作。语义控件在绘图层上方，由宿主处理文本、命中、键盘与读屏操作。纯绘图区域可用 `Input.down`、`drag`、`up` 和 `cancel` 管理单指针捕获。拖出命中范围释放不会激活原控件。
5. `UI.open` 和 `UI.close` 操作调用方的窗口编号表。平台宿主负责实际窗口生命周期。macOS 可用 ⌘N 新开窗口，⌘W 关闭当前窗口。其他宿主可启动独立实例。需要协作调度时用 `UI.tick` 和 `UI.cancel` 转发到 M13 的任务池。

## 模块和边界

| 模块 | 用法 |
| --- | --- |
| [Std.UI.Layout](../stdlib/ui/Layout.jal) | `measure` 限制期望尺寸，`row`、`column`、`grid` 按累计边界取整，`split` 留出分隔间距。命中与滚动区间左闭右开。 |
| [Std.UI.Controls](../stdlib/ui/Controls.jal) | 子节点继承禁用、隐藏和祖先裁剪。逆序命中跳过不可交互节点。`list` 只实例化可见行，通过返回区间将槽位换算到数据索引。`treeVisible` 按祖先展开状态过滤。 |
| [Std.UI.Input](../stdlib/ui/Input.jal) | 每个窗口六个字保存焦点、指针与弹窗返回目标。`tab` 遍历可用控件。`openPopup` 和 `dismiss` 管理一层焦点返回。`Controls.adjacent` 支持同级菜单和标签的键盘切换。 |
| [Std.UI.Typography](../stdlib/ui/Typography.jal) | 复用 Std.Text 的字素边界。选区替换、整字素退格、UTF-16 与字素位置双向换算。拒绝落在代理对或字素内部的偏移。固定缓冲区放不下时保留原值。 |
| [Std.UI.Accessibility](../stdlib/ui/Accessibility.jal) | 名称、值、角色、选中、禁用、展开与焦点请求。通用编辑控件使用平台输入服务。树、菜单、标签、弹窗提供角色及状态原语，复杂组合控件的内容和动作由应用组装。 |
| [Std.UI.Drawing](../stdlib/ui/Drawing.jal) | 在 M11 的裁剪、渐变、圆角与图集文字上增加线段、折线、小型 ARGB 像素图和千分比缩放、平移矩形。自定义命令复用已有矩形光栅器。 |
| [Std.UI.Materials](../stdlib/ui/Materials.jal) | 沿用海湾示例的底色与覆盖层。材质和主题扩展属于 M15。 |

## 宿主契约

事件 14 的 `x`、`y` 保留水平和垂直增量。支持位置报告的宿主把指针所在的逻辑横坐标加一，写入该事件 `flags` 的高 16 位。`Window.scrollColumn(e)` 读取这个从 1 开始的列号。返回 0 表示宿主没有提供位置或当前并非滚动事件。多栏窗口可以用列号选择滚动区域，缺少位置时可回退到当前阅读区。

[原始帧格式](stdlib-m11.md)保持兼容。新事件号为 6 操作、7 文本提交、8 和 9 焦点进入与离开、10 按键、11 和 12 指针按下与抬起、13 取消、14 滚动、15 重排、16 移动。事件 7 的 y 是后续文本字节数，最多 4096。其余事件不带尾部数据。平台键码、滚动增量和原生控件拦截的按键有差异。跨平台按钮动作应使用事件 6，编辑使用事件 7。原始事件目前未统一所有系统快捷键和多点触控。

语义命令号为 6，前五个字为操作及逻辑矩形。第六个字低 16 位为编号，高 16 位为父编号。第七个字依次为 8 位角色、8 位标志、16 位字号。其后依次为名称长度、ARGB 前景色、值长度及两段 UTF-8。禁止空名称、嵌入 NUL、重复编号、前向父引用、未闭合裁剪和超过预算的帧。单帧至多 512 个控件，总长度仍为 256 KiB。语义层应在退出绘图裁剪后提交。

- macOS 使用 Metal 与 AppKit。Windows 使用 DirectX 12 和 Win32 子控件。Linux 纯绘图沿用 X11 或 Wayland Vulkan 宿主，有语义节点时动态加载 `controls.so`，使用 GTK 4 的 Vulkan 渲染器和系统输入服务。需要 GTK 4、支持 Vulkan 的图形驱动、中文字体及相应的输入法。缺失后端时返回失败。Linux 的 AT-SPI 还需要桌面辅助功能总线。
- 浏览器中场景和自研软件光栅器分别运行于两个 Wasm 实例，Canvas 提交 RGBA，语义层使用原生 HTML 文本和控件。输入框每帧复用，预编辑不会提前写入场景。普通 `Drawing.text` 仍使用 M11 有限字形图集。任意中文请用语义文本或编辑框。
- 场景绘制与控件层分别合成。纯图形回放不包含系统控件的字形。控件焦点、字重和平台外观可存在差异。示例最小逻辑尺寸为 280×480，宽度低于 710 时切为上下排列。

## 验收

```sh
node tools/pack-ui.mjs --check
node tests/ui.mjs
node tests/ui-browser.mjs bin/releases/Std2-M14-UI/index.html
node tests/ui-postcard.mjs bin/releases/Std2-M14-UI/postcard.html
python3 -IB tests/ui-release.py bin/releases/Std2-M14-UI
```

浏览器脚本沿用 `JALIUM_PLAYWRIGHT` 与 `JALIUM_BROWSER`。原生构建沿用 [M11 构建流程](stdlib-m11.md)，Linux 另需 pkg-config 与 GTK 4 开发文件。用 `python3 -IB tools/release-ui.py 新目录` 重建全部归档。

- 两个编译器在七个目标、开发与发布模式下输出一致。六个原生指令观察器比对事件和输出帧。[基础测试](../tests/ui-controls.jal)包含百万行可见区、越界命中、取消、弹窗焦点、嵌套分支与字素选区。
- 本机 ARM64 Metal 使用 AppKit 字段编辑器注入预编辑和中文提交，验证 Tab、辅助按钮操作、独立双窗口、缩放及关闭。截图由 GPU 读回和 AppKit 控件层合成。
- Edge 离线页面测试 900×560、375×640、768×640 和 375×700，使用 1、1.25、2 倍缩放。通过浏览器输入接口验证组合文本、中文提交、整组 emoji 退格、焦点和恢复默认。
- Linux ARM64 和 x64 容器使用 Xvfb 与 Vulkan 软件设备运行。ARM64 用 [AT-SPI 测试](../tests/ui-atspi.py)读取名称、角色和状态，编辑中文并激活时段、复选框和重置。需在同一桌面会话打开明信片，再用带 pyatspi 的 Python 运行测试。
- 未验证 Windows 真机、Intel Mac、Wayland 下的新控件层、移动端、人工拼音候选窗定位和实际读屏语音。AT-SPI、AppKit 与浏览器的语义测试不代表所有读屏器均已验收。
