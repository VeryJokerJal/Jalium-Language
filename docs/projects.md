# 工程与增量编译

SDK 0.5 起提供[隔离包仓库和发布客户端](sdk-phase5.md)。通过 `jal registry connect` 登记仓库，发布后可在另一应用中按前缀和版本范围安装，已同步的隔离记录对缓存也生效。

SDK 0.4 起支持[按应用锁定依赖和离线还原](sdk-phase4.md)。从 0.3 迁移含包引用的工程时先运行 `jal resolve App.jalproj`，然后将同目录下的 `App.jal.lock` 随清单提交。普通构建只按已有记录还原。

SDK 0.3 起可[打包和引用类库](sdk-phase3.md)，包括源码、通用预编译包和按目标选择的原生依赖。

SDK 0.2 起支持[声明式项目与可选工作区](sdk-phase2.md)。运行 `./jal build examples/orders/Orders.jalwork` 可同时生成订单程序和库存服务。`./jal test examples/orders/Orders.jalwork` 运行共享类库和两个应用的测试。以下目录、单文件和逐行清单用法仍然适用。

## 把一个模块拆到多个文件

运行 [geometry](../examples/geometry/) 工程。两种入口都打印 `42`。

```sh
./jal check examples/geometry
./jal run examples/geometry
./jal run examples/geometry/app.jalproj --release
./jal build examples/geometry -o geometry
```

| 文件 | 内容 |
| --- | --- |
| [size.jal](../examples/geometry/size.jal) | 在 `module Geometry` 中声明 `record Size(width, height);` |
| [area.jal](../examples/geometry/area.jal) | 在同名模块中定义 `area(s:Size) = s.width * s.height;` |
| [pricing.jal](../examples/geometry/pricing.jal) | 在 `module Pricing` 中用 `use Geometry;` 导入类型和函数 |
| [main.jal](../examples/geometry/main.jal) | 用 `use Pricing;` 和 `total(Geometry.Size(6, 7), 1)` 计算结果 |

[清单](../examples/geometry/app.jalproj)把入口列在最前，声明 `Size` 的文件列在最后。编译器先索引声明和引用，沿依赖关系解析文件。这个例子的 24 种排列生成相同的 Wasm。模块与函数直接绑定，生成物无需加载源码或运行时查表。单独传入 `main.jal` 只编译该文件，`use` 不会搜索相邻文件或联网下载依赖。

- 在不同文件中各写一次 `module Geometry { … }` 即可扩展同一普通模块。每个模块块在本文件内闭合。重复成员、同一文件重复声明模块、嵌套模块和拆分泛型定义都会报错。
- 顶层导入在工程内可见。模块内导入由该模块的各部分共享，外部不能通过这个模块二次导入。不同文件可以重复导入同一目标。两个不同目标占用同一名字时，使用 `as` 区分。
- 显式 `use` 需要先完成被导入模块，跨文件循环导入会报错。普通函数调用仍可使用语言支持的前向引用。文件是调度单位，文件内部保持原声明顺序。将相互依赖的声明放在可按依赖排序的文件中。需要提前定义的公共记录、缓冲区等可以单独放一个文件。程序需要一个顶层 `main`。
- 项目诊断会显示原文件路径和从 1 开始的行号，例如 `area.jal:2: Jalium line 13: unknown name`。后面的行号供使用整个输入偏移的工具读取。更改编译顺序不会改变位置。
- [标准库](stdlib.md)仍需显式导入。例如在 [imports.jal](../examples/standard/core/imports.jal) 中只写 `use Std;`，在 [main.jal](../examples/standard/core/main.jal) 中直接使用 `Convert`、`Console` 和 `Math`。

## 一个目录就是一个编译输入

```sh
./jal check compiler/self
./jal check examples/orders
printf '\005+A\003+B\004+A\003-A-A+C\005' | ./jal run examples/orders
./jal build examples/orders --target linux-x64 -o orders-linux
```

命令行只取当前目录直接包含的、文件名不以点开头且以小写 `.jal` 结尾的文件。POSIX 按 C 区域设置、PowerShell 按序号确定初始顺序。使用清单可跨子目录选取文件。源码只通过内存或管道送入编译器，不会在项目中写入合并源码、对象文件或模块缓存。

