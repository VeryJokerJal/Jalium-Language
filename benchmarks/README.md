# Jalium 运行与编译对照

仓库保留测试源码、输入清单、结果汇总和图表。逐轮计时、进程采样和压缩记录只保存在本地。下文标为“本地”的文件路径相对于各自的说明文档。复算历史记录需要原始文件，重新测量请使用对应脚本和新的输出路径。

在仓库根目录执行以下命令可用汇总核对图表和 1 GiB 对照表。它们不会复算原始样本或重新计时。

```sh
python3 -IB benchmarks/native_scale_charts.py --summary-only
python3 -B benchmarks/resident/alternatives/audit.py --summary-only
```

## 按工作负载选择测试

| 要测量的内容 | 入口 | 如何读结果 |
| --- | --- | --- |
| 数值求解、素数、位运算、浮点与内存 | [单线程数值对照](numerics/README.md) | 分开报告冷启动、相邻和分散查询、实际 1 GiB 数组、依赖读取、托管分配与内存池 |
| 1 GiB 连续数组 | [硬件计数器](resident/counters/README.md) · [算法与页面策略](resident/alternatives/README.md) · [历次归档规划](resident/README.md) | 两组真实文件，主实验筛选 328 种手调 C，后续确认重跑强对照。单列重复扫描、驻留内存与硬件事件 |
| 社区 R01 至 R17 | [关卡与同机复测](community/README.md) | 区分报告 C 号 Kaula 和 C11 对照，另测每批 256 组动态输入 |
| 十万行和百万行的全量构建 | [生成器](native_scale.py) | [编译时间、内存和产物大小](../docs/native-scale.md)按工程规模分组 |
| 动态请求与响应 | [常驻进程](wire/resident.py) · [测试矩阵](wire/matrix.py) | [同任务对照](../docs/cpp.md)区分单条往返和批量计算 |
| 标准库导入 | [导入测试](imports.py) | 先核对[库包与模块](../docs/stdlib.md)，再比较编译成本 |
| benchLANG | [运行器](benchlang/run.py) · [输出检查](benchlang/check.py) | 对齐输入和输出后再比较各实现耗时 |

这些工作负载不能直接给出跨语言调用耗时。测量原生互调前，先按[互调指南](../docs/interop.md)验证返回值和写回结果。分别记录进程启动、加载动态库、首次调用和重复调用的成本。

## 本地测量记录

这轮编译器在 [45 项复测](retest.md)中通过 **35 项**。报告逐项列出上次未通过的 12 项、处理 256 条记录的时间，以及编译、内存和文件大小。复核工具默认读取本轮样本（本地 `results-native.json.gz`），旧记录仍可按文件名指定。

