# ModelGuard 0.5.1 二次开发交接文档

更新时间：2026-12-20 20:30（Asia/Shanghai）  
交接对象：后续接手 ModelGuard 的 AI / 工程师  
当前开发环境：Windows，工作目录 `E:\DeepSeek Harness`

> 安全提示：交接压缩包内包含 Ed25519 签名私钥。私钥不要提交到 Git，不要上传公共仓库，不要进入插件包，也不要发到公共聊天或第三方服务。Sub2API 只需要配置公钥。

## 0. 当前状态摘要

- 交接仓库：`https://github.com/Hinln/ModelGuard`（Private）
  - `main` 分支包含完整源码和本文件。
  - `handoff-0.5.1` Release 附件包含源码+私钥压缩包、压缩包 SHA-256、签名插件包和插件包校验和。
  - 私钥压缩包只放在私有 Release 资产中，未进入 Git 历史；接手者需要拥有该私有仓库的访问权限。
- 本地源码：`E:\DeepSeek Harness\ModelGuard-fork`
- 版本：`0.5.1`
- Git 基线：上游 `b4e7bc1`（ModelGuard v0.4.3）；当前工作树有大量未提交的二开修改，**没有提交或推送**
- 签名包：`E:\DeepSeek Harness\ModelGuard-0.5.1.s2plugin`
- 签名包 SHA-256：`928c5bed18f58a100f7b2d7f68c6c1c3a4e3f4bd577fce66ffc2c7d77168dc07`
- 签名 key_id：`vexlune-modelguard-v1`
- 签名公钥（Base64）：`jep6SO4Lz/oD1bhJXxzVxCEtnsvSJVhSTNEPzkeCEYQ=`
- 私钥（源码归档内）：`modelguard-signing/publisher.key`
- 当前开发机原私钥路径：`E:\DeepSeek Harness\modelguard-signing\publisher.key`
- 服务器：`root@10.220.0.3`，当前开发机 SSH 私钥：`C:\Users\panyo\Desktop\id_ed25519.bin`
- 服务器上的 Sub2API：`0.2.30-vexlune.1`，commit `a4209050773926d67028ff2b25459b4f4f9da2d3`
- 线上插件：`local.sub2api.account-guard`，版本 `0.5.1`，状态 `enabled`，签名状态 `trusted`，当前安装记录 id 为 3
- 线上状态目录：`/opt/sub2api/data/sub2api-account-guard`
- 线上宿主配置：`/opt/sub2api/config.yaml`，已加入 `plugins.trusted_publishers.vexlune-modelguard-v1`

服务器状态快照（2026-12-20 20:28 +08）：

- 插件配置：`enabled=true`、`auto_pause=true`、`auto_recover=true`、`policy_version=2`
- 当前参数：正常间隔 1800 秒、失败重试 120 秒、暂停复测 **600 秒**、超时 180 秒、每日预算 20000
- 当前状态记录：62 条；`hold=true` 34 条
- 状态分布：quarantined 27、skipped 20、blocked 7、archived 7、passed 1
- 当前没有 API Key 类型的手动目标（`targets_count=0`）
- 宿主 `plugins.allow_unsigned` 仍为 `true`
- 当前开发机工具：Go 1.27.0 windows/amd64、Node v24.19.0、npm 11.17.0、Python 3.14.7

## 1. 需求与已确定的产品决策

这是面向用户实际部署的定制分支，不是上游发布版。已确认需求如下：

1. **自动巡检所有 OpenAI OAuth 账号**
   - 不再按分组选账号，也不再手选 OAuth。
   - 当前管理密钥可见的全部 OpenAI OAuth 账号都自动纳入。
   - 同步周期 60 秒；新账号自动加入；不可见或删除的账号自动归档。
2. **API Key 账号保留，但只手动添加**
   - 在控制台“API Key 账号”页手动添加/移除。
   - 需要本机 API Key 凭据桥接；桥接缺失时添加按钮禁用。
   - API Key 账号不自动纳入监测。
