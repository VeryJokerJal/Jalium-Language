<div align="center">

<img src="docs/assets/jalium.svg" width="112" height="112" alt="Jalium" />

# Jalium Language

**规则写一次，每次编辑都能选择求解哪个字段。**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

</div>

Jalium 是一门面向原生程序和 WebAssembly 的实验性通用语言。编译器用 Jalium 编写，从一小段机器码开始就能重建自身。

## 一段视频，三种剪辑操作

一段视频从第 100 个刻度开始，共 15 帧，每帧 4 个刻度。剪辑后终点必须保持在 **160**。手写修改方法时，每个操作通常都要单独推导逆运算。在 Jalium 里，`keep` 写出不变的关系，`?` 标出要计算的字段。

```jalium
object Clip(start, frames, ticks) {
    edit {
        keep start + frames * ticks else fail 41;
        frames == 0 => fail 42;
    }

    first() = start;
    count() = frames;
    step() = ticks;

    cut(at)? -> { keep start -> at, frames -> ?; }
    resize(n)? -> { keep frames -> n, start -> ?; }
    retime(n)? -> { keep frames -> n, ticks -> ?; }
}
```

裁到 112 后还剩 12 帧。此时调用 `resize(8)` 会把起点移到 128，调用 `retime(8)` 则保留起点，把每帧改为 6 个刻度。若裁到 113，剩余时长不足以组成整数帧，操作返回错误码 41，原对象保持不变。

## 从源码运行

在仓库根目录首次运行时先自举，再执行示例。

**macOS · Linux**

```sh
./bootstrap/self
./jal run examples/basics.jal
./jal run examples/clip.jal --release
```

**Windows · PowerShell**

```powershell
.\bootstrap\self.ps1
.\jal.ps1 run examples/basics.jal
.\jal.ps1 run examples/clip.jal -Release
```

[basics.jal](examples/basics.jal) → `21`, `231`<br>
[clip.jal](examples/clip.jal) → `12 15 128 6 41 112 8 6` (每行一个值)

## 原生互调

用 `extern` 调用 C 函数，用 `extern "C++"` 调用全局 C++ 函数。加上 `export` 的 Jalium 函数可以由 C、C++、C# 调用。见[构建与类型映射](docs/interop.md)和[可运行示例](examples/interop/)。

安装 Node.js 和 C/C++ 编译器后，在 macOS 或 Linux 仓库根目录执行下列命令。C 对三个字节求和得到 21，C++ 将结果翻倍，最终输出 `42`。

```sh
./jal run examples/interop/call.jal --link examples/interop/sum.c --link examples/interop/scale.cpp
```

