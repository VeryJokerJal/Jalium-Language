# SDK 第八阶段 · 移动应用发布

`0.8.0-preview.1` 在开发设备上编译应用、封装并签名 Android 产物，也能导出可在 Mac 离线重建的 iOS 工程。移动应用使用与编辑器分开的启动程序。实际真机与商店验收状态见下表。

## 从示例开始

桌面执行 `jal ui targets` 查看应用发布目标。`jal targets` 仍列出编译器目标。示例 [Bay](../examples/ui/bay/Bay.jalproj) 支持切换日夜场景，[Catalogue](../examples/ui/catalogue/Catalogue.jalproj) 支持搜索、切换控件和修改图表数值。

```sh
project=examples/ui/bay/Bay.jalproj
jal ui package "$project" --target android-universal --sign "$HOME/keys/upload.pem" --offline -o Bay.apk
jal ui package "$project" --target android-arm64 --sign "$HOME/keys/upload.pem" --offline -o Bay.aab
jal ui package "$project" --target ios-arm64 --offline -o Bay.jalios
```

手机或离线 HTML 中打开项目文件夹，保存本机副本，运行预览，再选择“编译”。Android 选择架构和 APK 或 AAB 后单独选取签名文件。iOS 选择“离线工程”，将文件保存后交给同版本 Mac SDK。已有目标文件请先另存。手机和浏览器不请求远程编译服务，SDK 无需 Node.js 或 Python。

### 项目与运行方式