3. **采样前预检**
   - 仅 `plan_type = free` 的 OAuth 账号跳过；其他套餐（Plus、Pro 等）不因套餐名称或订阅到期时间单独跳过。
   - 宿主限流、上游过载、5 小时/7 天额度用尽、非 active、账号过期、外部暂停：跳过采样。
   - 跳过时不发上游请求、不消耗预算、不计为指纹不符、不新增暂停；如账号已有插件暂停，继续保持暂停。
   - 有重置/恢复时间时把下次检查安排到恢复后。
4. **指纹不符后的自动暂停与恢复**
   - 完整一轮有效样本确认不一致后暂停新调度，暂停后继续监测。
   - 暂停账号默认每 5 分钟一轮；每轮仍要完整 3 份有效样本。
   - 连续两轮有效通过后自动恢复；只恢复由本插件因指纹不符而暂停的账号。
   - 外部暂停只跳过并标注，不接管、不自动恢复。
5. **控制台重构**
   - 总览、OAuth 账号、API Key 账号、策略设置、任务与日志。
   - 账号详情抽屉、候选模型、套餐与额度展示、暂停原因、恢复进度。
   - 预算与理论请求量估算。
   - 状态目录在高级检测参数中可见、可编辑；留空由后端选择。
6. **兼容性与状态目录**
   - 修复 Sub2API 0.2.30 管理接口 `expires_at` 使用 Unix 秒整数时的解析问题；同时兼容 RFC3339 字符串。
   - 修复 0.5.0 默认目录 `/app/data/sub2api-account-guard` 在原生部署（`/opt/sub2api`）创建失败的问题。
   - 当前版本清单声明 `tested_sub2api_versions: ["0.2.30-vexlune.1"]`，并将同一版本作为推荐版本；硬性兼容范围仍是 `>=0.2.19 <0.3.0`。
7. **签名**
   - Ed25519 签名覆盖 `manifest.json` 原始字节；宿主配置使用 `trusted_publishers` 中的同名 `key_id` 和 Base64 公钥验签。
   - 当前包及签名已通过 `cmd/verify-package` 校验。

## 2. 代码结构和实现要点

### 2.1 后端主要文件

- `internal/guard/account_quota.go`
  - 读取账号 `credentials`、`extra` 中的套餐与 Codex 用量窗口。
  - 解析 5 小时/7 天使用率、重置时间、宿主限流和过载字段。
- `internal/guard/admin.go`
  - `Account` 增加 `RateLimitedAt`、`RateLimitResetAt`、`OverloadUntil`。
  - 自定义 `UnmarshalJSON` 兼容数字 Unix 秒与 RFC3339 的 `expires_at`。
- `internal/guard/discovery.go`
  - `AccountOption` 增加套餐、额度、重置时间、限流等展示字段。
  - 列表响应读取 `credentials`、`extra` 和限流字段。
- `internal/guard/engine_targets.go`
  - `TargetsForScope(c, accounts)`：OAuth 全自动纳入，API Key 仅按配置中的已启用目标纳入。
  - `EnableExternalTargets()` 运行时管理模式；`maxManagedTargets = 1000`。
- `internal/guard/policy.go`
  - `evaluatePolicyGate` / `applyPolicyGate` 的采样前跳过逻辑。
  - gate code 包括：`free`、`rate_limited`、`quota_exhausted`、`inactive`、`expired`、`external_pause`。
  - 限流和额度耗尽合并归入 `rate_limited`/`quota_exhausted`；overload 与宿主限流共用 `rate_limited` 路径，具体原因在 `reason` 文本中。
  - 跳过时重置 `RecoveryPasses`，保留插件 `Hold`。
- `internal/guard/engine.go`
  - 暂停归属：仅 `Hold=true` 的插件暂停进入自动恢复；外部暂停不接管。
  - `Pending` 处理暂停过程中的归属确认；仅在仍由插件拥有时清理状态。
  - 旧的 `external_change`/`pause_uncertain` 兼容路径会按旧状态重新核验。