用 `--shared` 构建 [exports.jal](examples/interop/exports.jal)，用 `--header` 指定生成的头文件路径。[C# 示例](examples/interop/csharp/Program.cs) 通过 P/Invoke 加载同一个动态库。

## 平台支持

| 平台 | 目标 | 界面与验证范围 |
| --- | --- | --- |
| macOS | ARM64 · x64 | Mach-O · Metal |
| Windows | ARM64 · x64 | PE · DirectX 12 |
| Linux | ARM64 · x64 | ELF · Vulkan · GTK 4¹ |
| Web | WebAssembly | 浏览器内编译，软件光栅化后通过 Canvas 2D 显示 |
| iOS · iPadOS | 示例 | 仅模拟器验证 |
| Android | 示例 | ARM64 模拟器，x64 仅检查打包和签名 |

¹ Linux 控件示例需要 GTK 4。桌面平台列出的是编译器可生成的目标，部分测试通过指令模拟完成。移动端尚未通过真机及应用商店验收。

## 十万行与百万行原生程序对比

**Jalium · C · C++ · Go · Rust · C# (NativeAOT)** — 在 Apple M6 的 Linux ARM64 容器中，六种语言处理相同的 256 个输入字节，输出全部通过逐项校验。两组单文件合成工程分别包含 400 和 4,000 个函数，执行加法和异或运算。

Jalium 处理 256 个输入，十万行工程用时 **0.135 ms**，百万行工程用时 **0.137 ms**。编译器在构建时合并了这组连续加法和异或运算。另测的手工查表版 C++ 耗时相近。 **每列独立刻度**，同列比较柱长，跨列看数值。五项指标均越低越好。

Rust 使用 `rustc -O`。C# 使用 .NET 10 NativeAOT，构建耗时包含原生链接。体积按各工具链默认生成的可执行文件统计，不含独立调试文件。

### 完整构建时间 · ms

![100K / 1M · Jalium 14.07 / 99.88 · C 666.19 / 8,515.93 · C++ 893.94 / 9,988.76 · Go 245.97 / 1,927.28 · Rust 1,648.46 / 25,073.71 · C# 7,541.66 / 30,831.85](docs/assets/native-build.svg)

### 构建峰值内存 · MiB

![100K / 1M · Jalium 13.38 / 25.59 · C 170.60 / 1,091.24 · C++ 256.23 / 1,329.87 · Go 122.38 / 831.28 · Rust 337.03 / 1,746.62 · C# 511.23 / 2,754.06](docs/assets/native-build-rss.svg)

### 处理 256 个输入的运行时间 · ms

上方两张构建图沿用原始数据。下方运行耗时、运行峰值内存和文件大小取自重新构建的程序，其中 Jalium 使用尚未推送的本地编译器（`0dc3f5fa`）。

![100K / 1M · Jalium 0.135 / 0.137 · C 0.638 / 4.336 · C++ 0.665 / 4.363 · Go 1.374 / 5.900 · Rust 0.955 / 6.045 · C# 3.494 / 14.074](docs/assets/native-run.svg)

### 运行峰值内存 · MiB

![100K / 1M · Jalium 0.75 / 0.75 · C 1.32 / 1.76 · C++ 1.32 / 1.76 · Go 5.57 / 6.13 · Rust 1.55 / 2.11 · C# 11.63 / 12.63](docs/assets/native-run-rss.svg)

### 可执行文件大小 · KiB

![100K / 1M · Jalium 2.61 / 2.62 · C 76.80 / 731.98 · C++ 78.16 / 746.63 · Go 2,452.85 / 3,728.52 · Rust 10,096.52 / 10,544.52 · C# 1,481.25 / 2,633.25](docs/assets/native-size.svg)

耗时和峰值内存分别取 3 次构建、35 次运行的中位数。运行包含启动、读写和退出。RSS 取单个进程的最高值，不累加并发进程。文件大小不含共享库。结论仅适用于本组负载。

[测试方法与复测步骤](docs/native-scale.md) · [构建汇总](docs/native-scale-summary.jsonl) · [运行复测汇总](docs/native-runtime-summary.jsonl) · [测试源码](benchmarks/native_scale.py)

## 大型项目构建性能

以下历史测试在 Apple M6、16 GiB 内存、macOS 27.4 ARM64 上完成。四类合成工程分别模拟标量更新（`project`）、对象更新（`objects`）、联动更新（`proposals`）和视频剪辑（`reels`）。

### 100,022 行 · 命令行完整构建耗时

每根柱表示 100 次构建的中位数。工程清单包含 22 个文件，从启动 `jal build` 计时到写出可执行文件并退出，未清空系统文件缓存。

![Dev / Release · ms · project 24.473 / 24.341 · objects 26.773 / 26.458 · proposals 27.260 / 26.948 · reels 37.044 / 37.150](docs/assets/cli-100k.svg)

加上按目录构建的 124 次，**924 次构建中最慢为 49.540 ms**。每次产物均与直接调用编译器的结果逐字节一致。

### 100 万行 · 全量编译

每根柱取对应输出目标下开发版编译 **7 次中最慢的一次**。这组测试使用另一版编译器，源码预载入内存，计时包含启动和接收完整产物，不含磁盘读写，不能与上图直接计算倍数。

![macOS ARM64 / Wasm · ms · project 135.959 / 127.883 · objects 174.058 / 176.677 · proposals 219.585 / 157.526 · reels 408.601 / 420.558](docs/assets/full-1m.svg)

### 100 万行 · 增量编译

每类工程分别取两种输出目标中最慢的局部修改和公共记录修改。常驻编译器完成了 112 次修改，每次都返回完整产物。局部修改最慢 **7.585 ms**，跨模块修改最慢 **44.207 ms**。

![Local / Shared record · ms · project 6.704 / 10.081 · objects 5.688 / 11.754 · proposals 3.969 / 11.317 · reels 7.585 / 44.207](docs/assets/edits-1m.svg)

### 100 万行 · 编译器峰值内存

仅统计编译器进程的峰值常驻内存（RSS），最高 **38.66 MiB**，超过十万行测试设定的 32 MiB 预算。

![macOS ARM64 / Wasm · MiB · project 34.05 / 33.95 · objects 34.11 / 33.95 · proposals 32.50 / 32.34 · reels 38.48 / 38.66](docs/assets/rss-1m.svg)

[命令行测量记录](docs/cpp.md#完整命令行) · [编译矩阵](docs/compile-matrix.jsonl) · [百万行数据与复测命令](docs/validation.md#当前百万行压力测试)

## 同一任务下的 Jalium 与 C++

两组各含 100,022 行 Jalium 源码的合成工程分别处理联动更新（`proposals`）和视频剪辑（`reels`）。图表取自 Apple M6、macOS ARM64 上每批 65,536 条请求的历史测试。C++20 使用 Apple Clang 21 和 `-O3 -mcpu=native`，每项取四种实现中的最优值。两图均为越低越好。

### 构建耗时 · ms

![Jalium / C++ · proposals 18.456 / 33.217 ms · reels 27.972 / 33.288 ms](docs/assets/build_ms.svg)

Jalium 构建耗时分别少 **44% 和 16%**。Jalium 的计时包含生成结果表，C++ 的表在计时前另行生成。

### 单次请求往返 · µs

![Jalium / C++ · proposals 4.083 / 4.041 µs · reels 4.250 / 4.000 µs](docs/assets/single_us.svg)

计入管道读写后，C++ 在两项测试中的往返耗时中位数都更低。较小的差异会受系统调度影响，结论仅适用于这两类任务。

[测试方法](docs/cpp.md) · [复测步骤](docs/cpp.md#复测) · [平台验收记录](docs/stdlib-m17.md)

## 继续阅读

[24 课编程入门](docs/jal-course.zh-CN.md) · [中文完整指南](GUIDE.zh-CN.md) · [语法手册](docs/language.md) · [标准库](docs/stdlib.md) · [应用示例](examples/phase2/README.md) · [编译器源码](compiler/self/) · [社区 17 关与 Kaula、C11 实测](benchmarks/community/README.md)
