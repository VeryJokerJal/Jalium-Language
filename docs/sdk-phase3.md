# SDK 第三阶段 · 类库分发

`0.3.0-preview.1` 支持本地源码包、通用预编译包和原生依赖。可从[源码构建 SDK](../sdk/SOURCE.md)。以下命令在仓库根目录运行，安装后的 `jal` 也支持同样的命令。

**升级到 0.4 时**，已有的显式文件引用也需要锁定。下方 Plot 示例附带锁文件。在自己的旧项目首次构建前，先执行一次 [`jal resolve`](sdk-phase4.md)。

## 一份包，两种运行方式

[Charts](../examples/packages/Charts/Charts.jalproj) 定义曲线点、通用采样和原地反转。[Plot](../examples/packages/Plot/src/main.jal) 将同一个 `Series[T]` 分别实例化为字节序列和记录序列，再用 `Curve[Charts.Point]` 读取两个点的纵坐标。反转得到字节 12，两个纵坐标的中点为 30，最终打印 42。

在干净目录中打一次包，只保留应用和包。

```bash
work=$(mktemp -d)
cp -R examples/packages/Plot "$work/"
./jal pack examples/packages/Charts/Charts.jalproj \
    --kind portable --id Acme.Charts --version 1.0.0 \
    -o "$work/Acme.Charts-1.0.0.jalpkg"
./jal inspect "$work/Acme.Charts-1.0.0.jalpkg"
./jal extract "$work/Acme.Charts-1.0.0.jalpkg" -o "$work/opened"
./jal build "$work/Plot/Plot.jalproj" --release -o "$work/plot.out"
"$work/plot.out"
./jal build "$work/Plot/Plot.jalproj" --target wasm32 --release -o "$work/plot.wasm"
```

[验收脚本](../tests/sdk-packages) 还会移走临时测试库目录，核对签名、资源、包摘要以及源码包的运行结果。可用 `./tests/sdk-packages bin/sdk/macos-arm64` 执行。桌面程序使用本机执行，Wasm 由测试框架在有 Node.js 的环境中独立执行。应用和 SDK 均无需安装 Node.js 或 Python。

## 生产与消费

- `jal pack` 接受一个 `type = library` 工程。包名必须有发布者前缀，如 `Acme.Charts`。版本为三段十进制数字。默认在当前目录创建 `Acme.Charts-1.0.0.jalpkg`，也可指定 `-o`。已存在的文件受保护。
- `--kind source` 使用工程的显式源码顺序或默认扫描结果，保留相对文件名、注释和原始字节。`resource "assets/palette.txt";` 显式收录资源。包内路径使用正斜杠，不可包含上级目录、隐藏路径、链接或设备名。
- `--kind portable` 分析结构、解析表达式优先级并将局部变量绑定到编号。包内只有 `ir/library.jir` 以及显式资源和原生文件。JIR1 支持普通和泛型模块、记录、常量、函数、简单导入、跨包泛型实例化、整数与布尔表达式、分支、`each`、切片和原地修改。当前不支持全部 Jalium 语法，例如对象、字符串字面量和外部函数声明。遇到不支持的实现会报出文件和行号，不会偷偷加入源码。闭源分发仍可被逆向分析，不能用于隐藏秘密。作者须自行检查公开资源的内容。
- `--kind native` 要求库不包含 Jalium 源文件，并至少提供一个原生文件。源码包、通用包也允许声明原生文件。见下节。
- `jal add package App/App.jalproj Acme.Charts-1.0.0.jalpkg` 从包中读取身份并写入相对路径。旧工程会先生成临时的内存清单，通过完整校验后原子替换。仅添加包时不要求立即使用它的每个泛型模块。应用自己声明的泛型仍沿用原来的实例检查。
- `jal restore` 验证本地依赖。`jal graph` 显示直接引用，`jal sources` 列出项目的磁盘源码，`jal inspect` 查看包内容。`jal check`、`build`、`run`、`test` 和监视构建使用同一依赖图。每次构建在读取缓存前验证包及校验和。
- 工程的 `from` 相对当前工程文件。打包时只记录直接依赖的包名、精确版本和文件名。分发时将这些归档及它们的传递依赖放在同一目录。项目引用应先打成独立包再添加。每个应用独立解析，同名依赖按内容去重，版本或摘要冲突时停止。当前不做远程查询、范围求解或锁文件写入。

