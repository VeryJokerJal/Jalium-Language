# SDK 第二阶段 · 工程与工作区

本地预览版本为 `0.2.0-preview.1`。已安装 SDK 时直接执行 `jal`。从仓库运行时先按[源码构建说明](../sdk/SOURCE.md)构建本机 SDK，下面的命令使用仓库入口 `./jal`。独立 SDK 不需要 Node.js 或 Python。

## 运行订单示例

```sh
./jal graph examples/orders/Orders.jalwork
./jal build examples/orders/Console.jalproj
./jal build examples/orders/Inventory.jalproj
./jal build examples/orders/Orders.jalwork
./jal test examples/orders/Orders.jalwork
printf '+,1,3\n' | ./jal run examples/orders/Console.jalproj
```

最后一行输出 `201,7,3`，表示成功预订 3 件，剩余 7 件。库存服务接收二进制配置并监听 TCP 端口，协议和调用方式见[网络示例](network.md)。可用 `./jal build examples/orders/Orders.jalwork --target wasm32 --release` 同时生成两个 Wasm 文件。文件生成和运行时能否提供 TCP 是两件事。

| 项目 | 入口或共享内容 | 单独执行 |
| --- | --- | --- |
| [Orders](../examples/orders/Orders.jalproj) | 库存记录、预订和撤销 | `./jal test examples/orders/Orders.jalproj` |
| [Console](../examples/orders/Console.jalproj) | 文本命令、独立缓冲区 | `./jal run examples/orders/Console.jalproj` |
| [Inventory](../examples/orders/Inventory.jalproj) | TCP 连接池、二进制帧 | `./jal build examples/orders/Inventory.jalproj` |

[工作区](../examples/orders/Orders.jalwork)只列出两个应用。SDK 先检查共同引用的库，再分别构建应用。移走工作区，两个应用仍然能按原路径找到共享类库。旧的 [standard.jalproj](../examples/orders/standard.jalproj) 和 [server.jalproj](../examples/orders/server.jalproj) 保持逐行格式。

## 新建项目

```sh
./jal new console App
./jal new library Shared
./jal new test Smoke
./jal new workspace Shop
./jal add reference App/App.jalproj Shared/Shared.jalproj
./jal workspace add Shop.jalwork App/App.jalproj
./jal workspace add Shop.jalwork Smoke/Smoke.jalproj
./jal check Shop.jalwork
./jal test Shop.jalwork
./jal build Shop.jalwork
```

`new` 支持 `-o 目录`。已有同名清单或 `src/` 时会拒绝创建项目。模板中的 `Smoke` 是可独立运行的测试程序。要让订单项目测试库存逻辑，参见示例中的 [ledger.jal](../examples/orders/tests/ledger.jal)。

```text
project Console {
    type = console;
    source "standard/storage.jal";
    source "standard/entry.jal";
    reference "Orders.jalproj";
    test "tests/console.jal";
}
```

- 清单使用 UTF-8，支持 BOM、LF、CRLF、空行和 `//` 注释。项目名使用英文字母、数字和下划线，首字符不能是数字。路径可含中文和空格，使用双引号和正斜杠，按清单所在目录解析。
- `type` 必须且只能声明一次。`console` 和 `test` 各有一个顶层 `main`。`library` 不能有 `main`。只有类库可以作为 `reference` 的目标。`use` 仍按语言规则导入模块。
- 未声明 `source` 时递归收集 `src/` 下可见的 `.jal` 文件，跳过链接和嵌套工程。声明 `source` 后只选列出的文件和目录。按声明顺序展开，目录内按路径的 UTF-8 字节排序。重复路径只纳入一次。`jal sources 项目` 展示包括间接引用的文件列表，`jal graph 项目` 展示直接引用关系。
- `test "路径";` 可列出测试文件或目录。同一项目的这些文件共同构成一个测试入口。SDK 先检查应用，再用测试文件替换含生产入口的整个文件，因此请把共用逻辑放在单独的文件中。退出码 0 表示通过，失败会报告项目及退出码。工作区还会运行间接引用的类库测试。单独测试一个项目只运行它自己的测试。
- `workspace Shop { project "App/App.jalproj"; }` 保存为 `Shop.jalwork`，也能读取 `.jalws`。工作区按依赖顺序调度，遇到引用环会列出路径。每个应用只纳入自身可达的源码，菱形引用只纳入一次。`run` 需要明确指定一个可执行项目。
- `restore` 当前验证本地项目依赖。可解析 `package "Acme.Json" = "1.x";`，构建包含未还原包的项目返回 69。`add package` 同样返回 69，清单与锁不变。通用预编译包属于阶段 03，远程还原和各应用独立锁文件属于阶段 04。

## 持续构建与输出保护

```sh
./jal build examples/orders/Orders.jalwork --watch
```

开发模式约每 300 毫秒检查一轮，按 Ctrl+C 停止。进程为每个应用保持独立编译会话。单文件变化通过 `editFile` 发送局部替换，增删、改名、文件顺序改变或跨文件变更会重发完整单元列表。编译出错时保留已有可执行文件，修正后继续构建。`--watch` 不能和 `--release` 同用。

