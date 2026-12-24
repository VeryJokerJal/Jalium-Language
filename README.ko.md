<div align="center">

<img src="docs/assets/jalium.svg" width="112" height="112" alt="Jalium" />

# Jalium Language

**규칙은 한 번만 쓰고, 편집할 때마다 구할 값을 선택하세요.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

</div>

Jalium은 네이티브 프로그램과 WebAssembly를 위한 실험적 범용 언어입니다. Jalium으로 작성한 컴파일러는 작은 기계어 시드에서 출발해 자기 자신을 다시 빌드합니다.

## 클립 하나를 편집하는 세 가지 방법

100틱에서 시작하는 15프레임짜리 영상에서 한 프레임은 4틱입니다. 편집 후에도 끝점은 **160**이어야 합니다. 변경 메서드를 직접 작성하면 연산마다 역산식을 따로 만들어야 합니다. Jalium에서는 `keep`으로 유지할 관계를 선언하고 계산할 필드에 `?`를 붙입니다.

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

112까지 자르면 12프레임이 남습니다. 여기서 `resize(8)`은 시작점을 128로 옮기고, `retime(8)`은 시작점을 유지한 채 프레임당 길이를 6틱으로 바꿉니다. 113에서 자르면 프레임 수가 정수로 나누어떨어지지 않아 오류 41을 반환하고 원래 값을 유지합니다.

## 소스에서 실행하기

저장소 루트에서 처음 한 번 부트스트랩한 뒤 예제를 실행하세요.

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
[clip.jal](examples/clip.jal) → `12 15 128 6 41 112 8 6` (한 줄에 값 하나씩 출력)

## 네이티브 연동

`extern`으로 C 함수를, `extern "C++"`로 C++ 전역 함수를 호출합니다. macOS 또는 Linux에서 C/C++ 컴파일러를 준비하고 처음에는 저장소 루트에서 `./bootstrap/sdk`를 실행합니다. 다음 명령을 실행하면 C가 구한 합계 21을 C++가 두 배로 늘려 `42`를 출력합니다.

```sh
./jal run examples/interop/call.jal --link examples/interop/sum.c --link examples/interop/scale.cpp
```

