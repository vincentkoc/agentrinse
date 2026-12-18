<img src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/agentrinse.jpg" alt="AgentRinse: a lobster being rinsed under a handheld shower"/>

# agentrinse 🫧

automagically clean up the junk your coding agents leave behind.

[![npm](https://img.shields.io/npm/v/agentrinse)](https://www.npmjs.com/package/agentrinse) [![CI](https://img.shields.io/github/actions/workflow/status/vincentkoc/agentrinse/ci.yml?branch=main&label=CI)](https://github.com/vincentkoc/agentrinse/actions/workflows/ci.yml) [![MIT license](https://img.shields.io/github/license/vincentkoc/agentrinse)](https://github.com/vincentkoc/agentrinse/blob/main/LICENSE)

**English** · [简体中文](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.zh-CN.md) · [日本語](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ja.md) · [한국어](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ko.md) · [Español](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.es.md) · [Français](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.fr.md) · [Deutsch](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.de.md) · [Русский](https://github.com/vincentkoc/agentrinse/blob/main/docs/i18n/README.ru.md)

See how much disk space coding agents use. Preview cleanup from the checkout you want to keep. AgentRinse protects active work, branches, stashes and chat history.

Choose which build directories to clean and how long to keep them. To support a new tool or cache, [adapt an existing rule](https://github.com/vincentkoc/agentrinse/blob/main/docs/cleanup-rules.md#add-a-rule-and-its-fixture). Schedule AgentRinse with cron to [run cleanup in the background](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#closeout-profile) before old builds fill your disk.

```sh
npm install -g agentrinse
agentrinse worktrees --measure
agentrinse clean --profile closeout --max-risk recoverable
```

[Node.js 22.12+ · macOS · Linux · WSL · Windows (audit only)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## agent integrations

| Client                                                                                                                                                                                 | Checks                         | Cleanup                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> [OpenAI Codex](https://github.com/openai/codex)                    | Sessions, worktrees, databases | [Offline SQLite compaction](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database) |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | Sessions, logs, caches         | Clean up debug logs and changelog cache                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | Workspaces, database, logs     | Clean up old desktop logs                                                                                                            |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | Sessions, process logs         | Clean up old CLI process logs                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | Agent state, logs              | Clean up `Zed.log.old`                                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | Snapshots, logs                | Clean up dated CLI logs, keep the newest ten                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | Sessions, memory, worktrees    | Clean up old shell snapshots                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | Sessions, database, logs       | Clean up numbered log backups                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | Sessions, tools                | Clean up leftover `fd` and `ripgrep` downloads                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | Project history, logs          | Clean up old background process logs                                                                                                 |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | Server data, traces            | Clean up rotated server traces                                                                                                       |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | Sessions, databases, logs      | Clean up the stale CLI log                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | Project history, debug logs    | Clean up old debug logs, keep `latest`                                                                                               |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | CLI and server logs            | Clean up dated CLI logs                                                                                                              |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | Project logs and database      | Clean up rotated project logs                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | Global logs and sessions       | Clean up rotated global logs                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | Process logs                   | Clean up logs from exited processes                                                                                                  |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | Startup diagnostics            | Clean up old failure reports                                                                                                         |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | Gateway logs                   | Clean up rotated gateway logs                                                                                                        |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | CLI logs                       | Clean up numbered CLI logs                                                                                                           |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | Dated CLI logs                 | Keep the newest ten, clean up older logs                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | Application logs               | Clean up the rotated log                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | Updater logs                   | Clean up old update logs                                                                                                             |
| <img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | Sessions, memory, logs         | Clean up instrumentation logs on supported builds                                                                                    |

Preview one client’s files with `agentrinse clean --remove-provider-files zed`. See the [provider IDs and eligible files](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider). Add `--apply` to confirm permanent removal.

## cleanup and recovery

| Action                                                                                                                  | Risk           | What happens                        | Recovery            |
| ----------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------- | ------------------- |
| 🌿 Worktree quarantine                                                                                                  | `recoverable`  | Move the checkout, keep the branch  | `undo`              |
| 🧾 Log or cache quarantine                                                                                              | `recoverable`  | Move an eligible file listed above  | `undo`              |
| 🧹 [Build cleanup](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects)          | `safe`         | Delete a configured build directory | Rebuild             |
| 🗜️ Codex compaction                                                                                                     | `experimental` | Keep a backup of the database       | `undo` before reuse |
| 🧽 [File removal](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#remove-files-from-one-provider) | `destructive`  | Free space for one client now       | None                |
| 🗑️ [Purge](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine)                        | `destructive`  | Delete selected backups permanently | None                |

**Quarantine frees no space until you purge.** A `recoverable` plan can also include `safe` build cleanup, which you can’t undo.

<details>
<summary><strong>Apply a reviewed plan or restore a checkout</strong></summary>

The preview saves a plan and protects your current checkout. Other worktrees must be clean, pushed and idle for 14 days by default. If you see `Eligible actions: 0`, check the saved `Audit` for reasons.

Copy the `Plan` and `Config` paths from the same preview. Check every action’s `type` and `target.path`.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

Apply only if you approve every action. AgentRinse rechecks each target. Plans expire after 30 minutes by default.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

Find the run ID with `agentrinse history`. Use `agentrinse undo RUN_ID` to restore quarantined files or `agentrinse purge --run RUN_ID` to preview permanent removal.

</details>

<details>
<summary><strong>Commands at a glance</strong></summary>

| Task                                                                                                                            | Command                                                    |
| ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Check prerequisites                                                                                                             | `agentrinse doctor`                                        |
| Scan a custom [worktree directory](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md)                        | `agentrinse worktrees --root "$HOME/worktrees" --measure`  |
| Inspect Git storage from the primary checkout                                                                                   | `agentrinse git-inventory --repo "$PWD"`                   |
| Measure the default [npm cache](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md)                             | `agentrinse storage --rule npm.content --measure`          |
| Check two clients without saving a report                                                                                       | `agentrinse audit --quick --providers codex,claude --json` |
| List [supported tools](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md)                                     | `agentrinse adapters`                                      |
| Check [Docker and runtime settings](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#provider-adapters) | `agentrinse config show`                                   |
| List past cleanup runs                                                                                                          | `agentrinse history`                                       |
| Preview expired backups                                                                                                         | `agentrinse purge --expired`                               |

</details>

<details>
<summary><strong>Other ways to install</strong></summary>

| Method                            | Command                                  |
| --------------------------------- | ---------------------------------------- |
| One scan without a global install | `npx agentrinse worktrees --measure`     |
| Homebrew                          | `brew install vincentkoc/tap/agentrinse` |
| pnpm                              | `pnpm add -g agentrinse`                 |

</details>

[Automation](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Agent skill](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Contributing](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
