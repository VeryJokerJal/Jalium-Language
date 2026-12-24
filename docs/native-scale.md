# Native builds at 100,000 and 1,000,000 lines

These measurements cover standalone executables. For a shared library or an object file linked into a C or C++ host, see the [native build guide](interop.md). Measure host startup, library loading and calls separately when comparing those builds.

This benchmark measures a generated single-file arithmetic workload. It exercises parsing, optimization, code generation and native linking. It does not measure a production application with dependencies, assets, generic types, or a large module graph. The adjacent macOS benchmarks in the README use other workloads and compiler revisions.

The repository includes medians, program hashes, fixed test inputs and charts. To check the six figures and README labels, run `python3 -IB benchmarks/native_scale_charts.py --summary-only`. The full `--check` option also compares every summary with the original local trial files. Restore those files before running the archival checks below.

## Runtime retest

The build time and build RSS figures use the [original build medians](native-scale-summary.jsonl). Runtime, runtime RSS and executable size use the [retest](native-runtime-summary.jsonl) on the same Linux ARM64 setup. The Linux ARM64 compiler SHA-256 for the retest is `0dc3f5fa0d720c3f1e61c5683a45c26cbdffb32e1755e2f4c31f7aaaf16d0c91`. The original compiler and binaries were rebuilt and verified against their archived hashes.

All six programs and the old Jalium binary ran in rotating order. Each combination had one warm-up and 35 timed processes. Every output was checked against the reference. The charts use `fixed` (the original permutation). The `fresh` trials used a new batch of 256 pseudorandom bytes per round. For the million-line program, the new and old Jalium medians were 0.137 and 8.149 ms with fixed input, 0.145 and 8.413 ms with fresh input. Each sample stores elapsed milliseconds and peak RSS in bytes.

The compiler combines the addition and XOR chain at compile time. The C++ chart uses the same generated operations as C. A [separate comparison](native-runtime-controls.jsonl) used a hand-written C++ compile-time table. On the million-line workload with random batches and persistent processes, median pipe round trips were 39.291 µs for Jalium and 39.542 µs for the table across 49 trials. These values exclude startup and cannot be compared directly to the process times in the charts.

## Processing 256 inputs

The [compiler](../compiler/self/54-scalar.jal) checks that each transformation is independent and that intermediate values have no observable side effects. For this workload the possible inputs are exactly the byte domain. The [native backend](../compiler/self/79-output-maps.jal) can store the decimal output for each byte in the program. A pipe read returns up to a bounded number of bytes. The program emits their lines **before** reading again. Neither the input order nor the length of the stream is known at compile time.

The following paired runs use the same source, earlier compiler, current compiler and [hand-written C++20 comparator](../benchmarks/scalar_table.cpp). C++ uses a compile-time table derived from the operations, unrolled output, `-O3`, LTO and the native CPU. On Linux it also uses a static entry point and direct system calls. On macOS it uses the standard process entry point and unbuffered POSIX I/O. The README uses generated C++ with `-O2`. Its measurements answer a different question.

Each cell is the median time for **all 256 results** in 101 trials. The fixed permutation covers all possible bytes. The random trials use a new batch with replacement on each round. Products rotate and reverse order. The Linux ARM64 (`scalar-comparison.jsonl`, local) and macOS ARM64 (`scalar-macos.jsonl`, local) files include individual measurements. These runs are independent of the README series.

| Host | Lines | Input | Old process (ms) | Jalium process (ms) | C++ table process (ms) | Jalium open pipe (µs) | C++ table open pipe (µs) |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Linux | 100,000 | Fixed | 0.836 | 0.080 | 0.080 | 14.792 | 14.375 |
| Linux | 100,000 | Random | 0.837 | 0.085 | 0.088 | 14.209 | 14.417 |
| Linux | 1,000,000 | Fixed | 5.421 | 0.084 | 0.085 | 14.792 | 14.916 |
| Linux | 1,000,000 | Random | 5.431 | 0.082 | 0.083 | 14.958 | 14.750 |
| macOS | 100,000 | Fixed | 1.826 | 1.164 | 1.239 | 3.209 | 3.750 |
| macOS | 100,000 | Random | 1.874 | 1.192 | 1.258 | 3.667 | 3.417 |
| macOS | 1,000,000 | Fixed | 6.504 | 1.195 | 1.250 | 4.000 | 4.250 |
| macOS | 1,000,000 | Random | 6.517 | 1.237 | 1.311 | 4.417 | 4.583 |

The process timer includes creation through exit. The empty program in the fixed series took 0.075 and 0.080 ms on Linux, 1.169 and 1.176 ms on macOS. These readings are shown without subtraction. The [open-pipe timer](../benchmarks/scalar_pipe.c) starts before sending the batch to a running program and stops on receipt of its last response byte. Only one request is in flight. Both measurements include scheduling and I/O. In the million-line fixed Linux process comparison, Jalium finished first against the C++ table in 54 of 101 trials. Its median was 84.291 µs, compared with 84.792 µs for the C++ table. The small differences can change direction between runs.

