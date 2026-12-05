# ReelOut

[![NPM Version](https://img.shields.io/npm/v/reelout)](https://www.npmjs.com/package/reelout)
[![Codecov](https://img.shields.io/codecov/c/github/reelout/reelout?token=FSP5JC9E16)](https://app.codecov.io/github/reelout/reelout)

ReelOut turns [Conventional Commits](https://conventionalcommits.org) into
releases. One command analyzes the history behind every workspace package,
bumps versions, rewrites manifests and changelogs, tags the release,
publishes packages to npm and crates.io, and creates GitHub or GitLab
releases — through a plugin pipeline you can extend or replace.

## Features

- Independent release plans per package: release what changed, skip what
  didn't.
- Versions derived from Conventional Commits — `feat` ships a minor, `fix` a
  patch, breaking changes a major (`minor` on `0.x`).
- Manifest and changelog updates, release notes, Git tags, and a release
  commit in a single run.
- Prerelease branches (`alpha`, `beta`, `next`) with matching channels, and
  custom branch rules when you need them.
- Zero-config defaults: plugins activate off repository signals — a root
  `package.json` or `Cargo.toml`, the active package manager, the Git host.
  Yarn workspaces opt in through `@reelout/yarn`.
- npm and crates.io trusted publishing: publish from CI without stored
  registry tokens.
- A dry run that previews the entire release, with credentials verified
  against the real registries.
- A plugin API for anything the built-ins don't cover.

## Installation

```sh
npm install -D reelout
# or
pnpm add -D reelout
# or
yarn add -D reelout
```

## Quick start

Preview first:

```sh
npx reelout --dry-run
```

ReelOut prints every package it would release, the version it would give it,
and the commits behind the bump. When the plan looks right, ship it:

```sh
npx reelout
```

The real run updates manifests and changelogs, creates the release commit and
tags, publishes eligible packages, and opens a GitHub or GitLab release —
each integration activating only when the repository calls for it. See
[Getting Started](./docs/01-getting-started.md) for prerequisites and the
first release in detail.

## CLI

```sh
npx reelout --help
```

```text
Usage: reelout [options]

Turn Conventional Commits into monorepo releases: versions, changelogs, tags,
and npm, Cargo, GitHub, and GitLab publishing — driven by plugins.

Options:
  --filter <pattern>               Release only the packages matching the glob
                                   patterns (for example, `@scope/pkg-*`).
                                   Repeat the flag to combine patterns; prefix
                                   one with `!` to exclude matches.
  --type <string>                  Force a release type instead of deriving it
                                   from commits; `auto` analyzes commits.
                                   (choices: "auto", "major", "minor", "patch")
  --qualifier <boolean or string>  Set the SemVer prerelease identifier (for
                                   example, `beta`); `false` disables it and
                                   `true` follows branch rules.
  --channel <boolean or string>    Set the release channel, applied as the npm
                                   dist-tag (for example, `beta`); `false`
                                   disables it and `true` follows branch rules.
  --allow-empty                    Release even when no releasable changes are
                                   detected.
  --dry-run                        Preview the release without writing files,
                                   creating commits or tags, or publishing
                                   anything.
  --strict                         Fail on missing credentials instead of
                                   skipping the step, for pipelines that must
                                   publish everything.
  --debug                          Enable verbose logging and stream publish
                                   command output. Defaults to true when
                                   `RUNNER_DEBUG` or `ACTIONS_STEP_DEBUG` is
                                   truthy. (default: false)
  -v, --version                    Print the version number.
  -h, --help                       Print command usage and options.
```

### Prereleases

Ship a prerelease with a qualifier:

```sh
npx reelout --qualifier beta
```

Releasing from an `alpha`, `beta`, or `next` branch applies the matching
qualifier and channel automatically. Define custom branch rules in the
[configuration](./docs/02-config.md).

## Documentation

- [Getting Started](./docs/01-getting-started.md) — install, preview, publish.
- [Configuration](./docs/02-config.md) — config files, release rules, plugin
  options.
- [Continuous Integration](./docs/03-ci.md) — GitHub Actions, CircleCI, and
  trusted publishing.
- [Plugins](./docs/04-plugins.md) — the release lifecycle and custom plugins.
- [Programmatic API](./docs/05-api.md) — ReelOut as a library.
- [Troubleshooting](./docs/06-troubleshooting.md) — every error and warning,
  explained.

Browse the full API reference at <https://reelout.overview.vercel.app/>.
For development setup see [CONTRIBUTING.md](./CONTRIBUTING.md); for release
history see [CHANGELOG.md](./CHANGELOG.md).

## License

[MIT](./LICENSE)