- 在 `type = ui;` 的 `.jalproj` 中显式声明 `identity`、三段式 `version` 和 `build`。构建号是 1 到 2100000000 的十进制整数。更新时保持标识和签名一致，递增构建号。Android 可选 `permissions "internet,vibrate";`。省略则不添加这两项。声明权限不会自动生成调用代码。
- 可指定 `icon "icon.png";` 和 `resource "data/info.json";`。图标使用 512×512 PNG。手机及 Web 导入的资源支持 PNG、JPG、JPEG、SVG、JSON、TXT、BIN。应用按项目或包分别存放资源。包依赖沿用应用自己的 `.jal.lock` 和锁定摘要。离线构建需预先备齐包内容。发布不会改写依赖锁。
- SDK 将选定源码编译成独立的 `scene.wasm`，与复用的原生启动程序、着色器及资源装配。Wasm3 在进程内解释执行，程序只可导入 `env.read` 与 `env.write` 以交换事件和帧。Android 使用 Vulkan，iOS 使用 Metal。当前路径不支持任意原生 FFI 或外部动态加载的应用代码。编辑器内预览使用隔离的 Web 视图，需再检查原生渲染。
- Android 目标为 `android-arm64`、`android-x64`、`android-universal`，分别覆盖 arm64-v8a、x86_64 或两者。最低 API 26，目标 API 36。安装包采用 [APK Signature Scheme v2](https://source.android.com/docs/security/features/apksigning/v2)，应用包采用 JAR 签名。应用生成阶段无需 JDK、Android SDK、Gradle 或 ADB。
- 此预览版签名输入为单个未加密 PEM 文件，包含 2048 至 4096 位 RSA 私钥和匹配的有效 X.509 证书。将文件保存在工程目录外，限制访问并妥善备份。暂不支持直接使用 JKS、P12、加密 PEM 或硬件密钥。缺少密钥、证书不匹配或发布参数错误会停止生成，不自动换用测试密钥。不要将私钥作为工程资源或交给其他人。用于商店分发时请核对应用的上传密钥。

### Mac 重建与签名

`.jalios` 使用 `JIOS1` 格式，按规范化路径收集项目清单、源码、图标、资源、引用项目、必要的锁文件和离线包，并记录 SDK 版本、场景摘要和交接文件摘要。读取时检查路径、重复名称、大小、版本和 SHA-256，重新编译后校验应用代码。常见密钥扩展名和 PEM 私钥标记会被拒绝。格式中没有签名配置或钥匙串导出字段。摘要只能检查内容一致性，交接包包含源代码，请通过可信渠道传输。

在安装了同版 SDK、Xcode 和相应平台组件的 Apple Silicon Mac 上执行。`DEV_ID`、`DIST_ID` 可用钥匙串中身份的完整名称或指纹。使用不同的输出路径。

```sh
jal ui package Bay.jalios --target ios-simulator-arm64 --format simulator -o Bay.app
jal ui package Bay.jalios --target ios-arm64 --format development \
    --profile dev.mobileprovision --sign "$DEV_ID" -o Bay-dev.ipa
jal ui package Bay.jalios --target ios-arm64 --format ipa \
    --profile store.mobileprovision --sign "$DIST_ID" -o Bay-store.ipa
```

Mac 助手通过系统工具读取[描述文件](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles)，检查有效期、团队、应用标识和允许的证书。开发包需要带设备列表的开发描述文件和 Apple Development 身份。发行包需要 Apple Distribution 身份、明确的应用标识以及匹配的 App Store 描述文件。仅生成基础授权，暂不提供推送、应用组等扩展能力。目标为 iOS 16 起的 ARM64 设备或 ARM64 模拟器。导出前检查签名。开发者需自行验证并[上传至 App Store Connect](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)。

## 本轮本地验收

| 范围 | 结果与边界 |
| --- | --- |
| 六类开发宿主 | macOS ARM64、Linux ARM64 和 x64 容器、Windows x64 程序经 Wine、离线 Edge、Android API 36 模拟器和 iPhone 17 模拟器。相同测试证书下，Bay 与 Catalogue 各自产出的通用 APK、通用 AAB、`.jalios` 分别与 Mac 逐字节相同。Linux 两个架构分开记录，共 42 份比对记录。桌面另核对两个单架构目标，每个桌面环境合计 14 份文件。 |
| Android 独立检查 | 两个工程各三种架构。6 个 APK 通过 `apksigner`、16 KiB 对齐和清单检查。6 个 AAB 通过 `jarsigner`、`bundletool validate` 和清单检查。核对同应用的场景、ABI、标识、构建号和示例权限，两个应用的场景字节不同。临时自签证书有信任链警告。 |
| Android 编辑器 | 首次并行运行模拟器时出现一次输入超时。将编译器改为从应用资源流式载入后，在同一模拟器验证运行、诊断、停止、重启、编译与两套工程的签名及导出。没有做长时间压力测试。 |
| Android 安装与升级 | 在飞行模式模拟器内选取测试 PEM 并导出。通过 ADB 安装和同密钥覆盖升级 Catalogue，`1.0.0 (1)` 升到 `1.0.1 (2)`，首次安装时间不变，图表末值 90 改为 48。检查横屏与前后台切换。用 bundletool 从两个通用 AAB 分别生成并安装拆分 APK，启动检查。未连接电脑的实体 Android 手机安装与升级仍待验收。 |
| iOS 交接 | 包含项目引用、锁定本地通用包、包源源码包、图标和资源。移开源目录、包源和旧缓存后，在 Mac 离线重编译并通过 `codesign --verify --deep --strict`。拒绝夹带私钥、损坏包、交接包篡改、缺少或无效的签名参数。 |
| iOS 交互 | iPhone 模拟器中编辑一个模块，离线预览后经系统“文件”导出。Mac 重建并启动，原生窗口显示修改后的晨景。控件目录横屏搜索 Calendar，切换后台后查询仍保留。 |
| 独立检查 | 模拟器包的签名、标识、版本和构建号核对成功，错误构建号被拒绝。对独立检查脚本的属性列表读取逻辑输入合成数据，分别确认拒绝团队、日期、证书、发行设备列表及额外授权异常。此项只覆盖元数据逻辑。 |
| 待实机验收 | 本机缺少匹配的设备和商店描述文件及 Apple Distribution 身份。尚未产出经真实身份签名的测试或发行 IPA，未做真机安装、真实描述文件边界测试或商店校验。没有向任何商店上传。 |
| SDK 发行物 | Windows x64 和 ARM64 使用 EXE 安装器。x64 在 Wine 验证安装、重装和卸载。未测试原生 Windows，ARM64 仅构建校验。Linux 两个 DEB 已解包运行，macOS ARM64 PKG 已展开核对。桌面安装包未用正式发行证书签名或公证。Android 编辑器为测试签名，iOS 编辑器提供模拟器版和待签名真机版。 |

## 复验

从仓库根目录运行。各测试使用独立的新目录及专用临时测试证书。使用 [Android 签名工具](https://developer.android.com/build/building-cmdline) 和 [bundletool](https://developer.android.com/tools/bundletool) 独立复核。准备 `ANDROID_HOME`、`BUNDLETOOL` 和 JDK。若需从 AAB 生成测试 APK，另设 `JALIUM_KEYSTORE`、`JALIUM_KEY_ALIAS` 和 `JALIUM_TEST_PASSWORD_FILE`。工具链只用于维护、构建 SDK 或独立验收。

```sh
kit=bin/sdk/macos-arm64
out=$(mktemp -d)
tests/sdk-mobile "$kit" "$QA_PEM" "$out/mobile"
tests/sdk-android-verify "$out/mobile" "$out/verified"
tests/sdk-ios-handoff "$kit"
tests/sdk-mobile-simulator "$EDITOR_APP" "$kit" "$QA_PEM" "$out/simulator"
tests/sdk-ios-verify simulator "$out/simulator/Bay.app" org.jalium.bay 1.2.0 12
node tests/sdk-mobile-web.mjs "$EDITOR_HTML" "$QA_PEM" "$out/web" "$out/mobile"
```

拿到真实签名材料并在 Mac 导出后，可用独立脚本复核本地生成的 IPA。将描述文件和预期的证书 SHA-1 指纹作为单独的输入。脚本检查签名、应用标识、版本、构建号、证书、描述文件和授权。指纹用于选择预期身份。

```sh
tests/sdk-ios-verify development Bay-dev.ipa org.jalium.bay 1.2.0 12 dev.mobileprovision "$DEV_FINGERPRINT"
tests/sdk-ios-verify ipa Bay-store.ipa org.jalium.bay 1.2.0 12 store.mobileprovision "$DIST_FINGERPRINT"
```

浏览器测试使用 Playwright 和 Chromium 内核浏览器，可通过 `JALIUM_PLAYWRIGHT` 和 `JALIUM_BROWSER` 指定。模拟器测试新建并删除独立的模拟器，默认设备为 iPhone 17、iOS 27.3。用 `JALIUM_SIM_DEVICE` 和 `JALIUM_SIM_RUNTIME` 指定其他已安装的环境。真机验收时保留版本、签名证书指纹、安装时间、升级后状态、设备型号和系统版本。构建组件来源见[源码构建说明](../sdk/SOURCE.md)。
