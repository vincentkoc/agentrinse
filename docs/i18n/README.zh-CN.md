<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse：用手持花洒冲洗一只龙虾"/>

# agentrinse 🫧

自动清理编程智能体留下的垃圾，像变魔术一样。

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![MIT 许可证](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

[English](https://github.com/vincentkoc/agentrinse/blob/main/README.md) · **简体中文** · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

查看编程智能体占用了多少磁盘空间。在你想保留的工作树中预览清理操作。AgentRinse 会保护正在进行的工作、分支、Git 暂存记录（stash）和聊天记录。

你可以选择要清理的构建目录，并设置保留期限。要支持新工具或缓存，可以[修改现有规则](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture)。用 cron 定时运行 AgentRinse，在旧构建产物占满磁盘之前[在后台清理](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile)。

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (仅支持审计)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## 智能体集成

| 客户端                                                                                                                                                                                 | 检查对象               | 清理操作                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | 会话、工作树、数据库   | [离线压缩 SQLite 数据库](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | 会话、日志、缓存       | 清理调试日志和更新日志缓存                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | 工作区、数据库、日志   | 清理旧的桌面应用日志                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | 会话、进程日志         | 清理旧的 CLI 进程日志                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | 智能体状态、日志       | 清理 `Zed.log.old`                                                                                                                |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | 快照、日志             | 清理带日期的 CLI 日志，保留最新的 10 份                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | 会话、记忆、工作树     | 清理旧的 shell 快照                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | 会话、数据库、日志     | 清理带编号的日志备份                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | 会话、工具             | 清理残留的 `fd` 和 `ripgrep` 下载文件                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | 项目历史记录、日志     | 清理旧的后台进程日志                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | 服务器数据、跟踪记录   | 清理轮转后的服务器跟踪记录                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | 会话、数据库、日志     | 清理过期的 CLI 日志                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | 项目历史记录、调试日志 | 清理旧的调试日志，保留 `latest`                                                                                                   |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | CLI 和服务器日志       | 清理带日期的 CLI 日志                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | 项目日志和数据库       | 清理轮转后的项目日志                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | 全局日志和会话         | 清理轮转后的全局日志                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | 进程日志               | 清理已退出进程的日志                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | 启动诊断信息           | 清理旧的故障报告                                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | 网关日志               | 清理轮转后的网关日志                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | CLI 日志               | 清理带编号的 CLI 日志                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | 带日期的 CLI 日志      | 保留最新的 10 份，清理更早的日志                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | 应用程序日志           | 清理轮转后的日志                                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | 更新程序日志           | 清理旧的更新日志                                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | 会话、记忆、日志       | 在支持的版本中清理插桩日志                                                                                                        |

运行 `agentrinse clean --remove-provider-files zed` 可预览单个客户端待删除的文件。参阅[提供方 ID 和可清理的文件](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider)。添加 `--apply` 即表示确认永久删除。

## 清理与恢复

| 操作                                                                                                                | 风险           | 执行内容                     | 恢复方式                    |
| ------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------- | --------------------------- |
| 🌿 隔离工作树                                                                                                       | `recoverable`  | 移动工作树目录，保留分支     | `undo`                      |
| 🧾 隔离日志或缓存                                                                                                   | `recoverable`  | 移动上表中符合条件的文件     | `undo`                      |
| 🧹 [清理构建产物](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)       | `safe`         | 删除配置中指定的构建目录     | 重新构建                    |
| 🗜️ 压缩 Codex 数据库                                                                                                | `experimental` | 保留数据库备份               | 再次使用数据库前执行 `undo` |
| 🧽 [删除文件](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | 立即释放单个客户端占用的空间 | 无法恢复                    |
| 🗑️ [清空隔离区中的所选备份](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)   | `destructive`  | 永久删除所选备份             | 无法恢复                    |

**仅隔离文件不会释放磁盘空间，彻底删除后才会。** `recoverable` 计划也可能包含标记为 `safe` 的构建清理操作，这类操作无法撤销。

<details>
<summary><strong>执行已审核的计划或恢复工作树</strong></summary>

预览会保存计划并保护当前工作树。默认情况下，其他工作树必须没有未提交的更改、所有提交均已推送，且已闲置至少 14 天。如果看到 `Eligible actions: 0`，请查看已保存的 `Audit`，了解原因。

从同一次预览中复制 `Plan` 和 `Config` 的路径。检查每项操作的 `type` 和 `target.path`。

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

只有在同意所有操作后才能执行计划。AgentRinse 会重新检查每个目标。计划默认在 30 分钟后过期。

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

运行 `agentrinse history` 查找运行 ID。用 `agentrinse undo RUN_ID` 恢复已隔离的文件，或用 `agentrinse purge --run RUN_ID` 预览将永久删除的文件。

</details>

<details>
<summary><strong>命令速查</strong></summary>

| 任务                                                                                                                   | 命令                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 检查运行环境是否满足要求                                                                                               | `agentrinse doctor`                                        |
| 扫描自定义[工作树目录](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md)                           | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| 从主工作树查看 Git 存储情况                                                                                            | `agentrinse git-inventory --repo "$PWD"`                   |
| 测量默认 [npm 缓存](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md)的大小                          | `agentrinse storage --rule npm.content --measure`          |
| 检查两个客户端，不保存报告                                                                                             | `agentrinse audit --quick --providers codex,claude --json` |
| 列出[支持的工具](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md)                                  | `agentrinse adapters`                                      |
| 检查 [Docker 和运行时设置](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) | `agentrinse config show`                                   |
| 列出以往的清理记录                                                                                                     | `agentrinse history`                                       |
| 预览已过期的备份                                                                                                       | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>其他安装方式</strong></summary>

| 方式                     | 命令                                     |
| ------------------------ | ---------------------------------------- |
| 不全局安装，直接扫描一次 | `npx agentrinse worktrees --measure`     |
| Homebrew                 | `brew install vincentkoc/tap/agentrinse` |
| pnpm                     | `pnpm add -g agentrinse`                 |

</details>

[自动化](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [智能体技能](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [贡献指南](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
