# Native builds at 100,000 and 1,000,000 lines

These measurements cover standalone executables. For a shared library or an object file linked into a C or C++ host, see the [native build guide](interop.md). Measure host startup, library loading and calls separately when comparing those builds.

This benchmark measures a generated single-file arithmetic workload. It exercises parsing, optimization, code generation and native linking. It does not measure a production application with dependencies, assets, generic types, or a large module graph. The adjacent macOS benchmarks in the README use other workloads and compiler revisions.

## Runtime retest

The build time and build RSS figures use the [original samples](native-scale.jsonl). Runtime, runtime RSS and executable size use the [retest](native-runtime.jsonl) on the same Linux ARM64 setup. The retest used a local Jalium compiler built from unpublished sources. Its SHA-256 is `0dc3f5fa0d720c3f1e61c5683a45c26cbdffb32e1755e2f4c31f7aaaf16d0c91`. The original compiler and binaries were rebuilt and verified against their archived hashes.

All six programs and the old Jalium binary ran in rotating order. Each combination had one warm-up and 35 timed processes. Every output was checked against the reference. The charts use `fixed` (the original permutation). The `fresh` trials used a new batch of 256 pseudorandom bytes per round. For the million-line program, the new and old Jalium medians were 0.137 and 8.149 ms with fixed input, 0.145 and 8.413 ms with fresh input. Each sample stores elapsed milliseconds and peak RSS in bytes.

The compiler combines the addition and XOR chain at compile time. The C++ chart uses the same generated operations as C. A [separate comparison](native-runtime-controls.jsonl) used a hand-written C++ compile-time table. On the million-line workload with random batches and persistent processes, median pipe round trips were 39.291 µs for Jalium and 39.542 µs for the table across 49 trials. These values exclude startup and cannot be compared directly to the process times in the charts.

## Original build environment

- Apple M6 host, Docker Linux ARM64, Debian forky/sid, Linux 7.0.14-linuxkit, 8,124,256 KiB guest memory. Shared machine, no core pinning or cache flush.
- Jalium [26ff1f4](https://github.com/VeryJokerJal/Jalium-Language/tree/26ff1f4), rebuilt from the checked-in seed with two self-hosting passes. Linux ARM64 compiler SHA-256 `aac0e8d77642c72507bc701652ef51bd91a0fb2f6098ea6d6ab491f5d7d8472f`.
- GCC and G++ 16.2.0 (Debian 16.2.0-9), Go 1.27.5 linux/arm64. [Commands and samples](native-scale.jsonl) include source and binary hashes. The C and C++ programs deliberately use the same C-compatible source.
- Rust 1.99.1 with `rustc -O` and C# with .NET SDK 10.0.404, NativeAOT 10.0.15 and GCC as the linker driver. These two languages were measured later in the same container. The original four measurements are preserved.
- C# uses a file-based `dotnet publish` with build servers disabled and the required runtime packs cached. The timer includes project evaluation, restore, managed compilation, native compilation and linking. The measured program runs directly without launching `dotnet`.

## What each program does

Each generated file has exactly 100,000 or 1,000,000 nonblank lines, with 400 or 4,000 functions. Every input byte flows through the entire function chain. Of 98,797 or 987,997 updates, every 32nd uses XOR and the rest add a bounded constant. Values fit in 32 bits. Optimizers can combine adjacent additions. Line count does not indicate the number of instructions executed.

After compilation, the harness sends a reproducible permutation of all 256 byte values on standard input. Every process must print 256 decimal results in order. A Python reference combines runs of additions and verifies the entire output byte for byte. The scripts abort on mismatches or failed commands. In the original run, the first two builds measure build cost only. The third produces the executable used for verification, runtime and size.

## Reading the charts

- **Build time** is the median of three separate release builds in fresh directories, including process launch, reading source, emitting the executable and exiting. Source generation, bootstrap and toolchain installation are excluded. Standard library and OS caches can be warm. Go uses its normal build cache. This measures a new application build, not a clean-room toolchain rebuild.
- **Runtime** is the median of 35 fresh processes after one discarded warm-up. It includes process launch, the full 256-input batch, I/O, formatting and exit. At short durations, startup and scheduling can dominate. It is not an isolated arithmetic throughput measurement.
- **Memory** is the median of per-trial peak RSS values from Linux `wait4` in MiB. The [meter](../benchmarks/native_scale_meter.c) forks from a small process to avoid charging Python's large source buffers to each child. RSS reflects the largest observed process including waited-for children, not concurrent memory summed across the process tree. Fork overhead can affect very small readings.
- **File size** counts bytes of the final ELF file divided by 1,024, with default symbols and linking for each command. No manual stripping. Shared libraries are excluded. Go and NativeAOT include runtime code. C# size counts only the published ELF, excluding the separate `.dbg` symbols. File size is not total installation size.
- Each chart column has its own linear scale from zero to the largest value in that column. Use the numeric labels to compare the two project sizes.

## Reproduce the original run and regenerate the charts

The commands below run the original seven-trial protocol. Recreating the newer compiler binary requires the unpublished source snapshot. Regenerating the charts from saved records requires only Python.

Use a Linux ARM64 checkout of the compiler revision above with these benchmark files, Python 3.11+, Bash, GCC, G++, Go, rustc, the .NET 10 SDK with Linux ARM64 NativeAOT packs and the [bootstrap prerequisites](bootstrap.md). Run from the repository root. Use a scratch checkout for reproducing the exact revision.

```sh
./bootstrap/self
python3 benchmarks/native_scale.py > native-scale-run.jsonl
```

To rerun only the two additional languages, use `python3 benchmarks/native_scale.py --languages Rust 'C#'`. Add `--lines 100000` or `--lines 1000000` to select one size.

Each line contains one language and scale. Timing arrays store pairs of elapsed milliseconds and peak RSS bytes. To regenerate the README figures from the checked-in samples, run the following command.

```sh
python3 benchmarks/native_scale_charts.py
```
