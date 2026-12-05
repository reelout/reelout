# Getting Started

Install ReelOut, preview the proposed changes, then publish when you're ready.

## Prerequisites

- **Node.js >= 24.15** — check with `node --version`.
- A **Git repository** with at least one commit, checked out on a branch.
- Commits that follow the [Conventional Commits](https://conventionalcommits.org) specification (for example `feat: ...` or `fix: ...`).
- A **GitHub** or **GitLab** remote — the Git plugin pushes tags, and the matching hosting plugin creates releases.
- An **npm account and token** if you publish packages to npm.
- A **crates.io account and token** if you publish crates to crates.io.

## Installation

ReelOut is an ESM-only package:

```sh
npm install -D reelout
# or
pnpm add -D reelout
# or
yarn add -D reelout
```

The CLI installs these integrations as dependencies of `@reelout/config`. The
default configuration enables every built-in plugin except the Yarn plugin, and
each integration activates only when the repository matches:

| Package           | Purpose                                                               | Activates when                                                                      |
| ----------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `@reelout/npm`    | Resolves the workspace, updates manifests, and publishes npm packages | The workspace root has `package.json` and npm or pnpm is the active package manager |
| `@reelout/cargo`  | Resolves the Cargo workspace, updates manifests, and publishes crates | The workspace root has `Cargo.toml`                                                 |
| `@reelout/git`    | Creates the release commit and pushes tags                            | Always                                                                              |
| `@reelout/github` | Creates GitHub releases                                               | The repository is hosted on GitHub                                                  |
| `@reelout/gitlab` | Creates GitLab releases                                               | The repository is hosted on GitLab                                                  |

Yarn workspaces are supported through the opt-in `@reelout/yarn` plugin:
install it, add `'@reelout/yarn'` to the `plugins` array in your
[configuration](./02-config.md#plugins), and it takes over publishing — the
npm plugin stays inactive when Yarn is the active package manager.

Hosting plugins read the repository from the `origin` remote; a `repository`
field declared in the root manifest takes precedence. Inapplicable plugins
stay inactive: they log at debug level, verify no tokens, and make no
requests, so a GitLab-hosted repository runs the GitLab plugin without any
configuration. See [Plugins](./04-plugins.md#automatic-activation) for
details and for overriding the defaults.

## Preview a release

Simulate the release workflow before allowing its built-in plugins to write
release files, create the release commit or tags, or publish packages:

```sh
npx reelout --dry-run
```

ReelOut prints a report showing each package it would release, its current and
proposed versions, and the detected change type. The built-in plugins mark
skipped side effects with `[DRY RUN]`. npm and pnpm publish through their
native dry-run mode, while Yarn Classic has none, so its publish step is
skipped with a warning. Dry runs still verify credentials and publish access
against the real registries, and their token exchanges consume pre-issued
identity tokens (`NPM_ID_TOKEN`, `CARGO_ID_TOKEN`, or `CRATES_IO_ID_TOKEN`;
the latter two are ReelOut's own variable names, which neither cargo nor
crates.io reads); GitHub Actions mints a fresh identity token per request,
so it is unaffected.

## Ship a release

```sh
npx reelout
```

Running without `--dry-run` performs the release. With the default plugins, ReelOut:

1. **Analyze** commits since each package's last tag. Breaking changes trigger a
   `major` bump, `feat` triggers `minor`, and `fix`, `perf`, or `revert` triggers
   `patch` (see [Configuration](./02-config.md#classifier)). On `0.x` versions a
   breaking change bumps `minor` instead, since SemVer treats `0.y.z` as
   initial development.
2. **Build** new versions, tag names (`v<version>` for the workspace root and
   `<name>@<version>` for workspace packages), and release notes.
3. **Write** changelogs, update package versions and internal dependency ranges,
   and create a release commit.
4. **Publish** eligible packages to their registries, push tags, and create a
   GitHub or GitLab release for each tag, matching the repository host. Steps
   whose credentials are missing are skipped with a
   warning (see [Missing credentials](#missing-credentials)).

## Missing credentials

When a credential is missing, ReelOut skips the step that needs it, logs a
warning, and still exits `0`:

- No registry credentials (`NPM_TOKEN`, ambient `.npmrc` authentication, or
  OIDC)? Packages are not published.
- No `CARGO_REGISTRY_TOKEN`, ambient `~/.cargo/credentials` or
  `~/.cargo/credentials.toml` (honoring `CARGO_HOME`, a relative value
  resolved against the release's working directory), a `[registry]`
  token in a cargo configuration file such as `~/.cargo/config.toml` or
  the project's `.cargo/config.toml`, a cargo credential provider, or
  trusted publishing? Crates are not published.
- No `GITHUB_TOKEN` or `GITLAB_TOKEN`? The matching hosting releases are not
  created.

Tags, changelogs, and the release commit still complete. Pass `--strict` to
fail instead when a credential is missing, for pipelines that must publish
everything.

Versions the registry already holds are skipped too: ReelOut compares the
published tarball with the local package, skips the publish when the content
is identical, and syncs the release-channel dist-tag for npm packages; for
crates, it compares the packed crate checksum against the sparse index.

## Prereleases and channels

On a branch named `alpha`, `beta`, or `next`, ReelOut creates a prerelease
(for example, `1.2.0-beta.1`) and publishes it under the matching release
channel (the npm dist-tag for npm packages).
Override these values with `--qualifier` and `--channel`, or define custom
branch rules (see [Configuration](./02-config.md#rules)):

```sh
npx reelout --qualifier beta --channel beta
```

## Next steps

- [Configuration](./02-config.md) — config files, release rules, and plugin options.
- [Continuous Integration](./03-ci.md) — automate releases when changes reach `main`.
- [Plugins](./04-plugins.md) — extend the release lifecycle.
- [Troubleshooting](./06-troubleshooting.md) — when something goes wrong.