- `internal/guard/state.go`
  - `Record.Gate *GateInfo`。
  - 插件暂停后的复测间隔使用 `QuarantineSeconds`；连续两次有效通过后进入恢复。
- `internal/guard/config.go`
  - `CurrentPolicyVersion = 2`。
  - 无 `policy_version` 的旧配置首次解析时迁移为：`auto_pause=true`、`auto_recover=true`、`quarantine_seconds=300`、`daily_requests>=20000`。
  - 有 `policy_version: 2` 的配置保留显式值，包括显式关闭自动暂停/恢复。
  - `defaultDataDir()` 优先使用绝对路径的 `MODEL_GUARD_DATA_DIR`，否则使用当前工作目录下 `data/sub2api-account-guard`；当前宿主工作目录为 `/opt/sub2api`。
  - 每日请求预算默认 20000，最大 100000；配置最多 1000 个目标。
- `internal/guard/config_runtime.go`
  - 运行期策略更新、暂停状态和下次检查时间的维护。
- `internal/guard/persistence.go`
  - 状态、锁、状态目录创建；创建失败时错误信息现在包含目录路径和底层原因。
- `internal/guard/snapshot.go`
  - 状态快照包含策略版本、各间隔、超时、预算等字段。
- `internal/runtime/plugin.go`
  - `ValidateConfig` 规范化配置并返回给宿主。
  - `ApplyConfig` 运行时目标同步、手动/停止命令、软配置与硬字段切换。
  - 手动检测前，如果目标为空，会尝试同步一次账号范围。
  - 启动时根据配置创建引擎，使用外部目标模式。
- `internal/runtime/discovery.go`
  - `scopeDiscoveryInterval = 60s`，不再使用按模式区分的发现间隔。
- `internal/runtime/status.go` / `health.go`
  - 自动 OAuth 范围的 readiness 和状态字段。
  - 不再要求“选择账号”；增加 `scope_mode`、`target_sync_error` 等。
- `internal/runtime/forward.go`
  - 插件作为 OAuth 出站传输的转发路径。
  - 当前错误只回传 `upstream_transport_error` / `upstream_read_error` 等通用 code；底层错误原因未写入日志。这是后续排查传输稳定性时的主要改进点。
- `internal/metadata/plugin.json`
  - 已声明当前实测宿主版本 `0.2.30-vexlune.1`，推荐版本同值。
  - 该字段会被打包进 manifest 的 `requires`。
- `internal/metadata/version_generated.go`
  - 由 `scripts/sync-metadata.py` 从 `VERSION` 生成；当前为 0.5.1。

### 2.2 控制台文件

当前只有以下四个 UI 脚本/页面，旧的 `ui/accounts.js`、`ui/flow.js`、`ui/monitor.js`、`ui/state.js` 已删除：

- `ui/index.html`
- `ui/style.css`
- `ui/bridge.js`
- `ui/app.js`

行为要点：

- `saveSettings` 保存策略时从当前配置复制字段；`data_dir` 留空时不再写入 `/app/...`，删除该字段后由后端 `defaultDataDir()` 填入。
- 页面的状态目录输入框位于“高级检测参数”中。
- 前端保存显式 `policy_version: 2`，确保用户后续可以显式关闭自动暂停/恢复。
- 前端状态轮询使用宿主 `plugin.status`，配置读取/保存使用 `config.load`/`config.save`。

### 2.3 状态模型注意事项