| 输入与选项 | 输出规则 |
| --- | --- |
| 应用项目省略 `-o` | 在清单旁生成 `bin/<目标>/<debug 或 release>/<项目名>`，按需附加 `.exe` 或 `.wasm` |
| 工作区省略 `-o` | 各项目按自己的默认规则生成产物 |
| 工作区指定 `-o 目录` | 按项目名写入同一目录，同名冲突在写入前报错 |
| 独立项目指定 `-o 文件` | 普通构建只复用完全相同的文件，替换不同内容要显式传 `--replace` |
| 直接传源码文件或目录 | 构建需要 `-o 文件`。直接传目录沿用当前层选源规则 |
| 源码类库 | 检查类库，使用方构建时纳入源码。通用二进制类库尚未实现 |

SDK 对默认输出、工作区输出和持续构建输出记录工具、选源、目标、模式及产物的本地指纹。构建日志中 `unchanged` 表示实际跳过，`built` 表示写入或核对了构建结果。外部修改过的产物或缺少记录的同名文件会报错并保留。确认路径和内容后可使用 `--replace`。工作区逐项提交成功结果。

状态目录可通过 `JALIUM_SDK_STATE` 指定。Unix 默认使用 `$XDG_STATE_HOME/jalium` 或 `~/.local/state/jalium`，Windows 使用 `%LOCALAPPDATA%\Jalium\State`。指纹用于本机变更检测。SDK 不向项目写入合并源码、对象文件或依赖缓存。

## 升级旧清单

普通检查、运行和构建保留原清单。首次 `jal add reference 旧清单 类库清单` 时，SDK 把原来的每一项映射为显式 `source`，保留路径、次序、BOM 和换行风格，不移动源文件。没有入口也没有导出时需显式传 `--type library`。

SDK 在内存中重新解析候选清单、检查引用图并试编译。提交前核对参与验证的清单和源码是否被其他进程修改。提交期间使用同目录暂存和原子替换，状态目录保存候选内容。若在替换前中断，下次打开时核对暂存文件与记录再清理。内容不符时保留文件并报告路径。锁文件不参与本阶段修改。

## 验收与计时

本地生成了 Windows x64 和 ARM64 的 EXE、macOS ARM64 的 PKG、Linux x64 和 ARM64 的 DEB。Windows 与 macOS 预览安装包未签名，macOS 未公证。

| 环境 | 实测范围 |
| --- | --- |
| macOS ARM64 | 原生 SDK 自举、沙箱基础测试、工程测试、TCP 回环、PKG 解包后运行。未系统安装 |
| Linux ARM64 与 x64 | 断网容器自举、工程与基础测试、DEB 安装、运行和卸载。x64 使用转译 |
| Windows x64 | Wine 下安装、重装、卸载、PATH、中文路径、旧工程、工作区、持续构建与编译失败恢复。未在 Windows 真机运行 |
| Windows ARM64 | 两轮交叉构建比对、PE 架构及错误处理器上的安装拦截。未在 ARM64 Windows 运行 |

四个可执行 SDK 的环境各构建两个应用、9 个目标选项、调试和发布两种模式，共 144 份文件。同一应用、目标和模式的结果逐字节相同。目标选项含系统脚本和页大小测试，文件一致性不能证明目标设备上的运行表现。

- [工程测试](../tests/sdk-projects) 在空工具搜索路径下覆盖创建与冲突、菱形引用、环、重复入口、目录边界、五份旧清单、只读清单、BOM、CRLF、诊断行号、迁移失败、TCP 请求、持续编译和恢复。两份旧订单清单添加共享类库引用后，选源顺序与 Wasm 字节均保持一致。
- [中断测试](../tests/sdk-interruption) 在 macOS 与两种 Linux 架构下强制终止迁移进程，验证无法识别的暂存文件会被保留、部分写入可自动清理、原清单和锁逐字节一致并能重新添加引用。
- [编译器工程测试](../tests/projects.mjs) 和[互调测试](../tests/interop.mjs) 可单独运行。旧的可选 C 互调链接工具仍依赖 Node.js 和本机 C 工具链，读取声明式类库时使用 SDK 选源。
- [测量脚本](../tools/measure-sdk-projects.mjs) 使用开发机的 Node.js 作为外部观察工具。运行 `node tools/measure-sdk-projects.mjs bin/sdk/macos-arm64` 可复测。SDK 进程的工具搜索路径为空。[原始毫秒数据](sdk-phase2-performance.json) 含 CLI、编译器和标准库的 SHA-256。

Apple M6、macOS 27.4、SDK 0.2.0-preview.1。在临时副本每轮启动新进程运行 `jal build Orders.jalwork`，使用默认原生调试目标，预热 2 轮再测 21 轮。系统文件缓存已热，保留上次构建输出和 SDK 记录。计时包含进程启动、工程读取、缓存核对、必要的编译和输出写入。改源码、核对二进制和运行应用在计时外完成。

| 改动 | 应用重编数 | 中位数 | P95 |
| --- | ---: | ---: | ---: |
| 无改动 | 0 | 8.785 ms | 9.763 ms |
| 仅调整订单程序的初始库存 | 1 | 12.816 ms | 28.142 ms |
| 修改共享库返回状态 | 2 | 15.117 ms | 16.814 ms |

每轮入口修改后核对库存服务的 SHA-256 未变，修改共享库后核对其 SHA-256 已改变，同时运行订单程序核对库存和状态。另用真实 TCP 客户端核对库存服务预订响应从 201 变为 202。以上计时只描述这个工作区的普通重复构建。