The harness checks empty input, a request and response for every individual byte with the pipe still open, every timed response and EOF. It also runs nine fresh 8,192-byte streams per size to exercise multiple reads. The 256-byte timing excludes those extra tests.

### Speedup after startup

The same 101 paired trials also measure the old Jalium program on an open pipe. The first three timing columns below use microseconds per batch of **256**. The speedup is a ratio of medians. The final column compares each round with its own baseline, with identical inputs in the same order. The old program reads and writes one byte or line at a time. The current program sends every line from the available batch in one write when the OS accepts it.

| Host | Lines | Input | Old median | Current median | Current p95 | Speedup | Rounds ≥ 100× |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Linux | 100,000 | Fixed | 835.208 | 14.792 | 23.542 | 56.46× | 0 / 101 |
| Linux | 100,000 | Random | 832.333 | 14.209 | 20.792 | 58.58× | 0 / 101 |
| Linux | 1,000,000 | Fixed | 5367.959 | 14.792 | 20.625 | 362.90× | 101 / 101 |
| Linux | 1,000,000 | Random | 5363.083 | 14.958 | 18.125 | 358.54× | 101 / 101 |
| macOS | 100,000 | Fixed | 657.208 | 3.209 | 10.084 | 204.80× | 89 / 101 |
| macOS | 100,000 | Random | 666.458 | 3.667 | 43.750 | 181.74× | 84 / 101 |
| macOS | 1,000,000 | Fixed | 5118.292 | 4.000 | 10.083 | 1279.57× | 100 / 101 |
| macOS | 1,000,000 | Random | 5133.208 | 4.417 | 15.292 | 1162.15× | 100 / 101 |

After startup, 402 of the 404 million-line pairs and 173 of the 404 hundred-thousand-line pairs reached 100×. New processes and the separate [23,688-byte stateful workload](../benchmarks/README.md) have different costs.

## Independent six-language replay

The [35-round replay](native-retest-summary.jsonl) rotates all six generated executables and the original Jalium program. Response times below include the entire process. Each row covers 35 batches of 256 inputs. All figures are milliseconds. A ratio divides the generated C++ median by the Jalium median.

| Lines | Batch | Jalium median | Jalium p95 | Old Jalium median | C++ median | Ratio |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 100,000 | Fixed | 0.0853 | 0.1228 | 0.8298 | 0.5515 | 6.47× |
| 100,000 | Fresh | 0.0829 | 0.1098 | 0.8355 | 0.5459 | 6.58× |
| 1,000,000 | Fixed | 0.0946 | 0.1375 | 5.4935 | 3.9413 | 41.67× |
| 1,000,000 | Fresh | 0.0930 | 0.1260 | 5.5149 | 3.9640 | 42.64× |

The current program finished first among the seven executables in 140 of 140 rounds. Its median peak RSS was 790,528 bytes in all four cases. The hand-written C++ table has its own comparison above.

![Whole-process time, 256 inputs in fixed order. The final row is Jalium at revision 26ff1f4.](assets/native-run-256.svg)

Run `python3 -IB benchmarks/native_scale_charts.py --batch` to regenerate just this plot. Each column has its own linear scale. The README charts retain their original samples.

The [new seven-trial replay](native-scale-current-summary.jsonl) uses the original [script](../benchmarks/native_scale.py) without changing a line of the generated programs. The two Linux Jalium executables match the 35-trial retest and the 101-trial comparison byte for byte. Each column below includes process launch, 256 inputs, decimal output and exit. Do not pool the three series. For example, the host can schedule newly launched processes quite differently across runs.

| Program | 100,000 lines (ms) | 1,000,000 lines (ms) |
| --- | ---: | ---: |
| Jalium | 0.089 | 0.112 |
| C | 0.565 | 3.940 |
| C++ | 1.152 | 3.914 |
| Go | 1.292 | 5.074 |
| Rust | 0.880 | 4.356 |
| C# NativeAOT | 2.634 | 12.863 |

Median full release builds took 5.430 and 24.605 ms for Jalium. The largest observed build RSS of the three runs was 13.13 and 25.34 MiB. These programs have highly repetitive arithmetic. Other projects can cost more to compile.

The [initial seven-trial run](native-scale-summary.jsonl) measured 1.208167 and 7.371709 ms. The source, fixed input and expected output match this seven-trial replay. The ratios of the original and current process medians are 13.54× and 65.70×. In the 35-round fixed comparison with the old executable running on the same host in the same rotation, the corresponding ratios are 9.73× and 58.08×. Measurements from different runs are sensitive to scheduling. For example, generated C++ at 100,000 lines took 1.15175 ms in the seven-trial replay and 0.5515 ms in the 35-round replay.

