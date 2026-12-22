# M16 · 移动端与离线浏览器

> 当前构建请看 [M17 自绘窗口与单文件交付](stdlib-m17-windows.md)。Windows 直接运行 EXE，各平台使用系统字体。下文原发行目录及测量数据仅适用于当时的版本。

[光谱透镜](../examples/ui/prism/main.jal)支持拖动嵌套透镜、切换材质、播放和暂停。暂停时在底栏上方拖动时间线。浏览器还可以用 Home 和 End 跳转两端，用方向键移动透镜，用 Tab 和空格操作按钮。[山海明信片](../examples/ui/postcard/main.jal)提供系统题字选择器。[海湾](../examples/ui/bay/main.jal)演示无控件树时的点击。

![iPhone 模拟器中暂停后横屏的光谱透镜](../bin/ui/verification/m16/phone-rotated.png)

## 使用和打包

- `bin/releases/Std2-M16-UI` 提供 21 个应用 ZIP、独立的 `Jalium-Std.UI-M16.zip`、字体许可和三个单文件页面。打开 `index.html`、`postcard.html` 或 `prism.html` 即可。每份 HTML 都内嵌 Jalium 场景、自研 Wasm 光栅器和图集，使用 Canvas 2D 提交像素。分发时保留字体许可。
- `bin/releases/Std2-M16-Mobile` 提供每个示例的 Android ARM64、x64 测试 APK，通用 iPhone/iPad ARM64 模拟器 ZIP 和待签名设备 ZIP。模拟器解压后安装 Jalium.app。设备 ZIP 缺少开发者签名与描述文件，不能直接装机。APK 使用本次测试证书，私钥不随包分发。两目录各有 SHA256SUMS。
- 在带有编译器和 M13 核心包的工具链根目录解压 UI 库，保留相对路径。UI 包共有 34 个模块，其中 22 个来自核心，12 个属于 UI。普通项目不引入 UI。桌面宿主保留 M15 的交互和后端，只有声明 documents 能力的宿主才显示文件按钮。

```sh
./jal ui package examples/ui/postcard --release --target wasm32 -o card-web
./jal ui package examples/ui/prism --release --target ios-simulator-arm64 -o prism-sim
xcrun simctl install "$UDID" prism-sim/Jalium.app
xcrun simctl launch "$UDID" org.jalium.m16.prism
./jal ui package examples/ui/prism --release --target ios-arm64 -o prism-device
./jal ui package examples/ui/prism --release --target android-arm64 -o prism-apk
adb -s "$SERIAL" install prism-apk/Jalium.apk
./jal ui package examples/ui/prism --release --target android-x64 -o prism-x64
```

移动打包使用 Node、Python 3、POSIX 工具链及本地 SDK。在 macOS ARM64 上验证。设置 WABT 指向 WABT 1.0.42 安装根目录，需有 bin/wasm2c、include 和 share/wabt/wasm2c。构建在临时目录中将场景从 Wasm 静态转换为 C 并链接入原生宿主，结束后删除中间文件。设备不启动子进程、不下载场景、不运行 JIT。当前桥接仅支持场景事件和绘制输出，不支持导入系统调用。每次指定新输出目录。

- 苹果使用 Xcode 的 iphoneos 或 iphonesimulator SDK，最低 iOS 16。设置 JALIUM_SIGN_IDENTITY、JALIUM_PROFILE、JALIUM_ENTITLEMENTS 并提供与应用 ID 匹配的签名材料后，设备目标才会额外生成 IPA。应用 ID 为 org.jalium.m16 加工程短名。C 与 Objective-C++ 对 WABT 的线程局部存储声明必须一致。
- Android 使用 JDK 17、Android API 35、Build Tools 35.0.0、NDK r27c。设置 ANDROID_HOME、ANDROID_NDK_HOME，非默认构建工具目录再设置 JALIUM_BUILD_TOOLS。最低 API 26，要求 Vulkan 1.1。升级安装需保管稳定的 JALIUM_KEYSTORE、JALIUM_STORE_PASS 和 JALIUM_KEY_ALIAS。未提供仓库时，每次构建使用临时测试密钥。
- `python3 -IB tools/release-mobile.py 新目录` 批量分发三个项目，校验 APK 签名、DEX 和 ELF 架构，检查 Apple 包的 ID、设备系列和 ARM64 架构。每个分发目录内可运行 `shasum -a 256 -c SHA256SUMS`。移动签名产物不承诺跨次构建哈希相同。

## 事件和授权边界

应用仍以 Window.receive 接收事件。主触点独占一次拖动，按下、移动、抬起、取消分别为 11、16、12、13。Window.isTouch 检查触摸标志。切后台发送 suspended（18）并停时钟，恢复发送 resumed（19）、重绘并重置时钟基线。暂停状态和编辑值在进程内保留，进程被系统清除后需应用自行恢复。苹果使用 UIKit 安全区域、CAMetalLayer 和 CADisplayLink。Android 用 Choreographer 驱动，Surface 销毁时释放交换链，重建时保留场景。窗口旋转由系统合成器统一处理。浏览器监听可见性、冻结、页面缓存、指针捕获丢失和上下文恢复。

显式 `use Std.UI.Documents;` 后，先检查 Documents.supported(e.flags)。open 和 save 声明编号为 14 和 15 的语义角色。一次用户操作只授权所选文件。苹果使用 UIDocumentPicker 和协调读取，Android 使用系统文档选择器，浏览器使用文件输入、保存选择器或下载。应用看不到原始路径和持久令牌。示例不请求全盘权限。