POSIX 的 `bootstrap/self` 在本地有标准库包时也构建 [jal-input](../tools/project-input.jal)。`check` 和 `build` 读取 16 个及以上文件、且各路径不超过 1023 字节时，可用它把小文件集中到 64 KiB 块。精简安装没有这个工具时用 `cat` 分批读取。两条路径都保留文件边界。使用较早的工具链时先运行 `./bootstrap/self --replace` 更新编译器。仅有 J0 种子编译器的引导环境仍按换行连接源码，要求旧的声明顺序，不能拆开同一个模块。

在正常安装中，原生入口把本地标准库包和源码交给[编译器](../compiler/self/90-driver.jal)。编译器在内存中检查 `Std`、`Big`、`Dec` 及连续 32 个可能构成宽整数的字符。预检不影响名字绑定，标准库模块仍须用 `use` 显式导入。种子路径或超过 256 KiB 的异常包保留逐文件预检。[离线回归](../tests/stdlib-cli.mjs)覆盖缺失和损坏的包、目录、清单与分隔符回退。

[预订工程](../examples/orders/)分为三部分。[Stock](../examples/orders/00-stock.jal) 为两种操作声明一条 `keep free + held` 规则。[Orders](../examples/orders/10-orders.jal) 定义请求记录和幂等逻辑。[入口](../examples/orders/90-main.jal) 用 `use Orders;` 导入库，直接调用 `reserve` 和 `cancel` 处理字节流。`use` 在编译输入中解析名字，没有隐含的文件搜索或下载。需要显式前缀时，可以像 [TCP 入口](../examples/orders/tcp/90-main.jal)一样用 `use Orders as Ledger;` 并写 `Ledger.reserve`。更多写法见[用 `use` 导入库](language.md#用-use-导入库)。

首字节给出初始库存。`+` 后接一个请求编号字节和一个数量字节，`-` 后接一个编号字节。示例中的 A、B、C 各为一个字节。每次操作打印一个结果，结束时打印可用和占用量。

```text
201
422
201
204
204
201
0
5
```

相同编号和数量重试会重放第一次有效请求的结果。换数量返回 409，数量为零返回 400，库存不足返回 422。重复取消返回 204，取消未知或未成功的请求返回 404。协议截断时退出 65。这里的账本有 256 个编号，标准输入入口单进程顺序执行。需要监听端口时可选择下面的清单。

## 构建供宿主链接的库

将同一库的源码放入一个目录或一份 `.jalproj`，用 `export` 标记入口。动态库省略 `main`。需要宿主自行链接时选 `--object`，需要运行时加载时选 `--shared`。两者都能配合 `--header` 生成头文件。

```sh
out=$(mktemp -d)
./jal build examples/interop/exports.jal --object --header "$out/jal.h" -o "$out/jal.o"
cc -I"$out" examples/interop/from-c.c "$out/jal.o" -o "$out/host"
"$out/host"
```

以上命令适用于 macOS 和 Linux，预期输出 `42`。Windows、C++ 和 C# 的步骤见[互调指南](interop.md)。

## 一个工程的多个入口

```sh
./jal check examples/orders/server.jalproj
./jal build examples/orders/server.jalproj --target linux-arm64 --release -o server-linux
printf '\005\177\000\000\001\000\000' | ./jal run examples/orders/server.jalproj --release
```

[server.jalproj](../examples/orders/server.jalproj)逐行列出要读取的文件，按书写顺序确定初始文件编号。这里沿用库存对象和订单模块，把标准输入入口换成 TCP 服务。程序打印选中的端口并等待请求，按 Ctrl+C 退出。测试客户端见[库存服务](network.md)。

```text
tcp/00-peers.jal
00-stock.jal
10-orders.jal
tcp/90-main.jal
```

清单使用 UTF-8，可带开头的 BOM。换行允许 LF 或 CRLF，空行忽略。路径相对清单所在目录，子目录用 `/` 分隔。每段以 ASCII 字母、数字、`_` 或 `-` 起头，后续还可以用点。文件名以小写 `.jal` 结尾。清单至少包含一个文件，不支持注释、引号、空白、绝对路径或 `..` 目录。命令行打开实际文件，Web 的 `projectPaths(manifest)` 只返回路径列表。调用方按次序读取源码，把数组直接交给编译器或会话。显式使用 `joinSources(units)` 会用换行合并成单份源码，适合需要跨片段构成一条声明的旧调用方。传入目录仍然只取顶层的 `.jal` 文件。

## macOS 系统脚本

```sh
./jal build examples/checkout.jal --target macos-system --release -o system-checkout
./system-checkout
```

目标 `macos-system` 在标准输入协议中用 `j`，发布时用 `Rj`。生成单份可执行脚本，内含 Wasm 字节，由 macOS 自带的 `osascript` 和 JavaScriptCore 执行。开发版支持同一套会话协议。`macos-arm64` 与 `macos-x64` 仍直接输出 Mach-O。运行其他系统交叉生成的脚本时需要保留 LF 和可执行权限。

## 本机常驻编译器

从仓库根目录运行 `node --input-type=module` 并把以下代码送入标准输入，或在现有 ES 模块中按所在目录调整导入路径。

```js
import { openNativeSession } from "./tools/native-session.mjs"

const session = openNativeSession("wasm32")
try {
  const units = [
    {path: "main.jal", source: "use Calc; main = twice(21);"},
    {path: "calc.jal", source: "module Calc { twice(x) = x * 2; }"}
  ]
  const before = await session.compile(units)
  const offset = new TextEncoder().encode(units[0].source.split("21")[0]).length
  const after = await session.editFile("main.jal", offset, 2, "23")
  for (const build of [before, after]) {
    const { instance } = await WebAssembly.instantiate(build.bytes)
    console.log(instance.exports.main(), build.functions, build.reused, build.backend)
  }
} finally {
  await session.close()
}
```

这两次运行分别得到 42 和 46。传入的字符串按 UTF-8 编码。编辑的偏移和删除长度按字节计数，从零开始。遇到中文时应使用编码后的长度。接口也接受 `Uint8Array`。

## 浏览器与 Wasm 宿主

```js
import { openCompiler } from "./web/compiler.mjs"
import { openSession } from "./web/session.mjs"

const units = ["square(x) = x * x;", "main = square(6);"]
const compile = await openCompiler(compilerBytes)
const single = compile(units, "wasm32")
const session = await openSession(compilerBytes, "wasm32")
try {
  const first = await session.compile(units)
  const again = await session.repeat()
  console.log(single.length, first.bytes.length, again.backend)
} finally {
  await session.close()
}
```

`compilerBytes` 来自已获得的 `bin/jalc.wasm`，也可以传入编译好的 `WebAssembly.Module`。API 本身不访问网络或文件。单次编译也可用 `openCompiler(j0Bytes, seedBytes)` 装载 `bin/j0.wasm` 和 `bin/jalc.j0`。会话需要自托管编译器。所有会话共用同一套接口，按请求提交顺序处理。

- `compile` 提交一份完整源码，或显式给出有序的源码数组。结果包含完整的 `bytes`、函数数 `functions`、复用数 `reused` 与后端操作 `backend`。
- `editFile(path, offset, remove, replacement)` 定位到单个文件。数组成员可以是 `{path, source}`，路径须唯一。使用字符串或字节数组成员时按从零开始的文件索引定位。偏移在指定文件内计算。增删文件或改名时重新提交整个数组。
- `edit(offset, remove, replacement)` 使用整个输入的偏移，文件间各计一个字节，不能删除分隔符。两种编辑都基于上次成功的源码。插入和删除可以不等长。越界编辑会被拒绝。语法错误抛出 `SyntaxError`，下一次有效编辑从上次成功的源码重新编译。
- `repeat()` 取回上一次成功的镜像，不算一次真实编辑。调用 `close()` 等待队列完成并释放进程或实例。
- `full` 表示重新生成目标镜像，仍可复用前端结果。`patch` 表示只修补受影响的代码、文本和签名。`unchanged` 表示检查后发现输出没有变化。`repeat` 只响应重复请求。

在浏览器中分发接口时，保留 `web/compiler.mjs` 与 [`web/wasm-transport.mjs`](../web/wasm-transport.mjs) 的相对路径。使用会话还需要 `web/session.mjs`，Worker 另需 `web/session-worker.mjs`。宿主在内存里构建一小段 Wasm 代码，接收编译器原有的逐字节读写调用。独立的一页 64 KiB 内存平均分给输入和输出。JavaScript 只需按块拷贝，最后一个块按实际长度交付。此页属于编译宿主，生成的程序不包含它。

单次提交的源码数组只打包一次。当前线程的 Wasm 和本机进程可以分别读取可选的标准库包、协议头和源码。只有 Worker 需要单独的可转移副本，它一次分配整个请求。会话在排队前保留自己的源码和编辑内容，调用方随后修改原数组不会影响待处理请求。失败重试继续使用上次成功的版本。

[导入检查](../web/compiler.mjs)按四个字节筛选可能包含大写首字母的区域，再逐字节核对 `Std`、`Big` 和 `Dec`。每段连续 32 字节必定覆盖一个下标为 `32k + 31` 的字节，因此识别可能需要大整数的字面量时可以先检查这些位置。编辑期间，[会话](../web/session.mjs)只检查新内容和两端各至多 31 个字节，删除操作也可能把两个片段接成导入。是否使用标准库由编译器解析后决定。

### 一次提交 256 个字节

把一批输入交给只使用同步 `read`、`write` 和 `print` 的程序时，可以用 [openByteProgram](../web/bytes.mjs)。这个示例按降序提交全部字节，退出码为 0，输出 256 行，从 256 到 1。

```js
import { openCompiler } from "./web/compiler.mjs"
import { openByteProgram } from "./web/bytes.mjs"

const compile = await openCompiler(compilerBytes)
const source = "main [b=read] = { b == 256 => 0; print b + 1; next read; }"
const image = compile(source, "wasm32", { release: true })
const program = openByteProgram(await WebAssembly.compile(image))
const input = Uint8Array.from({length: 256}, (_, i) => 255 - i)
const output = new Uint8Array(11 * input.length)
const {status, bytes} = program.run(input, output)
console.log(status, new TextDecoder().decode(bytes))
```

一次 `run` 对应一份完整输入。省略第二个参数时，返回的 `bytes` 归调用者持有。传入输出数组时，返回值只覆盖写入区，重复使用数组会改变先前的视图。每个 `u32` 最多占十位数字，示例为每行另外预留一个换行字节。若空间不足，调用抛出 `RangeError`，之前完成的分块可能已写入。

批量入口每次最多读取 4,096 字节。连续请求的输出长度相同时，宿主复用 Wasm 页上的视图，每次都会重新写入并复制新结果。若输出区会覆盖还没读取的分块，宿主先复制输入。这也适用于两个 `SharedArrayBuffer` 对象指向同一片内存的情形。调用期间其他线程应避免写入这两个区域。

`program.batched` 表示是否启用了[批量入口](optimization.md#wasm-批量入口)。编译器必须证明每个输入都独立产生一行数字或一个字节。较短的程序也可能走普通入口。普通入口每次新建实例，按原顺序调用 `main`。两种路径都可以传入空数组或任意长度的字节数组。需要实时交互时请直接提供 `env.read` 和 `env.write` 并调用 `main`。

上面的短程序走普通入口。下面把同一批输入交给 128 个连续变换。复用前面的 `compile`、`input` 和 `output`，检查编译器是否生成批量入口，并独立核对 256 行答案。

```js
const update = "x -> (x + 1000001) ^ 73;"
const pipeline = `main [b = read] = {
    b == 256 => 0;
    x := b;
    ${update.repeat(128)}
    print x;
    next read;
}`
const compiled = compile(pipeline, "wasm32", { release: true })
const batch = openByteProgram(await WebAssembly.compile(compiled))
const reply = batch.run(input, output)
const expected = Array.from(input, x => {
    for (let i = 0; i < 128; i++) x = (x + 1000001) ^ 73
    return x + "\n"
}).join("")
if (!batch.batched || reply.status || new TextDecoder().decode(reply.bytes) !== expected)
    throw new Error("批量计算验证失败")
```

重复调用同一个 `batch` 时可以换任意长度、任意顺序的输入。生产程序可以直接使用编译好的 Wasm 模块，省去启动时的源码编译。

## 取消、隔离与重启

`openNativeSession`、`openSession` 和 `openWorkerSession` 都接受带有 `signal` 的最后一个选项参数，适用于 `compile`、`edit`、`repeat`。排队时取消只跳过该请求。处理中取消会丢弃未确认的结果，保留上一次成功的源码。下一次 `edit` 或 `repeat` 自动重建。调用 `restart()` 可以主动丢弃缓存，在新进程或新实例中重新编译上一次成功的源码。

```js
import { openWorkerSession } from "./web/session.mjs"

const session = await openWorkerSession(compilerBytes, "windows-x64")
try {
  const first = await session.compile("main=42;")
  const controller = new AbortController()
  const pending = session.edit(5, 2, "43", {signal: controller.signal})
  controller.abort()
  try { await pending } catch (error) {
    if (error.name !== "AbortError") throw error
  }
  const restored = await session.restart()
  console.log(first.bytes.length, restored.bytes.length)
} finally {
  await session.close()
}
```

`openSession` 在当前线程同步执行 Wasm，外部事件只能在执行前后生效。编辑器可用 `openWorkerSession` 隔离编译工作，取消时终止对应的 Worker。Node 下也可选择原生子进程，取消只终止该会话自己的进程。浏览器需要能加载同目录的 ES 模块和模块 Worker，编译器字节由调用方提供。

## 哪些变化可以复用

会话逐块核对标准库包的实际字节。同样长度的包也可能改变函数结果。切换包、移除包或改变已装入模块时，编译器会重新检查依赖。开发版裁剪库函数后还会比较保留函数的原始位置，避免两个函数恰好一样长时误用旧调用地址。重复读取上一份成品不会清除这份记录。参见[库包编辑测试](../tests/stdlib-paths.mjs)和[连续编辑测试](../tests/stdlib.mjs)。

运行 `node tests/verify.mjs` 还会把[剪辑](../examples/clip.jal)变速操作里的 `ticks -> ?` 改成 `start -> ?`。每个目标都与全量编译比较，另在 Wasm 上核对开发和发布程序的实际输出。

[会话实现](../compiler/self/85-session.jal) 在内存中保留源码、函数边界、名字、指令、目标地址和上次镜像。每个对象方法也进入函数目录。在方法签名只需要标量槽、没有新签名表等额外状态时，可复用本次编辑之前的方法。例如只改 `Orders.reserve` 的错误响应，四个 `Stock` 方法都可复用。改动 `Stock.take` 的方法体时，前面两个查询方法可复用。改动 `Stock` 字段或共享检查时，所有方法都重新检查。公共记录字段调整时，即便调用处没有变化，访问该字段的方法体仍会重查。对象开头 `edit { … }` 对应的共享检查位于首个方法之前。即使字段只在共享检查中使用，交换字段顺序也会重新核对该段指令，长度变化时重新生成。仅使用标量字段对象且没有其他布局依赖的函数可复用。这也包括参数显式写成同一对象类型的方法调用。若重查时方法指令发生改变，后面的调用者也会重新检查。修改方法定义时会重新检查可能受内联影响的后续调用。前端复用前会校验源区间和绑定，涉及未解析调用、记录参数等情形时重新分析。对前 124 份记录的字段列表，简单的名称、空白和逗号编辑可以复用与记录无关的函数。对其他布局变化保守地重新分析。

一次联合提交可能先生成许多临时读写，再在函数结束时合并。重新编译一个函数时，编译器在覆盖下一个函数之前，先按需把可能被覆盖的区域保留在上次会话目录的空闲区。最终长度未变且校验通过时恢复后续内容。暂存超过 65,472 字节时放弃后续复用。[连续编辑测试](../tests/objects.mjs)把 128 次联合提交放进一个函数，后面接 12 个普通函数，交替改变实参、方法和公共记录顺序，与独立全量编译比较整个成品。

较长的直线函数可以共用一段中间指令。编译器检查前四个函数及其引用的原始函数，只在指令形状、帧和调用约定相容时记录差异。函数入口保留独立位置。每条差异给出与上一处相差的指令数和操作数异或值，最多 128 处。短距离的小变化可以两处合为一条。输出时在会话内存中应用差异，再用同一组差异恢复原值。生成的程序没有解码器。

修改被其他函数引用的函数时，会话在名字表中另留一段空间记录从当前指令还原到原始指令的差异。这些字不会作为名字重放。后续函数仍按原始指令生成，修改不会传到其他函数。超过差异预算、改变结构或目录空间不足时，重查后面的函数。[会话测试](../tests/session.mjs)连续修改引用源、恢复原值、改变调用目标和导入方式，每次都和新的全量编译逐字节比较。

源码超过 1 MiB 的开发构建可以[合并有规律的连续更新](optimization.md#大工程的重复函数与增量更新)。编辑后仍保留前端目录，可重用已经验证的分组结果。紧凑镜像会重新生成，因此 `reused` 大于零时也可能返回 `full`。原生函数若把局部值放入跨调用保留的寄存器，就地修补时重新生成整个函数并核对位置，避免新旧指令使用不同的槽。

常量、折叠运算、参数和局部槽编号的修改可在长度稳定时就地修补。改动公共记录的字段顺序会重查依赖记录布局的函数，复用其余函数。只有指令确实改变的函数才占用修补空间。Wasm 重写函数后核对长度，代码段长度超过 2 MiB 时也会计入段头扩展。原生镜像在重写整个函数时核对边界和跳转入口，逐条修补时核对各条指令的长度。x64 开发版为合并后的寄存器算术保留固定宽度的立即数，常量跨过 127 时也能原地更新。发布版仍可使用更短的编码。macOS 只重新计算触及的页和首部摘要，再更新签名。

遇到文本字面量时，编译器逐一核对指令偏移和文本地址，检查标签位置、数据起点与长度。布局相同的编辑可以直接更新内容。即使所有指令都一样，只要文本改动也会返回 `patch`。字面量去重造成引用位置变化或引用表放不下时，改用 `full`。重复内容在扫描时可能暂用描述符下方的字节，计算标签位置时也会预留这部分空间。

字段数量变化、修补后的边界或跳转入口变化、函数布局变化、已内联的读取可能失效或旧指令超过目录内的修补空间时，回退完整生成。每次成功仍然返回完整镜像，主机可直接保存最终产物。会话和单次编译的源码窗口均为 32 MiB 减 8 字节。超过 26 MiB 减 8 字节后每 1.25 MiB 分一档。编辑跨档时会重新布局。可容纳的源码量还取决于符号、指令、字面量、标签和镜像所需空间，见[内存布局](bootstrap.md)。

## 模块索引与复用

[工程解析器](../compiler/self/15-project.jal)在生成镜像前临时借用 4 MiB 内存，按作用域和名字建立索引，哈希命中后核对原文。使用同一个模块的文件共享依赖节点。遍历使用显式父节点，长依赖链不消耗宿主递归栈。解析器跳到原文件的字节区间，不按新顺序复制整份源码。

常驻会话在每份轮转目录中预留 40 KiB，缓存文件起点、行号、遍历顺序和声明引用的位置。改变导入或符号后会重新解析依赖关系。有足够空间时，只重新扫描改动的文件。已知函数体内的等宽纯数字改动可以直接复用顺序。缓存空间不足时退回扫描，解析顺序改变时停用相关复用。后端是否重写镜像取决于实际代码布局。

### 十万行工程实测

[测量脚本](../tools/measure-projects.mjs)生成 1,000 个依次调用的模块，共 100,000 行、2,216,753 字节。单文件按依赖顺序书写。其他组在模块间切分，再把文件按依赖的反序放入目录。各组使用同一份单文件构建作为逐字节对照。每格为中位数 / P95，单位为毫秒。

| 文件数 | 启动编译器并传输源码与镜像 | 命令行目录构建 | 会话改三个数字 | 会话改运算符并改变长度 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 10.960 / 12.874 | 20.059 / 23.838 | 1.292 / 1.335 | 1.440 / 1.587 |
| 10 | 12.705 / 13.412 | 21.643 / 22.539 | 1.285 / 1.466 | 1.722 / 1.898 |
| 100 | 12.723 / 13.180 | 22.902 / 23.424 | 1.282 / 1.430 | 1.583 / 1.834 |
| 1,000 | 12.729 / 13.216 | 37.535 / 39.056 | 1.300 / 1.458 | 2.665 / 3.095 |

在 Apple M6、macOS 27.4 arm64、Node v26.11.1 上运行 `node tools/measure-projects.mjs 31`。自托管编译器来自 `bb9bb94` 加本地改动，SHA-256 以 `bddf3b527a45` 开头。目标为开发模式 wasm32。每组预热两次、测量 31 次，保留操作系统文件缓存。P95 取排序后第 30 个样本。[完整样本和二进制摘要](project-performance.json)。

- 第一列时间包含启动新 `bin/jalc` 进程、发送已在内存中的请求、接收完整镜像。命令行一列测量 `./jal build 目录 --target wasm32 -o 新文件`，包括枚举、读盘和写出。创建测试文件、输出比对和删除都在计时区间外。
- 两种编辑均使用常驻原生编译器的 `editFile`，交替改动和还原 `Stage499`。第一种替换三位整数字面量，第二种在 `^` 和 `+%` 间切换。计时到收到完整镜像。每次复用 1,001 个函数中的 1,000 个，后端均为 `full`。这组重复计算可生成紧凑的 1,107 字节镜像，其他程序、冷缓存、发布构建和其他目标需要单独测量。
- 用 `node tests/projects.mjs` 检查拆分、冲突、循环、位置、编辑和错误恢复。运行 `./bootstrap/cross --replace` 构建六份宿主编译器后，`node tests/projects.mjs --hosts` 还会在指令模拟器中逐一检查分段读取。共享导入测试让 1,000 个文件打开同一个拥有 1,000 个成员的模块，同一作用域只建立一组绑定。

### 改动所有模块共用的记录

运行 `node tools/measure-projects.mjs 31 --types`。这组工程仍为 100,000 行，源码 2,248,763 字节，所有模块都读取 `Stage0.Pair` 的 `left` 字段。交替把记录字段从 `left,right` 换成 `right,left` 再还原。这个改动改变了每个模块的取值，1,001 个函数全部重查，后端完整生成镜像。原始 Wasm 为 773,910 字节。每次编辑的输出都和对应的独立编译逐字节比较。环境、预热和计时方法同上，每格为中位数 / P95，单位为毫秒。

| 文件数 | 启动编译器并传输源码与镜像 | 命令行目录构建 | 会话交换字段 |
| ---: | ---: | ---: | ---: |
| 1 | 12.134 / 12.461 | 20.688 / 21.587 | 10.842 / 11.067 |
| 10 | 14.084 / 15.082 | 23.750 / 25.106 | 12.620 / 12.854 |
| 100 | 14.131 / 14.572 | 24.387 / 25.056 | 12.402 / 12.574 |
| 1,000 | 14.079 / 14.755 | 38.980 / 40.134 | 12.541 / 13.047 |

## 管道协议

可用任何能读写二进制管道的程序启动 `bin/jalc`。先写入单字节 `@` 进入会话，此后整数均为小端无符号 32 位。单次编译协议与目标代号见[自举手册](bootstrap.md)。

自托管编译器接受可选的 `P`、十进制文件数、LF 前缀，位置在可选标准库包之后、目标代号或发布标记之前。单次编译示例为 `P2\nb` 后接两个文件，中间放一个字节 `0x1E`。会话的完整编译也使用这个前缀，源码长度包含分隔符。后续 `+` 沿用当前文件边界。多文件输入保留 `0x1E` 作为分隔符，最多 16,384 个文件，还须满足源码窗口、索引和符号表的容量限制。路径由宿主持有，编译器用 `unit 文件编号:文件内行号:` 标记位置，编号从 1 开始。

| 请求首字节 | 后续内容 |
| --- | --- |
| 目标代号 | 源码字节数、源码 |
| `+` | 偏移、删除字节数、插入字节数、插入内容 |
| `=` | 无，取回现有结果 |
| `Q` 或输入结束 | 关闭 |

成功响应由 14 字节头和镜像组成。头依次为 `@`、镜像长度、函数数、复用数和一个模式字节。0 至 3 分别对应 `full`、`patch`、`unchanged`、`repeat`。前端检查的镜像长度为零。编译错误会输出以 `Jalium line` 开头的诊断并以 65 结束该进程。直接使用协议的调用方负责保留最后成功版本并在错误后重开进程。以上 JavaScript 接口已经处理恢复。
