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

[Full guide (Chinese)](GUIDE.zh-CN.md) · [Syntax](docs/language.md) · [Standard library](docs/stdlib.md) · [Applications](examples/phase2/README.md) · [Compiler source](compiler/self/)
