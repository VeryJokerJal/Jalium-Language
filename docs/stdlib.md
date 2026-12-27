# Jalium 标准库 M13

使用 `use Std` 导入库包，用 `extern` 声明由链接器解析的外部函数。原生互调模式可使用纯计算逻辑，依赖系统服务或 TCP 的功能需要由宿主承担。参见[构建边界](interop.md#构建边界与测试)。

第二阶段的配套工具链、迁移步骤和实测范围见 [M17 集成与发布验收](stdlib-m17.md)。

标准库以一个独立的 [Std.jalpkg](../stdlib/Std.jalpkg) 随工具链离线分发。参阅[安装、兼容与验收](stdlib-m13.md)和[模块索引](../stdlib/Std.index.json)。本版有 30 个模块，包含固定缓冲区、[可扩展的字节流和显式分配的字节块](stdlib-streams.md)、可拥有的字存储、不可变共享快照、任意精度数值和[多项式求根与素数统计](numerics.md)。

窗口程序可单独安装 [Std.UI M16](stdlib-m16.md)，用 `./jal ui` 构建。界面扩展沿用这些核心模块，界面模块只随 UI 包分发。按控件查找函数、组合示例和平台要求见 [Std.UI 接口表](ui-library.md)。

使用窗口控件时导入 `Std.UI.View as UI`。每个实例使用 `Std.Memory` 的一份存储和四个窗口私有缓冲区，应用仍可声明 27 个缓冲区。只使用 `Std.UI.Window` 及显式传参的接口时，应用仍可声明 31 个。标准库模块可以声明以下划线开头的私有缓冲区。这些名称只在模块内有效，不占用应用的同名标识符。

## 运行示例

```sh
./jal run examples/standard/system --release
./jal run examples/standard/numerics --release
./jal run examples/standard/symbolic --release
./jal check examples/standard
./jal run examples/standard/path.jalproj --release
./jal run examples/standard
printf '+,1,4\n?\n-,1\n' | ./jal run examples/orders/standard.jalproj --release
printf '3\n42\n7\n' | ./jal run examples/standard/core.jalproj --release
```

[第一个工程](../examples/standard/00-main.jal)直接调用 `max(3, 5)`，输出 `5`。把 `use Std.Math.*;` 写在[最后一个文件](../examples/standard/90-imports.jal)即可。[订单入口](../examples/orders/standard.jalproj)依次预订、查询和取消，最后恢复到 10 件可用、0 件预订。[最大值工程](../examples/standard/core.jalproj)通过[一行导入](../examples/standard/core/imports.jal)组合六个模块，从标准输入读取最多八个十进制数，输出最大值 `42`。

## 一次导入整组模块

```jalium
use Std;

main = {
    do Console.writeU32(Math.max(3, 5));
    write '\n';
    0;
}
```

单文件、目录和工程清单都可使用顶层标准库导入。它只影响本次编译入口，切换入口时重新解析。代码中的字符串、注释或函数体内出现的文字不会导入模块。

| 声明 | 用法 |
| --- | --- |
| `use Std;` 或 `use Std.*;` | 当前包中所有模块的短名，例如 `Math.max`、`Console.writeLine`、`Path.fileName` |
| `use Std.IO;` 或 `use Std.IO.*;` | 仅引入该分组下的模块短名，如 `Console`、`Path`、`File` |
| `use Std.UI;` | 在 UI 包中同时使用 `UI` 和 `Window`、`Drawing` 等子模块 |
| `use Std.Math.*;` | 直接调用公开成员，例如 `max(3, 5)` 和 `min(3, 5)` |
| `use Std.Math;` | `Math.max(3, 5)`，裸名 `max` 不可见 |
| `use Std.Math as M;` | `M.max(3, 5)` |
| `use Std.Math.max;` | `max(3, 5)` |
| `use Std.Math.max as larger;` | `larger(3, 5)` |
| `use Std.IO.Console;` | `Console.writeLine("你好")` |

整组导入递归查找模块，保留最后一段作为短名。编译器按源码中的限定引用和 `use` 选择模块，再解析其依赖。注释、字符串和未引用的短名不会触发加载。发布程序无需携带标准库包。基础工具链读取 `Std.jalpkg`，`./jal ui` 使用另行安装的 `Std.UI.jalpkg`。组导入需要带目录的 Std2 格式。

路径同时含有自身声明和子模块时，`use Std.UI;` 打开整组，`use Std.UI as U;` 只给自身取别名，`use Std.UI.*;` 还会引入自身的公开成员。以 `_` 开头的内部成员和模块私下导入的名字不会随 `.*` 进入作用域。

在不同文件重复相同的标准库导入只绑定一次。若两个路径的末段相同，使用这个短名时会报告重名。此时可缩小导入范围，或改用完整路径分别写 `as` 别名。项目可以定义 `module Std`。在它后面写 `use Std;` 导入项目模块，写 `use ::Std;` 明确选择标准库。如果项目也声明了 `Std.Math`，使用 `use ::Std.Math as M;` 选择标准库，使用 `use Std as Local; use Local.Math as localMath;` 选择项目声明。原有的普通模块导入仍需在声明之后书写。

[路径工程](../examples/standard/path.jalproj)只在[最后一个文件](../examples/standard/path/imports.jal)写 `use Std.IO;`。[前一个文件](../examples/standard/path/main.jal)用 `Path.fileName` 提取文件名，再用 `Console.writeSharedLine` 打印 `说明.txt`。类似地，[数据处理](../examples/standard/data/main.jal)、[系统接口](../examples/standard/system/main.jal)和 [HTTP 服务](../examples/standard/http/main.jal)都只需一行 `use Std;`。

### 导入对编译和大小的影响

组名只决定哪些名字可以使用。开发版保留工程中声明的函数，沿这些函数的实际调用保留标准库代码。发布版从程序入口出发。比如只调用 `Math.max` 时，从 `use Std.Math;` 改到 `use Std;` 无须链接其他模块中的函数。若同时增加新的调用、字面量或全局缓冲区，运行代码和数据仍会相应变化。对于逐字节读入并计算的程序，未引用的库缓冲区也不会阻止[输入输出合并](optimization.md#逐字节输入与输出)。

[对照程序](../benchmarks/imports.py)在八种目标、开发和发布两种模式下，比较逐个导入、`use Std;` 和 `use Std.*;`。它核对每次编译的整个文件，并在计时结束后执行每组通过字节对比的代表程序。桌面目标在指令模拟器中运行，系统脚本只执行内嵌 Wasm。输入通过管道传输。

```sh
node tests/stdlib.mjs
python3 -IB benchmarks/imports.py --target all --rounds 6 --require-limits
python3 -IB benchmarks/imports.py --target all --edits 51 --require-limits
```

最后一条命令对四种十万行工程分别打开局部编辑与公共编辑会话，共 64 个会话。每个会话都从 `use Std;` 开始，逐次执行并核对 51 次修改生成的程序，共 3,264 次。测量包括首次打开、每次修改、复用数量、空闲内存和峰值内存。核对输出在编辑计时之外进行。

## 当前接口

| 模块 | 可用操作 | 约定 |
| --- | --- | --- |
| [Std.Math](../stdlib/src/Math.jal) | `max`、`min`、`clamp`、`pow`、`sqrt` | `u32` 整数开方向下取整。其余类型见 [Std.Math](#stdmath)。 |
| [Std.Polynomial](../stdlib/src/Polynomial.jal) | `evaluate`、`derivative`、`roots` | 常数项在前，用两个 `f64` 切片接收全部数值根的实部和虚部。 |
| [Std.Equations](../stdlib/src/Equations.jal) | `workspace`、`workspaceForTerms`、`solve`、`solveMany`、`workspaceComplex`、`solveComplex`、`solveManyComplex` | 从一个或多个初值求实系数多元多项式方程组的实数或复数局部解。参阅[项表格式和收敛条件](numerics.md#多元多项式方程组)。 |
| [Std.Primes](../stdlib/src/Primes.jal) | `count`、`between`、`countMany`、`prepare`、`indexWords`、`buildIndex`、`countIndexed`、`countManyIndexed` | 覆盖 `u32`，端点包含在内。分散的高频查询可使用[调用方索引](numerics.md#大量分散查询)。 |
| [Std.Convert](../stdlib/src/Convert.jal) | `parseU32`、`appendDigit`、`digits`、`formatInto` | 此处为 `u32` 接口。其他类型和转换见 [Std.Convert](#stdconvert)。 |
| [Std.Memory](../stdlib/src/Memory.jal) | `fill`、`copy`、`move`、`equal`、`compare`、`sliceInto` 和[托管存储](#混合所有权与基础存储) | `copy` 需要独立的源和目标。重叠移动用 `move(edit data, to, from, count)`，越界不写入。切片沿用 `data[start..end]`。 |
| [Std.Text](../stdlib/src/Text.jal) | [UTF-8 校验、长度、查找、切片、分割和替换](#文本与存储) | 默认按扩展字素簇处理，另有字节与码点接口。 |
| [Std.Collections](../stdlib/src/Collections.jal) | [列表、栈、环形队列、字典与集合](#自动扩容与固定容量集合) | 支持自动扩容、固定容量与调用者提供的缓冲区。 |
| [Std.System](../stdlib/src/System.jal) | [平台与能力](stdlib-m10.md#平台能力) | 查询目标、参数和环境，等待输入或定时器。 |
| [Std.Time](../stdlib/src/Time.jal) | [时钟与超时](stdlib-m10.md#时钟与超时) | 区分单调毫秒、UTC 日历和持续时间，支持跨日转换。 |
| [Std.Diagnostics](../stdlib/src/Diagnostics.jal) | [区分错误](stdlib-m10.md#失败与清理) | 保留系统原始错误码，按平台分类。 |
| [Std.IO.File](../stdlib/src/File.jal) | [读写、定位与保存](stdlib-m12.md) | 独占新建、显式覆盖、分阶段替换、查询长度、64 位定位和截断。 |
| [Std.IO.Path](../stdlib/src/Path.jal) | [路径处理](stdlib-m12.md) | 区分斜杠路径和 Windows 盘符、共享路径。 |
| [Std.IO.Directory](../stdlib/src/Directory.jal) | 分页枚举 | 按条目读取 UTF-8 文件名。 |
| [Std.Memory.Heap](../stdlib/src/Heap.jal) | [显式分配与释放](stdlib-streams.md#显式管理堆块) | 独立分配与回收、调整大小、代次检查、重叠拷贝及 64 位用量统计。 |
| [Std.IO.Stream](../stdlib/src/Stream.jal) | [文件流、内存流和空流](stdlib-streams.md) | 支持缓冲、64 位定位、截断、精确读写、复制和短传输进度。 |
| [Std.Binary](../stdlib/src/Binary.jal) | 大小端读写 | 固定缓冲区，16、32、64 位整数。 |
| [Std.Encoding](../stdlib/src/Encoding.jal) | 编解码和转码 | UTF-8、UTF-16LE、UTF-16BE。 |
| [Std.Serialization.Json](../stdlib/src/Json.jal) | [分块校验、写入与精确数字](stdlib-m12.md) | 字符串、词法单元和数值处理。 |
| [Std.Tasks](../stdlib/src/Tasks.jal) | [调度与取消](stdlib-m13.md) | 轮转、定时、挂起、唤醒与终态。 |
| [Std.Threading](../stdlib/src/Threading.jal) | `submit`、`dispatch`、`yieldWorker`、`signal` | 单线程协作式执行。 |
| [Std.Sync](../stdlib/src/Sync.jal) | 互斥锁、通知和有界通道 | 满时返回背压，关闭后排空。 |
| [Std.Net.Tcp](../stdlib/src/Tcp.jal) | [监听、连接与分段读写](stdlib-m13.md) | IPv4、半关闭、截止时间和部分进度。 |
| [Std.Net.Dns](../stdlib/src/Dns.jal) | `resolve`、`queryInto`、`answer` | 显式指定 DNS 服务器，TCP 上的 A 查询。 |
| [Std.Net.Http](../stdlib/src/Http.jal) | [客户端和有界服务端](stdlib-m13.md) | HTTP/1.1 明文，按长度分帧，单次请求。 |
| [Std.IO.Console](../stdlib/src/Console.jal) | [读行、输出和格式化](#控制台) | 区分空行、输入结束、非法 UTF-8 与宿主错误。 |

可能失败的调用使用 `?` 传播或 `catch` 处理。当前库约定 65 表示非法输入，66 表示没有结果、容器为空或输入结束，75 表示数值或容量超界。见[剪辑点解析](../examples/standard/compat/trim.jal)和[预订记录](../examples/standard/compat/reserve.jal)。

### 任意精度数值

运行 `./jal run examples/standard/compat/numbers.jal --release` 可复现[完整示例](../examples/standard/compat/numbers.jal)。前六行依次输出 `0.3`、`0.125`、`76`、`0.66666667`、`76`、`1.4142136`，最后一行是 2 的 127 次方加一。

```jal
use Std.Math;
use Std.Convert;
buffer out[48];
main = {
    sum = Decimal(0.1) + Decimal(0.2);
    value = Math.divide(sum, Decimal(7), 8)?;
    n = Convert.formatDecimalInto(edit out, value)?;
    write out[0..n];
    0;
}
```

输出 `0.042857143`。精度参数表示有效数字位数。按最接近值舍入，恰在两个值中间时选末位为偶数的值。例如保留两位有效数字，`1.25` 得到 `1.2`，`1.35` 得到 `1.4`。不补尾零。

- `BigInt(42)`、`BigInt(-0xff)` 和 `Decimal(1.234e-50)` 读取字面量的原始拼写。未指定定宽类型且超出有符号 128 位的整数字面量自动成为 `BigInt`。需要随编译器提供标准库包，显式调用模块成员仍需 `use`。
- `Decimal` 保存符号、十进制整数系数与小数位数。去掉多余的小数尾零，零统一为 `0`。普通小数字面量默认仍为 `f64`。用 `Decimal(0.1)` 表示精确的十分之一。将已存的二进制浮点值转换为十进制时会保留实际存储的值。
- 支持 `+`、`-`、`*`、`/`、一元负号和比较。`BigInt` 的除法向零截断，`%` 的余数与被除数同号。定宽整数可与这两种大数无损运算。`BigInt` 与 `Decimal` 运算得到 `Decimal`。定宽浮点变量需显式转换。类型选定后的定宽算式仍检查溢出。
- 两种数值均不可变。赋值共享存储，参数按只读方式借用。建议把计算结果绑定到局部变量，再进行输出或错误处理。初始化式中的临时数值会在表达式结束或失败时释放。短路右侧与 `catch` 分支中需要的新大数先绑定到局部变量。
- 在带 `?` 的函数里，大数运算符传播失败。`main` 直接返回失败码。普通函数沿用检查失败时的陷阱。要捕获返回托管值的调用失败，可像示例中的 `quotient` 一样在带 `?` 的函数内处理值，让外层对标量结果使用 `catch`。

#### Std.Math

| 用途 | 接口与结果 |
| --- | --- |
| 精确十进制 | `add(a,b)?`、`subtract(a,b)?`、`multiply(a,b)?`、`divideExact(a,b)?`、`sqrtExact(x)?` 和 `powDecimal(x,n)?` |
| 指定有效数字 | `divide(a,b,p)?`、`sqrtDecimal(x,p)?`、`round(x,p)?`。加减乘和幂可以先精确计算，再调用 `round`。 |
| 大整数 | `addBigInt`、`subtractBigInt`、`multiplyBigInt`、`divideBigInt`、`remainderBigInt`、`powBigInt` 和 `sqrtBigInt` 都需要处理失败。整数开方向下取整。 |
| 比较与区间 | `compareDecimal`、`compareBigInt` 返回 `i32` 的 −1、0 或 1。使用 `minDecimal`、`maxDecimal`、`clampDecimal(x,lo,hi)?` 或相应的 `BigInt` 后缀。 |
| 定宽类型 | 在 `min`、`max`、`clamp`、`pow`、`sqrt` 后写类型，例如 `maxI64`、`powU16(x,n)?`、`sqrtF64(x)?`。原有 `u32` 版本无后缀，`sqrt(x)` 无需 `?`。所有幂的指数均为 `u32`。 |

#### Std.Convert

- 用 `parseBigInt(src)?`、`parseDecimal(src)?`、`parseI128(src)?`、`parseF32(src)?` 等读取十进制字节。大整数允许前导正负号，十进制数还可以有小数部分及带正负号的指数。小数点两边必须有数字。解析文本时不接受空格、下划线和进制前缀。原有 `parseU32` 只接受数字。
- `formatDecimalInto(edit dst,x)?` 等写入定长缓冲区并返回字节数，空间不够时不写入。对所有类型，此路径可用于 `noalloc`。其中 `u32` 沿用 `formatInto`。省略 `Into` 得到 `Memory.Shared`，例如 `formatU32(x)?`、`formatBigInt(x)?`。
- `bigIntToDecimal(x)` 共享原存储。`decimalToBigInt(x)?` 要求值为整数。定宽值与大数之间按源类型、`To`、目标类型命名，如 `i64ToBigInt`、`decimalToI128`、`f16ToDecimal`、`bigIntToF64`。这些调用都需处理失败。两个定宽类型之间沿用 `类型.cast(x)`。
- 有限浮点数格式化为其精确十进制展开，可较长。解析到二进制浮点数时按最接近值正中取偶，超出有限范围返回 75，极小值可能舍入到有符号零。NaN 和无穷大不能转成大数。

| 失败码 | 数值操作中的含义 |
| --- | --- |
| 65 | 非法输入、精度为零、除零、负数开方或区间反向 |
| 75 | 定宽结果超界或目标缓冲区过短 |
| 76 | 无法用有限十进制精确表示，或要求整数而值有小数部分 |
| 77 | 托管存储、工作空间或可支持的尺度不足 |

精度没有固定的 128 位上限。当前与其他托管值共用 1 MiB 区域，每个十进制数字占一个 32 位字。尺度和请求的计算精度受区域字数限制，运算还需要容纳输入、临时结果和工作区。处理很长的数时，乘除和开方的耗时会随位数显著增加。

### 文本与存储

运行 `./jal run examples/standard/compat/text.jal --release`。[示例](../examples/standard/compat/text.jal)先测量 `你👍🏽好` 并查找 `好`，再用固定缓冲区和自动管理的文本各输出一次相同的替换与分割结果。

| 单位 | 长度 | 查找位置（从零开始） | 切片 |
| --- | --- | --- | --- |
| 扩展字素簇（默认） | `Text.length(s)?` → 3 | `Text.find(s,"好")?` → 2 | `Text.slice(s,1,2)?` 覆盖整个 `👍🏽` |
| Unicode 码点 | `Text.codePointCount(s)?` → 4 | `Text.findCodePoint(s,"好")?` → 3 | `Text.sliceCodePoints(s,2,3)?` 仅覆盖肤色修饰符 |
| 字节 | `Text.byteLength(s)` → 14 | `Text.findBytes(s,"好")?` → 11 | `s[11..14]` 为 `好` |

`slice` 和 `sliceCodePoints` 返回半开字节区间 `Text.Range(start,end)`，直接用 `s[r.start..r.end]` 取得原始内容。可用 `offset` 和 `codePointOffset` 将序号换算成字节偏移，或从 0 开始用 `nextBoundary` 逐簇前进。`validateUtf8` 返回布尔值。字素和码点查找、切片会拒绝非法 UTF-8（65），字节接口允许任意二进制数据。空查找串匹配位置零，找不到返回 66。匹配比较原始字节，不做 Unicode 规范化。

| 操作 | 调用者提供存储，支持 `noalloc` | 自动管理 |
| --- | --- | --- |
| 按字素切片 | `sliceInto(edit dst,s,first,last)?` | `substring(s,first,last)?` |
| 替换 | `replaceInto(edit dst,s,key,value)?` | `replace(s,key,value)?` |
| 分割 | `splitInto(edit ranges,s,key)?` 写入 `Text.Range` 数组，返回项数 | `split(s,key)?` 返回共享值列表，用 `Collections.count` 和 `Collections.sharedListAt` 读取 |

处理二进制记录、ASCII 数字或协议字段时，可以显式使用 `Text.splitByteInto(edit ranges,s,delimiter)?`。它按一个原始字节切分，保留空项，结果是相对于输入切片的半开区间。它接受无效 UTF-8，也能在多字节字符或 CRLF 中间切开。分隔值超出 0 到 255 时返回 65，容量不足返回 75，两种失败都保持目标不变。单独使用这个接口时，发布版会去掉字素分段表。

```jal
use Std.Text;
buffer fields[4]:Text.Range;
main noalloc = {
    n = Text.splitByteInto(edit fields,"9,,13,",',')?;
    print n;
    print fields[2].start;
    print fields[2].end;
    0;
}
```

上例依次输出 4、3、5。处理人类语言文字时，`splitInto`、`split` 和替换操作只在完整字素簇边界上从左向右匹配，命中后跳过整个键。空键返回 65。分割保留首尾和相邻分隔符产生的空项，空输入得到一个空项。固定目标与输入需分离，编码、区间和容量检查先于写入。下面的结果正好占 26 字节，缩到 25 字节会返回 75 并保持目标内容不变。

```jal
use Std.Text;
buffer out[26];
main noalloc = {
    n = Text.replaceInto(edit out, "你好，{{name}}👍🏽！", "{{name}}", "Jalium")?;
    write out[0..n];
    0;
}
```

自动管理的文本是不可变的 `Memory.Shared`。用 `Text.fromBytes(s)?` 校验并复制，`Text.validateShared(value)?` 返回有效字节数，`Text.copyInto(edit dst,value)?` 校验后写回字节缓冲区。每个字节占一个 32 位字，分割的列表和每个文本项各占一个存储块，受下述共享区域和存储块数限制。

### 控制台

运行 `printf '你好\r\n\n末行' | ./jal run examples/standard/compat/console.jal --release`。[逐行回显示例](../examples/standard/compat/console.jal)在每次调用结束时释放该行。

- `Console.readLine()?` 自动扩容，返回共享文本。`Console.readLineInto(edit dst)?` 不动态分配，返回实际字节数。两者都去掉 LF 或 CRLF，保留单独的 CR，接受无换行的末行。空行成功且长度为 0，在行首遇到输入结束才返回 66。
- 非法或截断的 UTF-8 返回 65，目标过短返回 75，存储分配失败返回 77。遇到这些错误会读完当前行，下次从下一行开始。固定输入缓冲区可能已写入前缀，仅在成功时使用结果。
- `Console.write(s)`、`writeBytes(s)` 和 `writeLine(s)` 按原样输出字节，包括零字节。`writeShared(value)?` 和 `writeSharedLine(value)?` 先校验共享文本。`Line` 后缀追加 LF，返回字节数含 LF。原有 `writeU32` 仍返回 0。单独导入 `write` 可用 `use Std.IO.Console.write as emit;`，普通 `write` 语句保持原义。
- `writeFormat(template,marker,value)?` 和 `writeFormatLine` 把所有匹配的同一标记替换为已格式化的共享文本。值按字面输出，不再解析其中的标记。`writeFormatBytes` 接受字节切片，可直接搭配 `Convert.formatInto`。编码和结果长度检查通过后才开始输出。

```jal
use Std.IO.Console;
use Std.Convert;
main = {
    sum = Decimal(0.1) + Decimal(0.2);
    value = Convert.formatDecimal(sum)?;
    do Console.writeFormatLine("合计 {} 元", "{}", value)?;
    0;
}
```

[Wasm 控制台适配器](../web/console.mjs)提供 `runConsole(module,{readInto,writeFrom})`。两个同步回调接收字节缓冲区并返回实际传输量，读取 0 表示输入结束。适配器重试中断并补写剩余字节，在调用缺失的端口时以 74 结束，传输异常、无效计数或写入零字节时以 73 结束。已发出的前缀无法撤回。使用 `createConsole` 自行实例化时，应在退出时调用 `flush()`。自定义 Wasm 宿主也可让 `env.read` 返回 256 表示输入结束、257 表示无输入能力、更大的值表示读取失败，此时两个读行函数分别可返回 66、74、73。原生目标和 macOS 系统脚本的底层读写错误会直接结束程序，退出码为 73。

### 混合所有权与基础存储

运行 `./jal run examples/standard/compat/ownership.jal --release` 可复现[扩容和共享示例](../examples/standard/compat/ownership.jal)。它先让扩容失败，再成功扩容，最后打印快照和当前值。输出依次是 77、42、78、42、17、3、3，退出码为 0。

| 用途 | 调用方式 | 生命周期 |
| --- | --- | --- |
| 可变存储 | `a = Memory.allocate(n)?;` | 返回唯一所有者，按 `u32` 字计长，初始全零。通过 `length(a)`、`get(a,i)?` 和 `put(a,i,value)?` 访问。 |
| 只读借用 | `v = a;` 或 `v = Memory.slice(a,start,count)?;` | 不分配。用 `Memory.at(v,i)?` 读当前内容。原位写入可见。成功扩容后再读旧视图返回 78。 |
| 独立副本 | `b = Memory.clone(a)?;` | 复制全部元素，之后修改互不影响。 |
| 共享快照 | `s = Memory.freeze(a)?;` 或 `s = Memory.bytes(src)?;`、`s = Memory.words(src)?;` | 首次建立快照时复制。字节输入按无符号字扩展，每个字节占一个字。用 `sharedLength(s)`、`readAt(s,i)?` 读取。 |
| 新增引用 | `t = s;` | 仅增加引用计数。最后一个引用离开作用域时释放存储。可用 `references(s)` 检查。 |
| 恢复可写副本 | `a = Memory.thaw(s)?;` | 新分配一份可独立修改的存储。 |

表中省略前缀的函数都属于 `Memory`。切片的第三个参数是长度。末尾的零长度切片合法，读取其中的元素返回 75。固定字节缓冲区仍可用 `src[start..end]` 零复制借用，或用 `Memory.sliceInto(edit dst,src,start,count)?` 先检查边界再复制。重叠区间用 `Memory.move(edit data,to,from,count)?`。按无符号字节比较的 `Memory.compare(left,right)` 返回 `i32` 的 −1、0 或 1。

**传递和清理规则**

- 新所有者或共享值要直接绑定到不可重赋的局部名称，或直接作为函数结果返回。返回局部所有者会转移所有权。需要处理分配错误时，构造函数用 `?` 传播，在返回普通结果的调用层用 `catch` 恢复。当前禁止丢弃、嵌套未绑定的所有者、用 `:=` 建立别名，以及直接为所有者选择 `catch` 备用值。
- 函数可接收 `v:Memory.View` 和 `s:Memory.Shared`。参数在调用期间借用，返回共享参数会增加引用。视图不能返回，不能把唯一所有者作为普通参数传递。三种句柄均不能自行构造、访问内部字段或放进用户记录、缓冲区和循环状态。只读视图可用于 `defer`，读取时仍检查版本。
- 正常完成、提前返回、`fail`、`?`、`each` 和 `next` 都按作用域逆序清理。显式 `defer` 与自动释放按登记顺序交错执行。`stop` 和陷阱沿用立即终止语义，跳过清理。
- `Memory.grow(a,n)?` 仅在请求大于当前长度时另行分配、复制并清零新增部分，然后替换原存储。失败时返回 77，原值与旧视图保持有效。越界返回 75。
- 导入上述任一标准库模块或使用大数字面量的程序会在 1,536 MiB 数据空间内预留一个 1 MiB 区域，占一个缓冲区名额，最多同时存活 1,024 个存储块。空闲块可拆分，相邻空闲块可合并。扩容期间新旧块须同时放得下。连续空间、描述符或不回绕的 32 位版本号耗尽时返回 77。

**分配验证**

托管分配器从空闲链表取得描述符，优先复用链首的合适空闲块或从尾部分配。尾部空间耗尽时才扫描并合并空闲块。每个新对象的可见数据从零开始。反复分配单个大块、只修改少量字时，分配器记录改动位置，在复用时只清理这些位置和新增范围。需要成批释放临时数组时，可使用[调用方缓冲区](numerics.md#调用方缓冲区)上的 `Memory.arenaTake`、`arenaStart`、`arenaMark`、`arenaRewind` 和 `arenaReset`。

`noalloc` 沿实际调用链检查潜在分配，包含泛型实例、元素复制和格式化后创建共享结果的调用。固定缓冲区上的 `Convert.formatInto` 可在 `noalloc` 内使用。`Memory.failAfter(n)` 允许后续 n 次成功分配，此后返回 77，直到调用 `Memory.allowAllocations()`。计数器统计当前程序实例中托管存储的成功分配与释放，不含静态预留、原有自动列表、宿主或编译器内存。

| [回归程序](../tests/ownership.mjs) | 成功分配 | 释放 | 最终存活 |
| --- | ---: | ---: | ---: |
| 首笔分配即失败时，固定缓冲区填充、切片、比较和数字格式化 | 0 | 0 | 0 |
| 所有权返回、独立复制、扩容失败后重试和共享快照 | 4 | 4 | 0 |
| 1,024 次 `next` 后传播越界错误 | 2,050 | 2,050 | 0 |
| 同一个 Wasm 实例连续运行 4,096 轮，改变大小、返回路径和失败位置 | 8,938 | 8,938 | 0 |

最后一行按单种构建模式统计，开发版和发布版结果相同。测试使用固定种子，在 2,057 轮中触发预期的分配失败，每轮均核对成功分配次数和最终存活块数。另有独立用例保持一个后续块存活，要求分配器合并前面的相邻空闲块，随后在剩余空间不足时验证旧视图仍可读取。

### 自动扩容与固定容量集合

运行 `./jal run examples/standard/compat/collections.jal --release` 查看[五种容器示例](../examples/standard/compat/collections.jal)。下面的程序先让一个队列环绕，再复制到定容队列。原队列扩容后，旧借用失效，副本仍然有效。程序输出 78、20、30、20。

```jal
use Std.Collections as C;
main = {
    a = C.queue(2)?;
    do C.queueEnqueue(a, 10)?;
    do C.queueEnqueue(a, 20)?;
    do C.queueDequeue(a)?;
    do C.queueEnqueue(a, 30)?;
    view = a;
    b = C.fixedQueue(2)?;
    b -> copy view;
    do C.queueEnqueue(a, 40)?;
    print C.count(view) catch error => error;
    print C.queueDequeue(b)?;
    print C.queueFront(b)?;
    print C.queueFront(a)?;
    0;
}
```

每个构造函数接收元素容量，允许零。自动容器第一次从零增加到一，随后按需翻倍。固定容量容器在构造时分配一次，后续写入不能扩大容量。两种容器都在作用域结束时自动释放。需要连构造都不分配时，使用下方的[固定缓冲区接口](#固定容量集合)。

| 类型 | 自动 / 固定构造 | 主要操作 |
| --- | --- | --- |
| 列表 | `list(n)?` / `fixedList(n)?` | `listAppend(a,x)`、`listAt(a,i)`、`listSet(a,i,x)`、`listInsert(a,i,x)`、`listRemoveAt(a,i)` |
| 栈 | `stack(n)?` / `fixedStack(n)?` | `stackPush(a,x)`、`stackPeek(a)`、`stackPop(a)`，后进先出 |
| 环形队列 | `queue(n)?` / `fixedQueue(n)?` | `queueEnqueue(a,x)`、`queueFront(a)`、`queueDequeue(a)`，先进先出 |
| 字典 | `dictionary(n)?` / `fixedDictionary(n)?` | `dictionaryAdd(a,k,v)`、`dictionaryPut(a,k,v)`、`dictionaryGet(a,k)`、`dictionaryKeyAt(a,i)`、`dictionaryRemove(a,k)` |
| 集合 | `set(n)?` / `fixedSet(n)?` | `setAdd(a,x)`、`setContains(a,x)`、`setDiscard(a,x)`、`setAt(a,i)` |

操作列省略了模块名和错误处理。调用时写 `C.stackPop(a)?` 等。索引从零开始，插入允许索引等于长度。追加、插入、覆盖和字典写入返回新长度，取出和删除返回原元素。集合添加或删除返回是否发生改变。重复添加不会扩容。

- `C.count(a)?` 和 `C.capacity(a)?` 分别读取长度与容量。`do C.reset(a);` 清空并保留容量。`C.reserve(a,n)?` 确保至少有 n 个位置，返回当前容量。
- `borrow = a;` 只读借用，不能用 `:=` 取得写权限。读操作接受所有者和借用。用户函数可以用 `v:Memory.Lens` 接受只读借用，不能返回借用。原地修改对借用可见，成功扩容后旧借用返回 78。函数返回容器时转移所有权。
- `b = C.clone(a)?;` 建立独立容器并保留容量策略。`b -> copy a;` 要求 b 已经是同种容器、同种元素的所有者，复制内容并保留 b 的容量策略。可以写 `b -> copy a else 75;` 自行处理失败。自复制安全，空间不足时目标保持不变。省略 `else` 时，`main` 和可失败函数传播错误，普通函数触发陷阱。
- 类型或操作不匹配、字典 `Add` 重复键返回 65。容量已满仍可用 `Put` 更新已有键。空栈、空队列、索引越界或键缺失返回 66。固定容量不足返回 75，分配失败返回 77。扩容先申请新块，按逻辑顺序迁移后再释放旧块。
- 字典和集合按插入顺序遍历。用 `each i < C.count(a)?` 配合 `dictionaryKeyAt` 或 `setAt`。更新已有键保留位置，删除后重新插入排在末尾。哈希冲突采用线性探测，仍比较完整键。删除后重建索引，耗时随容量增长。

**元素与分配**

默认元素为 `u32`。在类型和操作名前加 `shared`、`bigInt` 或 `decimal` 可存放 `Memory.Shared`、`BigInt` 或 `Decimal`，如 `C.sharedQueue(4)?`、`C.sharedQueueFront(q)?`、`C.fixedDecimalSet(8)?`、`C.decimalSetAdd(s,x)?`。字典键始终为 `u32`，前缀选择值的类型。容器种类和元素类型由托管存储中的标签检查。当前未开放任意用户类型的容器实例化。

容器独立拥有可变结构。复制时只为不可变元素增加共享引用。覆盖、删除、清空和离开作用域会释放相应引用。集合按完整字序列比较共享值，按数值比较大数。如 `Decimal(1.0)` 和 `Decimal(1.00)` 只占一个位置。参与比较的内容不可变。

所有可能扩容的写入都有 `Within` 后缀版本，如 `C.queueEnqueueWithin(q,x)?`、`C.dictionaryPutWithin(d,k,v)?`、`C.copyWithin(dst,src)?`。这些操作仅使用当前容量，放不下返回 75。即使运行时容量足够，编译器也会在 `noalloc` 中拒绝潜在分配，包括构造托管容器、生成需要分配的元素和自动扩容路径。读取已存在的不可变元素只增加引用。

### 固定容量集合

已有的 `[u32]` 程序可原样使用。新代码可以用 `initList(edit data)?`、`initStack`、`initQueue`、`initDictionary`、`initSet` 初始化并取得容量。整个路径支持 `noalloc`。一个缓冲区只用于一种布局。第一个字存长度，`clear` 清除逻辑内容。只读视图沿用现有借用检查，独立副本可通过语言的 `copy` 指令得到。使用前需提供足够空间。

| 用途 | 存储字数，容量为 n | 操作 |
| --- | --- | --- |
| 列表 | n + 1 | `size`、`append`、`insert`、`at`、`replaceAt`、`removeAt` |
| 栈 | n + 1 | `push`、`pop`、`peek` |
| 环形队列 | n + 2 | `enqueue`、`dequeue`、`front`、`queueSize` |
| 集合 | n + 1 | `add`、`contains`、`discard`，重复加入返回假 |
| 字典 | 2n + 1 | `get`、`put`、`addPair`、`keyAt`、`remove`、`pairCount`，容量满时仍能更新已有键 |

迁移到托管容器时用构造函数指定元素容量，无需手动预留元数据字。普通整数加、减、乘和一元负号默认检查溢出。可以用 `+%`、`-%`、`*%` 明确要求回绕，优先级与对应的普通运算符一致。`fit` 和 `keep` 继续检查每个中间结果。

## 工具链与验证

- POSIX 和 PowerShell 从工具链根目录下的 `stdlib/Std.jalpkg` 读取包。Web 宿主向 `compile(source, target, {stdlib})` 或 `openSession(machine, target, {stdlib})` 传入包的 `Uint8Array`。Worker 和原生会话也接受相同选项。会话创建时复制包，升级时创建新会话。
- 原始编译器接受可选前缀 `S`、十进制包长度、LF、包内容，后接原目标与源码。增量协议把前缀放在每个全量或编辑请求之前。无包的旧协议继续可用。自举编译器把不超过 1 MiB 的包放入独立存储区。更大的包与源码共用可移动的输入区，编译器将库包放在源码前面并保留扫描所需的预读空间。声明区只保留导入计划和解析结果。包长度不计入编辑偏移、诊断列或合并行号，发布程序无需库包。
- 总容量取决于编译器工作区。自举编译器可接受最长 32 MiB 减 8 字节的应用源码。使用大包时，库包、应用、对齐、预读字节和活动代码必须一起放得下。J0 种子编译器始终将包和应用放在约 3 MiB 的输入区，编辑器补全另有临时工作区。`tools/pack-ui.mjs` 复用 SDK 的紧凑编码，保留声明、源码行号和字符串。极大工程仍可用 `--select` 仅分发所需依赖。运行 `node tests/stdlib-capacity.mjs --wide` 可验证旧边界、大包、补全、增量替换和损坏包。
- `Std2` 在版本行和十进制校验值之后按完整路径与字节长度组织模块，编译器仍能读取 `Std1`。校验用于检测传输损坏。只使用可信工具链提供的包。[数值内核](../stdlib/numbers.jal)、[集合内核](../stdlib/collections.jal)、[文本存储](../stdlib/text.jal)、[定宽函数生成器](../tools/standard-numbers.mjs)和[集合接口生成器](../tools/standard-collections.mjs) 在打包时与 `stdlib/src` 合并。修改后运行 `node tools/pack-stdlib.mjs` 更新包和索引，用 `node tools/pack-stdlib.mjs --check` 检查分发内容。
- 使用 `node tests/stdlib-cli.mjs` 验证独立安装、缺包诊断与脱离库包运行。使用 `node tests/stdlib.mjs` 比较种子和自托管编译器、增量恢复、Unicode 边界和失败路径。已安装旧编译器时先执行 `./bootstrap/self --replace` 和 `./bootstrap/cross --replace`。
- 字素簇遵循 [Unicode 17.0 UAX #29](https://www.unicode.org/reports/tr29/tr29-47.html)。数据来自 [UCD 17.0](https://www.unicode.org/Public/17.0.0/ucd/)。用 `node tools/graphemes.mjs UCD目录` 更新表后重新打包。运行 `node tests/graphemes.mjs` 检查开发版和发布版的 766 组边界用例。附带[数据许可](../stdlib/unicode/LICENSE.txt)与[官方边界测试](../stdlib/unicode/GraphemeBreakTest.txt)。

## 验证范围与限制

M12 核心包为 148,965 字节。用 `node tests/data.mjs` 复测文件读写、目录页、流式 JSON、精确数值和错误恢复。详见[文件与数据](stdlib-m12.md)。

以下为 M9 时的历史测量，当前开发版已按调用关系裁剪库函数。M9 完整包为 119,124 字节，M8 包为 118,374 字节。在 Wasm 上，`use Std.Math; main=Math.max(read,42);` 的开发构建为 45,294 字节，发布构建为 83 字节。额外导入未调用的 `Std.Text` 后，开发构建为 55,578 字节，发布构建仍为 83 字节，且发布字节逐一相同。[六模块示例](../examples/standard/core.jalproj)的发布构建为 2,501 字节。当前版本的组导入和单项导入比较见[对照方法](#导入对编译和大小的影响)。

本机验证覆盖 macOS ARM64、macOS 系统脚本、Node Wasm 和 WebKit Worker。六个桌面目标通过项目指令模拟器执行六模块示例。模拟不验证其他系统的装载器或权限。PowerShell 入口仍待 Windows 实机验证。

常量溢出在编译时报告。动态溢出在带 `?` 的函数中返回 75，普通函数在原生目标退出 71，在 Wasm 触发陷阱。详见[默认溢出检查](language.md#默认溢出检查)。

[定宽数值和类型推断](language.md#定宽数值和类型推断)涵盖 10 种整数和 3 种二进制浮点类型的运算、按上下文推断字面量、无损提升和显式转换。[大数回归](../tests/exact.mjs)以独立的整数比值及平方根二分法检查有效数字与舍入，并检查跨类型往返、分配失败和释放。上表仅统计托管存储的分配与释放，尚未测量跨平台性能。

运行 `node tests/stdlib.mjs` 可复测以下项目。

- [文本与控制台回归](../tests/text-console.mjs)在开发版和发布版各用 4,096 组文本检查自动管理和固定目标的字节一致性，另测分配失败清理、跨块解码、错误后继续读行、短写、传输中断和缺失端口。另用 `python3 -IB tests/webkit.py` 在 macOS 验证 WebKit 的逐字节输入和短写。
- [集合回归](../tests/collections.mjs)在开发版和发布版各执行 2,150 次模型对照操作，另在同一个 Wasm 实例中各执行 1,024 轮分配失败和恢复。固定缓冲区在禁用动态分配时验证五种布局。

- 开发版、发布版各执行 129 组大数输入，另测 4,096 位全为 9 的整数字面量加一。舍入对照直接使用整数比值，不经过宿主浮点数。
- 在同一个计算中依次执行十进制加法、除法、开方、乘方和格式化。本次成功路径分配 11 次。逐个分配点注入失败，每次都返回 77 且存活块数归零。测试按实测分配次数遍历。
- 发布版 Wasm 对照宿主 `DataView`，检查解析、格式化、回读和正数开方的原始位。本机覆盖 63,488 个有限 `f16` 值以及 2,990 个 `f32` 和 599 个 `f64` 有限样本。没有 `getFloat16` 的宿主只运行固定的半精度用例。
