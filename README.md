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

[Node.js 22.12+ · macOS · Linux · WSL · Windows (phase 1 cleanup)](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md)

## agent integrations

<table>
  <thead>
    <tr>
      <th scope="col">Client</th>
      <th scope="col">Checks</th>
      <th scope="col">Cleanup</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openclaw.svg" alt="" /> <a href="https://docs.openclaw.ai/">OpenClaw</a></td>
      <td>Sessions, memory, worktrees</td>
      <td>Clean up old shell snapshots</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-claude.jpg" alt="" /> <a href="https://code.claude.com/docs/en/overview">Claude Code</a></td>
      <td>Sessions, logs, caches</td>
      <td>Clean up debug logs and changelog cache</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cline.png" alt="" /> <a href="https://github.com/cline/cline">Cline CLI</a></td>
      <td>Sessions, databases, logs</td>
      <td>Clean up the stale CLI log</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-continue.png" alt="" /> <a href="https://github.com/continuedev/continue">Continue CLI</a></td>
      <td>CLI logs</td>
      <td>Clean up numbered CLI logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-crush.png" alt="" /> <a href="https://github.com/charmbracelet/crush">Crush</a></td>
      <td>Project logs and database</td>
      <td>Clean up rotated project logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-cursor.jpg" alt="" /> <a href="https://cursor.com/docs">Cursor</a></td>
      <td>Workspaces, database, logs</td>
      <td>Clean up old desktop logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-deepagents.png" alt="" /> <a href="https://github.com/langchain-ai/deepagents">Deep Agents Code</a></td>
      <td>Updater logs</td>
      <td>Clean up old update logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-dsh.png" alt="" /> <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a></td>
      <td>Startup diagnostics</td>
      <td>Clean up old failure reports</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-gemini.png" alt="" /> <a href="https://github.com/google-gemini/gemini-cli">Gemini CLI</a></td>
      <td>Project history, logs</td>
      <td>Clean up old background process logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-copilot.png" alt="" /> <a href="https://github.com/github/copilot-cli">GitHub Copilot CLI</a></td>
      <td>Sessions, process logs</td>
      <td>Clean up old CLI process logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-goose.png" alt="" /> <a href="https://github.com/aaif-goose/goose">Goose</a></td>
      <td>CLI and server logs</td>
      <td>Clean up dated CLI logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-grok-build.svg" alt="" /> <a href="https://docs.x.ai/build/overview">Grok Build</a></td>
      <td>Sessions, memory, logs</td>
      <td>Clean up instrumentation logs on supported builds</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-hermes.png" alt="" /> <a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a></td>
      <td>Sessions, database, logs</td>
      <td>Clean up numbered log backups</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kilo.png" alt="" /> <a href="https://github.com/Kilo-Org/kilocode">Kilo Code</a></td>
      <td>Dated CLI logs</td>
      <td>Keep the newest ten, clean up older logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-kimi.png" alt="" /> <a href="https://github.com/MoonshotAI/kimi-code">Kimi Code</a></td>
      <td>Global logs and sessions</td>
      <td>Clean up rotated global logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-vibe.png" alt="" /> <a href="https://github.com/mistralai/mistral-vibe">Mistral Vibe</a></td>
      <td>Application logs</td>
      <td>Clean up the rotated log</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-nanobot.png" alt="" /> <a href="https://github.com/HKUDS/nanobot">nanobot</a></td>
      <td>Gateway logs</td>
      <td>Clean up rotated gateway logs</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-omp.png" alt="" /> <a href="https://github.com/can1357/oh-my-pi">oh-my-pi</a></td>
      <td>Process logs</td>
      <td>Clean up logs from exited processes</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-openai.jpg" alt="" /> <a href="https://github.com/openai/codex">OpenAI Codex</a></td>
      <td>Sessions, worktrees, databases</td>
      <td><a href="https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#compact-an-offline-codex-database">Offline SQLite compaction</a></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-opencode.png" alt="" /> <a href="https://opencode.ai/">OpenCode</a></td>
      <td>Snapshots, logs</td>
      <td>Clean up dated CLI logs, keep the newest ten</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-pi.png" alt="" /> <a href="https://github.com/earendil-works/pi">Pi</a></td>
      <td>Sessions, tools</td>
      <td>Clean up leftover <code>fd</code> and <code>ripgrep</code> downloads</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-qwen.png" alt="" /> <a href="https://github.com/QwenLM/qwen-code">Qwen Code</a></td>
      <td>Project history, debug logs</td>
      <td>Clean up old debug logs, keep <code>latest</code></td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-t3.png" alt="" /> <a href="https://github.com/pingdotgg/t3code">T3 Code</a></td>
      <td>Server data, traces</td>
      <td>Clean up rotated server traces</td>
    </tr>
    <tr>
      <td nowrap><img width="20" src="https://raw.githubusercontent.com/vincentkoc/agentrinse/main/docs/client-zed.svg" alt="" /> <a href="https://zed.dev/docs/ai/overview">Zed</a></td>
      <td>Agent state, logs</td>
      <td>Clean up <code>Zed.log.old</code></td>
    </tr>
  </tbody>
</table>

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

To preinstall the CLI in an Agentworks account or an Asylum image, use the [persistent environment recipes](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md#install-in-a-persistent-agent-environment).

</details>

[Automation](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Agent skill](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Contributing](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
