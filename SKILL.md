---
name: codex-suite-migration
description: 把已有 AGH profile 迁移到十一个锁定版本的 Codex Suite 成员：先读 lockfile 体检、再出快照脚本、由操作者执行宿主命令、最后校验。
---

# Codex Suite 迁移

本技能只服务已有 profile 的迁移与维护，不作为新安装入口。新装请从插件市场按需分别安装单个产品。

## 1. 体检

调用 `codex_suite_plan`，传入 `profile`（默认 `web`）。它读取 `AGH_HOME/profiles/<profile>/agnes-lock.json`，这是 AGH 记录插件安装与激活的唯一位置：

- `packages["<包名>"].version`：宿主实际解析到的精确版本；
- `packages["<包名>"].state.enabled`：宿主激活开关；
- `packages["<包名>"].source`：该包从哪个来源安装。

输出会给出十一个成员各自的 `missing` / `mismatch` / `disabled` / `enabled` 状态、已废弃聚合包是否存在，以及其他与本套件无关的已启用插件（本插件不会碰它们）。

先确认三类差异符合预期，再进入下一步。

## 2. 快照与脚本

调用 `codex_suite_snapshot`，同一 `profile`，并显式传 `confirm: true`。不带 `confirm` 时只回显计划，不写任何文件。

它只在该 profile 下新建 `.codex-suite-migration/` 目录，写入三个新文件：

- `agnes-lock.snapshot.json`：`agnes-lock.json` 的逐字副本，出问题时用来对照；
- `plan.txt`：体检全文；
- `codex-suite-migrate.sh`：按体检结论生成的 `agh` 命令清单。

已有同名文件时直接拒绝，绝不覆盖。`agnes-lock.json` 本身、profile 内任何宿主托管文件都不会被改写：激活状态与顺序由宿主维护，手改 lockfile 会让 `resolvedProfileHash` 与实际状态不一致。

## 3. 执行宿主命令

逐条阅读并执行 `codex-suite-migrate.sh` 里的命令，例如：

```sh
agh plugins add <成员 tarball|目录|url> --yes
agh plugins enable <包名> --yes
agh package remove <旧聚合包> --yes
agh package status --json
```

成员版本来自安装器发布时锁定的精确版本，不从 registry 重新解析最新版。`agh plugins add` 需要提供该精确版本对应的 tarball、目录或 URL，命令里的 `<source of …>` 占位符要替换成实际来源。

## 4. 校验

1. 重新运行 `codex_suite_plan`：十一个成员都应为 `enabled`，`missing` 与 `mismatch` 为 0。
2. 运行 `agh package status --json`，确认成员以锁定版本出现在该 profile。
3. 重启宿主并刷新工作台，逐个打开成员产品页确认可用。
4. 任何一步失败：对照 `.codex-suite-migration/agnes-lock.snapshot.json` 与 `agh package status --json` 查明差异，再决定回滚；不要在只完成一半迁移的 profile 上继续安装。

## 注意事项

- 只在明确的 profile 上操作；`AGH_HOME` 决定 profile 根目录，测试时把它指向临时目录。
- `codex_suite_snapshot` 只新增文件，不修改宿主状态；安装、启用、删除都必须由操作者显式执行。
- 成员列表与版本固定在本插件 `lib/suite.mjs` 的 `MEMBER_TABLE`，升级需随插件版本一起更新。
