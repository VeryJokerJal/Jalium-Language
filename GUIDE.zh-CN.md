# Jalium Language · 中文指南

[返回中文首页](README.zh-CN.md) · [English](README.md)

Jalium 是一门从机器码自举的通用语言原型。变量、函数和循环都可以用同一种方式定义结果。用 `{}` 标明范围，用 `;` 分隔语句，缩进和换行可以自由安排。示例、Gallery、汇编器和 J0 运行器都使用同一套 Jalium 语法。

```jalium
gcd(a, b) = {
    b == 0 => a;
    next b, a % b;
}

main = {
    limit = gcd(1071, 462);
    total [i = 1, sum = 0] = {
        i > limit => sum;
        next i + 1, sum + i;
    };

    print limit;
    print total;
    0;
}
```

`b == 0 => a` 给出当前函数的答案。`next b, a % b` 用本轮的两个旧值算出下一轮输入。`total` 也能有自己的循环，得到答案后继续执行外层代码。

当前 Mac 在项目根目录可直接运行下列命令。首次从源码启动时执行 `./bootstrap/self`。

```sh
./jal run examples/basics.jal
```

第一行输出 21，第二行输出 231。也可以直接运行本机已生成的 `./bin/basics`。

[编译器主体](compiler/self/)用 Jalium 编写。它可以直接生成 macOS、Linux、Windows 的 ARM64 与 x64 可执行文件，也可以生成 WebAssembly 和调用 macOS 自带执行环境的独立脚本。原生版和 Wasm 版都能从这份源码重建自己。机器码、J0 和 JAS 提供最初的构建入口，日常编译不需要解释运行编译器字节码。

[第二阶段集成与发布验收 M17](docs/stdlib-m17.md)　[四项离线示例](examples/phase2/README.md)　[测量记录](docs/stdlib-m17-measurements.json)

[控件库与桌面目录](docs/ui-controls.md)　[波形实验室](examples/ui/controls/main.jal)　[移动端与离线浏览器 M16](docs/stdlib-m16.md)　[材质、主题与动画 M15](docs/stdlib-m15.md)　[光谱透镜](examples/ui/prism/main.jal)　[UI 基础 M14](docs/stdlib-m14.md)　[山海明信片](examples/ui/postcard/main.jal)　[UI 渲染基础 M11](docs/stdlib-m11.md)　[海湾窗口示例](examples/ui/bay/main.jal)　[UI 扩展包索引](stdlib/Std.UI.index.json)

[标准库 M13](docs/stdlib.md)　[任务与网络](docs/stdlib-m13.md)　[HTTP 服务示例](examples/standard/http/main.jal)　[文件与数据处理](docs/stdlib-m12.md)　[数据示例](examples/standard/data/main.jal)　[系统接口与平台能力](docs/stdlib-m10.md)　[离线安装与分层模块](docs/stdlib-m9.md)　[路径示例](examples/standard/path.jalproj)　[六模块示例](examples/standard/core/main.jal)　[大数与精确小数示例](examples/standard/compat/numbers.jal)　[集合与复制示例](examples/standard/compat/collections.jal)　[字素与文本替换](examples/standard/compat/text.jal)　[控制台读行](examples/standard/compat/console.jal)

