# Configuration

ReelOut discovers configuration with
[cosmiconfig](https://github.com/cosmiconfig), combines it with built-in
defaults, then applies command-line options. Configuration values are not read
from `REELOUT_*` environment variables.

## Find a configuration file

ReelOut searches upward from the current working directory and uses the first
configuration it finds. Supported locations are:

- `package.json`, under the `"reelout"` key
- `.reeloutrc` or `.config/reeloutrc` (JSON or YAML)
- `.reeloutrc.{json,yaml,yml,js,ts,cjs,mjs}` or
  `.config/reeloutrc.{json,yaml,yml,js,ts,cjs,mjs}`
- `reelout.config.{js,ts,cjs,mjs}`

JavaScript and TypeScript config files should export the configuration as their
default export. For example:

```ts
// reelout.config.ts
import type { ReleaseConfig } from 'reelout'

export default {
  author: {
    name: 'Release Bot',
    email: 'release@example.com',
  },
  classifier: {
    major: [],
    minor: ['feat'],
    patch: ['fix', 'perf', 'revert'],
  },
  rules: ['alpha', 'beta', 'next'],
  plugins: [
    '@reelout/core/analyzer',
    '@reelout/core/builder',
    '@reelout/core/changelog',
    '@reelout/npm',
    '@reelout/cargo',
    '@reelout/git',
    '@reelout/github',
    '@reelout/gitlab',
  ],
} satisfies ReleaseConfig
```

## Configuration options

All options are optional. If omitted, ReelOut uses the defaults described
below.

### `author`

The Git author for the release commit:

```ts
author: {
  name: 'Release Bot',
  email: 'release@example.com',
}
```

Provide both `name` and `email`. If either is missing, ReelOut uses the default
GitHub Actions bot identity.

### `classifier`

Maps Conventional Commit types to release types. The default mapping is:

```ts
classifier: {
  major: [],
  minor: ['feat'],
  patch: ['fix', 'perf', 'revert'],
}
```

You can change the mapping or provide a classifier function. Breaking changes
always classify as a `major` release, regardless of the classifier: ReelOut
detects them from a `!` after the commit type or a `BREAKING CHANGE` footer. On
`0.x` versions a breaking change bumps `minor` instead (`0.y.z` → `0.(y+1).0`),
matching SemVer's treatment of `0.y.z` as initial development; pass
`--type major` to graduate to `1.0.0`. Commit types mapped to `major` by a
custom classifier are not downgraded on `0.x`; only detected breaking changes
are.

### `rules`

Rules match the current branch and set the prerelease qualifier and release
channel. ReelOut checks them in order and uses the first match. A rule's
`pattern` is a glob; `type` is optional and defaults to `branch`.

```ts
rules: [
  { type: 'branch', pattern: 'beta', qualifier: 'beta', channel: 'beta' },
  'next',
]
```

A string is shorthand for a rule whose pattern, qualifier, and channel use that
string; its qualifier and channel are sanitized for use as a SemVer prerelease
identifier and release channel. Use an object to define a glob pattern or
when the qualifier or channel should differ from the pattern:

```ts
rules: [{ pattern: 'release/*', qualifier: 'rc', channel: 'candidate' }]
```

For object rules, qualifier and channel values are used as provided rather than
sanitized.

Qualifier and channel strings support `{date}` and `{time}` templates, for
example, `alpha-{date}`. Rules without a `pattern`, as well as `false`, `null`,
and `undefined` entries, are ignored.

By default, the `alpha`, `beta`, and `next` branches each use the same label for
their prerelease qualifier and release channel.

### `plugins`

An ordered list of plugins to run during the release. By default, ReelOut runs
every default plugin: the analyzer, builder, and changelog, followed by npm
and Cargo publishing, Git operations, and GitHub and GitLab releases. Each
integration activates only when the repository matches — npm needs a root
`package.json` whose active package manager is npm or pnpm, Cargo a root
`Cargo.toml`, and the hosting plugins a matching Git remote — so a typical
GitHub-hosted npm monorepo needs no `plugins` entry at all. The Yarn plugin is
built-in but opt-in: install `@reelout/yarn` and list it in `plugins` to
publish Yarn workspaces. Inapplicable plugins stay inactive for the run; see
[Automatic activation](./04-plugins.md#automatic-activation).

Entries can be module specifiers, plugin factories or objects, or tuples that
pass options to a plugin factory:

```ts
plugins: [
  '@reelout/core/analyzer',
  ['@reelout/npm', { access: 'public', provenance: true }],
  createMyPlugin({ verbose: true }),
  { name: 'my-plugin', version: '1.0.0', finalize: myMiddleware },
]
```

Set an entry to `false` or `null` to omit it. ReelOut resolves string
specifiers from the working directory first, then from the context of
`@reelout/config`. An unresolved plugin causes configuration loading to fail.
See the [Plugins guide](./04-plugins.md) for plugin authoring and registration
details.

### Plugin options

Tuple entries pass an options object to the plugin factory. The built-in
registry plugins accept the following options:

| Plugin           | Option       | Effect                                                                                                                                           |
| ---------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@reelout/npm`   | `workspace`  | Overrides workspace discovery: `entry` sets the root manifest directory (default `.`), `members` replaces the discovered workspace member globs. |
| `@reelout/npm`   | `access`     | Sets the npm publish access (`public` or `restricted`).                                                                                          |
| `@reelout/npm`   | `provenance` | Publishes with npm provenance attestation (`--provenance`).                                                                                      |
| `@reelout/npm`   | `stage`      | Publishes through npm staged publishing (`npm stage publish`) instead of a direct publish.                                                       |
| `@reelout/yarn`  | `workspace`  | Overrides Yarn workspace discovery the same way as the npm plugin.                                                                               |
| `@reelout/yarn`  | `access`     | Sets the publish access for Yarn publishes.                                                                                                      |
| `@reelout/yarn`  | `provenance` | Publishes with npm provenance attestation.                                                                                                       |
| `@reelout/yarn`  | `stage`      | Publishes through staged publishing where the package manager supports it; unsupported under Yarn Classic.                                       |
| `@reelout/cargo` | `allowDirty` | Passes `--allow-dirty` to `cargo publish` so uncommitted changes do not block the publish.                                                       |
| `@reelout/cargo` | `noVerify`   | Passes `--no-verify` to skip the verification build before the crate is published.                                                               |

## Defaults and merging

ReelOut's default configuration targets monorepos hosted on GitHub or GitLab:

| Option       | Default                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `author`     | The `github-actions[bot]` identity                                                                                                                                |
| `classifier` | Breaking changes → `major` (→ `minor` on `0.x`); `feat` → `minor`; `fix`, `perf`, and `revert` → `patch`                                                          |
| `rules`      | `alpha`, `beta`, and `next` branches use matching qualifiers and channels                                                                                         |
| `plugins`    | Every default plugin: analyzer, builder, changelog, npm, cargo, Git, GitHub, and GitLab — inapplicable ones stay inactive; the Yarn plugin is built-in but opt-in |

ReelOut merges user configuration over these defaults at the top level.
Unspecified values retain their defaults; a supplied array replaces the
default array rather than appending to it. For example, setting `plugins`
replaces the full default plugin list, so include any built-ins you still need.

## Command-line overrides

CLI options override the corresponding release settings for a run:

| Flag                                 | Effect                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `--filter <pattern>`                 | Release only packages whose names match the glob patterns; repeatable, `!` excludes matches             |
| `--type <auto\|major\|minor\|patch>` | Choose a release type; `auto` derives it from commits                                                   |
| `--qualifier <id\|true\|false>`      | Set the SemVer prerelease identifier, use the matching branch rule, or disable the qualifier            |
| `--channel <name\|true\|false>`      | Set the release channel, use the matching branch rule, or disable the channel                           |
| `--allow-empty`                      | Run the workflow even when no releasable changes are detected                                           |
| `--dry-run`                          | Preview the release without writing files, creating commits or tags, or publishing packages or releases |
| `--strict`                           | Turn missing-credential skipping into errors, for pipelines that must publish everything                |
| `--debug`                            | Enable verbose logging and stream command output                                                        |

For `--qualifier` and `--channel`, `true` uses the matching rule's value when
one is defined. Without a rule value, `--qualifier true` creates a prerelease
without an explicit identifier, while `--channel true` uses the sanitized
current branch name. Pass `false` to disable only the corresponding setting.
