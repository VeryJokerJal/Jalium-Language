# 社区 17 关复测

2026-12-23 的《四方编译器关卡实测报告》中，C 号指 Kaula。这里分别复测 Kaula 和 C11。报告只附了部分程序片段和原机的临时路径，本仓库按关卡语义重建了[输入程序](../../tests/community)、[预期输出与退出码](../../tests/community/expected.json)、[Kaula 程序](kaula)和 [C11 对照](reference.c)。无法逐字复现报告中未附的输入。

**本轮结果**　Jalium 通过 17 关，报告的 C 号 Kaula 通过 16 关。两种模式各有 14 关的输出和退出码完全相同。Jalium 在这 14 关的构建时间、编译峰值、启动到退出、运行峰值和文件大小上均领先。与 Kaula 比较，每批 256 组动态输入的三关领先 23/24 项，额外双帧试验领先 7/8 项。与 Kaula 和 C11 对比时，落后项都集中在除法的管道计时。见[逐关对照和进程间波动](results.md)。

## 判定

- R01–R08 覆盖打印、优先级、位运算、移位与取反、奇偶与绝对值、求和、冒泡排序、递归。R07 对照用相同的十个数和逐轮缩短的内层循环。回归还会跑报告第 6.1 节 Jalium 片段里固定九次的循环。
- R09–R11 覆盖跨函数读写全局量、连续数组、记录构造与成员写入。R11 统一算出 `3 4 22`，另测报告中的记录数组写法 `3 4 4`。
- R12 要求真断言继续执行，假断言立即退出，之前的 `1` 可见，之后的 `2` 不可见。Jalium 退出 57。C 用显式检查返回 57。Kaula 的断言有错误输出且退出 1，语义通过，退出码有差异。
- R13 要求用标签跳过中段，输出 `1 3`。Jalium 的 `jump` 只允许跳到包围自己的 `label` 块末尾，沿途执行离开作用域的 `defer`。本次 Kaula 拒绝了 [`goto done` 这份程序](kaula/R13.kl)。该提交的 [`break` 解析](https://github.com/kaula-universe/Kaula_language_compiler/blob/8fe3ceec6ec088e6a891e02f168408755f83a04b/compiler/internal/parser/parser.go#L2200-L2212)没有标签参数。这里仅记录本次写法的结果。
- R14–R15 覆盖一元取负、负数比较、64 位有符号除法和余数。`-7 / 2` 向零截断得到 `-3`，余数为 `-1`。
- R16 按报告分别验证溢出策略。Jalium 的 `u8(200) + u8(100)` 在编译时报告 `integer overflow`，退出 65 且不生成文件。显式 `+%` 得到 44。C 用 `uint8_t` 窄化得到 44。Kaula 开发版因截断中止，发布版输出 44。
- R17 四层嵌套和深括号得到 25。

报告第 2.5 节的 `absw(n:i32)`、`print absw(i32(-5));` 和 `a = i32(-7); print a;` 由回归直接执行。打印负商可写 `print i32(-7) / i32(2);`。显式 `u32.cast(x)` 做范围检查，`bits(x)` 取低 32 位。原文的 `u32(i32(-7) / i32(2))` 仍会被拒绝并提示两种意图，避免把负数悄悄变成无符号数。具体语义见[语言手册](../../docs/language.md)。

## 同机对照

下表每格按 Jalium / 对照排列。机器为 Apple M6。macOS 27.4 使用 Apple Clang 21.0，Linux ARM64 运行在同机的 Linux 虚拟机容器里，使用 GCC 13.3。只在同一行内比较。原报告使用 Linux x86-64 云主机。本地的 Linux x64 由转译执行，只验证功能，计时未计入下表。

Kaula 使用 [8fe3ceec](https://github.com/kaula-universe/Kaula_language_compiler/tree/8fe3ceec6ec088e6a891e02f168408755f83a04b)。原报告只标明 v1.1，无法确认与当时的提交相同。按上述语义，两个模式下 Jalium 都通过 17/17，Kaula 都通过 16/17。报告的六维综合分还涉及类型系统、工具链等主观评估，这里没有重算。

### 固定关卡

这里先按关卡取中位数，再跨关卡取中位数。除标注开发版的一行外都用发布版。与 Kaula 对照时，排除断言退出码不同的 R12、Kaula 编译失败的 R13 和溢出策略不同的 R16。与 C11 对照时只排除 R16。两个模式的 Kaula 对照分别有 14 个可执行配对，两轮 C11 对照分别有 16 个。每个配对的五项中位数均由 Jalium 领先。

| 平台与对照 | 编译 ms | 编译峰值 MiB | 启动到退出 µs | 运行峰值 MiB | 文件字节 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Linux · Kaula 开发版 | 0.239 / 118.624 | 9.004 / 53.967 | 70.916 / 178.854 | 0.125 / 1.531 | 588 / 154,280 |
| Linux · Kaula | 0.256 / 111.366 | 11.254 / 53.729 | 69.188 / 168.833 | 0.125 / 1.516 | 484 / 153,952 |
| macOS · C11 | 1.262 / 32.717 | 2.234 / 40.398 | 729.500 / 768.500 | 1.234 / 1.438 | 16,676 / 33,432 |
| Linux · C11 | 0.266 / 12.165 | 11.250 / 23.723 | 70.271 / 135.667 | 0.125 / 1.344 | 482 / 67,496 |

每份程序单独构建五次、运行 101 次，交替先后顺序。另有一次运行预热。机器码和常量可以在编译期化简，所以不能从固定关卡估算每次算术运算的成本。体积取实际可执行文件字节数。macOS ARM64 的 16,676 字节超过 10,000 字节目标，涉及系统装载和签名布局，见[跨平台验证](../../docs/validation.md)。

### 动态输入

每批都有 256 组输入。在编译后用固定种子生成，发送给两个进程，逐字节比对独立 Python 参考结果。每组进程在计时前预热八批，随后一问一答 301 次。连续模式预热一次再测 51 次，每次传 64 批，双向管道同时推进。启动九组新进程并交替执行顺序。下表按全部原始样本的中位数统计。两种时间都包含进程调度、管道和驱动开销，连续时间按批均摊。

- [R07](R07.jal) 每组对十个字节做冒泡排序。Jalium 在证明循环和访问顺序安全后，可对短行生成固定比较交换网络。ARM64 以 NEON 一次处理 16 行字节或 4 行 32 位整数，x64 以 SSE2 一次处理 8 行字节。行间重叠或无法证明界内时保留逐行访问。回归对长度 3 到 12 的每一种二值排列做升序和降序检查。
- [R08](R08.jal) 使用递归定义计算 `fib(12..22)` 和 `fac(0..10)`。Jalium 从取余推导出 11 个可能的键，验证全部计算后生成 88 字节的只读表。每行仍需读取实际输入、计算键并写出两个结果。参考结果由独立的 Python 程序逐项计算。编译器可自行优化，时间不能代表任意递归程序。优化边界和回退行为见[实现说明](../../docs/bootstrap.md#全局量与定宽整数)和[独立测试](../../tests/community-rows.mjs)。
- [R15](R15.jal) 每帧包含 256 对小端有符号 64 位整数，覆盖极值、不同符号和宽除数，输出 256 对商与余数。参考答案仅用整数运算。另验截断、除零、最小值除以 −1 和出错前已完成的输出。双帧试验仅增加读写缓冲的容量，[Jalium](R15-stream.jal)、[C11](stream.c) 和 [Kaula](kaula/batch15-stream.kl) 都允许在一次系统调用中处理两个完整帧，不等待下一帧才回复。

| 平台与对照 | 关卡 | 单批往返 µs | 连续处理 µs/批 |
| --- | --- | ---: | ---: |
| Linux · Kaula | R07 | 16.333 / 31.916 | 1.896 / 16.887 |
| Linux · Kaula | R08 | 16.333 / 867.875 | 1.363 / 853.299 |
| Linux · Kaula | R15 | 16.125 / 16.292 | 2.128 / 2.096 |
| Linux · Kaula 双帧 | R15 | 16.542 / 16.583 | 1.992 / 1.977 |
| macOS · C11 | R07 | 7.542 / 16.500 | 1.594 / 11.750 |
| macOS · C11 | R08 | 7.209 / 1,470.959 | 1.076 / 1,465.094 |
| macOS · C11 | R15 | 5.459 / 5.667 | 1.600 / 1.607 |
| macOS · C11 双帧 | R15 | 5.500 / 5.417 | 1.284 / 1.283 |
| Linux · C11 | R07 | 16.167 / 31.084 | 1.888 / 16.225 |
| Linux · C11 | R08 | 16.625 / 889.375 | 1.325 / 867.693 |
| Linux · C11 | R15 | 16.375 / 16.500 | 2.090 / 2.073 |
| Linux · C11 双帧 | R15 | 17.416 / 17.417 | 2.217 / 2.283 |

与 Kaula 比较，常规三关的 24 项中位数有 23 项由 Jalium 领先，双帧试验另有 8 项，领先 7 项。两次落后的都是 R15 连续处理，每批分别慢 32.55 和 14.97 纳秒。与 C11 比较，macOS 常规三关领先 24 项，双帧试验领先 6 项，R15 双帧往返慢 83 纳秒，连续处理慢 1.31 纳秒。Linux 常规三关领先 23 项，R15 连续处理慢 16.92 纳秒，双帧试验领先 8 项。按原始数值统计，平局单列。

[上轮编译器](https://github.com/VeryJokerJal/Jalium-Language/tree/2a5e394346ac0117fc743b74b485f016bd3603ce)与本轮编译器生成的 R15 和 R15-stream 发布文件在两个 ARM64 环境中分别逐字节相同。上轮对 Kaula 的常规三关为 24 项领先，双帧试验为 7 项领先、1 项并列。进程间的波动往往超过这些差值，R15 尚无稳定的全面领先。[实测明细](results.md)列出逐关结果和组内差值。

对同一份 R07 源码，Linux ARM64 的发布文件从 1,032 增至 1,208 字节，x64 从 750 增至 1,369 字节。指令模拟器处理同一帧时，ARM64 的执行指令数从 33,089 降至 2,831，x64 从 181,333 降至 5,876。这是按动态执行计数，实际耗时以上表为准。

对同一份 R08 源码，Linux ARM64 发布文件从 864 缩至 644 字节，x64 从 828 缩至 682 字节。输入为 256 个字节值的一次排列时，两种目标的模拟执行指令数分别从 52,200 降至 1,858 和从 52,457 降至 2,390。与上一轮 C11 对照中的 Jalium 相比，每批连续处理时间在 macOS 上从 4.776 降至 1.076 µs，在 Linux 上从 6.093 降至 1.325 µs。

### 计算与管道开销

[进程诊断](traffic.py)每个平台启动 11 组独立进程。每组重新生成 8,192 批 R15 数据，每批 256 对整数，同时测量同等字节数的原样回传。另用[定宽整数输出](decimal.jal)测 8 批数据，每批打印 1,280 行，覆盖 32、64、128 位和有符号极值。两项都在构建后生成输入，逐字节校验输出。管道时间包括驱动和调度，用户态与内核态 CPU 时间只统计子进程，包含启动和退出。回传时间只用来判断输入输出的量级。

同一份定宽十进制输出程序在 macOS 上从 0.708 ms 降到 0.609 ms，Linux ARM64 从 0.435 ms 降到 0.331 ms，分别节省约 14% 和 24% 的整批时间。这里的旧版是[四位分组优化前的编译器](before-simd.json.gz)，已用 16、32 或 48 字节的栈空间暂存一行，一次写出。新版对 64 位和 128 位整数每轮转换四位数字。Linux ARM64 的发布文件从 1,156 增至 1,308 字节，macOS ARM64 仍为 16,676 字节。

在 R15 长流诊断中，macOS 上 Jalium、C11 和原样回传分别为 2.054、2.212 和 2.049 µs/批，Linux 上 Jalium、Kaula、C11 和原样回传分别为 3.355、3.234、3.304 和 3.174 µs/批。这里两版编译器生成的 R15 和 R15-stream 原生文件在这两个环境中逐字节相同，计时差体现运行波动。不要用回传时间做减法估算纯计算时间。这里每个进程连续处理 8,192 批，与上面 64 批一轮的时间分开比较。

### 规模测试

[规模生成器](../native_scale.py)用分组函数、加法和异或生成十万行和百万行源码。每个语言在新的目录构建三次，表中各项都取中位数。首次与后两次的差距可在[明细](results.md)中看到。预编译的工具链、标准库和系统文件缓存可能复用。Kaula 的百万行首次构建为 404.188 秒，后两次分别为 46.651 和 41.156 秒。每次运行发送所有 256 个字节值的一种固定排列，逐项核对完整十进制输出。每个程序预热一次后另测七次。编译包含启动和写出最终文件。只适用于这个生成器，不能推广到任意十万行项目。

| 行数 | 语言 | 全量构建 ms | 编译峰值 MiB | 256 个输入含启动 ms | 文件字节 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 100000 | Jalium | 5.431 | 11.129 | 0.077583 | 2,672 |
| 100000 | C | 663.845 | 152.641 | 0.547292 | 78,384 |
| 100000 | Kaula | 1,965.521 | 259.758 | 0.588542 | 298,112 |
| 1000000 | Jalium | 29.235 | 23.344 | 0.082875 | 2,680 |
| 1000000 | C | 13,320.314 | 1087.344 | 3.947000 | 749,344 |
| 1000000 | Kaula | 46,651.155 | 1818.477 | 3.978750 | 1,271,880 |

## 复核

在仓库根目录执行。固定点验证只用仓库的机器码种子和自研编译链。对照编译器、系统 C 计时器和测试驱动只服务于测量。

```sh
./bootstrap/self
./bootstrap/cross
node tests/community.mjs
node tests/community-cli.mjs --json
node tests/verify.mjs
python3 -IB benchmarks/community/report.py --check-source --check-binaries
python3 -IB benchmarks/community/report.py --markdown
python3 -IB benchmarks/community/report.py --check-source --check-binaries --replay-traffic
```

- [编译器回归](../../tests/community.mjs)比对 J0 和自托管编译器的输出，在 Wasm 和六个原生目标的指令模拟器中检查结果。包括十种定宽整型、借用、作用域、`defer`、增量编辑和失败路径。全套验证入口也运行这些检查。[命令行回归](../../tests/community-cli.mjs)调用 `jal check`、`jal run` 和 `jal build`，执行产物并检查构建失败时目录中没有多余文件。macOS 另验 `macos-system`。使用 PowerShell 7.6 时可运行 `node tests/community-powershell.mjs`。这组检查在 macOS 上使用本机编译器执行 PowerShell 入口和 J0 回退，逐字节对比 Windows x64 开发版和 ARM64 发布版的 PE 文件，核对 R16 退出 65 和已有目标保护。Windows 真机执行仍待验证。
- [禁止写文件的测试](../../tests/readonly.py)对 17 个功能用例和五个动态程序在八个目标、两个模式下执行 352 次编译，其中包括 R16 预期拒绝。该脚本需要在 macOS 上预先安装编译器和它使用的八个示例程序。它检验的是预装工具链在禁止文件写入时能否工作。
- [本轮原始样本](samples.json.gz)保存每次测量和摘要。复核会重算中位数和胜负，检查样本数、目标编译器哈希、测试与编译器源码指纹，并可重新生成规模源码和参考输出。加 `--replay-traffic` 可按种子重放进程诊断的输入生成器和参考计算，核对每轮输入输出摘要。摘要不覆盖未列入测试的程序。历史[初次样本](baseline.json.gz)、[固定区间优化后样本](fixed-end.json.gz)、[逐行输出优化前样本](before-decimal.json.gz)、[多行排序与四位分组优化前样本](before-simd.json.gz)和[有限输入优化前样本](before-finite.json.gz)可用 `--archive` 单独查看，源码与本轮不同。
- [计时器](meter.c)在 macOS 使用 `posix_spawn`，在 Linux 使用和规模测试相同的 `fork/exec`。两边均用 `wait4` 读取子进程峰值。Linux 先前用 `posix_spawn` 时，极小程序和 `/bin/true` 都可能报约 1 MiB。不同启动方式测出的峰值和启动时间不可跨轮直接比较。常驻 RSS 在已有进程完成最后一批后读取，Linux 读 `smaps_rollup`，macOS 读 `ps`。它与进程峰值是不同指标。

### 重新计时

```sh
B="$PWD/benchmarks/community"
python3 -IB "$B/compare.py" --builds 5 --runs 101 --json
python3 -IB "$B/compare.py" --dynamic --sessions 9 --builds 5 --runs 301 --stream-runs 51 --frames 64 --resident-rss --json
python3 -IB "$B/compare.py" --dynamic --coalesce --sessions 9 --builds 5 --runs 301 --stream-runs 51 --frames 64 --resident-rss --json
python3 -IB "$B/traffic.py" --sessions 11 --frames 8192 --decimal-frames 8 --json
```

C11 关卡对照使用 `-O3 -pipe`、本机 CPU 选项，以及 Linux 的 `-s` 或 macOS 的 `-Wl,-x`。Jalium 使用 `bin/jalc` 直接输出最终文件，计入保存与设置执行权限。两者都从新进程启动。对照遵循相同算法和输入输出契约，允许编译器自行优化。没有穷举手写汇编、库替换和全部优化选项。

Linux 复测 Kaula 时设置 `K` 为上述提交的独立源码目录，`B` 沿用上一段的绝对路径。本轮用 Go 1.27.5 和 GCC 13.3 准备工具链。以下准备步骤在计时外完成。

```sh
(
  cd "$K/compiler" || exit 1
  mkdir -p ../build/bin
  CGO_ENABLED=0 go build -ldflags="-s -w" -o ../build/bin/kaulac ./cmd/kaulac/
  cp stdlib.json ../build/bin/
)
(
  cd "$K" || exit 1
  python3 -IB toolkit_build.py --target std --cc gcc --release
  python3 -IB toolkit_build.py --target runtime --cc gcc --release
  python3 -IB "$B/kaula.py" --kaulac build/bin/kaulac --cc gcc --builds 5 --runs 101 --json
  python3 -IB "$B/kaula.py" --kaulac build/bin/kaulac --cc gcc --release --builds 5 --runs 101 --json
  python3 -IB "$B/compare.py" --kaulac build/bin/kaulac --cc gcc --dynamic --builds 5 --runs 301 --stream-runs 51 --frames 64 --sessions 9 --resident-rss --json
  python3 -IB "$B/compare.py" --kaulac build/bin/kaulac --cc gcc --dynamic --coalesce --builds 5 --runs 301 --stream-runs 51 --frames 64 --sessions 9 --resident-rss --json
)
python3 -IB benchmarks/native_scale.py --languages Jalium C Kaula --kaula-root "$K"
```

Kaula 的关卡构建使用 `-cc gcc -no-cache`，发布版再加 `-release`。规模测试保留原生成器的 `gcc -O2`，与关卡使用的 `-O3` 分开。每条 `--json` 命令产生一个独立 JSON。收集后可用 `report.py` 读取任意一组文件，加 `--scale 文件.jsonl` 合并完整的六条规模记录。每个主机的输入输出诊断可用 `--traffic 文件.json` 加入，保存到新文件使用 `--save 新文件.json.gz`。诊断命令可选 `--previous 旧版编译器`。在 Kaula 源码目录内另加 `--kaulac build/bin/kaulac --cc gcc` 可测 Linux 的 Kaula 版本。
