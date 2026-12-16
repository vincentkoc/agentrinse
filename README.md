# agentrinse 🫧

audit first. clean deliberately. recover when it matters.

AgentRinse is a CLI for cleaning up after coding agents. It shows you how
much space Git worktrees, build outputs and caches take up, then helps you
decide what can go.

A checkout can sit untouched for weeks and still belong to a Codex session.
AgentRinse leaves it in place and tells you why. It also protects your
current checkout, Git branches, stashes and chat history.

## Where did my disk space go?

With Node.js 22.12 or newer, try a read-only scan without installing globally.

```sh
npx agentrinse worktrees --measure
```

This looks for checkouts in managed directories such as `~/.codex/worktrees`.
If you keep yours elsewhere, point `--root` at the directory that contains
them. For example, run `npx agentrinse worktrees --root "$HOME/worktrees" --measure`.

Look for large checkouts first. The scan includes worktrees that Codex
manages. AgentRinse leaves their cleanup to Codex.

## Install

```sh
npm install -g agentrinse
agentrinse doctor
```

You can also install with `pnpm add -g agentrinse` or `brew install vincentkoc/tap/agentrinse`.

`doctor` checks Git, `lsof` and other [platform requirements](https://github.com/vincentkoc/agentrinse/blob/main/docs/platforms.md).
Cleanup runs on macOS, Linux and the Linux filesystem in WSL. Native Windows
supports audits only.

## Clean up after a merge

Once you’ve pushed your work, run this from the checkout you want to keep.

```sh
agentrinse clean --profile closeout --max-risk recoverable
```

This saves a plan and leaves your files in place. AgentRinse checks the
other worktrees for unpushed commits, local changes, running processes and
references from Codex and Claude. By default, a worktree must also have
been idle for at least 14 days.

Here’s part of a preview from a small test repository.

```text
Eligible actions: 1
Estimated reclaim: 0 bytes
Pending quarantine: 15 bytes
```

**Why zero bytes?** Quarantine moves the checkout so you can restore it.
It still takes up space until you purge it.

If you see `Eligible actions: 0`, stop here. Check the diagnostics and the
saved `Audit` file for reasons. If ownership is unclear, the checkout stays put.

### Review and apply the saved plan

Use the `Plan` and `Config` paths from the same preview. Check each action’s
`type` and `target.path`.

```sh
PLAN="/path/to/plan.json"
CONFIG="/path/to/plan.config.json"
agentrinse show plan "$PLAN"
```

- `worktree.quarantine` moves the checkout and keeps its branch.
- `artifacts.remove` **permanently removes** a build directory. This only appears for [projects you configured](https://github.com/vincentkoc/agentrinse/blob/main/docs/configuration.md#artifact-projects). The `recoverable` setting includes these actions too.

If every action looks right, apply that plan. Plans expire after 30 minutes
by default. AgentRinse checks each target again before it changes anything.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk recoverable
```

### Get a checkout back

Find the run ID with `agentrinse history`. Replace `RUN_ID` with that ID.

```sh
agentrinse undo RUN_ID
```

To free the space, preview the files with `agentrinse purge --run RUN_ID`.
[Permanent purge](https://github.com/vincentkoc/agentrinse/blob/main/docs/recovery.md#purge-quarantine) is a separate step.
You can’t undo it.

## What else can I check?

| Task                                                                                                                                     | Read-only command                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Measure the default [npm cache](https://github.com/vincentkoc/agentrinse/blob/main/docs/storage.md)                                      | `agentrinse storage --rule npm.content --measure`          |
| Inspect [Git storage and linked worktrees](https://github.com/vincentkoc/agentrinse/blob/main/docs/worktrees.md) from a primary checkout | `agentrinse git-inventory --repo "$PWD"`                   |
| Check Codex and Claude without saving a report                                                                                           | `agentrinse audit --quick --providers codex,claude --json` |

The [adapter guide](https://github.com/vincentkoc/agentrinse/blob/main/docs/adapters.md) also covers Cursor, GitHub Copilot CLI,
Zed, OpenCode, OpenClaw and Grok Build.

[Automate cleanup](https://github.com/vincentkoc/agentrinse/blob/main/docs/automation.md) · [Use the agent skill](https://github.com/vincentkoc/agentrinse/blob/main/skills/agentrinse/SKILL.md) · [Contribute](https://github.com/vincentkoc/agentrinse/blob/main/CONTRIBUTING.md)