- Window.opened（20）的 x 为控件 ID，y 为有效字节数。用 Documents.readInto 读完本次载荷。文件上限 4096 字节，支持空文件和 UTF-8 BOM，拒绝无效 UTF-8 和 NUL。示例题字使用单行输入框。
- Window.documentResult（21）的 y 为保存成功 0、取消 1、不可用 2、已交给浏览器下载 3、格式错误 65 或超限 75。下载不代表文件已经落盘。未成功的导入不替换题字。

## 实测与验收边界

2026-12-22，Apple M6 开发机。数据和截图见[验证目录](../bin/ui/verification/m16/)。以下为模拟器内运行发布版光谱透镜时的样本，包含首个触摸和卡顿，按最近秩计算分位数。输入从宿主事件时间戳计到绘制处理与控件更新返回。帧耗时只统计时钟事件，苹果等待 Metal 命令完成，Android 统计 Vulkan 提交路径。未测屏幕实际亮起时间。模拟器共享宿主资源，不能据此推算真机帧率或排名。

| 环境 | 竖屏画布像素 | 输入样本与 P50 / P95 ms | 时钟帧与 P50 / P95 ms | 内存 |
|---|---|---|---|---|
| [iPhone 17 Pro，27.3](../bin/ui/verification/m16/iphone.json) | 1206×2334 | 21，9.39 / 26.33 | 317，4.38 / 6.41 | 峰值 RSS 305.3 MiB |
| [iPad Pro 11 英寸 M5，27.3](../bin/ui/verification/m16/ipad.json) | 1668×2316 | 34，9.08 / 24.30 | 320，4.33 / 6.45 | 峰值 RSS 306.2 MiB |
| [Android 15 ARM64 AVD](../bin/ui/verification/m16/android.json) | 780×1592 | 28，49 / 60 | 136，24.69 / 49.48 | 5 次采样最高 RSS 136.0 MiB、PSS 32.5 MiB |

iPhone 与 iPad 的 XCUITest 各通过文件选择取消和场景交互两项，覆盖拖动、播放暂停、Home、恢复、横屏、重置。iPhone 另用系统选择器保存“山海之间”，逐字节核对后用“潮落星河”重新导入。Android 在同一进程完成前后台切换及六次旋转，文件导入后导出的 12 字节与原件一致。Android GPU 为模拟器 llvmpipe，RSS 是采样最大值。苹果使用 getrusage 高水位。

| 浏览器环境 | 验证方式与结果 |
|---|---|
| macOS Chromium 151、Edge 159、WebKit 26.5，Linux Firefox 153 | 离线本地文件，390×844 和 844×390，DPR 2。中文连续输入、错误文件保护、UTF-8 往返、短视口滚动、触摸、暂停后定位、页面隐藏恢复和键盘焦点通过。WebKit 拦截 HTTP 请求，其余启用离线模式。Chromium 和 Edge 另用双触点取消和连续拖动。Firefox 与 WebKit 用触屏点按定位。 |
| Android 模拟器 Chrome 124 | CDP 离线环境载入相同 HTML 内容，触控播放暂停通过，页面 HTTP 请求为零。23 个时钟帧的软件光栅 P50 / P95 为 25.4 / 48.2 ms，光栅内存 29.375 MiB。未验证从下载管理器启动。 |
| iPhone 与 iPad 模拟器 Safari | 从本机回环地址初次加载原始页面，停止服务器后用 XCUITest 拖动、播放、暂停、重置。未验证清缓存后的离线冷启动。 |

[Edge 分段测量](../bin/ui/verification/m16/edge-profile.json)使用无头模式并禁用 GPU。每种尺寸预热 10 帧后记录 96 帧。375×640 @2 的变化帧分段耗时 P50 / P95 为 10.0 / 11.2 ms。900×560 @2 为 20.5 / 22.8 ms，95 帧超过空闲刷新预算，光栅模块内存约 49 MiB。分段不含 DOM 和屏幕显示。浏览器内存只统计 Wasm 光栅模块页。另在六种尺寸各回读四次 Canvas，24 次像素与软件缓冲一致。76 帧材质回放及 805 组局部和完整绘制对比通过。

没有连接移动真机。苹果正式签名、移动硬件 GPU、物理触摸延迟、Android x64 运行、移动 Edge 与 Firefox、桌面正式版 Chrome 和 Safari 仍待验证。桌面 Safari 未开启远程自动化。未把 WebKit 或 Chromium 测试记作对应品牌浏览器验收。未覆盖真机中文键盘、读屏语音、系统回收进程后的恢复或外部文件提供商故障。

## 复测

```sh
node tools/pack-ui.mjs --check
node tests/ui.mjs
node tests/ui-materials.mjs "$TMPDIR/material-replay"
python3 -IB tools/release-ui.py ui-dist
python3 -IB tests/ui-release.py ui-dist
node tests/ui-mobile.mjs ui-dist evidence chromium firefox webkit
node tests/ui-mobile.mjs ui-dist evidence edge
node tests/ui-prism-profile.mjs ui-dist/prism.html
xcodebuild -project tests/ui-ios/Probe.xcodeproj -scheme Probe -destination "platform=iOS Simulator,id=$UDID" -parallel-testing-enabled NO test
```

浏览器脚本使用 playwright-core，可设置 JALIUM_PLAYWRIGHT 指向其 index.mjs、JALIUM_BROWSER 指向 Edge。XCUITest 需先为同一台测试模拟器安装 Prism 和 Postcard。设置 JALIUM_UI_TRACE=1 后记录苹果日志。Android 在测试模拟器设置 log.tag.Jalium 为 DEBUG，按应用 PID 采集 logcat，并多次运行 dumpsys meminfo。将日志交给 `python3 -IB tests/ui-mobile-profile.py 日志 --device 设备名`，Android 另加 `--meminfo 采样文件`。
