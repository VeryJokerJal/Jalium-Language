# SDK 第五阶段 · 官方包仓库

`0.5.0-preview.1` 提供原生仓库客户端和独立的 HTTPS 仓库服务。可以在隔离环境中注册账号、持有个人或组织前缀、委托发布、复核、申诉、转让和安装。服务仅监听 IPv4 回环地址，验证邮件写入服务器专用的测试信箱。没有连接生产域名或真实邮件系统。

## 启动一份测试仓库

在仓库根目录运行。macOS ARM64 和 Linux ARM64 的本地交付目录中提供了独立服务程序。启动脚本会使用当前平台的 `bin/sdk`、本地服务程序和 OpenSSL。源码用户可按[从源码构建](#从源码构建)准备服务。Linux ARM64 服务程序在 Ubuntu 24.04 上验证，随附 SQLite 库不能在 Ubuntu 20.04 上加载。SDK 客户端可运行在本轮测试的 Ubuntu 20.04 上。

在第一个终端运行以下命令，保持它开启。脚本创建独立的私有目录和有效期七天的回环测试证书，不修改系统信任设置。

```sh
lab=$(mktemp -d)
echo "$lab"
./tools/registry-local "$lab" 7443 review@test.invalid
```

在第二个终端进入仓库根目录，把 `lab` 设为刚才打印的实际路径。令 `JALIUM_SDK_STATE` 指向专门的客户端目录，避免与第四阶段的静态 `official` 源混用。示例在 macOS 或 Linux 上使用。

```sh
lab=/替换为上一步的目录
export JALIUM_SDK_STATE="$lab/client"
export JALIUM_CA_BUNDLE="$lab/cert.pem"
j="$PWD/jal"
mkdir "$lab/demo"
cd "$lab/demo"
"$j" registry connect official https://127.0.0.1:7443
"$j" register alice@example.test Acme
"$j" verify alice@example.test < "$lab/data/mail/alice@example.test.code"
"$j" registry whoami
"$j" new library Json
"$j" pack Json/Json.jalproj --id Acme.Json --version 1.8.0 --kind portable
"$j" publish Acme.Json-1.8.0.jalpkg
"$j" registry status Acme.Json 1.8.0
"$j" search Acme.Json
"$j" new console Orders
"$j" add package Orders/Orders.jalproj Acme.Json 1.x
echo 'use Json; main={print Json.answer();0;}' > Orders/src/main.jal
"$j" registry sync
"$j" logout
"$j" run Orders/Orders.jalproj --offline
```

预期输出为 `42`。按 Ctrl+C 停止服务，再执行最后一条命令也能运行。用相同目录、端口与审核员地址重启服务可继续使用原数据库。`data/mail` 仅用于本机模拟送达，拥有该目录读权限的测试人员可以验证对应账号。不要将测试目录提交、共享或部署成公网服务。

### 登录与凭据

- 注册填写邮箱和个人前缀，验证成功后才取得前缀。验证码只可使用一次，有效期十分钟。邮箱文件名使用小写。再次登录用 `jal login alice@example.test` 申请新验证码，再运行 `jal verify alice@example.test`。
- 会话有效期为 24 小时。使用 macOS 钥匙串、Windows 凭据管理器或 Linux Secret Service 保存凭据。Linux 交互登录需要 libsecret 和已解锁的密钥环。执行 `jal logout` 会撤销当前会话并清理对应的本机凭据。
- 自动化环境可以用 `verify --session-stdout` 将会话交给私有管道，在需要身份的命令末尾加 `--session-stdin`。会话绑定来源名与 HTTPS 地址。验证码和会话不作为命令行参数。关闭命令跟踪并避免打印这些值。下方演示适用于已注册的测试账号。

```sh
"$j" login alice@example.test
session=$("$j" verify alice@example.test --session-stdout < "$lab/data/mail/alice@example.test.code")
printf '%s\n' "$session" | "$j" registry whoami --session-stdin
printf '%s\n' "$session" | "$j" logout --session-stdin
unset session
```

## 发布与维护

多数命令默认操作 `official`，也可指定 `--source 仓库名`。用 `jal registry connect 名称 HTTPS地址` 登记支持隔离同步的仓库。`jal source add` 继续用于[第四阶段的静态源](sdk-phase4.md)，静态源没有隔离同步协议。仍可用 `jal source bind` 按发布者前缀绑定应用来源。

| 操作 | 命令 | 规则 |
| --- | --- | --- |
| 创建组织前缀 | `jal registry org AcmeLabs` | 已验证的创建者管理该组织。个人与组织共享名称空间，大小写变体不能重复占用。保留 Jalium 和 Std |
| 发布 | `jal publish Acme.Json-1.8.0.jalpkg` | 服务端在接受上传前、正式入库时分别检查权限。相同作者重复提交同一内容返回已有记录，已发布版本不可覆盖 |
| 查看结果 | `jal registry status Acme.Json 1.8.0` | 发布者、前缀持有人和审核员可查看状态、原因、实际发布者与处理记录 |
| 委托发布 | `jal registry grant Acme.Json Nova` | Nova 可为已存在的指定包发布新版本，没有同前缀其他包的权限 |
| 撤权 | `jal registry revoke Acme.Json Nova` | 已发布历史保留。取消未完成的委托申请。重新授权产生新编号，不能恢复旧请求 |
| 永久转让 | `jal registry transfer Acme.Json Nova` | 后续以 Nova.Json 发布。目标名已占用时操作失败。原名称展示迁移提示，原有锁不自动迁移 |
| 普通下架 | `jal registry yank Acme.Json 1.8.0 "已由新版替代"` | 新解析跳过该版本，旧锁仍可按摘要下载。明确指定版本或只有缓存均不能用于新安装 |
| 申诉 | `jal registry appeal Acme.Json 1.8.0 "请复核资源用途"` | 提交说明并记录处理历史，隔离在复核期间继续生效 |

### 审核、隔离和恢复

服务使用本机 `jal registry inspect` 校验 JPK1 结构、ABI、摘要、依赖声明、文件清单、JIR1 和原生目标头。检查过程不加载包内动态库或执行包内程序。匹配可执行资源或嵌套归档特征的版本进入 `pending`，不能下载，也不会出现在公开索引和搜索中。格式错误直接拒绝。该流程是包格式和风险规则检查，不能保证源代码行为安全。

用单独的客户端状态目录注册并验证启动命令指定的审核员邮箱。审核员权限由服务启动配置决定。用 `jal registry queue` 查看待处理记录。人工批准前会再次检查原提交者的授权。提交者不能批准自己的包。

```sh
jal registry reject Acme.Json 1.9.0 "需要说明脚本资源用途"
jal registry approve Acme.Json 1.9.0 "已核对申诉材料"
jal registry quarantine Acme.Json 1.8.0 "暂停分发并调查"
jal registry restore Acme.Json 1.8.0 "复核后解除隔离"
```

以上操作用于不同状态。拒绝后须由发布者提交申诉再批准。隔离可作用于正常发布或已下架的版本。解除隔离会恢复原状态。客户端按源保存带修订号的隔离记录，联网构建先同步再读取缓存，断网只使用已同步的信息并显示同步时间。新记录到达前离线设备无法知道其他设备刚做的变更。手动执行 `jal registry sync` 可取得更正。隔离命中时会列出依赖路径并保留清单和锁。回滚修订号或在同一修订号下改写内容会被拒绝。

普通下架使用锁中的摘要发送 `If-Match`，服务会拒绝没有匹配摘要的下载。是否已有锁由 SDK 校验。持有摘要本身不能证明锁的创建时间，此机制不作为私有包访问控制。

## 从源码构建

开发服务器使用 .NET 10、ASP.NET Core 和 SQLite。依赖版本写在 [packages.lock.json](../registry/packages.lock.json)。桌面 SDK 无需安装 .NET、Node.js 或 Python。先按 [SDK 源码说明](../sdk/SOURCE.md) 生成当前平台的原生 CLI。

```sh
dotnet restore registry --locked-mode
dotnet build registry -c Release --no-restore
./tools/registry-local
```

可以用 `JALIUM_REGISTRY_CLI` 指定绝对路径的 SDK 原生可执行文件，用 `JALIUM_REGISTRY_HOST` 指定独立服务文件。直接运行服务时按顺序提供端口、专用数据目录、证书、私钥、原生 CLI 路径和审核员邮箱。端口 `0` 会选择可用端口。数据目录使用 0700 权限。服务重启时保留 `registry.sqlite`。测试信箱、证书、私钥和用户缓存均不得随服务分发。

```sh
node tests/sdk-registry.mjs bin/sdk/macos-arm64
```

测试为每次运行生成临时证书、账号和数据库，在空 PATH 下调用 SDK。测试覆盖注册和前缀竞争、三种包类型、并发请求、上传期间撤权、人工复核、申诉、缓存隔离、转让和服务重启。设置 `JALIUM_TEST_REGISTRY` 可测试独立服务文件。

正式上线仍需单独配置生产域名、证书、邮件送达、审核员身份、访问和资源限制、存储、备份与恢复演练、运维权限。此预览版没有对外开放。
