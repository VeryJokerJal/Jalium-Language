# SDK 第四阶段 · 依赖锁与离线还原

`0.4.0-preview.1` 使用第三阶段的 JPK1 包。应用清单声明版本要求，SDK 把本次选择的版本、来源和摘要记录在同目录的 `<工程名>.jal.lock` 中。建议将锁文件随源码提交。一份工作区可同时包含使用不同版本的应用。

## 在目录源中试用

在新的空目录运行以下命令。`demo` 是本机来源名称。若这个名字已指向其他目录，可以换一个名字，或为本次试用指定独立的 `JALIUM_SDK_STATE`。

```sh
jal new library Json
jal pack Json/Json.jalproj --id Acme.Json --version 1.8.0 --kind portable -o feed/Acme.Json-1.8.0.jalpkg
jal pack Json/Json.jalproj --id Acme.Json --version 2.0.0 --kind portable -o feed/Acme.Json-2.0.0.jalpkg
jal source index feed
jal source add demo feed
jal new console Orders
jal new console Inventory
jal source bind Orders/Orders.jalproj "Acme.*" demo
jal source bind Inventory/Inventory.jalproj "Acme.*" demo
jal add package Orders/Orders.jalproj Acme.Json 1.x
jal add package Inventory/Inventory.jalproj Acme.Json 2.x
jal new workspace Shop
jal workspace add Shop.jalwork Orders/Orders.jalproj
jal workspace add Shop.jalwork Inventory/Inventory.jalproj
jal restore Shop.jalwork
jal build Shop.jalwork --offline --target wasm32 --release
```

查看 `Orders/Orders.jal.lock` 和 `Inventory/Inventory.jal.lock`。前者选择 `1.8.0`，后者选择 `2.0.0`。把任一应用的 `src/main.jal` 改成下面这行，然后暂时移走 `feed` 和类库源码目录 `Json`。执行 `jal run Orders/Orders.jalproj --offline` 或相应的 Inventory 命令，输出应为 `42`。

```jal
use Json; main = { print Json.answer(); 0; }
```

如果已有第三阶段的 `package "Acme.Json" = "1.8.0" from "../Acme.Json-1.8.0.jalpkg";`，保留文件，先执行一次 `jal resolve Orders/Orders.jalproj`。显式文件引用按相对路径和摘要锁定，构建时仍需提供原文件。包内记录的相邻文件名按引用包所在目录解释。通过索引获取的包只按包名和版本要求解析其依赖。

## 日常操作

| 目的 | 命令 | 锁文件行为 |
| --- | --- | --- |
| 手动编辑清单后解析 | `jal resolve Orders/Orders.jalproj` | 优先复用兼容的记录，补充新依赖，去掉不再需要的条目 |
| 升级某个包 | `jal upgrade Orders/Orders.jalproj Acme.Json` | 在允许范围内重新选版，尽可能保留其他锁定项 |
| 修改直接依赖的范围 | `jal upgrade Orders/Orders.jalproj Acme.Json 2.x` | 一起更新直接依赖声明和锁定结果 |
| 升级应用的全部依赖 | `jal upgrade Orders/Orders.jalproj` | 重新查询可选版本 |
| 移除直接引用 | `jal remove package Orders/Orders.jalproj Acme.Json` | 如果某个类库仍需要该包，保留传递依赖。删除最后一个依赖时移除 SDK 的锁文件 |
| 按锁取包 | `jal restore Shop.jalwork` | 校验并填充缓存，缺锁时停止 |
| 换源 | `jal source bind Orders/Orders.jalproj "Acme.*" newfeed` | 从新源重新选版并核验。`jal source unbind Orders/Orders.jalproj Acme` 恢复默认源 |

`check`、`build`、`run`、`test`、`pack`、`assets` 与 `restore` 都使用现有锁定记录。缺锁时优先从版本库恢复。直接运行 `resolve` 可能选中更新的版本。只有本地源码和项目引用的工程无需锁。将本地类库作为依赖时，SDK 读取它的版本约束，使用最终应用的来源绑定和锁。在工作区里测试仅作为引用的类库时，如果它使用了外部包，其测试会分别使用各消费应用的依赖。单独打开类库时使用该类库自己的锁。

## 版本规则与冲突