- [256 个单字节输入](retest.md#每批-256-个单字节输入)分别测量完整进程和常驻管道，另有 [Wasm](#在同一进程内提交-256-个输入) 和[增量编辑](#修改计算后再次处理-256-个输入)的本轮记录。
- [开发版 256 个整数](development.md)在同一份源码上轮换新旧编译器，比较独立输入、前后依赖、受检溢出和整批往返。
- [社区复测](community/README.md)单列 C 号 Kaula 与 C11 的 17 关对照，以及 256 组动态输入、手调 C 和 C++ 的批量吞吐和两种规模的工程。
- [角色动态派发](benchlang/dispatch.md)比较上版编译器、同源对照和七种 C++ 实现，分别列出 51 次总时间和按输入分组的时间。
- [Linux x64 批处理](wire/x64-batch.md)比较 18 种 C++ 候选。在 Apple M6 的 x64 转译环境中测量，独立于 ARM64 的 45 项。

```sh
python3 -IB benchmarks/verify.py
```

### 历史基线

要复算历史样本（本地 `results.json`），运行 `python3 -IB benchmarks/verify.py benchmarks/results.json`。下方的[动态工程](#每条-23688-字节的动态工程)、整库导入和 benchLANG 整体比较使用原生编译器 `41233faa9ed7`（macOS ARM64）和 `91816de982f7`（Linux ARM64）。[历史验收](#历史样本中未通过的-12-项)通过 33 / 45 项。C++ 取同一任务下实测最快的候选。百倍提速另与保存的旧程序或关闭相关优化的同源程序比较。

以下 256 个单字节输入的测试与独立的 benchLANG 分项计时不参与这 45 项评分。一次传入 256 条完整记录的历史结果见[整批时间](#一次处理-256-条完整记录)。

## 一次处理 256 个输入

本轮[两种规模的 101 轮对照](retest.md#每批-256-个单字节输入)包括固定输入和随机输入、整进程和常驻管道。下方的六语言比较与旧版 101 轮对照保留初次采样，随后列出[本轮原生代码](#本轮原生代码与体积)。

### 历史计时

从仓库根目录运行。使用与 [README 图表](../docs/native-scale.md) 相同的工程生成器、计时器和输出校验。每次发送 256 个字节，按顺序得到 256 行十进制文本。表中时间包含新建进程、输入、计算、输出和退出。

| Linux ARM64 工程 | 输入 | Jalium 中位数 | P95 | 生成的 C++ 中位数 | 相对生成的 C++ |
| --- | --- | ---: | ---: | ---: | ---: |
| 十万行 | 0 到 255 乱序 | 0.0853 ms | 0.1228 ms | 0.5515 ms | 6.47 倍 |
| 十万行 | 每轮重新生成 | 0.0829 ms | 0.1098 ms | 0.5459 ms | 6.58 倍 |
| 百万行 | 0 到 255 乱序 | 0.0946 ms | 0.1375 ms | 3.9413 ms | 41.67 倍 |
| 百万行 | 每轮重新生成 | 0.0930 ms | 0.1260 ms | 3.9640 ms | 42.64 倍 |

[35 轮记录](../docs/native-retest-summary.jsonl)在同一台 Apple M6 上的 Linux ARM64 容器中采集。六种语言的程序和旧版 Jalium 轮换执行顺序，先预热一次。每个样本都核对全部输出。该次测量中 Jalium 有 140 / 140 批最快。两份 Jalium 可执行文件分别为 2,672 和 2,680 字节，和此前 README 复测的两个文件逐字节相同。跨次计时的差异包含调度波动。

![Linux ARM64 上一次处理 256 个输入，进程中位数，单位毫秒。最后一行是旧版 Jalium。](../docs/assets/native-run-256.svg)

[独立的原脚本测量](../docs/native-scale-current-summary.jsonl)每个工程全量发布编译三次，运行七次。十万行和百万行的编译中位数分别为 5.430 和 24.605 ms，最高编译 RSS 为 13.13 和 25.34 MiB。进程运行中位数为 0.0892 和 0.1122 ms。计时从进程创建开始，保留启动及退出成本。

在[早期七轮记录](../docs/native-scale-summary.jsonl)里，Jalium 的同一批输入用时为 1.2082 和 7.3717 ms。按未舍入的中位数计算，本次七轮测量的用时分别缩短到当时的 1/13.54 和 1/65.70。两次的源码、输入与输出摘要相符，系统负载可能不同。把旧程序也放进上面的 35 轮轮换测量，固定输入下分别快 9.73 倍和 58.08 倍。十万行生成 C++ 在本次七轮与 35 轮的中位数分别为 1.1518 和 0.5515 ms，表中的相对值只取同轮对照。

图中生成的 C++ 使用逐项运算与 `g++ -O2`。[手写 C++](scalar_table.cpp)在编译期生成表，采用 `-O3`、LTO 和本机指令集。以下为另做的 101 轮同场对照（本地 `../docs/scalar-comparison.jsonl`），单位均为微秒。进程时间包含启动至退出。常驻时间从发送一批输入到收齐最后一字节，每次只允许一批在途。

| Linux ARM64 | 输入 | Jalium 进程 | 手写 C++ 进程 | 空进程 | Jalium 常驻 | 手写 C++ 常驻 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 十万行 | 固定 | 80.125 | 79.792 | 74.583 | 14.792 | 14.375 |
| 十万行 | 随机 | 85.250 | 88.041 | — | 14.209 | 14.417 |
| 百万行 | 固定 | 84.291 | 84.792 | 79.875 | 14.792 | 14.916 |
| 百万行 | 随机 | 81.833 | 83.209 | — | 14.958 | 14.750 |

空程序只在固定输入组计时。Linux 上两者的进程耗时都接近空程序，换一批输入就可能改变先后顺序。macOS ARM64（本地 `../docs/scalar-macos.jsonl`） 百万行的固定输入常驻中位数分别为 4.000 和 4.250 µs，随机输入为 4.417 和 4.583 µs。这些时间保留了进程调度和管道开销。

在 101 轮固定输入的同场测试中，旧版 Linux 程序的进程中位数分别为 835.541 和 5,420.583 µs。要让完整进程提速 100 倍，整批时间需要降到 8.355 和 54.206 µs。两者都低于这轮只运行 `main = 0;` 的时间。空程序的时间仅供参考，没有从测量中扣除。连续处理请求时可以复用已启动的程序或 [Wasm 实例](../docs/projects.md#一次提交-256-个字节)。

逐轮比较手写 C++ 后，每格依次是 Jalium 较快、计时相同、C++ 较快的批次数，合计 101 批。每轮两个程序都接收相同的 256 个字节。程序启动与常驻分别测量。完整记录还保留 8,192 字节长流和逐个发送字节的正确性测试。

| 平台 | 工程 | 固定进程 | 随机进程 | 固定常驻 | 随机常驻 |
| --- | --- | ---: | ---: | ---: | ---: |
| Linux | 十万行 | 56 / 0 / 45 | 56 / 0 / 45 | 47 / 0 / 54 | 54 / 2 / 45 |
| Linux | 百万行 | 54 / 0 / 47 | 51 / 0 / 50 | 55 / 0 / 46 | 47 / 0 / 54 |
| macOS | 十万行 | 66 / 0 / 35 | 62 / 0 / 39 | 65 / 1 / 35 | 49 / 1 / 51 |
| macOS | 百万行 | 55 / 0 / 46 | 66 / 0 / 35 | 52 / 1 / 48 | 49 / 1 / 51 |

编译器先检查计算是否逐字节独立，能证明整段行为时才为 256 种可能的输入建立输出表。生成的程序不知道实际数据、顺序和流长度。单独发送一个字节也能立刻得到一行。详见[等价条件、缓冲区及回退路径](../docs/optimization.md#逐字节输入与输出)。

[与旧版逐轮比较](../docs/native-scale.md#speedup-after-startup)，两个程序都已启动时，百万行固定及随机输入合计 402 / 404 批提速至少 100 倍，十万行为 173 / 404 批。新建进程和每条输入 23,688 字节的动态工程另算。

### 本轮原生代码与体积

指令模拟器一次交给程序 256 个不同的字节，收齐 256 行回答，再检查 EOF。六个目标各执行一次读取、一次写出和一次结束检查。每格分别为十万行和百万行。寄存器搬移与装入立即数分开计数，内存读写另计。

| 目标 | 文件 B | 执行指令 | 栈峰值 B | 寄存器搬移 | 装入立即数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| macos-arm64 | 16,676 / 16,676 | 881 / 885 | 2,512 / 2,720 | 6 / 6 | 9 / 11 |
| macos-x64 | 4,292 / 4,292 | 1,263 / 1,264 | 3,040 / 3,056 | 8 / 8 | 8 / 8 |
| linux-x64 | 2,584 / 2,584 | 1,266 / 1,267 | 3,040 / 3,056 | 8 / 8 | 6 / 6 |
| linux-arm64 | 2,648 / 2,664 | 883 / 887 | 2,512 / 2,720 | 6 / 6 | 9 / 11 |
| windows-x64 | 3,584 / 3,584 | 1,306 / 1,307 | 3,112 / 3,128 | 19 / 19 | 6 / 6 |
| windows-arm64 | 3,584 / 3,584 | 907 / 910 | 3,072 / 3,088 | 8 / 8 | 9 / 10 |

相对 [793ef29](https://github.com/VeryJokerJal/Jalium-Language/commit/793ef29e05b045b1f6e34c1bd68f4d52ae43a981)，每批减少的指令数为 macos-arm64 6 / 5 条，linux-arm64 7 / 6 条，windows-arm64 3 条。Linux ARM64 两份文件从 2,672 / 2,680 字节降到 2,648 / 2,664 字节。macOS ARM64 程序仍超过 10,000 字节。这里仅统计单个程序，完整交付和安装大小需要单独测量。实测耗时见[同场对照](retest.md#每批-256-个单字节输入)。

### 复核采样和生成的机器码

默认指令统计读取[两组社区测试的输入和摘要](community/scale-summary.json)，核对源码、全部输出以及 Linux ARM64 程序的长度与摘要。在与本轮摘要匹配的环境中，`--current` 会核对两份 101 轮采样记录及本地生成的程序。该命令不会重新计时。历史对照和图表保留在[原版测量说明](../docs/native-scale.md)，需使用对应版本的编译器。

```sh
python3 -IB benchmarks/scalar_compare.py --current --table --check benchmarks/scalar-linux-arm64.jsonl
python3 -IB benchmarks/scalar_compare.py --current --table --check benchmarks/scalar-macos-arm64.jsonl
node benchmarks/scalar_profile.mjs
node benchmarks/scalar_profile.mjs --layouts
node benchmarks/scalar_profile.mjs --stress
node benchmarks/scalar_profile.mjs --imports
```

`--layouts` 改变函数边界，`--stress` 改变加数、掩码和运算位置，`--imports` 比较未调用的库对产物的影响。要复核旧版机器码，可执行 `node benchmarks/scalar_profile.mjs /path/to/793ef29/bin/jalc docs/native-scale-current.jsonl`。

### 在本机重测

在 Linux ARM64 上运行前两条命令。第三条也支持 macOS ARM64，直接打印整批中位数。省略 `--table` 会输出包含逐次记录的 JSONL。复测旧版时给 `native_retest.py` 和 `scalar_compare.py` 添加 `--previous` 和另一份 `26ff1f4` 原生编译器的绝对路径。工具会先核对旧编译器摘要。

```sh
python3 -IB benchmarks/native_scale.py
python3 -IB benchmarks/native_retest.py --rounds 35
python3 -IB benchmarks/scalar_compare.py --table --rounds 101 --long-rounds 9
```

### 在同一进程内提交 256 个输入

使用同一套[批量接口](../web/bytes.mjs)和预分配的输出区，比较 Jalium 与[三个 C++ 实现](scalar_table.cpp)。每组先预热两轮，再测 101 轮。每次调用输入 256 个字节，返回 256 行结果，每轮均按独立模型逐字节检查。热实例每轮 128 批，新建实例每轮一批。计时包括输入和输出复制。模块编译与答案校验在计时之外。

| 行数 | 模式 | Jalium 中位数 | Jalium P95 | 最快 C++ 中位数 | C++ 实现 | 较短用时 |
| ---: | --- | ---: | ---: | ---: | --- | --- |
| 100,000 | 新建实例 µs | 16.000 | 24.416 | 13.250 | 整行 SIMD | C++ |
| 100,000 | 固定输入 ns | 111.98 | 130.53 | 116.21 | 整行 SIMD | Jalium |
| 100,000 | 随机输入 ns | 112.30 | 115.55 | 116.21 | 整行 SIMD | Jalium |
| 1,000,000 | 新建实例 µs | 14.125 | 22.875 | 11.333 | 整行 SIMD | C++ |
| 1,000,000 | 固定输入 ns | 115.88 | 153.65 | 119.79 | 整行 SIMD | Jalium |
| 1,000,000 | 随机输入 ns | 115.23 | 163.73 | 119.14 | 整行 SIMD | Jalium |

本轮两组样本（本地 `wasm-batch.jsonl`）来自 macOS ARM64、Node 26.11.1 和 [WASI SDK 28](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-28) 的 Clang 和 LLD 21.1.4。C++ 使用 `--target=wasm32 -std=c++20 -O3 -flto -fno-exceptions -fno-rtti -nostdlib`，SIMD 额外启用 `-msimd128`。源码、链接参数和摘要见[对照构建脚本](wasm_cpp.py)与原始样本。Jalium 的十万行和百万行模块分别为 1,519 和 1,519 字节，另有 3,280 字节的宿主源码。未测浏览器打包或安装大小。

用同一模块逐字节经过 JS，随机输入每批中位数分别为 8.032 和 8.880 µs。使用原缓冲接口分别为 4.140 和 4.748 µs。对应的历史采样（本地 `../docs/wasm-batch.jsonl`）保留原始编译器摘要。

第一条命令复算构建、输入、参考答案和计时统计。第二条从指定工具链重建 C++，重放所有程序，复核每一份输出。最后一条重新计时，生成独立的 JSONL 数据。

```sh
node benchmarks/wasm_batch.mjs --check benchmarks/wasm-batch.jsonl --summary
python3 -IB benchmarks/wasm_cpp.py --cxx "$WASI_SDK_PATH/bin/clang++" | node benchmarks/wasm_batch.mjs --cpp --check benchmarks/wasm-batch.jsonl --replay
python3 -IB benchmarks/wasm_cpp.py --cxx "$WASI_SDK_PATH/bin/clang++" | node benchmarks/wasm_batch.mjs --cpp --rounds 101 --requests 128
```

### 修改计算后再次处理 256 个输入

[增量测试](scalar_edits.py)从前到后交替修改加数和异或掩码。每次编辑后的成品都与新的开发版全量构建逐字节相同，然后在指令模拟器或 Node 的 WebAssembly 引擎内执行，核对 256 行输出。计时从提交修改到读取完整成品，包括有包时每次发送库包的时间。重新全量构建和执行校验都放在计时之外。

| 源码 | 整库导入 | 各目标编辑次数 | 打开最慢 ms | 编辑最慢 ms | 峰值 RSS MiB | 空闲 RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 无 | 100 | 4.223 | 0.804 | 4.08 | 4.08 |
| 100,000 | `use Std;` | 100 | 5.358 | 1.000 | 4.34 | 4.34 |
| 1,000,000 | 无 | 9 | 21.275 | 5.244 | 17.84 | 17.84 |
| 1,000,000 | `use Std;` | 9 | 30.200 | 13.043 | 18.08 | 18.08 |

本轮 32 个编辑会话（本地 `scalar-edits.jsonl`）均在 macOS ARM64 发起，各行取八个输出目标的最大值。每次编辑后都重新编译全量程序并核对完整字节，再执行 256 个输入。连同首版，共验证 1,776 份程序、454,656 行输出。百万行属于压力测试。历史会话（本地 `../docs/scalar-edits.jsonl`）使用当时记录的编译器。

```sh
python3 -IB benchmarks/scalar_edits.py --check benchmarks/scalar-edits.jsonl
python3 -IB benchmarks/scalar_edits.py --lines 100000 --edits 100
python3 -IB benchmarks/scalar_edits.py --lines 100000 --edits 100 --std
python3 -IB benchmarks/scalar_edits.py --lines 1000000 --edits 9
python3 -IB benchmarks/scalar_edits.py --lines 1000000 --edits 9 --std
```

## 每条 23,688 字节的动态工程

以下各节记录的是历史样本（本地 `results.json`）中的测量结果。使用最新工具链时请看[本轮复测](retest.md)，其中也列出下面 12 项的最新结果。

[工程生成器](../tools/compare_wire.py)生成 100,000 行源码。每项对象更新都读取一个新的输入字节，整条记录只产生一个结果。运行时再生成输入，使用独立的逐项计算核对答案。下表对每个指标分别选取实测最好的 C++ 候选。各项可能属于不同实现。

| 指标 | macOS ARM64 Jalium | macOS ARM64 C++ | Linux ARM64 Jalium | Linux ARM64 C++ |
| --- | ---: | ---: | ---: | ---: |
| 启动至首个答案 | 2.323 ms | 2.344 ms | 0.357 ms | 0.386 ms |
| 常驻进程单条往返 | 8.375 µs | 8.750 µs | 21.000 µs | 21.000 µs |
| 流式处理每条 | 5.200 µs | 5.593 µs | 9.260 µs | 9.423 µs |
| 发布版全量构建 | 26.166 ms | 43.840 ms | 24.698 ms | 32.153 ms |
| 发布版编译峰值 RSS | 7,225,344 B | 50,642,944 B | 16,138,240 B | 43,954,176 B |
| 运行峰值 RSS | 1,327,104 B | 1,507,328 B | 413,696 B | 999,424 B |
| 发布文件 | 16,676 B | 33,608 B | 6,876 B | 67,712 B |

时间取中位数。每个程序在五轮内核对 14,730 个答案。流式阶段持续写入，每批 512 条。单条往返要求前一条答完才发送下一条。等长管道对照只打印首个整数，两个平台流式处理每条分别用 3.328 和 8.226 µs，未从表中扣除。macOS 保存的旧程序在该轮流式处理中为 161.524 µs，当时的版本快 31.06 倍。文件从 3,352,100 字节降到 16,676 字节，缩小 99.50%。

### 一次处理 256 条完整记录

这一组使用的输入共 6,064,128 字节，每条都带独立数据。首节的 256 个输入共 256 字节。下表是 macOS ARM64 单进程的[批量测量](wire/resident.py)，时间单位为整批的毫秒数。每项指标覆盖 35 轮，每个程序在对应通道检查 8,960 个结果。倍数比较同源关闭相关优化的对照和当时程序的中位数，最后一列逐轮计算。

| 计时范围 | Jalium | Jalium P95 | 最快 C++ | Jalium 快于该 C++ | 关闭优化对照 | 提速 | ≥ 100 倍 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 管道往返 | 1.328541 | 1.611416 | 1.357917 | 25 / 35 | 41.103125 | 30.94 倍 | 0 / 35 |
| 输入已就绪 | 0.325334 | 0.552042 | 0.377041 | 32 / 35 | 37.636333 | 115.69 倍 | 31 / 35 |

管道包含整批收发和格式化。输入就绪测试在计时前读入数据，计时后传回答案。与保留单条优化、关闭跨记录向量化的版本相比，批处理的中位数快 2.53 倍。

[独立管道对照](wire/transport.py)用相同的 35 组输入读完整批记录，每条仅打印首个整数。整批中位数 0.900375 ms，完整任务的百倍预算为 0.411031 ms。测量记录（本地 `wire/transport.json`）只用于定位开销，不计入评分。

管道对照使用相同的读写方式和批次划分。首个整数与完整答案的十进制位数可能不同。该结果展示当前路径的开销，不能推导出所有管道实现的速度下限。

另做 11 轮内存批处理，每轮计时 12 批，每批 192 条，合计 25,344 条。Jalium 每条 1.355 µs，最快的 C++ 每条 1.517 µs。关闭相关优化的同源对照为 149.126 µs，中位数相差 110.02 倍。逐轮比较有 10 轮达到 100 倍。首轮为 57.38 倍，全部 11 轮均计入统计。

对八个输出目标的[构建及编辑](wire/matrix.py)每组测开发版和发布版各 51 次，再测 51 次增量。全量最慢为 46.649 ms，编辑最慢为 3.450 ms。Linux ARM64 本机开发版和发布版全量编译最慢 28.715 ms。八份成品中有 7 份不超过 10,000 字节。macOS ARM64 原生文件的 [Mach-O 布局](../docs/validation.md)仍超过上限。

```sh
python3 -IB tools/compare_wire.py --pipe-control --builds 51 --cpp-builds 3 --rounds 5
python3 -IB benchmarks/wire/resident.py --channel both --workers 1 --batch 256 --groups 1 --rounds 35
python3 -IB benchmarks/wire/resident.py --channel resident --workers 1 --batch 192 --groups 12 --rounds 11
python3 -IB benchmarks/wire/matrix.py --rounds 51 --edits 51
python3 -IB benchmarks/wire/transport.py --check benchmarks/wire/transport-native.json
python3 -IB benchmarks/wire/transport.py
```

macOS 上要比较保存的旧程序，可在第一条命令中加 `--saved-control`。工具会核对已存在的 `bin/compare-dynamic-wire-jalium`。Linux ARM64 对照使用 `--cxx g++`。这些程序在 `bin` 下写入各自的测试成品，重复运行时更新同名测试文件。

最后两条命令用于归档的 macOS ARM64 记录。带 `--check` 时只重建对照镜像、核对输入摘要和重算统计量。重新计时需要第一条命令生成且与归档摘要一致的 `bin/compare-wire-pipe`。

## benchLANG 分项耗时

本节为归档的 15 轮独立测量。下方 `--check` 使用采样时的编译器和库包。[下一节](#benchlang-整体耗时)给出当时的整程序结果，最新数据见[整程序复测](retest.md#benchlang-完整进程)。

[分项计时器](benchlang/steps.py)保留[同一组计算和输入](benchlang/run.py)，给两种语言的入口加入相同的等待和应答。每次只发一个开始字节，收齐这项计算的十进制答案后再进行下一项。核对答案、退出时间和首个就绪信号都在计时之外。每份程序预热一轮，轮换执行 15 轮。表中为中位数（本地 `../docs/benchlang-steps.jsonl`），单位均为微秒。每项 C++ 取本机优化和另加 LTO 与循环展开两种构建的较快中位数。短任务的管道开销占比较高。

| 任务 | macOS ARM64 Jalium | macOS ARM64 C++ | Linux ARM64 Jalium | Linux ARM64 C++ |
| --- | ---: | ---: | ---: | ---: |
| 素数计数 | 14.959 | 20.500 | 30.167 | 35.750 |
| 斐波那契数 | 9.833 | 9.292 | 21.208 | 22.792 |
| 曼德勃罗集 | 68658.458 | 75170.875 | 67174.166 | 117581.584 |
| 二叉树 | 13330.916 | 17381.750 | 12065.250 | 33230.667 |
| 序列统计 | 5954.792 | 5847.083 | 13052.708 | 14243.167 |
| 文本处理 | 71445.375 | 143778.875 | 73049.459 | 142922.000 |
| 角色分派 | 2229.375 | 2067.875 | 2257.167 | 3318.208 |

这组程序使用固定计算参数。整体耗时由独立的整程序运行测得。每项选取的 C++ 构建可以不同，所以不能把各行最佳时间相加作为单个程序的成绩。运行时改变种子和调用次数的角色分派另见[动态分派测试](benchlang/dispatch.py)。

```sh
python3 -IB benchmarks/benchlang/steps.py --check docs/benchlang-steps.jsonl
python3 -IB benchmarks/benchlang/steps.py --rounds 15
```

Linux ARM64 测量时在第二条命令后加 `--cxx g++`。第一条命令会检查两个编译器及库包的摘要，交叉重建两份成品，复核采样顺序和全部中位数。

## benchLANG 整体耗时

同一份 [growth.jal](benchlang/growth.jal) 用保存的旧程序和当时编译器的成品各跑七轮。另让双方分别采用最快的实测实现。计时从创建进程到退出，单位为秒，表内取中位数。各轮都核对七项答案。

| 平台 | 同源旧程序 | 同源归档程序 | 同源提速 | 最快 Jalium | 最快 C++ | C++ 用时 / Jalium 用时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS ARM64 | 2.049 | 0.339 | 6.05 倍 | 0.164 | 0.247 | 1.51 倍 |
| Linux ARM64 | 2.051 | 0.333 | 6.16 倍 | 0.168 | 0.317 | 1.89 倍 |

macOS 的最快组合为 `jalium-reduced` 和 `cpp-reduced-no-lto`，Linux 的最快组合为 `jalium-reduced` 和 `cpp-reduced-no-lto`。带 `reduced` 的实现允许替换算法，详见[两种语言的生成过程](benchlang/run.py)。

同源百倍指标要求七项任务连同启动和退出分别在 20.487 ms（macOS）和 20.514 ms（Linux）内完成。根据归档的 `jalium-growth` 逐行输出的时间间隔，序列统计的中位数分别为 182.995 和 178.762 ms，文本处理为 73.814 和 75.021 ms，曼德勃罗集为 66.622 和 65.293 ms。三项各自都已超出整程序预算。时间间隔包括输出和父进程调度，不能把各项中位数相加作为整程序耗时。

```sh
python3 -IB benchmarks/benchlang/run.py --supplied --tuned --reduced --rounds 7 --builds 11 --cpp-builds 3
```

这条命令从仓库源码重建并比较当前版本。在 Linux ARM64 上加 `--cxx g++`。如保留了匹配的原始 benchLANG 工程和程序，可以加 `--saved` 并指定保存目录。脚本会核对来源和程序摘要。

### 运行时改变输入

在 macOS ARM64 上向已启动的程序发送新参数，每次收到完整答复后再继续。下表使用包含管道开销的总用时，C++ 选同一个实现跑完全部请求。关闭优化的对照与 Jalium 使用同一份源码。

| 任务 | 请求数 | Jalium 总计 (ms) | 最快 C++ 总计 (ms) | C++ 实现 | 关闭对应优化的用时 / Jalium 用时 | 逐次 ≥ 100 倍 |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| [状态表遍历](../tools/compare_walk.py) | 201 | 1.564 | 1.582 | `cpp-history` | 874.60 倍 | 201 / 201 |
| [区间素数计数](benchlang/filters.py) | 39 | 0.769 | 0.848 | `cpp-columns` | 9314.23 倍 | 39 / 39 |
| [角色分派](benchlang/dispatch.py) | 51 | 174.744 | 169.816 | `cpp-128` | 55.84 倍 | 15 / 51 |

遍历时每个请求都带一张新的 256 字节状态表、起点、步数和初始和。它会返回最终位置及累加值。这个任务的一次请求和文首的 256 行输出有不同的语义。

```sh
python3 -IB tools/compare_walk.py --raw
python3 -IB benchmarks/benchlang/filters.py --rounds 3 --random 12
python3 -IB benchmarks/benchlang/dispatch.py --rounds 3 --random 12
```

## 整模块导入和编译

[最大值工程](../examples/standard/core/imports.jal)只写一行 `use Std;`，就能在[入口](../examples/standard/core/main.jal)使用六个模块。也可以用 `use Std.IO;` 只导入一组模块，或用 `use Geometry;` 导入项目模块的直接声明。具体范围见[导入规则](../docs/stdlib.md#一次导入整组模块)。

下面是一个可以直接运行的短例子。项目模块提供记录和函数，整库导入提供 `Math`。程序为每个输入字节输出一行，遇到 EOF 结束。这里只演示导入和输入输出，计时仍使用首节生成的原工程。

```jalium
use Std;

module Geometry {
    record Size(width, height);
    area(box:Size) = box.width * box.height;
}

use Geometry;

main [b = read] = {
    b == 256 => 0;
    print area(Size(Math.max(b, 7), 6));
    next read;
}
```

将代码保存为 `area.jal`，发送 0 到 255 的全部字节。前八行是 `42`，最后一行是 `1530`。

```sh
python3 -c 'import sys; sys.stdout.buffer.write(bytes(range(256)))' | ./jal run area.jal --release
```

在 macOS ARM64 上对四类十万行工程和一个六模块例子做[编译测试](imports.py)。每种写法覆盖八个目标，开发版、发布版各六轮。相同工程、目标和构建模式下三种写法的成品逐字节相同。时间单位为 ms，内存单位为 MiB。并发列在编译器回归套件同时运行时采集。

| 导入方式 | 常规最慢 | 低于 100 ms | 常规峰值 RSS | 并发最慢 | 并发低于 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 逐项导入 | 37.595 | 480 / 480 | 7.047 | 55.614 | 480 / 480 |
| `use Std;` | 45.174 | 480 / 480 | 7.047 | 47.543 | 480 / 480 |
| `use Std.*;` | 42.653 | 480 / 480 | 7.078 | 39.331 | 480 / 480 |

使用 `use Std;` 再测四类十万行工程。共 64 个会话，每个会话 51 次修改，合计 3,264 次。局部编辑最慢 9.990 ms，公共类型编辑最慢 9.406 ms。会话峰值 RSS 最高 7.594 MiB，空闲时最高 7.594 MiB。另用 `--rebuild-imports` 核对逐项导入和星号导入的 128 份初始成品及 6,528 份编辑结果，全部与对应的完整重建逐字节一致。该轮并发数据在完成自举校验后采集，不代表冷启动上界。

```sh
python3 -IB benchmarks/imports.py --target all --rounds 6 --require-limits
python3 -IB benchmarks/imports.py --target all --edits 51 --require-limits
```

上述命令测试本地编译器。要逐字节复核本节的历史归档，可使用与归档摘要一致的编译器和标准库执行 `python3 -IB benchmarks/verify.py benchmarks/results.json --current --rebuild-imports`。使用本轮编译器时，按[本轮复核说明](retest.md#环境与复核)重建。

完整的开发版全量和增量测试见[十万行编译与编辑记录](../docs/validation.md#十万行工程的编译和编辑)。

## 编译与并发的补充测量

[另一个规模测试](benchlang/scale.py)按 benchLANG 保存的摘要还原十万行程序，测量 macOS ARM64 上的新进程全量编译到交付。这个生成器和首节六种语言的生成器各自独立。

| 构建 | 次数 | 中位数 (ms) | 最慢 (ms) | 峰值 RSS (MiB) | 低于 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| jalium-dev | 51 | 4.470 | 6.036 | 3.92 | 51 / 51 |
| jalium | 51 | 4.591 | 6.250 | 3.88 | 51 / 51 |
| cpp | 5 | 235.961 | 253.340 | 144.34 | 0 / 5 |

在 23,688 字节的动态记录上，每轮把 24 批数据分给不同数量的进程，每批 192 条，共 4,608 条。下表为各组最快 C++ 与 Jalium 的每条用时中位数之比。大于 1 时 Jalium 更快。每种配置测七轮。Jalium 在 12 / 14 组配置中有较低的中位数。

| 进程数 | 1 | 2 | 3 | 4 | 6 | 8 | 12 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 管道 | 1.026 | 1.033 | 0.974 | 1.009 | 1.007 | 0.978 | 1.015 |
| 内存 | 1.064 | 1.159 | 1.251 | 1.376 | 1.562 | 1.529 | 1.545 |

输入已就绪时，七种进程数的中位数均快于 C++。管道有五种更快，3 进程和 8 进程分别慢约 2.7% 和 2.2%。单条管道的 macOS 和 Linux 成品与上版各自逐字节相同。预取指令仅出现在满足条件的[批处理代码](../compiler/self/78-row-batches.jal)。

按 采样记录（本地 `results.json`） 中 `wide.trials` 的七组种子重新生成数据，在相同进程数下让版本 A（`4979b1f35d30`）和版本 B（`41233faa9ed7`）轮换先后顺序，核对每条输出。同输入对照（本地 `wire/paired.json`）记录每轮 4,608 条的总用时，按批次分配给各进程。表中是整轮用时中位数除以总条数，单位为纳秒。此次对照只衡量内存批处理，不计入 45 项评分。

| 进程数 | A 每条 | B 每条 | A 用时 / B 用时 | B 更快的轮数 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1370.0 | 1412.6 | 0.970 | 2 / 7 |
| 2 | 748.1 | 753.1 | 0.993 | 4 / 7 |
| 3 | 778.7 | 680.7 | 1.144 | 7 / 7 |
| 4 | 685.8 | 529.7 | 1.295 | 7 / 7 |
| 6 | 864.2 | 416.6 | 2.074 | 7 / 7 |
| 8 | 752.1 | 396.9 | 1.895 | 7 / 7 |
| 12 | 683.9 | 311.1 | 2.198 | 7 / 7 |

6、8、12 进程各自七轮都提速。单进程和双进程的中位数分别比上版慢 3.1% 和 0.7%。不能把高并发下的收益外推到所有进程数。

```sh
python3 -IB benchmarks/benchlang/scale.py --lines 100000 --rounds 51 --cpp-rounds 5
python3 -IB benchmarks/benchlang/scale.py --lines 10000 100000 1000000 --rounds 5 --cpp-rounds 1
python3 -IB benchmarks/wire/resident.py --batch 192 --workers 1 2 3 4 6 8 12 --rounds 7
```

## 历史样本中未通过的 12 项

下表保留历史归档（本地 `results.json`）的判定。[新一轮 12 项复测](retest.md#上次未通过的-12-项)按相同条件逐项对照。

归档与此前一次测试相比，状态表遍历达到要求，另外 11 项仍未过。遍历总用时从 1.464 ms 变为 1.564 ms，最快 C++ 从 1.426 ms 变为 1.582 ms。当时的相对领先约 1.1%，还不能说明绝对耗时有改善。Linux 单条往返当时与 C++ 打平，新增一项未过。两轮使用各自的运行时输入和计时，评分没有跨轮选优。

| 验收项 | 历史实测 | 达标条件 |
| --- | ---: | ---: |
| macOS 流式每条 | 5.200 µs，31.06 倍 | ≤ 1.615 µs |
| macOS 单条往返 | 8.375 µs，19.11 倍 | ≤ 1.600 µs |
| 内存批处理逐轮达百倍 | 10 / 11，最低 57.38 倍 | 11 / 11 |
| 各进程数均快于 C++ | 12 / 14 | 14 / 14 |
| 八种单文件均在上限内 | 7 / 8，最大 16,676 B | 每份 ≤ 10,000 B |
| macOS 同源 benchLANG | 338.622 ms，6.05 倍 | ≤ 20.487 ms |
| Linux 同源 benchLANG | 333.122 ms，6.16 倍 | ≤ 20.514 ms |
| Linux 流式每条 | 9.260 µs，17.85 倍 | ≤ 1.653 µs |
| Linux 三项计时均快于 C++ | 2 / 3，往返均为 21.000 µs | 3 / 3 |
| 256 条管道整批 | 1.328541 ms，30.94 倍 | ≤ 0.411031 ms |
| 角色分派总时间提速百倍 | 174.744 ms，55.84 倍 | ≤ 97.573 ms |
| 角色分派总时间快于 C++ | 174.744 ms | < 169.816 ms |

表中预算按归档的对照结果换算并四舍五入。评分用原始值，平局不算更快。以上为特定任务、机器和候选实现的比较。

## 复核动态工程、整库导入和 benchLANG

[本轮复核命令](retest.md#环境与复核)使用本轮数据文件。以下命令复核历史采样（本地 `results.json`）。该文件保留实际输入种子、测量参数、构建摘要和计时。首节的 256 字节测量保存在各自的 JSONL 文件中，使用首节的命令复核。

```sh
python3 -IB benchmarks/verify.py benchmarks/results.json --replay
python3 -IB benchmarks/verify.py benchmarks/results.json --goals
```

第一条命令重新计算归档的测试输入和参考结果。第二条检查各项性能目标，归档中 33 / 45 项通过，返回码为 1。输出中的 `failed` 列出未达到的目标。两条命令均不重新计时。可加 `--current` 要求本机编译器和库包的摘要与归档一致。社区复测使用了更新的编译器，若用它核对这份旧记录，摘要检查会失败。

体积按交付的单个程序文件计算。将文件缩小 100% 会得到零字节，不能承载可执行程序。因此分别核算原文件与当前文件的大小、缩小比例和是否满足 10,000 字节上限。运行时、资产、签名和安装包的完整交付体积仍须按平台核实。
