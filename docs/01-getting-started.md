# Getting Started

Install ReelOut, preview the release, publish when it looks right.

## Prerequisites

- **Node.js >= 24.15** — check with `node --version`.
- A **Git repository** with at least one commit on a checked-out branch.
  Configure an `origin` remote so the Git plugin can push release tags.
- [Conventional Commits](https://conventionalcommits.org) for automatic
  release-type detection (for example, `feat: ...` or `fix: ...`). Use
  `--type` to choose a release type directly.
- To publish npm packages, **npm publish access** and either registry
  credentials (such as `NPM_TOKEN`, `.npmrc`, or `.yarnrc.yml`) or an
  [OIDC trusted-publishing setup](./03-ci.md#npm-trusted-publishing).
- To publish crates, a **Rust toolchain** (`cargo`), **crates.io publish
  access**, and either Cargo credentials (such as `CARGO_REGISTRY_TOKEN`, a
  credentials file, or a credential provider) or an
  [OIDC trusted-publishing setup](./03-ci.md#cargo-trusted-publishing).
- To create hosted releases, set `GITHUB_TOKEN` or `GITLAB_TOKEN` for the
  matching Git host. GitHub Actions provides `GITHUB_TOKEN`; without a token,
  the hosting step is skipped unless `--strict` is set.

## Installation

ReelOut is ESM-only:

```sh
npm install -D reelout
# or
pnpm add -D reelout
# or
yarn add -D reelout
```

The CLI ships these integrations as dependencies of `@reelout/config`. The
default configuration enables every built-in plugin except Yarn, and each
integration activates only when the repository matches:

| Package           | Purpose                                                               | Activates when                                                                      |
| ----------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `@reelout/npm`    | Resolves the workspace, updates manifests, and publishes npm packages | The workspace root has `package.json` and npm or pnpm is the active package manager |
| `@reelout/cargo`  | Resolves the Cargo workspace, updates manifests, and publishes crates | The workspace root has `Cargo.toml`                                                 |
| `@reelout/git`    | Creates the release commit and pushes tags                            | Always                                                                              |
| `@reelout/github` | Creates GitHub releases                                               | The repository is hosted on GitHub                                                  |
| `@reelout/gitlab` | Creates GitLab releases                                               | The repository is hosted on GitLab                                                  |

Yarn workspaces publish through the opt-in `@reelout/yarn` plugin: install
it, add `'@reelout/yarn'` to the `plugins` array of your
[configuration](./02-config.md#plugins), and it takes over publishing — the
npm plugin stays inactive when Yarn is the active package manager.

Hosting plugins read the repository from the `origin` remote; a `repository`
field declared in the root manifest takes precedence. Plugins that do not
apply stay inactive: they log at debug level, verify no credentials, and
make no network requests or file changes, so a GitLab-hosted repository
runs the GitLab plugin with zero configuration. See
[Plugins](./04-plugins.md#automatic-activation) for details and for
overriding the defaults.

## Preview a release

```sh
npx reelout --dry-run
```

The dry run simulates the workflow: no files are written, no commit or tags
are created, nothing is published. ReelOut prints a report showing each
package it would release, its current and proposed versions, and the detected
change type. Built-in plugins mark skipped side effects with `[DRY RUN]`.
npm and pnpm publish through their native dry-run mode; Yarn Classic has
none, so its publish step is skipped with a warning.

Dry runs still verify credentials and publish access against the real
registries. crates.io accepts each pre-issued identity token once, so a dry
run consumes a pre-issued `CARGO_ID_TOKEN` or `CRATES_IO_ID_TOKEN` — both are
ReelOut's own variable names, which neither cargo nor crates.io reads — and
the real release needs a fresh one; the npm registry enforces no single use
on a pre-issued `NPM_ID_TOKEN`, so the real release can exchange it again.
GitHub Actions mints a fresh identity token per request, so it is unaffected.

## Ship a release

```sh
npx reelout
```

With the default plugins, the real run:

1. **Analyzes** commits since each package's last tag. Breaking changes
   trigger a `major` bump, `feat` a `minor`, and `fix`, `perf`, or `revert` a
   `patch` (see [Configuration](./02-config.md#classifier)). On `0.x`
   versions a breaking change bumps `minor` instead, since SemVer treats
   `0.y.z` as initial development.
2. **Builds** new versions, tag names (`v<version>` for the workspace root
   and `<name>@<version>` for workspace packages), and release notes.
3. **Writes** changelogs, updates package versions and internal dependency
   ranges, and creates the release commit.
4. **Publishes** eligible packages to their registries, pushes tags, and
   creates a GitHub or GitLab release for each tag, matching the repository
   host. Steps whose credentials are missing are skipped with a warning (see
   [Missing credentials](#missing-credentials)).

## Missing credentials

A missing credential skips the step that needs it: ReelOut logs a warning and
still exits `0`. npm packages are not published without registry
credentials, crates without Cargo registry credentials, and hosting releases
without `GITHUB_TOKEN` or `GITLAB_TOKEN`. The
[troubleshooting guide](./06-troubleshooting.md#missing-credentials) lists
every credential source per ecosystem.

Tags, changelogs, and the release commit still complete. Pass `--strict` to
fail instead when a credential is missing — for pipelines that must publish
everything.

Versions the registry already holds are skipped too: for npm packages,
ReelOut compares the published tarball with the local package and skips the
publish when the content is identical; for crates, it compares the packed
crate checksum against the sparse index.

## Prereleases and channels

On a branch named `alpha`, `beta`, or `next`, ReelOut creates a prerelease
(for example, `1.2.0-beta.1`) and sets the matching release channel; each
registry plugin's README documents how the channel is applied to its
packages. Override with `--qualifier` and `--channel`, or define custom
branch rules (see [Configuration](./02-config.md#rules)):

```sh
npx reelout --qualifier beta --channel beta
```

## Next steps

- [Configuration](./02-config.md) — config files, release rules, and plugin
  options.
- [Continuous Integration](./03-ci.md) — automate releases when changes reach
  `main`.
- [Plugins](./04-plugins.md) — extend the release lifecycle.
- [Troubleshooting](./06-troubleshooting.md) — when something goes wrong.
