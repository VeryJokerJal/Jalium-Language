<div align="center">

<img src="docs/assets/jalium.svg" width="112" height="112" alt="Jalium" />

# Jalium Language

**Write the rule once. Choose what to solve for at each edit.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

</div>

Jalium is an experimental, self-hosting language for native programs and WebAssembly. Its compiler is written in Jalium and rebuilds itself from a small machine-code seed.

## One clip, three edits

A clip starts at tick 100 and lasts 15 frames of 4 ticks each. Its end must stay at **160**. With hand-written setters, each operation needs its own inverse calculation. In Jalium, `keep` states the invariant and `?` marks the field to compute.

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

After trimming to 112, the clip has 12 frames. From there, `resize(8)` moves the start to 128, while `retime(8)` keeps the start and changes each frame to 6 ticks. A cut at 113 would leave a partial frame. The edit fails with code 41 and leaves the clip unchanged.

## Run from source

From the repository root, bootstrap once and run the examples.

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
[clip.jal](examples/clip.jal) → `12 15 128 6 41 112 8 6` (one value per line)

## Native interop

Use `extern` to call C and `extern "C++"` to call global C++ functions. Mark Jalium functions with `export` to call them from C, C++ or C# via the C ABI. See the [examples](examples/interop/) and [build and type guide (Chinese)](docs/interop.md).

On macOS or Linux, prepare the system C/C++ toolchain and run `./bootstrap/sdk` once from the repository root. Then run the command below. C sums three bytes to 21 and C++ doubles the result to print `42`.

```sh
./jal run examples/interop/call.jal --link examples/interop/sum.c --link examples/interop/scale.cpp
```

