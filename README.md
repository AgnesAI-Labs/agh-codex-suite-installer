# Agnes Codex Suite 迁移助手

本插件由上游同名安装器包转换而来，保留原有迁移语义：把十一个 Codex Suite 成员按锁定版本梳理为同一 profile 的直接插件，并核查该 profile 的宿主激活状态。

不建议新安装使用。请从插件市场按需分别安装所需产品；本插件只用于既有 profile 的迁移与维护。

## 与原 CLI 的对应关系

| 原 CLI 行为 | 本插件对应能力 |
| --- | --- |
| `--help` 帮助文本、成员列表 | `codex_suite_members` 工具 |
| `--profile` / `--dry-run` 计划输出 | `codex_suite_plan` 工具 |
| 备份现状、生成待执行命令 | `codex_suite_snapshot` 工具（需 `confirm: true`） |
| 解析参数、校验 profile 名、锁定成员版本 | `lib/suite.mjs` 纯函数 |
| spawn 上游宿主二进制执行 add/remove、重写 profile 清单 | 只打印等价的 `agh` 命令，由操作者显式执行 |

## 工具

- `codex_suite_members`：只读，列出十一个成员与精确版本，以及 AGH 的安装调用形状。
- `codex_suite_plan`：只读，读取 `AGH_HOME/profiles/<profile>/agnes-lock.json`，按成员的 `version` 与 `state.enabled` 输出 `missing` / `mismatch` / `disabled` / `enabled` 差异和待执行命令。
- `codex_suite_snapshot`：只增不改，在该 profile 下新建 `.codex-suite-migration/`，写入 lockfile 副本、计划全文和迁移脚本；必须传 `confirm: true`，已存在文件一律拒绝覆盖。

## 为什么不再直接安装或改写 profile

AGH 的插件安装与激活由宿主持有：状态写在 `agnes-lock.json`（`packages[id].version`、`state.enabled`），安装入口是 `agh plugins add <source> --yes`，启停入口是 `agh plugins enable|disable` 与 `agh package remove`。上游写法里的 `package.json` 依赖列表、`pnpm-workspace.yaml` 的 `allowBuilds` 段在 AGH 中并不存在，所以转换后：

- 不再写入 `package.json` / `pnpm-workspace.yaml`，也不发明 `agh.profile.plugins` 之类的激活键；
- 不代用户改写 `agnes-lock.json`，避免 `resolvedProfileHash` 与实际状态失配；
- 所有路径都以 `AGH_HOME` 为根，测试可指向临时目录；
- 成员版本来自发布时锁定的精确版本，安装时不重新解析；
- lockfile 缺失、损坏或命令参数非法都以可读文本返回，不抛异常；
- 不发起任何网络请求，不启动子进程，不写入 profile 快照目录以外的路径。

## 许可

Apache-2.0，见 `LICENSE`。
