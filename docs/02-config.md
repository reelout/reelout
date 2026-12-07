# Configuration

ReelOut finds configuration with
[cosmiconfig](https://github.com/cosmiconfig), merges it over the defaults,
and applies command-line options last. Configuration is never read from
`REELOUT_*` environment variables.

## Find a configuration file

ReelOut searches upward from the working directory and uses the first file it
finds:

- `package.json`, under the `"reelout"` key
- `.reeloutrc` or `.config/reeloutrc` (JSON or YAML)
- `.reeloutrc.{json,yaml,yml,js,ts,cjs,mjs}` or
  `.config/reeloutrc.{json,yaml,yml,js,ts,cjs,mjs}`
- `reelout.config.{js,ts,cjs,mjs}`

JavaScript and TypeScript files export the configuration as their default
export:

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

Every option is optional; omit one and its default applies.

### `author`

The Git author of the release commit:

```ts
author: {
  name: 'Release Bot',
  email: 'release@example.com',
}
```

Set both `name` and `email`. When either is missing, ReelOut falls back to
the default GitHub Actions bot identity.

### `classifier`

Maps Conventional Commit types to release types. Defaults:

```ts
classifier: {
  major: [],
  minor: ['feat'],
  patch: ['fix', 'perf', 'revert'],
}
```

Replace the mapping, or provide a classifier function. Each release type
must map to an array of commit types, and a commit type may only appear
under one release type — ReelOut rejects the configuration otherwise.
Breaking changes always classify as `major`, whatever the classifier says:
ReelOut detects them from a `!` after the commit type or a
`BREAKING CHANGE` footer. On `0.x`
versions a detected breaking change bumps `minor` instead
(`0.y.z` → `0.(y+1).0`), matching SemVer's treatment of `0.y.z` as initial
development — pass `--type major` to graduate to `1.0.0`. Types a custom
classifier maps to `major` keep that mapping on `0.x`; only detected breaking
changes are downgraded.

### `rules`

Rules match the current branch and set the prerelease qualifier and release
channel. The first match wins. A rule's `pattern` is a glob; `type` is
optional and defaults to `branch`.

```ts
rules: [
  { type: 'branch', pattern: 'beta', qualifier: 'beta', channel: 'beta' },
  'next',
]
```

A string is shorthand for a rule whose pattern, qualifier, and channel all
use that string; its qualifier and channel are sanitized into a SemVer
prerelease identifier and a release channel. Use an object when the pattern
is a glob, or when the qualifier or channel should differ from it:

```ts
rules: [{ pattern: 'release/*', qualifier: 'rc', channel: 'candidate' }]
```

Object rules use explicit `qualifier` and `channel` strings exactly as
provided — no sanitization. A `true` value resolves to the sanitized
`pattern` instead.

Qualifier and channel strings support `{date}` and `{time}` templates, for
example `alpha-{date}`. Rules without a `pattern`, and `false`, `null`, or
`undefined` entries, are ignored.

By default, the `alpha`, `beta`, and `next` branches each use the same label
for their prerelease qualifier and release channel.

### `plugins`

The plugins to run, in order. By default ReelOut runs every default plugin:
the analyzer, builder, and changelog, then npm and Cargo publishing, Git
operations, and GitHub and GitLab releases. Each integration activates only
when the repository matches — npm needs a root `package.json` whose active
package manager is npm or pnpm, Cargo a root `Cargo.toml`, and the hosting
plugins a matching Git remote — so a typical GitHub-hosted npm monorepo needs
no `plugins` entry at all. The Yarn plugin is built-in but opt-in: install
`@reelout/yarn` and list it in `plugins` to publish Yarn workspaces. Plugins
that do not apply stay inactive for the run; see
[Automatic activation](./04-plugins.md#automatic-activation).

Entries can be module specifiers, plugin factories or objects, or tuples
that pass options to a plugin factory:

```ts
plugins: [
  '@reelout/core/analyzer',
  ['@reelout/npm', { access: 'public', provenance: true }],
  createMyPlugin({ verbose: true }),
  { name: 'my-plugin', version: '1.0.0', finalize: myMiddleware },
]
```

Set an entry to `false` or `null` to drop it. String specifiers resolve from
the working directory first, then from the context of `@reelout/config`. An
unresolved plugin fails configuration loading. See the
[Plugins guide](./04-plugins.md) for authoring and registration details.

### Plugin options

Tuple entries pass an options object to the plugin factory. The built-in
registry plugins accept:

| Plugin           | Option       | Effect                                                                                                                                                                              |
| ---------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@reelout/npm`   | `workspace`  | Overrides workspace discovery: `entry` sets the root manifest directory (default `.`), `members` replaces the discovered workspace member globs.                                    |
| `@reelout/npm`   | `access`     | Sets the npm publish access (`public` or `restricted`).                                                                                                                             |
| `@reelout/npm`   | `provenance` | Publishes with npm provenance attestation (`--provenance`); `false` passes `--no-provenance` to npm and pnpm to publish without attestations.                                       |
| `@reelout/npm`   | `stage`      | Publishes through npm staged publishing (`npm stage publish`) instead of a direct publish.                                                                                          |
| `@reelout/yarn`  | `workspace`  | Overrides Yarn workspace discovery the same way as the npm plugin.                                                                                                                  |
| `@reelout/yarn`  | `access`     | Sets the publish access for Yarn publishes.                                                                                                                                         |
| `@reelout/yarn`  | `provenance` | Publishes with npm provenance attestation (`--provenance` under Yarn Berry); `false` publishes without attestations — Yarn receives no provenance flag and never self-enables them. |
| `@reelout/yarn`  | `stage`      | Publishes through staged publishing where the package manager supports it; unsupported under Yarn Classic.                                                                          |
| `@reelout/cargo` | `allowDirty` | Passes `--allow-dirty` to `cargo publish` so uncommitted changes do not block the publish.                                                                                          |
| `@reelout/cargo` | `noVerify`   | Passes `--no-verify` to skip the verification build before the crate is published.                                                                                                  |

## Defaults and merging

ReelOut's defaults target monorepos hosted on GitHub or GitLab:

| Option       | Default                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `author`     | The `github-actions[bot]` identity                                                                                                                                |
| `classifier` | Breaking changes → `major` (→ `minor` on `0.x`); `feat` → `minor`; `fix`, `perf`, and `revert` → `patch`                                                          |
| `rules`      | `alpha`, `beta`, and `next` branches use matching qualifiers and channels                                                                                         |
| `plugins`    | Every default plugin: analyzer, builder, changelog, npm, cargo, Git, GitHub, and GitLab — inapplicable ones stay inactive; the Yarn plugin is built-in but opt-in |

User configuration merges over these defaults at the top level. Unspecified
values keep their defaults; a supplied array replaces the default array
rather than appending to it. Setting `plugins` replaces the full default
plugin list, so include any built-ins you still need.

## Command-line overrides

CLI flags override the resolved settings for one run:

| Flag                                 | Effect                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `--filter <pattern>`                 | Release only the packages matching the glob patterns; repeatable, `!` excludes matches      |
| `--type <auto\|major\|minor\|patch>` | Force a release type; `auto` derives it from commits                                        |
| `--qualifier <id\|true\|false>`      | Set the prerelease identifier, follow branch rules, or disable it                           |
| `--channel <name\|true\|false>`      | Set the release channel, follow branch rules, or disable it                                 |
| `--allow-empty`                      | Release even when no releasable changes are detected                                        |
| `--dry-run`                          | Preview the release without writing files, creating commits or tags, or publishing anything |
| `--strict`                           | Fail on missing credentials instead of skipping the step                                    |
| `--debug`                            | Enable verbose logging and stream publish command output                                    |

For `--qualifier` and `--channel`, `true` uses the matching rule's value when
one is defined. Without a rule value, `--qualifier true` creates a prerelease
without an explicit identifier, while `--channel true` uses the sanitized
current branch name. `false` disables only the corresponding setting. Each
registry plugin's README documents how the channel is applied to its
packages.