```jal
project Plot {
    type = console;
    package "Acme.Charts" = "1.0.0" from "../Acme.Charts-1.0.0.jalpkg";
}
```

## 原生目标

每个文件写一条 `native` 声明。一个目标可以有多个不同文件。下面示例要求开发者提供相应的动态库。

```jal
project Calc {
    type = library;
    native "windows-x64" = "win/calc.dll";
    native "macos-arm64" = "mac/libcalc.dylib";
    native "linux-x64" = "linux/libcalc.so";
    native "android-arm64" = "android/libcalc.so";
    native "ios-arm64" = "ios/libcalc.dylib";
    native "wasm32" = "web/calc.wasm";
}
```

```sh
jal pack Calc/Calc.jalproj --kind native --id Acme.Calc --version 1.0.0
jal add package App/App.jalproj Acme.Calc-1.0.0.jalpkg
jal inspect Acme.Calc-1.0.0.jalpkg --target windows-x64
jal assets App/App.jalproj --target windows-x64 -o selected
```

选出的 DLL 位于 `selected/Acme.Calc@1.0.0/native/windows-x64/calc.dll`。目标匹配按请求的操作系统和架构执行，不回退到开发机。Windows、macOS、Linux、Android 支持 x64 和 ARM64，iOS 支持 ARM64，Wasm 支持 wasm32。此列表描述归档选择能力。文件头校验覆盖 PE、ELF、Mach-O 和 Wasm 的基本格式与架构，无法证明符号、系统版本、运行时 ABI 或商店签名兼容。Linux 与 Android 的 ELF 仍依赖发布者正确标注。

本阶段 SDK 负责选择和提取原生依赖。具体 C/C++ 链接仍由外部工具完成。测试以 [call.jal](../examples/interop/call.jal) 和同目录的 C/C++ 实现构造跨语言调用。SDK 不会在还原、检查或解包时加载原生库。原生文件与源代码均应来自可信发布者。

## 二进制约定

JPK1 与内置标准库使用的 Std2 共用 `.jalpkg` 扩展名。两种格式的用途和文件头不同。所有整数均为小端 u32，字节串由长度和原始字节组成。归档最大 128 MiB。

| 顺序 | 内容 |
| --- | --- |
| 文件头 | `JPK1` 四字节、格式版本 1、SDK 包 ABI 3 |
| 身份 | 包名、版本、类型三个字节串 |
| 依赖 | 数量和各依赖的包名、版本及同目录文件名，最多 4096 项 |
| 文件 | 数量和每项的类别、目标、路径、内容，最多 16384 项 |
| 摘要 | 以上所有字节的 32 字节 SHA-256。`inspect` 显示此值，完整归档的文件摘要另算 |

JIR1 依次保存四字节标记 `JIR1`、单元数量及各单元的有序树。节点包含操作码、数值、符号名和子节点列表。声明节点保存模块、类型参数、字段、参数类型和约束，函数的最后一个子节点保存实现。每个局部变量使用函数内编号。包中不保存原始文本、源码绝对路径或目标地址。操作码与节点形状见 [portable.hpp](../sdk/portable.hpp)。读入时验证操作数数量、层级和局部编号，再在内存中生成规范化的编译器输入，由原有前端完成泛型实例的类型与借用检查，并由相应后端生成机器码或 Wasm。

编译器请求 `L` 检查无入口的类库。`K<总单元数> LF <本地单元数> LF` 在原始单元列表末尾标记来自包的单元。普通的 `P` 请求保持原行为。编译会话保留两个计数，增量编辑不会改变边界。应用无需实例化包中未使用的模板。被调用的实例仍执行完整类型检查。

完整性检查用于识别损坏，不能证明来源。损坏、不兼容或缺目标的包在编译前报错，例如 `Plot.jalproj -> Acme.Charts@1.0.0 -> Acme.Calc@1.0.0: missing native implementation for linux-arm64`。