- `Record.Hold` 表示本插件拥有的暂停；只有这类暂停会进入自动恢复。
- 外部暂停（`Schedulable=false` 且无插件 `Hold`）记录为 `skipped` + `gate=external_pause`，不自动恢复。
- 插件暂停账号遇到 `free`、限流、额度、inactive、expired 等跳过条件时，保留 `Hold`，不重新采样，也不推进恢复。
- `RecoveryPasses` 在 gate 跳过时清零；恢复要求连续两轮有效样本通过。
- 暂停后的默认复测间隔由配置 `quarantine_seconds` 决定。代码默认 300 秒；**当前线上配置为 600 秒**（用户后续调整），不要擅自改回。
- 旧版本保护记录中的 `external_change` / `pause_uncertain` 仍保留兼容代码；若后续收紧归属规则，需单独检查这些历史记录。

## 3. 构建、测试和签名

### 3.1 测试命令

Windows 本机可以跑前端和元数据测试：

```powershell
cd "E:\DeepSeek Harness\ModelGuard-fork"
npm ci
npm test
```

Windows 本机直接 `go test` 会因为 `syscall.Flock` 的平台差异在编译阶段失败。Go 测试应使用 Linux 容器；服务器上的临时工作目录为 `/root/modelguard-dev`，缓存目录为 `/root/modelguard-gocache`：

```bash
ssh -i "C:\Users\panyo\Desktop\id_ed25519.bin" \
  -o BatchMode=yes -o StrictHostKeyChecking=accept-new \
  -o UserKnownHostsFile="$env:TEMP\dsh_known_hosts" \
  root@10.220.0.3

docker run --rm \
  -v /root/modelguard-dev:/work \
  -v /root/modelguard-gocache:/cache \
  -e GOCACHE=/cache -e CGO_ENABLED=0 -w /work \
  golang:1.27.2-alpine go test ./... -count=1
```

`/root/modelguard-dev` 是临时测试副本，可能落后于本地源码；以本地 `ModelGuard-fork` 和桌面归档为准。同步本地源码后再测试。

Python 桥接测试在 Windows 本机因 `fcntl` 不可用会导入失败，应在 Linux 上运行：

```bash
cd /root/modelguard-dev
PYTHONUTF8=1 python3 -m unittest discover -s tests -p "*_test.py"
```

最近一次验证结果：

- Go：`go vet ./...`、`go test ./...` 通过（Linux Go 1.27.2 容器）
- Node：12 项测试中 11 项通过；1 项为包归档测试，本地未放置 `dist` 包时跳过
- Python：34 项测试在 Linux 服务器通过
- 签名包：`cmd/verify-package` 校验通过，22 个文件，Ed25519 签名通过
- manifest 已通过宿主 JSON Schema 校验

### 3.2 构建 Linux 二进制

在 `ModelGuard-fork` 根目录，先构建 Linux 二进制。PowerShell 中注意：不要把 `GOOS`/`GOARCH` 留在环境里再执行 `go run ./cmd/package`，否则 Go 会尝试直接执行 Linux 二进制并报 exec 错误。

```powershell
$env:CGO_ENABLED = '0'
$env:GOOS = 'linux'
$env:GOARCH = 'amd64'
go build -trimpath -ldflags "-s -w -X github.com/cyeinfpro/ModelGuard/internal/runtime.Version=0.5.1" -o build/guard-linux-amd64 ./cmd/guard

$env:GOARCH = 'arm64'
go build -trimpath -ldflags "-s -w -X github.com/cyeinfpro/ModelGuard/internal/runtime.Version=0.5.1" -o build/guard-linux-arm64 ./cmd/guard

$env:GOOS = ''
$env:GOARCH = ''
$env:CGO_ENABLED = ''
```

### 3.3 签名打包

打包前先确保 `VERSION`、`internal/metadata/version_generated.go`、`README.md` 的版本标记一致：

```powershell
cd "E:\DeepSeek Harness\ModelGuard-fork"
$env:PYTHONUTF8 = '1'
python scripts/sync-metadata.py
python scripts/sync-metadata.py --check
```

签名打包：

```powershell
go run ./cmd/package `
  -key "E:\DeepSeek Harness\modelguard-signing\publisher.key" `
  -key-id "vexlune-modelguard-v1" `
  -out "dist\ModelGuard-0.5.1.s2plugin"