[exports.jal](examples/interop/exports.jal)에서 `export`로 공개한 함수는 C ABI를 따릅니다. `--shared`로 공유 라이브러리를 만들고 `--header`로 C/C++ 헤더를 생성합니다. [C# 예제](examples/interop/csharp/Program.cs)는 P/Invoke를 사용합니다. [빌드 방법과 타입 대응표(중국어)](docs/interop.md)

## 플랫폼 지원

| 플랫폼 | 대상 | UI 및 검증 범위 |
| --- | --- | --- |
| macOS | ARM64 · x64 | Mach-O · Metal |
| Windows | ARM64 · x64 | PE · DirectX 12 |
| Linux | ARM64 · x64 | ELF · Vulkan · GTK 4¹ |
| Web | WebAssembly | 브라우저 내 컴파일, 소프트웨어 렌더링 후 Canvas 2D로 표시 |
| iOS · iPadOS | 예제 | 시뮬레이터에서만 검증 |
| Android | 예제 | ARM64 에뮬레이터, x64는 패키징과 서명만 확인 |

¹ Linux 위젯 예제에는 GTK 4가 필요합니다. 데스크톱 항목은 컴파일 대상이며 일부 테스트에는 명령어 에뮬레이션을 사용했습니다. 모바일 실기기 검증과 스토어 심사는 남아 있습니다.

## 10만 줄과 100만 줄 네이티브 프로그램 비교

**Jalium · C · C++ · Go · Rust · C# (NativeAOT)** — Apple M6의 Linux ARM64 컨테이너에서 여섯 언어에 같은 256바이트를 입력했고 모든 출력이 기대값과 일치했습니다. 단일 파일로 만든 합성 프로젝트에서 함수 400개 또는 4,000개가 덧셈과 XOR 연산을 수행합니다.

Jalium이 입력 256개를 처리하는 데 10만 줄에서는 **0.135 ms**, 100만 줄에서는 **0.137 ms**가 걸렸습니다. 컴파일러가 연속된 덧셈과 XOR 연산을 컴파일 시점에 합칩니다. 별도로 측정한 C++ 수동 조회 테이블 구현도 비슷한 시간을 기록했습니다. **열마다 척도가 다르므로** 열 간 비교는 숫자를 기준으로 하세요. 다섯 지표 모두 낮을수록 좋습니다.

Rust는 `rustc -O`, C#은 .NET 10 NativeAOT로 빌드했으며 네이티브 링크 시간도 포함했습니다. 크기는 각 도구가 기본으로 생성한 실행 파일만 측정하고 별도 디버그 파일은 제외했습니다.

### 전체 빌드 시간 · ms

![100K / 1M · Jalium 14.07 / 99.88 · C 666.19 / 8,515.93 · C++ 893.94 / 9,988.76 · Go 245.97 / 1,927.28 · Rust 1,648.46 / 25,073.71 · C# 7,541.66 / 30,831.85](docs/assets/native-build.svg)

### 빌드 시 최대 메모리 · MiB

![100K / 1M · Jalium 13.38 / 25.59 · C 170.60 / 1,091.24 · C++ 256.23 / 1,329.87 · Go 122.38 / 831.28 · Rust 337.03 / 1,746.62 · C# 511.23 / 2,754.06](docs/assets/native-build-rss.svg)

### 입력 256개 처리 시간 · ms

위 두 빌드 그래프는 기존 측정값입니다. 아래 실행 시간, 실행 시 최대 메모리, 파일 크기는 다시 빌드한 프로그램에서 측정했습니다. Jalium은 아직 공개하지 않은 로컬 컴파일러(`0dc3f5fa`)를 사용했습니다.

![100K / 1M · Jalium 0.135 / 0.137 · C 0.638 / 4.336 · C++ 0.665 / 4.363 · Go 1.374 / 5.900 · Rust 0.955 / 6.045 · C# 3.494 / 14.074](docs/assets/native-run.svg)

### 실행 시 최대 메모리 · MiB

![100K / 1M · Jalium 0.75 / 0.75 · C 1.32 / 1.76 · C++ 1.32 / 1.76 · Go 5.57 / 6.13 · Rust 1.55 / 2.11 · C# 11.63 / 12.63](docs/assets/native-run-rss.svg)

### 실행 파일 크기 · KiB

![100K / 1M · Jalium 2.61 / 2.62 · C 76.80 / 731.98 · C++ 78.16 / 746.63 · Go 2,452.85 / 3,728.52 · Rust 10,096.52 / 10,544.52 · C# 1,481.25 / 2,633.25](docs/assets/native-size.svg)

빌드 3회와 실행 35회의 중앙값입니다. 실행 시간에는 시작, 입출력, 종료가 포함됩니다. RSS는 개별 프로세스의 최댓값이며 동시 실행 프로세스를 합산하지 않습니다. 파일 크기에서 공유 라이브러리는 제외합니다. 결과는 이 작업에만 해당합니다.

[측정 방법 및 재현 절차](docs/native-scale.md) · [빌드 데이터](docs/native-scale.jsonl) · [실행 재측정 데이터](docs/native-runtime.jsonl) · [벤치마크 코드](benchmarks/native_scale.py)

## 대규모 프로젝트 빌드 성능

Apple M6, 메모리 16 GiB, macOS 27.4 ARM64에서 측정한 기록입니다. 합성 프로젝트 네 가지는 스칼라 업데이트(`project`), 객체 업데이트(`objects`), 연동 업데이트(`proposals`), 영상 편집(`reels`)을 다룹니다.

### 100,022줄 · 명령 실행부터 빌드 완료까지

막대마다 파일 22개를 나열한 매니페스트로 100회 빌드한 중앙값을 표시합니다. `jal build` 실행부터 실행 파일을 쓰고 종료할 때까지 측정했습니다. OS 파일 캐시는 비우지 않았습니다.

![Dev / Release · ms · project 24.473 / 24.341 · objects 26.773 / 26.458 · proposals 27.260 / 26.948 · reels 37.044 / 37.150](docs/assets/cli-100k.svg)

디렉터리로 빌드한 124회를 포함해 **총 924회 중 최장 시간은 49.540 ms**였습니다. 모든 결과가 컴파일러를 직접 호출한 출력과 바이트 단위로 일치했습니다.

### 100만 줄 · 전체 컴파일

각 막대는 대상별 개발 빌드 **7회 중 최장 시간**입니다. 다른 버전의 컴파일러로 소스를 메모리에 미리 올린 뒤 시작부터 전체 출력 수신까지 측정했습니다. 디스크 입출력을 제외하므로 위 그래프와 직접 비교할 수 없습니다.

![macOS ARM64 / Wasm · ms · project 135.959 / 127.883 · objects 174.058 / 176.677 · proposals 219.585 / 157.526 · reels 408.601 / 420.558](docs/assets/full-1m.svg)

### 100만 줄 · 증분 컴파일

프로젝트별로 두 대상에서 가장 오래 걸린 시간을 표시합니다. 상주 컴파일러는 112회 수정 모두 전체 결과를 반환했습니다. 지역 수정은 최대 **7.585 ms**, 공유 레코드 변경은 최대 **44.207 ms**였습니다.

![Local / Shared record · ms · project 6.704 / 10.081 · objects 5.688 / 11.754 · proposals 3.969 / 11.317 · reels 7.585 / 44.207](docs/assets/edits-1m.svg)

### 100만 줄 · 컴파일러 최대 메모리 사용량

컴파일러 프로세스만 측정한 최대 상주 메모리(RSS)는 **38.66 MiB**로, 10만 줄 테스트에 설정한 32 MiB 목표를 넘었습니다.

![macOS ARM64 / Wasm · MiB · project 34.05 / 33.95 · objects 34.11 / 33.95 · proposals 32.50 / 32.34 · reels 38.48 / 38.66](docs/assets/rss-1m.svg)

[명령줄 측정 기록](docs/cpp.md#完整命令行) · [빌드 원본 데이터](docs/performance.json) · [100만 줄 측정 결과 및 재현 방법](docs/validation.md#当前百万行压力测试)

## 같은 작업으로 비교한 Jalium과 C++

각각 Jalium 코드 100,022줄로 구성된 합성 프로젝트에서 연동 업데이트(`proposals`)와 영상 편집(`reels`)을 비교했습니다. Apple M6, macOS ARM64에서 배치당 요청 65,536건을 처리한 기존 측정값입니다. C++20은 Apple Clang 21의 `-O3 -mcpu=native`로 빌드한 네 가지 구현 중 지표별 최솟값을 사용했습니다. 두 그래프 모두 낮을수록 빠릅니다.

### 빌드 시간 · ms

![Jalium / C++ · proposals 18.456 / 33.217 ms · reels 27.972 / 33.288 ms](docs/assets/build_ms.svg)

Jalium의 빌드 시간은 각각 **44%, 16% 짧았습니다**. Jalium은 테이블 생성 시간을 포함했고 C++은 측정 전에 테이블을 생성했습니다.

### 단일 요청 왕복 시간 · µs

![Jalium / C++ · proposals 4.083 / 4.041 µs · reels 4.250 / 4.000 µs](docs/assets/single_us.svg)

파이프 입출력을 포함한 왕복 시간 중앙값은 두 작업 모두 C++이 더 낮았습니다. 작은 차이는 시스템 스케줄링에 따라 달라질 수 있습니다. 이 결과는 두 작업에만 해당합니다.

[측정 방법](docs/cpp.md) · [원본 데이터](docs/performance.json) · [플랫폼별 검증](docs/stdlib-m17.md)

## 더 알아보기

[상세 가이드(중국어)](GUIDE.zh-CN.md) · [문법](docs/language.md) · [표준 라이브러리](docs/stdlib.md) · [앱 예제](examples/phase2/README.md) · [컴파일러 소스](compiler/self/) · [커뮤니티 테스트 17종과 Kaula·C11 비교(중국어)](benchmarks/community/README.md)