The simulator trace below counts user instructions on Linux ARM64 for the fixed 256-byte batch in one successful read. The new path writes a batch and checks for EOF. It spends additional stack space on the input and decimal output. The image sizes include the result tables.

| Lines | Compiler | ELF bytes | Instructions | I/O transfers | Register moves | Peak stack bytes |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 26ff1f4 | 102,664 | 6,563,089 | 513 | 2,185,217 | 16 |
| 100,000 | Current | 2,672 | 890 | 3 | 7 | 2,512 |
| 1,000,000 | 26ff1f4 | 1,021,496 | 65,370,129 | 513 | 21,793,281 | 16 |
| 1,000,000 | Current | 2,680 | 893 | 3 | 7 | 2,720 |

## Original build environment

- Apple M6 host, Docker Linux ARM64, Debian forky/sid, Linux 7.0.14-linuxkit, 8,124,256 KiB guest memory. Shared machine, no core pinning or cache flush.
- Jalium [26ff1f4, now 1b7e036](https://github.com/VeryJokerJal/Jalium-Language/tree/1b7e03645306cf4c9674117a609f74df72986f13), rebuilt from the checked-in seed with two self-hosting passes. Linux ARM64 compiler SHA-256 `aac0e8d77642c72507bc701652ef51bd91a0fb2f6098ea6d6ab491f5d7d8472f`.
- GCC and G++ 16.2.0 (Debian 16.2.0-9), Go 1.27.5 linux/arm64. [Commands and medians](native-scale-summary.jsonl) include source and binary hashes. The C and C++ programs deliberately use the same C-compatible source.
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

The commands below run the original seven-trial protocol. Use the compiler from the recorded revision to reproduce the historical builds. The paired comparisons used the sources in this tree with Linux ARM64 compiler SHA-256 `396eb9ec4eddcd48c0f8844166049af8c272a3076db195657b2819e1d181588b` and macOS ARM64 compiler SHA-256 `4979b1f35d3048450db4e4e0695dbc7ee89a2f0f7a436cf1a56398fbe78ad091`. Both Linux benchmark images still match the earlier 35-trial retest byte for byte. Regenerating the charts from the saved records requires only Python.

Use a Linux ARM64 checkout of the compiler revision above with these benchmark files, Python 3.11+, Bash, GCC, G++, Go, rustc, the .NET 10 SDK with Linux ARM64 NativeAOT packs and the [bootstrap prerequisites](bootstrap.md). Run from the repository root. Use a scratch checkout for reproducing the exact revision.

```sh
./bootstrap/self
python3 benchmarks/native_scale.py > native-scale-run.jsonl
```

To rerun only the two additional languages, use `python3 benchmarks/native_scale.py --languages Rust 'C#'`. Add `--lines 100000` or `--lines 1000000` to select one size.

For a fresh 35-run comparison on Linux ARM64 use the [rotation harness](../benchmarks/native_retest.py). Each program is built once. It receives the same input as every other program on that round. Every mode has its own warm-up. The saved 35-run series does not contain the historical random seeds. This replay uses seeds 62001 through 62035 for the measured fresh batches, matching the first 35 rounds of the paired test.

```sh
python3 -IB benchmarks/native_retest.py --previous /path/to/old/bin/jalc --rounds 35
```

Each line contains one language and scale. Timing arrays store pairs of elapsed milliseconds and peak RSS bytes. To regenerate the README figures from the checked-in samples, run the following command.

```sh
python3 benchmarks/native_scale_charts.py
```

### Replay the paired comparison

On Linux ARM64 or macOS ARM64, supply the matching native compiler from a separate build of `26ff1f4`. Omit `--previous` for just the current compiler and the C++ table. The harness checks the old compiler hash before using it.

```sh
python3 -IB benchmarks/scalar_compare.py --previous /path/to/old/bin/jalc --rounds 101 --long-rounds 9
```

To validate both saved comparisons in strict mode, use the compiler revision recorded above and run `./bootstrap/self` and `./bootstrap/cross` there. The `--current` flag checks the local compiler hashes even if a later compiler produces identical application images. For the separate 23,688-byte workloads measured with the latest compiler see the [dynamic benchmark report](../benchmarks/README.md#每条-23688-字节的动态工程). These checks regenerate source text, test inputs and reference outputs, match executable hashes, check the order of every trial, and recompute statistics. The profile counts instructions in the ISA simulator. It also checks the full output of each native image.

```sh
python3 -IB benchmarks/native_scale_charts.py --check
python3 -IB benchmarks/scalar_compare.py --current --summary --check docs/scalar-comparison.jsonl \
  --chart docs/native-scale-current.jsonl --previous-chart docs/native-scale.jsonl
python3 -IB benchmarks/scalar_compare.py --current --summary --check docs/scalar-macos.jsonl
node benchmarks/scalar_profile.mjs
node benchmarks/scalar_profile.mjs --layouts
node benchmarks/scalar_profile.mjs --imports
node benchmarks/scalar_profile.mjs --stress
```