- 包版本为 `主.次.修订`，每段最多 9 位，不允许多余前导零。当前只支持稳定版本。按数字比较，`1.10.0` 高于 `1.9.0`。
- 支持精确版本、`*`、`1.x`、`1.2.x`、`^1.2.3`、`~1.2.3` 以及 `">=1.0.0 <2.0.0"` 等交集。`^` 以从左往右首个非零分量确定升级上界，例如 `^0.2.1` 小于 `0.3.0`，`^0.0.2` 小于 `0.0.3`。`~1.2.3` 小于 `1.3.0`。包含通配符、空格或重定向符号时请加引号。
- 同一应用只选一个满足全部要求的版本。新选版优先尝试高版本，不兼容时回退到可行组合。网络错误、包损坏或缺包会直接报错。若 `Inventory` 直接要求 `2.x`，同时 `Nova.Reports` 要求 `1.x`，显式解析的诊断会包含下列路径。

```text
Inventory.jalproj -> Acme.Json 2.x [official]
Inventory.jalproj -> Nova.Reports@1.0.0 -> Acme.Json 1.x [official]
```

## 来源、索引和离线行为

未绑定的发布者使用 `official`。本阶段没有连接生产仓库，先用 `jal source add official 目录或HTTPS地址` 登记隔离测试源。名称区分来源，在一份本机配置中不能重定向同名来源。`bind "Acme.*" = "corp";` 精确匹配包名第一段，覆盖 `Nova.Reports` 引入的 `Acme.Core`，不会匹配 `AcmeTools.Log`。绑定源缺失时不尝试其他源。手改已锁定的绑定会使普通还原失败，请显式执行换源命令。

- `jal source index feed` 读取 `完整包名-精确版本.jalpkg`，校验后写入每个包的 `完整包名.jalindex`。同一索引中的同一版本禁止替换内容。索引首行为 `JALINDEX 1 完整包名`，每个版本一行，依次为版本号、整包 SHA-256、`listed` 或 `yanked`，以单个空格分隔。测试普通下架时保留文件，把对应行末改成 `yanked`。新选版会跳过它，已有锁仍可精确还原。
- `JALOCK 1` 后每行依次为完整包名、版本、整包 SHA-256、来源名或 `file:相对路径`。锁与索引使用 UTF-8、LF 换行。整包摘要包含 JPK1 尾部的校验字段，与 `jal inspect` 展示的包内摘要用途不同。
- HTTPS 源按相同文件名提供 GET。普通还原只在缓存缺失或损坏时请求确切包文件，不请求索引。macOS 和 Linux 使用 libcurl，可以用 `JALIUM_CA_BUNDLE` 指定受信任的 CA 文件。Windows 使用 WinHTTP 和系统信任配置。禁止重定向、明文 HTTP、带凭据、查询参数或片段的地址。遇到临时连接错误、408、429 或 5xx 最多尝试三次。索引上限 4 MiB，单个包上限 128 MiB。Ctrl+C 可取消下载。
- 地址仅保存在本机。预览版使用不要求登录的源，尚未接入用户凭据、官方登录、发布和隔离记录同步。服务身份校验与摘要校验不能代替包作者的签名。
- 使用 `JALIUM_OFFLINE=1` 或在命令末尾加 `--offline` 禁止访问 HTTPS。目录源仍可读取。新选择版本需要可用索引，仅凭缓存不能安装已下架版本。

## 缓存与中断恢复

默认状态目录为 `$XDG_STATE_HOME/jalium` 或 `$HOME/.local/state/jalium`，Windows 使用 `%LOCALAPPDATA%\Jalium\State`。可设置 `JALIUM_SDK_STATE` 覆盖。`sources` 保存本机源地址，`packages/<源>/<包名>/<版本>/<摘要>.jalpkg` 保存校验成功的内容。即使已有编译缓存，仍先验证依赖。要模拟冷缓存，单独移走 `packages`。

显式操作先验证候选清单、包和工程，再按应用提交。SDK 在本机 `transactions` 中保留恢复数据，在清单旁记录待完成状态。若进程在两次替换之间退出，使用同一状态目录再次打开项目即可恢复。若外部程序已修改文件，SDK 停止并保留现场。工作区逐个提交各应用，事务范围是一个清单和它的锁文件。

## 可复现的检查

按照[构建说明](../sdk/SOURCE.md)准备 `kit`。`tests/sdk-dependencies` 覆盖同目录双应用、传递依赖、版本回退、下架、缺锁、跨源缓存隔离和共享项目。`tests/sdk-https.mjs` 使用本机临时测试源，验证证书、错误摘要、取消、重试及断网。`tests/sdk-dependency-interruption` 在观察到清单已替换时强制结束 SDK，分别验证首次建锁和已有锁的恢复。
