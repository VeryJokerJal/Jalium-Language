<div align="center">

<img src="docs/assets/jalium.svg" width="112" height="112" alt="Jalium" />

# Jalium Language

**ルールは一度だけ書き、編集のたびに求める値を選ぶ。**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

</div>

Jalium はネイティブプログラムと WebAssembly 向けの実験的な汎用言語です。Jalium で書かれたコンパイラは、小さな機械語のシードから自身を再構築できます。

## 1 つのクリップに 3 通りの編集

開始位置が 100、全 15 フレーム、各 4 ティックの動画を編集します。終了位置は **160** に固定します。更新処理を個別に書くと、操作ごとに式を逆算する必要があります。Jalium では `keep` で保つ関係を宣言し、求めるフィールドに `?` を置きます。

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

112 まで切り詰めると 12 フレーム残ります。ここで `resize(8)` は開始位置を 128 に移し、`retime(8)` は開始位置を保って 1 フレームを 6 ティックにします。113 で切ると端数が出るため、エラー 41 で編集を取り消し、元の値を保ちます。

## ソースから実行

リポジトリ直下で初回のみブートストラップを行い、サンプルを実行します。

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
[clip.jal](examples/clip.jal) → `12 15 128 6 41 112 8 6` (各値は別の行に出力)

## ネイティブ連携

`extern` で C 関数を、`extern "C++"` で C++ のグローバル関数を呼び出せます。macOS または Linux で C/C++ コンパイラを用意し、初回にリポジトリのルートで `./bootstrap/sdk` を実行します。次のコマンドを実行すると、C が求めた合計 21 を C++ が 2 倍し、`42` が表示されます。

```sh
./jal run examples/interop/call.jal --link examples/interop/sum.c --link examples/interop/scale.cpp
```