```

验证：

```powershell
go run ./cmd/verify-package `
  -archive "dist\ModelGuard-0.5.1.s2plugin" `
  -public-key "dist\publisher-public-key.txt"
```

当前发布包哈希：

```text
928c5bed18f58a100f7b2d7f68c6c1c3a4e3f4bd577fce66ffc2c7d77168dc07  ModelGuard-0.5.1.s2plugin
```

若更换签名 key，必须先把新公钥加入宿主 `plugins.trusted_publishers`，再分发新包；宿主用 `signature.json.key_id` 精确匹配配置键。

## 4. 服务器部署和宿主配置

### 4.1 当前宿主配置

`/opt/sub2api/config.yaml` 的插件段：

```yaml
plugins:
  allow_unsigned: true
  trusted_publishers:
    vexlune-modelguard-v1: "jep6SO4Lz/oD1bhJXxzVxCEtnsvSJVhSTNEPzkeCEYQ="
```

配置变更前有备份：

```text
/opt/sub2api/config.yaml.bak-20261219T080809Z-trusted-publisher
```

服务管理：

```bash
systemctl status sub2api
systemctl restart sub2api
curl -fsS http://127.0.0.1:8080/health
```

插件管理通过 Sub2API 管理后台的插件页面完成，管理员登录凭据不在交接包内。插件安装记录 id 当前为 3。更新方式：

1. 暂停/停用当前插件；
2. 上传新的同 ID `.s2plugin`；
3. 重新启用；
4. 打开插件控制台保存策略。

`allow_unsigned` 当前仍为 `true`。在确认新的签名插件安装并运行正常、且没有其他未签名插件依赖后，可以再把它改成 `false`；修改后需要重启 Sub2API。

### 4.2 当前线上策略和状态

从宿主持久化配置解读出的关键值：

```text
enabled = true
auto_pause = true
auto_recover = true
policy_version = 2
normal_seconds = 1800
retry_seconds = 120
quarantine_seconds = 600
timeout_seconds = 180
daily_requests = 20000
data_dir = /opt/sub2api/data/sub2api-account-guard
admin_url = http://127.0.0.1:8080
admin_key = 已配置（不导出）
targets_count = 0
```

状态目录中当前记录数为 62，持有暂停 34 条；状态分布为 quarantined 27、skipped 20、blocked 7、archived 7、passed 1。接手后不要批量恢复这些暂停：需要先和用户确认这些暂停是否符合预期，以及是否包含外部账号状态变化。

状态文件/审计文件位于：

```text
/opt/sub2api/data/sub2api-account-guard/state.json
/opt/sub2api/data/sub2api-account-guard/state.json.prev
/opt/sub2api/data/sub2api-account-guard/audit.jsonl
/opt/sub2api/data/sub2api-account-guard/budget.json
```

状态目录不要删除，升级时保留。数据库记录可用于只读检查：`1Panel-postgresql-IT0M` 容器内的 `sub2api` 数据库；插件配置加密保存在 `sub2api_plugin_installations.config_encrypted`，不要将解密后的配置或管理员密钥写入日志。

### 4.3 当前已知配置差异

- 代码默认暂停复测间隔为 300 秒；线上为 600 秒。若用户没有重新指定，保持线上值并与用户确认。
- `README.md` 写明的默认值为 300 秒；这是代码默认，不是线上当前值。
- 线上 `allow_unsigned=true` 与已签名插件并存；签名插件仍会经过 `trusted_publishers` 验签，当前状态为 `trusted`。

## 5. 最近调查过的问题

### 5.1 状态目录创建失败（已修复）

0.5.0 的新控制台在配置为空时把默认状态目录写成 `/app/data/sub2api-account-guard`；宿主运行在原生 `/opt/sub2api`，`/app` 不存在，导致插件保存配置时报状态目录创建失败。

0.5.1 修复：

- 后端默认目录从进程工作目录推导为 `/opt/sub2api/data/sub2api-account-guard`；
- 前端保存时不再强制写入 `/app/...`；
- UI 提供状态目录字段；
- 错误信息带出具体目录路径；
- 已有状态目录继续复用。

### 5.2 传输稳定性事件（未彻底定因，需后续观察）

2026-12-19 22:51:03 +08，分组“【自有号池】ChatGPT Pro”（分组 id 51）的测试流量中，账号 169（`creaks-slogan.3v+pa196w@icloud.com`）在代理 25（`美国 · 帕克韋`，`proxy.ipipgo.com:31212`）上同时出现 3 次传输失败：

- `4d6b34f1-ef08-4fe9-9985-069518a924a8`：HTTP 502，`upstream_transport_error`，耗时 1287ms
- `96e20b1b-fc5e-46d8-a7df-17be790fd675`：响应头后 SSE 中断，`upstream_read_error`，约 10.44s
- `34e98744-b279-4c1e-8cc6-c6ebacf99d3b`：响应头后 SSE 中断，`upstream_read_error`，约 10.44s

三次失败集中在同一毫秒附近，同账号随后恢复请求成功；ModelGuard 在 22:51:48 对该账号的指纹检查通过。宿主日志只能看到通用插件传输错误码，不能直接区分代理/上游断链、超时或客户端统一取消。建议后续在 `internal/runtime/forward.go` 中记录脱敏后的底层错误类型和取消状态，再重新签名发布；在此之前，如果再次固定出现于同一账号/代理，优先检查或切换其代理（当前代理 25 没有备用代理）。

## 6. 接手后建议的处理顺序

1. 先读本文件、`README.md` 和 `git diff`；确认工作树中的未提交改动。
2. 核对桌面压缩包校验和，安全保存私钥；不要把私钥放入仓库或插件包。
3. 登录服务器确认 `sub2api`、插件版本、签名状态、状态目录和当前策略。
4. 用 Linux 容器重跑 Go 测试，用本机 `npm test` 和 Linux Python 测试复核。
5. 与用户确认当前 34 条插件暂停和 600 秒复测间隔是否应保持。
6. 做新功能前先判断是否会改变暂停/恢复归属、跳过语义或状态目录默认值；这些是本分支最容易引入回归的地方。
7. 修改后按流程更新 `VERSION`、元数据、README、测试和签名包；不要直接覆盖线上状态目录。
8. 只有用户明确要求时才提交/推送 Git；当前改动的基线是上游 v0.4.3 commit `b4e7bc1`。

## 7. 交接文件说明

源码归档包含：

```text
ModelGuard-fork/
  HANDOFF.md                    <- 本文件
  README.md
  VERSION
  internal/                     <- Go 源码、测试与内嵌元数据
  ui/                           <- 新控制台
  tests/                        <- Node 与 Python 测试
  vendor/
  build/                        <- 当前 0.5.1 Linux 构建产物
  ...
modelguard-signing/
  publisher.key                 <- Ed25519 私钥，必须妥善保管
ModelGuard-0.5.1.publisher-public-key.txt
```

桌面上的压缩包校验文件为 `ModelGuard-0.5.1-source-and-signing-key.zip.sha256`。该压缩包及其校验文件也作为 `handoff-0.5.1` Release 的附件上传到私有 GitHub 仓库。压缩包自身哈希只放在归档外的校验文件中；不要把校验文件哈希写进归档内的本文件，否则会形成循环依赖。

仓库地址：`https://github.com/Hinln/ModelGuard`。该仓库为 Private；需要让接手者获取仓库访问权限后才能下载源码和 Release 中的签名材料。

签名包的哈希是 `928c5bed18f58a100f7b2d7f68c6c1c3a4e3f4bd577fce66ffc2c7d77168dc07`。如果后续重新构建插件包，需同步更新此处的哈希或在校验文件中记录，并以实际 `verify-package` 结果为准。