**[阅读完整语法手册](docs/language.md)**　[用 `use` 导入库](docs/language.md#用-use-导入库)　[工程与增量编译](docs/projects.md)　[四个程序实测](docs/applications.md)　[自托管编译器](compiler/self/)　[测试与实测](docs/validation.md)

## 一条公式，三种剪辑操作

一段视频从第 100 个刻度开始，长 15 帧，每帧占 4 个刻度，终点是 160。[Clip](examples/clip.jal) 把终点公式写在对象里。每个操作只写要改变的值，把 `?` 放在要算出的字段上。

```text
edit {
    keep start + frames * ticks else fail 41;
    frames == 0 => fail 42;
}

cut(at)? -> { keep start -> at, frames -> ?; }
resize(n)? -> { keep frames -> n, start -> ?; }
retime(n)? -> { keep frames -> n, ticks -> ?; }
```

把起点裁到 112，得到 12 帧。再把帧数改为 8，`resize(8)` 保持帧速，起点移到 128。`retime(8)` 保持起点，每帧变为 6 个刻度。两种结果都在 160 结束。裁到 113 会留下不足一帧的零头，程序拒绝这次操作，起点仍是 112。

```sh
./jal run examples/clip.jal --release
```

[逐步看实际输出](docs/objects.md#让对象根据同一条规则反推不同字段)。发布版会为每种调用方向生成确定的整数运算，能证明规则成立时就省掉重复检查。

## 用两条公式同时求出两个字段

[Reel](examples/reel.jal) 既要保持片段终点，又要守住缓存总量。三个方法各指定一个输入，剩下两个量由编译器按依赖顺序算出。

```text
object Reel(start, frames, ticks, stride, free) {
    edit {
        keep free + frames * stride else fail 52;
        keep start + frames * ticks else fail 51;
    }

    first() = start;
    count() = frames;
    available() = free;

    trim(at)? -> { keep start -> at, frames -> ?, free -> ?; }
    resize(n)? -> { keep frames -> n, start -> ?, free -> ?; }
    reserve(n)? -> { keep free -> n, frames -> ?, start -> ?; }
}
```

`trim(112)` 需要先算帧数，再算剩余空间。`reserve(36)` 恰好反过来。两次都能试算，也都可以加上 `edit` 提交。方法里无需写两套逆运算或手动撤销代码。

```sh
./jal run examples/reel.jal --release
```

[查看逐步计算与失败后的状态](docs/objects.md#两条公式同时求出两个字段)　[比较机器指令数](docs/optimization.md#一次反推两个字段)

## 两条轨道共用一个容量上限

[缓存](examples/capacity.jal)只问每条轨道用了多少空间。轨道自己决定如何计算，缓存从同一条公式反推剩余空间。

```text
edit { keep free + video.size() + audio.size() else fail 51; }

resize(pictures, samples)? -> {
    edit video.resize(pictures), audio.resize(samples)?;
    keep free -> ?;
}
```

运行 `./jal run examples/capacity.jal --release`。总容量 100，两条轨道调整后分别占 45 和 12，剩余量自动算成 43。再次申请共 112 字节时返回 51，两条轨道和剩余量都不变。[查看完整程序和逐步结果](docs/objects.md#让子对象参与父对象的公式)。

## 用实际取货量开票

[取货示例](examples/pickup.jal)里，顾客要 5 件，货架只剩 3 件。库存决定能取几件，票据按实际件数报价，钱包按票据扣款。

```text
edit stock.pick(wanted) as picked,
     ticket.quote(before(picked).left() - picked.left(), price) as bill,
     wallet.pay(bill.due())?;
```

`picked` 和 `bill` 分别指向前一步算好的结果。凡是提到 `before(picked)`，都读这次取货之前的库存。三行可以放进一个对象的方法，在调用处先试算，再决定是否提交。

```sh
./jal run examples/pickup.jal --release
```

钱包里有 12。单价为 5 时，三件要付 15，付款失败，库存、票据和钱包都不变。单价为 4 时，三件恰好付清。见[完整的状态变化](docs/objects.md#把试算结果交给下一个对象)。

## 同一个方法，先试算，再提交

```jalium
object Counter(value) {
    current() = value;
    add(n) -> { value -> value + n; }
}

main noalloc = {
    count := Counter(40);
    print count.add(2).current();
    print count.current();
    edit count.add(1).add(1);
    print count.current();
    0;
}
```

依次打印 42、40、42。`add` 只写一次。直接调用得到一个新对象，`edit` 才会写回。多方一起变更时，可以把共同条件写在提交处。下面是[三方结算](examples/settlement.jal)中的一段。

```text
edit rows[0].pay(debit),
     rows[1].accept(credit),
     rows[2].accept(fee) as broker {
    keep sum(.balance()) else fail 43;
    broker.balance() > 10 => fail 44;
}?;
```

`sum(.balance())` 对本次操作的每个参与者求余额之和。再增加一个收款方时，无须改动公式。`keep` 要求提交前后总额一致。任何一方拒绝、总额变化或手续费账户超限，三方都保持原值。三方可以用不同的内部布局，`role Wallet = Cash | Escrow;` 取两种对象都支持的操作。

```sh
./jal run examples/checkout.jal --release
./jal run examples/settlement.jal --release
./jal run examples/budget.jal --release
./jal run examples/pipeline.jal --release
node tools/instructions.mjs --objects
```

[进度汇报](examples/pipeline.jal)要求每个阶段的进度都不能倒退。对象用 `done < before(done) => fail 42;` 对照本次方法的入口值。两个阶段一起汇报时，`upload.count() - before(upload).count() > 10 => fail 44;` 限制单次增量。若上传超限，已经通过检查的编码进度也不会写回。[运行结果和检查顺序](docs/objects.md#对照新旧状态)。

[工时分配](examples/budget.jal)把 `edit { keep build + review + spare else fail 41; spare < 5 => fail 42; }` 写在对象开头。重新分配和追加工时两种方法共用这组规则，试算也要通过。构造和只读查询不触发检查。

[购物](examples/checkout.jal)先试算余额 8，再读出未变的 20。一次扣款失败返回 42，库存仍为 5。最后成功买入两件，库存 3，余额 8。结算示例依次演示总额不守恒、超过上限和提交成功。可继续阅读[对象手册](docs/objects.md)、[指令和体积对照](docs/optimization.md)与[本机库存服务](docs/network.md)。

## Jalium Gallery

### macOS 桌面版

在 Apple Silicon Mac 上使用 Xcode 的 Swift 编译器构建。先执行 `./bootstrap/self` 生成原生编译器。

```sh
./gallery/mac/build
open "bin/Jalium Gallery.app"
```

[桌面应用](gallery/mac/)使用 SwiftUI 和 Core Graphics。六个 Jalium 程序通过 `./jal build` 编译为 ARM64 可执行文件，和源码一起放入应用包。双击即可离线运行。用 ⌘F 搜索作品，打开作品后拖动滑块重新绘制，用 ⌘S 导出 PNG。应用采用本机临时签名，未做发行公证。

### Windows 桌面版

在已自举的 Apple Silicon Mac 上使用 .NET 10 SDK、Node.js 和 zip/unzip 交叉构建。构建脚本用 NuGet 还原 SkiaSharp 和 Windows 桌面运行时，依赖已缓存时可以使用 `GALLERY_OFFLINE=1`。

```sh
./gallery/windows/build
```

在 `bin` 中选择 `Jalium-Gallery-Windows-x64.zip`（Intel 或 AMD）或 `Jalium-Gallery-Windows-arm64.zip`（Windows on ARM），完整解压后启动 `JaliumGallery.exe`。校验值见 `Jalium-Gallery-Windows-SHA256.txt`。两个包均自带运行时，未做发行签名。

[Windows 窗口](gallery/windows/MainWindow.xaml)使用 WPF，绘图和 PNG 导出使用 [SkiaSharp](gallery/windows/Core/Art.cs)。Ctrl+F 搜索，Ctrl+L 切换收藏，详情页 Ctrl+S 导出，Esc 关闭。作品由独立的 Windows Jalium 程序计算。若子程序启动或读取失败，界面会提示并读取构建时在宿主机上生成的相同参数数据。构建检查涵盖参数数据、绘图、PNG 解码和 PE 架构，Windows 窗口与子进程的实际运行需要在目标系统另行验证。

### 浏览器版

首次构建先执行 `./bootstrap/self`。网页构建工具使用 `bin/jalc.wasm` 直接编译作品。

```sh
node gallery/build.mjs
open bin/gallery.html
```

生成的 HTML 可单独复制到本机并离线打开。浏览器执行由[六个 Jalium 程序](gallery/works/)编译出的 Wasm。每个程序读取一个参数字节，逐行输出数值，由 [Canvas 绘制代码](gallery/app.js)映射为图形和颜色。打开作品可以调参、查看对应的 Jalium 源码和导出 PNG。收藏保存在当前浏览器，移动文件后可能不会保留。

## 让公式决定下一轮

```jalium
rule stock(free, held) = free + held;

reserve(free, held) = {
    n = read;
    n == 256 => held;
    next keep stock(free -> ?, held -> held + n) else held;
}

main = {
    print reserve(8, 2);
    0;
}
```

从输入中逐笔读取请求。每次增加已预订量，同时让库存总量保持不变。可用份额不够时，程序给出拒绝这笔请求之前的已预订量。输入是原始字节。

```sh
printf '\003\006\005' | ./jal run examples/reserve_batch.jal
```

这里输出 5。第一笔请求成功，第二笔超过余量，第三笔没有读取。

| 示例 | 适合试验的写法 |
| --- | --- |
| [转账](examples/accounts.jal) | 两个动态下标、可恢复错误和联合提交 |
| [仓库](examples/warehouse.jal) | 封装库存规则、试算和方法链 |
| [报价](examples/quotes.jal) | 定义共同角色，混合存储两种实现 |
| [六模块订单](examples/orders/standard.jalproj) | 文本订单、库存与重试。见[协议和自测](docs/stdlib-release.md#三个订单入口) |
| [库存服务](examples/orders/server.jalproj) | 同一份库存算法处理多条 TCP 连接，见[本机试用](docs/network.md) |
| [二分查找](examples/bounds.jal) | 传入 `values:[u8]`，用记录表示区间、作为循环状态并返回两个边界 |
| [斐波那契](examples/fibonacci.jal) | 固定参数、私有状态和同时计算下一轮输入 |
| [运费](examples/pricing.jal) | 有顺序的条件和输入结束处理 |
| [预订](examples/inventory.jal) | 可变变量、局部布尔结果、失败后继续 |
| [批量解帧](examples/slices.jal) | 以 `rest = batch[at..batch.size];` 取得余下帧，检查长度并借用正文 |
| [解析二进制帧](examples/packets.jal) | `each`、提前退出、逐帧校验 |
| [多文档](examples/documents.jal) | 选区替换、原文匹配、整批提交、撤销与重做 |
| [多轨时间线](examples/timeline.jal) | 片段对象的分割、跨轨吸附、撤销与重开 |
| [跨块恢复](examples/resync.jal) | 范围读取、校验和、截断和损坏数据的重同步 |
| [拆分几何模块](examples/geometry/) | 记录、计算和入口分开编写，清单可把入口放在最前 |
| [库存预订工程](examples/orders/) | 多文件、记录、幂等重试、撤销和库存守恒 |
| [二进制复制](examples/copy.jal) | 批量读写和短块 |
| [关系求解](docs/relations.md) | 一条公式的四种计算方向 |

## 在这台 Mac 上运行

[第二阶段的项目和工作区](docs/sdk-phase2.md) 支持递归扫描 `src/`、引用类库、测试和持续构建。可从 `./jal build examples/orders/Orders.jalwork` 开始，再执行 `./jal test examples/orders/Orders.jalwork`。

使用[独立 SDK](docs/sdk-phase1.md) 可以在没有 Node.js、Python 和旧版 Jalium 的机器上运行程序。安装[对应平台的发行包](sdk/README.md)，重开终端后执行 `jal --version`。从源码构建时运行 `./bootstrap/sdk`，此后仓库根目录的 `./jal` 优先使用本机 SDK 处理 `check`、`run` 和 `build`。修改编译器或标准库源码后，运行 `./bootstrap/sdk --replace` 更新这份独立安装。

SDK 0.9 候选版提供[标准版与完整离线版](docs/sdk-phase9.md)。用 `./jal sdk verify` 检查发行文件，`./jal sdk list` 检查可选组件，`./jal sdk install android android.jalpack --offline` 离线补装 Android 发布能力。C/C++ 互操作改由独立 SDK 调用系统工具链。

SDK 0.8 增加[移动应用发布](docs/sdk-phase8.md)。用 `./jal ui targets` 查看应用发布目标。用 `./jal ui package examples/ui/bay/Bay.jalproj --target ios-arm64 --offline -o Bay.jalios` 导出离线工程，交给同版 Mac SDK 编译和签名。Android 可在桌面、浏览器或手机直接生成签名 APK 和 AAB，需单独提供项目目录外的签名文件。

SDK 0.7 增加[桌面与 Web 发布](docs/sdk-phase7.md)。运行 `./jal ui package examples/ui/catalogue/Catalogue.jalproj --release --target wasm32 --format html -o Catalogue.html`，即可离线查看 19 文件的控件目录。运行 `./jal new ui Horizon` 可新建自己的应用。

SDK 0.6 增加[六端开发与预览](docs/sdk-phase6.md)。可以在浏览器、Android 和 iOS 打开 `examples/preview` 目录，修改代码、检查错误、停止运行和导出。桌面执行 `./jal run examples/preview/Geometry.jalproj` 应得到 `42`。

SDK 0.5 增加[官方包仓库隔离预览](docs/sdk-phase5.md)。可以运行 `./tools/registry-local` 启动测试仓库，用 `jal registry help` 查看注册、发布、复核和授权命令。

SDK 0.4 支持[按应用锁定依赖和离线还原](docs/sdk-phase4.md)。用 `jal add package App.jalproj Acme.Json 1.x` 添加包，`jal resolve App.jalproj` 处理手改的依赖，`jal upgrade App.jalproj Acme.Json` 主动升级。工作区不共享版本。日常 `jal build` 和 `jal restore` 保留应用自己的 `.jal.lock`。

SDK 0.3 可[分发类库](docs/sdk-phase3.md)。`jal pack` 生成源码、跨目标预编译或原生包，`jal add package` 将本地包添加到项目，`jal inspect` 查看接口和文件。

在 macOS 上，SDK 使用系统 JavaScriptCore 在内存中运行 Wasm。未构建 SDK 的源码目录仍兼容原启动脚本和 J0 引导流程，该路径的 `run` 使用 Node.js。仓库中的旧版互调和应用打包命令保留各自的开发依赖。

```sh
./jal run examples/hello.jal
printf '100\n' | ./jal run examples/sum.jal
./jal check examples/frames.jal
./jal check compiler/self
printf '\005+A\003+B\004+A\003-A-A+C\005' | ./jal run examples/orders
```

前两条分别输出 `Jalium` 和 `5050`。最后一条运行[多文件预订程序](docs/projects.md)，输出六个操作结果和最终库存。独立 SDK 的 `build` 允许复用内容相同的产物。更新不同的产物时请核对路径并显式传入 `--replace`。旧启动脚本只接受尚不存在的输出路径。

```sh
./jal build examples/hello.jal -o my-hello
./my-hello
./jal build examples/gcd.jal --target windows-x64 -o gcd.exe
./jal build examples/frames.jal --target wasm32 -o frames.wasm
./jal build examples/orders --release --target linux-x64 -o orders-linux
./jal build examples/checkout.jal --release --target macos-system -o system-checkout
```

`--release` 先检查整个程序，再只链接从 `main` 能调用到的函数和用到的缓冲区。`./jal run examples/orders --release` 可直接在内存中运行发布版。PowerShell 对应 `-Release`，Web 的单次编译调用可传入第三个参数 `{ release: true }`。

已经生成的 `bin/hello` 可以直接运行。`bin/answer` 和 `bin/gcd` 分别以 42 和 21 退出。`bin/frames` 从标准输入读取二进制帧，返回有效帧数。

```sh
printf '\003ABC\306\001X\000\000\000' | ./bin/frames
echo "$?"
```

这里三帧中有两帧有效，退出码为 2。故意给出的截断输入 `printf '\003AB'` 会触发错误，退出码为 65。示例只演示协议解析，计数与错误码共用退出状态，适合小样本。

## 在 Jalium 与原生程序之间传值

在 macOS 或 Linux 准备系统 C/C++ 工具链，首次使用时执行 `./bootstrap/sdk`，然后在仓库根目录运行以下命令。

```sh
./jal run examples/interop/call.jal --link examples/interop/sum.c --link examples/interop/scale.cpp
```

[调用端](examples/interop/call.jal)用 `extern` 声明 C 求和函数，用 `extern "C++"` 声明 C++ 全局函数。输入 5、7、9，先求和再翻倍，输出 `42`。

反向调用时，写 `export jal_add(left, right) = left + right;`，省略程序入口 `main`。用 `--shared` 生成动态库，配合 `--header` 输出 C 和 C++ 共用的声明。C# 通过 P/Invoke 调用同一份库。每次调用后先读 `jal_last_status()`，状态为 0 才使用结果。完整命令见[五个调用方向](docs/interop.md)。

## 从机器码重新构建

```sh
./bootstrap/build
./bootstrap/self
node tests/verify.mjs
python3 -IB tools/audit.py --self-test
```

- `bootstrap/build` 在 macOS 和 Linux 的 ARM64、x64 主机上选择对应的十六进制字节清单。用系统字节复制和校验工具恢复 J0，再用 J0 汇编出编译器。修改编译器源码后可显式运行 `./bootstrap/build --replace`。
- `bootstrap/self` 先执行 `bootstrap/build`，再编译 Jalium 写的 J0、JAS、原生编译器和 Wasm 编译器。`bin/jalc` 直接从源码重建自己与其余工具，连续两轮核对字节。已存在的文件先比对，内容不同时退出。修改源码后，运行 `./bootstrap/self --replace` 可重建编译器和这些工具。
- Node 和 Python 用于可选的运行与测试。原生构建路径中没有调用 C/C++、Rust、LLVM、系统汇编器、链接器或外部签名工具。初始字节由本项目提供，操作系统负责装载和输入输出。
- Windows x64 和 ARM64 独立入口为 `.\bootstrap\self.ps1`，可用 `-Replace` 重建已生成的工具。构建示例为 `.\jal.ps1 build examples\hello.jal -o hello.exe`。安装 Node 后可以用 `.\jal.ps1 run examples\basics.jal -Release` 运行示例。Windows 和 Linux 的独立启动仍需对应系统验证。

通过 `./bootstrap/cross` 或 `.\bootstrap\cross.ps1` 生成[六个本地编译器](docs/bootstrap.md#六种桌面编译器)。接收端可以用同版本的源码离线重建，例如 `./bootstrap/self --from bin/hosts/linux-arm64/jalc`。原始机器码自举与跨架构重建分别核验。`node tests/verify.mjs --deep` 在内存中模拟六个目标的原生启动指令并逐层重建。

## 语言边界

模块、泛型模块、固定字段记录、值对象、方法、组合、角色分派、对象级共同规则、带检查的联合提交、函数、相互递归、局部类型推断、编译期常量、不可变绑定、显式可变绑定、块作用域、分支、循环、显式失败与恢复、离开作用域时清理、[10 种定宽整数和 3 种浮点数](docs/language.md#定宽数值和类型推断)、[任意精度 BigInt 和 Decimal](docs/stdlib.md#任意精度数值)、布尔值、按字节和按范围输入输出、只读文本和序列内容比较、定长字节缓冲区、`u32`、`bool` 和记录数组、自动增长和定长列表、只读快照、`noalloc` 检查、只读借用、零复制切片、显式可写参数和区间复制已经可用。

```jalium
buffer bytes[64];

main = {
    bytes[1] -> 41;
    view = bytes;
    old = view[1];
    bytes[1] -> old + 1;
    bytes[1];
}
```

把读取 `view[1]` 移到第二次写入之后会触发借用冲突。运行 `./jal check examples/conflict.invalid.jal` 可以看到这条诊断。编译器可以识别只读调用及只修改其他缓冲区的调用。跨递归、前向调用和分支仍有保守限制。

[只读文本](docs/language.md#只读文本与内容比较)可以直接切片、比较、传给函数和输出。[模板替换](examples/substitute.jal)按字节匹配占位符。运行 `printf 'Hi, {{name}}! 你好，{{name}}。\n' | ./jal run examples/substitute.jal` 得到 `Hi, Jalium! 你好，Jalium。`。

[编译期常量](docs/language.md#编译期常量)可用于存储布局和普通计算。[滑动平均](examples/window.jal)用同一个位数推导窗口大小和环形下标掩码。

[退出清理](docs/language.md#离开作用域时清理)用 `defer restore(path.size);` 在离开当前块时恢复进入时的路径长度。运行 `printf 'A2B1C0D0E0' | ./jal run examples/paths.jal` 依次输出 `A/B/C`、`A/D` 和 `E`。

[布尔状态](docs/language.md#布尔状态)可以直接写在参数、记录字段、列表和循环里。帧解析器用 `next 0, available + n, n < block;` 同时更新有效区间与输入结束标记。

用 [`use` 导入库](docs/language.md#用-use-导入库)。[六模块示例](examples/standard/core.jalproj)只写一行 `use Std;`，再按需调用 `Math.max`、`Convert.parseU32`、`Console.writeLine` 等。也可用 `use Std.IO;` 引入一组模块，或用 `use Std.Math.*;` 直接调用 `max` 和 `min`。

项目内的 `use Orders;` 导入整库，`use Orders as Ledger;` 取模块别名，`use Orders.reserve as book;` 只导入一个成员。把源码放入同一目录或用 `.jalproj` 清单列出文件。不同文件可以给同一普通模块添加成员，编译器按依赖解析。运行 `./jal run examples/geometry` 会打印 `42`，详见[多文件工程](docs/projects.md)。

[泛型模块](docs/language.md#泛型模块)允许把同一份算法用于不同类型。`use Series[u8] as Bytes;` 和 `use Series[Pair] as Pairs;` 分别生成字节和记录版本。[按列筛选](examples/select.jal)演示如何保留选中的行和原始下标。

[遍历](docs/language.md#遍历区间和元素)可以用 `each t in begin..end`、`each byte in data` 或 `each i, clip in clips`。运行 `printf 'aaabb' | ./jal run examples/runs.jal | od -An -t u1` 得到 `3 97 2 98`，即三个 `a` 和两个 `b`。

[可写切片](docs/language.md#显式修改切片)把修改范围直接写在调用处，例如 `reverse(edit bytes[0..n])`。运行 `printf '\002abcdef' | ./jal run examples/rotate.jal` 会输出 `cdefab`，整个过程只用一个数据缓冲区。

[列表与内存规则](docs/language.md#列表和禁止动态分配)支持 `list history:Change;` 和 `history[] -> change else 75;`。运行 `printf '123--+9+\n' | ./jal run examples/history.jal` 可以试用撤销与重做，最终得到 12。定长列表和 `noalloc` 已用于自举汇编器的标签表。

[快照](docs/language.md#只读快照和整体替换)用 `undo -> copy clips;` 独立保存旧内容。定长快照可在 `noalloc` 中使用。可运行 `printf '*草稿\n>\n*定稿\n!?\n' | ./jal run examples/save.jal`，检查旧保存完成后当前文档是否仍有修改。

## 源码与验证

| 入口 | 内容 |
| --- | --- |
| [语言子集](docs/language.md) | 语法、运算顺序、内存规则和失败行为 |
| [从原始字节到编译器](docs/bootstrap.md) | 自举链、J0 指令、JAS 符号解析和目标格式 |
| [寄存器、栈和 MOV](docs/optimization.md#寄存器栈和-mov) | 代码字节、模拟执行指令、栈读写与搬运指令对照 |
| [Jalium 与 C++ 的动态工程实测](docs/cpp.md) | 同源发布版对照、运行时溢出、全文件大小与可复测命令 |
| [验证记录](docs/validation.md) | 当前实测、失败样本和未通过的首版条件 |
| [对象与角色](compiler/self/17-objects.jal) 与 [调用优化](compiler/self/19-inline.jal) | 私有状态、方法、共享检查、联合提交、分派和字段选择 |
| [对象回归](tests/objects.mjs) | 试算、提交失败、动态接收者、状态守恒与代码生成 |
| [TCP](compiler/self/74-tcp.jal) 与 [macOS 系统脚本](compiler/self/61-macos-system.jal) | 非阻塞监听和系统环境调用 |
| [编译期常量](compiler/self/15-values.jal) | 标量求值、短路和容量检查 |
| [模块](compiler/self/15-modules.jal) | `use` 导入、限定名、别名、类型参数和具体实例 |
| [文本处理](compiler/self/12-text.jal) | 转义、内容去重、只读范围和成品中的字面量布局 |
| [编译器前端](compiler/self/10-scan.jal) | 扫描、名称、类型、借用、表达式和控制流 |
| [失败和恢复](compiler/self/17-failures.jal) | `fail`、`?` 传播、`catch`、`defer` 和返回布局 |
| [列表和分配检查](compiler/self/18-lists.jal) 与 [快照](compiler/self/19-snapshots.jal) | 追加、容量、整体替换和调用路径 |
| [关系与多目标修改](compiler/self/40-relations.jal) | 公式展开、求解方向、整数检查和写回 |
| [定义与循环](compiler/self/30-blocks.jal) | 结果作用域、局部状态、分支、输入输出 |
| [基础语法测试](tests/answers.mjs) | 六个完整程序、全部字节对、解析器对照和非法输入 |
| [关系回归测试](tests/relations.mjs) | 结果对照、边界、错误与输出大小 |
| [原生代码生成](compiler/self/80-native.jal) | ARM64、x64、布局和地址修正 |
| [WebAssembly 后端](compiler/self/60-wasm.jal) | 类型、导入、导出、函数和结构化分支 |
| [Jalium 实现的机器](runtime/j0.jal) 与 [汇编器](compiler/assembler.jal) | 从已编译工具重新构建 J0 和 JAS 程序 |
| [工程与增量编译](docs/projects.md) | 多文件输入、错误恢复、编辑与完整镜像的管道协议 |
| [内存中的 Web 编译接口](web/compiler.mjs) | 直接装载 `jalc.wasm`，在浏览器内编译 |

## 当前性能

在 Apple M6 上，用 22 个文件、100,022 行的四种合成工程调用 `jal build`，924 / 924 次全量构建低于 100 ms，最慢 [49.540 ms](docs/cpp.md#完整命令行)。原生开发编译器生成八种目标的十万行测试中，3,200 / 3,200 次全量编译低于 100 ms，最慢 71.112 ms，编译峰值最高 6.53 MiB。局部编辑最慢 4.076 ms，公共记录修改最慢 8.020 ms，空闲常驻最高 6.97 MiB。详见[测试边界和各平台数据](docs/validation.md#当前十万行编译实测)。

[单条原生请求](docs/cpp.md#单条请求中的动态循环)在进程启动后输入初值、轮数和系数。每次取 4,194,304～8,388,607 轮，回绕乘加与受检累加的中位耗时比分别为 **1,041.68 倍**、**562.81 倍**，基线是只关闭对应优化的 Jalium 发布版。短循环没有相同收益。

[同源码动态测试](docs/cpp.md#用当前源码复跑单项优化)对照普通和紧凑镜像。四类可合并更新在 Wasm 进程内逐条调用提速 196.10～1,322.47 倍，模块减少 99.879～99.916%。相对旧版 Jalium，原生开发版每批 4,096 条时每条提速 1,420.24～8,942.15 倍，单条管道往返提速 4.69～14.40 倍。

以下命令复核[已存读数](docs/performance.json)，最后一条在内存中重建对照编译器并重测四类工程。

```sh
python3 -IB tools/score_dynamic.py --check matrix
python3 -IB tools/score_dynamic.py --check cli
python3 -IB tools/score_dynamic.py --check loops
python3 -IB tools/compare_calls.py --paired | python3 -IB tools/score_dynamic.py --check paired --stdin
```

两类工程各测两种批量，每项与四种优化 C++ 实现的最佳值对照。32 项中，Jalium 有 27 项数值领先、1 项持平、4 项落后。运行 `python3 -IB tools/score_dynamic.py --check cpp` 可查看各项差距。脚本要求每项都领先，因此本组记录的退出码为 1。

## 尚未达标

当前能自我编译，并支持内存中的增量编译。已对 10 万行和 100 万行合成工程测量全量编译、局部修改和共享记录修改，详见[测量条件与限制](docs/validation.md#当前十万行编译实测)。当前 macOS ARM64 原生小程序仍为 16,676 字节。系统脚本的体积另计。普通网页不能假定具有 TCP 监听权限。通用自动内存管理、移动平台、四类完整应用、双模式体积、三分钟手写和全程文件写入跟踪仍需继续实现或验证。[C++ 对照](docs/cpp.md#与优化后的-c-对照)中，单条管道往返的四组中位数中，C++ 三组领先、一组持平。

原始需求和阶段依赖见[首版计划](https://chatgpt.com/space/page_a9ffa6b91cf081919c377577b30e399b)与[实施路线](https://chatgpt.com/space/page_c47840229fbc8191b9e5b810119c0d59)。