[exports.jal](examples/interop/exports.jal) の `export` 関数は C ABI で公開されます。`--shared` で共有ライブラリを、`--header` で C/C++ 用ヘッダーを生成できます。[C# の例](examples/interop/csharp/Program.cs) は P/Invoke を使います。[ビルド手順と型の対応表（中国語）](docs/interop.md)

## 対応プラットフォーム

| 環境 | ターゲット | UI と検証範囲 |
| --- | --- | --- |
| macOS | ARM64 · x64 | Mach-O · Metal |
| Windows | ARM64 · x64 | PE · DirectX 12 |
| Linux | ARM64 · x64 | ELF · Vulkan · GTK 4¹ |
| Web | WebAssembly | ブラウザ内でコンパイルし、ソフトウェア描画の結果を Canvas 2D に表示 |
| iOS · iPadOS | サンプル | シミュレータのみ |
| Android | サンプル | ARM64 はエミュレータ、x64 はパッケージと署名の確認のみ |

¹ Linux のウィジェット例には GTK 4 が必要です。デスクトップ欄はコンパイラの出力先を示し、一部のテストは命令エミュレーションで実施しています。モバイル実機とストア審査は未検証です。

## 10 万行と 100 万行のネイティブプログラム比較

**Jalium · C · C++ · Go · Rust · C# (NativeAOT)** — Apple M6 上の Linux ARM64 コンテナで、6 言語に同じ 256 バイトを入力し、すべての出力が期待値と一致しました。単一ファイルの合成プロジェクトで、400 または 4,000 個の関数が加算と排他的論理和を実行します。

Jalium が 256 件を処理する時間は、10 万行で **0.135 ms**、100 万行で **0.137 ms** でした。コンパイラは連続する加算と排他的論理和をコンパイル時にまとめます。別途測定した手書きの C++ テーブル参照版も同程度でした。 **列ごとに目盛りが異なる**ため、列をまたぐ比較には数値を使ってください。いずれも小さいほど良い値です。

Rust は `rustc -O`、C# は .NET 10 NativeAOT を使用し、ビルド時間にはネイティブリンクを含めました。サイズは各ツールチェーンが既定で出力する実行ファイルのみで、別のデバッグファイルは除きます。

### ビルド時間 · ms

![100K / 1M · Jalium 14.07 / 99.88 · C 666.19 / 8,515.93 · C++ 893.94 / 9,988.76 · Go 245.97 / 1,927.28 · Rust 1,648.46 / 25,073.71 · C# 7,541.66 / 30,831.85](docs/assets/native-build.svg)

### ビルド時のピークメモリ · MiB

![100K / 1M · Jalium 13.38 / 25.59 · C 170.60 / 1,091.24 · C++ 256.23 / 1,329.87 · Go 122.38 / 831.28 · Rust 337.03 / 1,746.62 · C# 511.23 / 2,754.06](docs/assets/native-build-rss.svg)

### 256 件の入力を処理する実行時間 · ms

上のビルド関連の 2 図は従来の測定値です。以下の実行時間、実行時ピークメモリ、ファイルサイズは再ビルドしたプログラムの測定値です。Jalium には未公開のローカルコンパイラ（`0dc3f5fa`）を使用しました。

![100K / 1M · Jalium 0.135 / 0.137 · C 0.638 / 4.336 · C++ 0.665 / 4.363 · Go 1.374 / 5.900 · Rust 0.955 / 6.045 · C# 3.494 / 14.074](docs/assets/native-run.svg)

### 実行時のピークメモリ · MiB

![100K / 1M · Jalium 0.75 / 0.75 · C 1.32 / 1.76 · C++ 1.32 / 1.76 · Go 5.57 / 6.13 · Rust 1.55 / 2.11 · C# 11.63 / 12.63](docs/assets/native-run-rss.svg)

### 実行ファイルのサイズ · KiB

![100K / 1M · Jalium 2.61 / 2.62 · C 76.80 / 731.98 · C++ 78.16 / 746.63 · Go 2,452.85 / 3,728.52 · Rust 10,096.52 / 10,544.52 · C# 1,481.25 / 2,633.25](docs/assets/native-size.svg)

ビルド 3 回、実行 35 回の中央値です。実行時間には起動、入出力、終了を含みます。RSS はプロセス単体の最大値で、並行するプロセスを合算していません。ファイルサイズは共有ライブラリを除きます。この結果は今回の処理に限られます。

[測定方法と再現手順](docs/native-scale.md) · [ビルドの測定値](docs/native-scale.jsonl) · [実行時の再測定データ](docs/native-runtime.jsonl) · [ベンチマークのソース](benchmarks/native_scale.py)

## 大規模プロジェクトのビルド性能

Apple M6、メモリ 16 GiB、macOS 27.4 ARM64 での測定記録です。合成プロジェクトはスカラー更新（`project`）、オブジェクト更新（`objects`）、連動更新（`proposals`）、動画編集（`reels`）の 4 種類です。

### 100,022 行 · コマンド実行からビルド完了まで

各棒は 22 ファイルのマニフェストを使った 100 回の中央値です。`jal build` の起動から実行ファイルの書き出しと終了までを計測し、OS のファイルキャッシュは消去していません。

![Dev / Release · ms · project 24.473 / 24.341 · objects 26.773 / 26.458 · proposals 27.260 / 26.948 · reels 37.044 / 37.150](docs/assets/cli-100k.svg)

ディレクトリ指定の 124 回を含む **全 924 回の最大値は 49.540 ms** でした。すべての出力がコンパイラを直接呼び出した結果とバイト単位で一致しました。

### 100 万行 · フルコンパイル

各棒は出力先ごとに開発版を **7 回コンパイルしたうちの最大値** です。別のコンパイラ版を使用し、ソースをメモリに事前に読み込みました。起動から出力の受信までを含み、ディスク入出力を除くため、上の図と直接比較できません。

![macOS ARM64 / Wasm · ms · project 135.959 / 127.883 · objects 174.058 / 176.677 · proposals 219.585 / 157.526 · reels 408.601 / 420.558](docs/assets/full-1m.svg)

### 100 万行 · 増分コンパイル

各プロジェクトで両ターゲットを通じた最大値を示します。常駐コンパイラは 112 回の変更すべてで出力全体を返しました。局所変更は最大 **7.585 ms**、共有レコード変更は最大 **44.207 ms** でした。

![Local / Shared record · ms · project 6.704 / 10.081 · objects 5.688 / 11.754 · proposals 3.969 / 11.317 · reels 7.585 / 44.207](docs/assets/edits-1m.svg)

### 100 万行 · コンパイラのピークメモリ

コンパイラ単体の最大常駐メモリ（RSS）は **38.66 MiB** で、10 万行テストの目標である 32 MiB を超えました。

![macOS ARM64 / Wasm · MiB · project 34.05 / 33.95 · objects 34.11 / 33.95 · proposals 32.50 / 32.34 · reels 38.48 / 38.66](docs/assets/rss-1m.svg)

[コマンドラインの測定記録](docs/cpp.md#完整命令行) · [ビルドの生データ](docs/performance.json) · [100 万行の測定結果と再現手順](docs/validation.md#当前百万行压力测试)

## 同じ処理で比べる Jalium と C++

Jalium で各 100,022 行の合成プロジェクトを用い、連動更新（`proposals`）と動画編集（`reels`）を比較しました。Apple M6、macOS ARM64 で 1 バッチ 65,536 件を処理した過去の記録です。C++20 は Apple Clang 21 の `-O3 -mcpu=native` でビルドした 4 実装から指標ごとに最良値を採用しました。どちらも小さいほど高速です。

### ビルド時間 · ms

![Jalium / C++ · proposals 18.456 / 33.217 ms · reels 27.972 / 33.288 ms](docs/assets/build_ms.svg)

Jalium のビルド時間はそれぞれ **44% と 16% 短く**なりました。Jalium はテーブル生成を計測に含み、C++ は計測前に生成しています。

### 単一リクエストの往復時間 · µs

![Jalium / C++ · proposals 4.083 / 4.041 µs · reels 4.250 / 4.000 µs](docs/assets/single_us.svg)

パイプ入出力を含む往復時間の中央値はどちらも C++ が短くなりました。小さな差はスケジューリングの影響を受けます。結果はこの 2 種類の処理に限られます。

[測定方法](docs/cpp.md) · [生データ](docs/performance.json) · [プラットフォーム別の検証](docs/stdlib-m17.md)

## 関連資料

[詳細ガイド（中国語）](GUIDE.zh-CN.md) · [文法](docs/language.md) · [標準ライブラリ](docs/stdlib.md) · [アプリ例](examples/phase2/README.md) · [コンパイラのソース](compiler/self/) · [コミュニティの全 17 問と Kaula・C11 の比較（中国語）](benchmarks/community/README.md)
