# @reelout/cargo

Cargo integration for [ReelOut](https://github.com/reelout/reelout). The
plugin discovers Cargo workspaces, updates crate manifests and internal
dependency ranges, refreshes the lockfile, and publishes crates to
crates.io. The package also exports manifest, workspace, sparse-index, and
publishing utilities for standalone use.

## Installation

The `reelout` CLI includes this plugin through `@reelout/config`. Install it
separately only when using it outside the CLI.

```sh
npm install @reelout/cargo
```

This ESM-only package requires Node.js `>=24.15`.

## Usage

The default configuration includes this plugin. It activates only when the
workspace root has a `Cargo.toml` and stays inactive otherwise, so non-Rust
repositories run it without side effects. Pass options as a tuple when
needed:

```ts
export default {
  plugins: [
    '@reelout/core/analyzer',
    '@reelout/core/builder',
    '@reelout/core/changelog',
    '@reelout/npm',
    ['@reelout/cargo', { allowDirty: true }],
    '@reelout/git',
    '@reelout/github',
    '@reelout/gitlab',
  ],
}
```

The plugin accepts two options: `allowDirty` publishes despite uncommitted
changes in the packaged files, and `noVerify` skips cargo's verification
build. Dry runs imply `allowDirty`, because they upload nothing.

Crates are published with the token from the `CARGO_REGISTRY_TOKEN`
environment variable, cargo's credentials file (`~/.cargo/credentials` or
`~/.cargo/credentials.toml`, honoring `CARGO_HOME`), or the `[registry]`
table of a cargo configuration file such as `~/.cargo/config.toml` or the
project's `.cargo/config.toml`, following `include` entries the way cargo
follows them; a token that authenticates the publish is verified
against crates.io's `/api/v1/me` endpoint before any manifest is
written, dry runs included, even though cargo itself does not
authenticate a crates.io dry run. A blank token is a credential
configuration error when cargo tries `cargo:token` first, because cargo
uses the blank value and stops its provider chain there; when another
provider is tried first, the release continues through it with a warning
that a declining provider would leave the blank token to stop the chain;
a specific provider other than `cargo:token` ignores the token. Before publishing, the plugin checks
crates.io's per-user publish rate limits for token- and
provider-authenticated releases, but not for trusted-publishing
releases, whose auth carries no user id and skips those buckets. On
GitHub Actions without a registry token, and
while no credential provider authenticates cargo, crates.io trusted
publishing exchanges the workflow's OIDC identity token for a
short-lived publish token; outside GitHub Actions, the same flow runs
when `CARGO_ID_TOKEN` or `CRATES_IO_ID_TOKEN` is set. Versions the
registry already holds are skipped when a local pack matches the
published checksum, and a publish that races a concurrent publication
of identical content completes without failing.

crates.io has no release-channel mechanism: crate publishes ignore the
channel, and only the prerelease qualifier affects crate versions.

## API

Key exports include:

- **Plugin** — `cargo` (default export).
- **Publishing** — `publishCrate`, `packLocalCrate`, `probeCrateReleasePlan`, and `recoverFromAlreadyPublishedRejection`.
- **Manifests** — `readCargoToml`, `bumpCargoManifests`, and `loadCargoPackages`.
- **Lockfile** — `refreshCargoLock`.
- **Registry** — `resolveCargoToken`, `resolveCargoVersion`, `resolveNetRetry`, `assertCratesIoDefaultRegistry`, `assertExistingCrates`, `assertCratesIoRateLimits`, `verifyTrustedPublishing`, `createTrustedPublishingSession`, and `createSparseIndexClient`.

## Documentation

- [Getting started](https://github.com/reelout/reelout/blob/main/docs/01-getting-started.md)
- [Configuration](https://github.com/reelout/reelout/blob/main/docs/02-config.md)
- [API reference](https://reelout.overview.vercel.app/)
