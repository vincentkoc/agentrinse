# Development Safety

Development and CI use synthetic homes only.

## Local Verification

Linux process-ownership fixtures use `/usr/bin/cc` to verify executable holders,
main-thread exit and restricted access against real `/proc` entries. They inspect
only test-owned child processes, end them through EOF, and are skipped on other
platforms. Linux test files run sequentially so a fixture that denies process
inspection cannot interfere with another test's cleanup checks.

```bash
pnpm check
pnpm smoke
pnpm smoke:package
pnpm pack:check
```

`pnpm check` runs formatting, lint, type checking, all unit and integration
tests, and JSON Schema drift verification.

Linux CI runs each verification step in a disposable Docker container with its
own PID namespace. The containers use pinned full Node 22 or Node 24 images, a
non-root user, no Linux capabilities, and one dependency installation per job.
Only the job's workspace and private home are mounted. Source checks, package
checks and both smoke commands keep their normal assertions. Release validation
uses the same containers around verification while preserving the selected tag,
package creation, checksums and exact tarball smoke.

The verification images build Git 2.56.1 from the upstream archive after checking
its pinned SHA-256. Each job verifies that its runtime selects that Git. The
native multi-pack-index tests check the written format version so both v1 and v2
are exercised. Local runs of those tests need Git 2.54 or newer.

These checks prove behavior within the container's visible processes. On a host
with restricted same-user process information, AgentRinse continues to block
cleanup. The native denial fixture verifies that refusal inside CI too. Run local
checks as a non-root user so permission tests remain active.

`pnpm smoke` builds the CLI and:

1. creates a temporary synthetic home and passes the destructive-root guard
2. writes synthetic provider resources and a project source file
3. creates one configured `node_modules` artifact
4. saves an audit and content-addressed plan
5. verifies preview does not mutate
6. applies the plan with an isolated state directory
7. verifies the exact artifact is gone
8. verifies the project source file remains
9. creates a disposable Git remote, main worktree, and pushed linked worktree
10. audits and quarantines the linked worktree at `recoverable` risk
11. verifies zero immediate reclaim and durable pending bytes
12. restores it through `agentrinse undo`
13. quarantines it again and purges it through clean Git removal
14. verifies the path and Git registration are gone
15. validates the completed journals and quarantine manifests

It never reads data from `$HOME`.

## Fixture Rules

- allocate Vitest directories with `createFixtureDirectory` and script directories with `createScriptFixture`; both retain the caller’s chosen temporary parent and dispose of their exact allocation at teardown
- call `assertDestructiveFixtureRoot` before any fixture can remove data
- keep destructive roots below the resolved OS temporary directory
- never use `/`, the temporary root itself, the real home, an ancestor of the
  repository checkout, or a path reached through an escaping symlink
- never copy real transcripts or provider databases into Git
- replace personal paths with `/tmp` or `/fixture`
- never preserve real hostnames, usernames, tokens, emails, or IP addresses
- use fake process and owner-command runners where practical
- test every new mutation with stale identity, symlink, active process,
  rollback, partial failure, and source-preservation cases
- worktree tests must use disposable repositories and must never target a
  developer checkout

## Manual release E2E

Run these commands on a fresh Linux Crabbox with Node 24, Git, SQLite and
`lsof`. Use a private temporary directory outside the checkout and runner
home. The E2E suite inspects real processes, so an active provider can block
cleanup. Run it on an idle box.

```sh
pnpm install --frozen-lockfile
pnpm build
npm pack
package="agentrinse-$(node -p "require('./package.json').version").tgz"
pnpm smoke:package -- "$package"
pnpm e2e -- "$package"
```

Both commands install the same tarball in separate temporary prefixes. The
package smoke covers quarantine, undo and purge. The E2E suite checks six
providers with synthetic homes, including consent, cleanup scope, repeat
runs, open log files and journal records. It also changes a planned build, swaps in a
symlink and holds a file open in another process. Only the unchanged,
idle build should be removed.

`pnpm e2e` without a path builds and packs the checkout. Record the printed
SHA-256 with the result and release the box. This suite runs separately
from `pnpm check` and CI.