Build [exports.jal](examples/interop/exports.jal) with `--shared --header` to generate a library and a C header. The [C# sample](examples/interop/csharp/Program.cs) loads the library through P/Invoke.

## Platform support

| Platform | Target | UI and verification scope |
| --- | --- | --- |
| macOS | ARM64 · x64 | Mach-O · Metal |
| Windows | ARM64 · x64 | PE · DirectX 12 |
| Linux | ARM64 · x64 | ELF · Vulkan · GTK 4¹ |
| Web | WebAssembly | In-browser compilation, software rendering on Canvas 2D |
| iOS · iPadOS | Samples | Simulator only |
| Android | Samples | ARM64 emulator, x64 packaging and signing checks only |

¹ Linux widget samples require GTK 4. Desktop rows list compiler outputs. Some tests use emulation. Mobile samples still need physical device testing and store review.

## Native builds at 100K and 1M lines

**Jalium · C · C++ · Go · Rust · C# (NativeAOT)** — Linux ARM64 on Apple M6. All six programs processed the same 256 input bytes and matched every expected result. These are synthetic single-file projects with 400 or 4,000 functions performing additions and XOR operations.

Jalium processed 256 inputs in **0.135 ms at 100K lines and 0.137 ms at 1M lines**. Its compiler combines this chain of additions and XORs at compile time. A separate hand-tuned C++ lookup table achieved similar times. **Compare bars within each column**. The scales differ. Lower values are better.

Rust uses `rustc -O`. C# uses .NET 10 NativeAOT, including native linking in the build time. Sizes reflect each toolchain’s default executable, excluding separate debug files.

### Build time · ms

![100K / 1M · Jalium 14.07 / 99.88 · C 666.19 / 8,515.93 · C++ 893.94 / 9,988.76 · Go 245.97 / 1,927.28 · Rust 1,648.46 / 25,073.71 · C# 7,541.66 / 30,831.85](docs/assets/native-build.svg)

### Peak build RSS · MiB

![100K / 1M · Jalium 13.38 / 25.59 · C 170.60 / 1,091.24 · C++ 256.23 / 1,329.87 · Go 122.38 / 831.28 · Rust 337.03 / 1,746.62 · C# 511.23 / 2,754.06](docs/assets/native-build-rss.svg)

### Runtime for 256 inputs · ms

The two build charts retain the original measurements. Runtime, peak runtime RSS and executable size below use the rebuilt programs, including a local Jalium compiler (`0dc3f5fa`) whose changes have not been published.

![100K / 1M · Jalium 0.135 / 0.137 · C 0.638 / 4.336 · C++ 0.665 / 4.363 · Go 1.374 / 5.900 · Rust 0.955 / 6.045 · C# 3.494 / 14.074](docs/assets/native-run.svg)

### Peak runtime RSS · MiB

![100K / 1M · Jalium 0.75 / 0.75 · C 1.32 / 1.76 · C++ 1.32 / 1.76 · Go 5.57 / 6.13 · Rust 1.55 / 2.11 · C# 11.63 / 12.63](docs/assets/native-run-rss.svg)

### Executable size · KiB

![100K / 1M · Jalium 2.61 / 2.62 · C 76.80 / 731.98 · C++ 78.16 / 746.63 · Go 2,452.85 / 3,728.52 · Rust 10,096.52 / 10,544.52 · C# 1,481.25 / 2,633.25](docs/assets/native-size.svg)

Medians of 3 builds and 35 runs. Runtime includes startup, I/O and exit. Peak RSS uses the largest process, without summing concurrent processes. File sizes exclude shared libraries. These results describe this workload only.

[Method and reproduction](docs/native-scale.md) · [Build samples](docs/native-scale.jsonl) · [Runtime samples](docs/native-runtime.jsonl) · [Benchmark code](benchmarks/native_scale.py)

## Building large projects

These archived tests used an Apple M6 with 16 GiB of RAM on macOS 27.4 ARM64. Four synthetic workloads cover scalar updates (`project`), object updates (`objects`), linked edits (`proposals`) and video edits (`reels`).

### 100,022 lines · End-to-end build time

Median of 100 builds per bar, from launching `jal build` to writing the executable and exiting. Each manifest lists 22 files. The OS file cache was not cleared.

![Dev / Release · ms · project 24.473 / 24.341 · objects 26.773 / 26.458 · proposals 27.260 / 26.948 · reels 37.044 / 37.150](docs/assets/cli-100k.svg)

Including 124 directory builds, **the slowest of 924 builds took 49.540 ms**. Each output matched the direct compiler output byte for byte.

### 1 million lines · Full compilation

Each bar shows the **slowest of seven** development builds per output target. This separate compiler revision reads source from memory. Timing includes startup and collecting the output, excluding disk reads and writes. The CLI timings above include disk I/O.

![macOS ARM64 / Wasm · ms · project 135.959 / 127.883 · objects 174.058 / 176.677 · proposals 219.585 / 157.526 · reels 408.601 / 420.558](docs/assets/full-1m.svg)

### 1 million lines · Incremental compilation

For each workload, the bars show the slowest local edit and shared record change across both targets. The resident compiler returned the complete output for all 112 edits. Local edits peaked at **7.585 ms** and shared edits at **44.207 ms**.

![Local / Shared record · ms · project 6.704 / 10.081 · objects 5.688 / 11.754 · proposals 3.969 / 11.317 · reels 7.585 / 44.207](docs/assets/edits-1m.svg)

### 1 million lines · Peak compiler memory

Peak resident memory (RSS) of the compiler process alone reached **38.66 MiB**. This exceeds the 32 MiB budget set for the smaller 100,000-line test.

![macOS ARM64 / Wasm · MiB · project 34.05 / 33.95 · objects 34.11 / 33.95 · proposals 32.50 / 32.34 · reels 38.48 / 38.66](docs/assets/rss-1m.svg)

[CLI measurements](docs/cpp.md#完整命令行) · [Build samples](docs/performance.json) · [Million-line results and reproduction steps](docs/validation.md#当前百万行压力测试)

## Jalium and C++ on the same workloads

Two synthetic projects of 100,022 Jalium lines process linked edits (`proposals`) and clip edits (`reels`). The charts use the archived 65,536-request runs on Apple M6, macOS ARM64. Each metric uses the best of four C++20 implementations built with Apple Clang 21, `-O3 -mcpu=native`. Lower is better.

### Build time · ms

![Jalium / C++ · proposals 18.456 / 33.217 ms · reels 27.972 / 33.288 ms](docs/assets/build_ms.svg)

Jalium took **44% and 16% less time** to build. Jalium generated its tables during the build. C++ table generation ran separately before timing.

### Single-request round trip · µs

![Jalium / C++ · proposals 4.083 / 4.041 µs · reels 4.250 / 4.000 µs](docs/assets/single_us.svg)

C++ had lower median latency in both cases, including pipe I/O. Scheduling can affect small differences. These results apply to the two workloads only.

[Methodology](docs/cpp.md) · [Raw data](docs/performance.json) · [Platform tests](docs/stdlib-m17.md)

## Explore the project

[Full guide (Chinese)](GUIDE.zh-CN.md) · [Syntax](docs/language.md) · [Standard library](docs/stdlib.md) · [Applications](examples/phase2/README.md) · [Compiler source](compiler/self/) · [17 community tests with Kaula and C11 (Chinese)](benchmarks/community/README.md)
