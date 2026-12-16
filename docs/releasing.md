# Releasing

## Reservation Publish

The unscoped `agentrinse` name was unclaimed when `0.0.0` was prepared.
Registry availability must be checked again immediately before publishing.

Trusted publishing cannot be configured until the package exists. Bootstrap
the unsupported reservation package once from a maintainer machine with npm
account 2FA:

```bash
pnpm check
pnpm pack:check
npm publish --access public
```

Verify that `npm view agentrinse@0.0.0` succeeds and that a clean global install
reports `0.0.0`. This is the only release that should require local registry
credentials. Create the `v0.0.0` GitHub release only after that verification.
The release workflow compares every extracted registry package file with the
tagged source instead of trying to publish the reservation package again.

## Trusted Publisher

After the first publish:

1. configure the npm package trusted publisher for GitHub Actions
2. select repository `vincentkoc/agentrinse`
3. select workflow `.github/workflows/release.yml`
4. select environment `npm`
5. protect the GitHub `npm` environment with the desired reviewer policy

The workflow uses GitHub-hosted runners, OIDC `id-token: write`, and npm
11.18.0. It does not require a long-lived npm token.

The repository is public. Trusted publishing automatically emits npm
provenance and avoids a long-lived publish secret.

## Supported Releases

1. update `package.json`, `src/version.ts`, and `CHANGELOG.md`
2. run `pnpm check`, `pnpm smoke`, and `pnpm pack:check`
3. run [package smoke and manual E2E](development.md#manual-release-e2e)
   on the same tarball in Crabbox. Set `TMPDIR` to a private directory
   outside both the checkout and the runner's home.
4. push the exact validated commit
5. publish a GitHub release tagged `v<package-version>`
6. verify the Release workflow, npm version, package contents, and CLI smoke
7. update repository `vincentkoc/homebrew-tap` to the exact GitHub release
   tarball and SHA-256
8. verify a clean Homebrew install, formula test, and upgrade path

The workflow refuses tags that do not exactly match `package.json`.

The release workflow builds the package once in an unprivileged job. That
exact tarball is:

- checksummed with SHA-256
- installed and exercised through audit, plan, and apply
- passed to the OIDC-only npm publish job
- attached to the GitHub release with its `.sha256` file

The npm job has no repository write permission. The release-asset job has no
OIDC token or npm environment, runs only after npm publication succeeds, and
never overwrites existing assets. Verify the published registry integrity and
the GitHub checksum against the downloaded tarball after every release.

If a release-triggered run contains obsolete verification automation, run the
current workflow manually with `release_tag` set to the existing tag. Manual
dispatches run in a separate validation job without the `npm` environment or
OIDC permission. Publishing remains release-event-only.

The first supported release is `0.1.0`. Never advertise `0.0.0` for cleanup
against real developer state.

## Homebrew

The formula lives in repository `vincentkoc/homebrew-tap` as
`Formula/agentrinse.rb`. Homebrew exposes that repository as tap
`vincentkoc/tap`. The formula installs the released npm tarball with its
production dependencies and links the `agentrinse` executable.

For each release:

1. download the exact `agentrinse-<version>.tgz` GitHub release asset
2. verify its `.sha256` file
3. update formula `version`, `url`, and `sha256`
4. run `brew audit --strict vincentkoc/tap/agentrinse`
5. run `brew test vincentkoc/tap/agentrinse`
6. install in a clean prefix and verify `agentrinse --version`
7. exercise packaged audit, plan, quarantine, undo, and purge against only a
   disposable repository

Never point formula tests at the operator's home or existing worktrees.
