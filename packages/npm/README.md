# @reelout/npm

npm integration for [ReelOut](https://github.com/reelout/reelout). The
plugin resolves the workspace, updates package manifests and internal
dependency ranges, and publishes packages. The package also exports
manifest, workspace, and publishing utilities for standalone use.

## Installation

The `reelout` CLI includes this plugin through `@reelout/config`. Install it
separately only when using it outside the CLI.

```sh
npm install @reelout/npm
```

This ESM-only package requires Node.js `>=24.15`.

## Usage

The default configuration includes this plugin. It activates only when the
workspace root has a `package.json` and npm or pnpm is the active package
manager, and stays inactive otherwise, so non-JavaScript repositories and
Yarn workspaces run it without side effects. Pass options as a tuple when
needed:

```ts
export default {
  plugins: [
    '@reelout/core/analyzer',
    '@reelout/core/builder',
    '@reelout/core/changelog',
    ['@reelout/npm', { access: 'public', provenance: true }],
    '@reelout/cargo',
    '@reelout/git',
    '@reelout/github',
    '@reelout/gitlab',
  ],
}
```

The plugin accepts `workspace`, `access`, `provenance`, and `stage` options.

By default, the plugin enables provenance only when `package.json` defines a
valid `repository` that matches the current Git remote and the repository is
public. It uses `GITHUB_TOKEN` on GitHub or `GITLAB_TOKEN` on GitLab for
this check. A repository the host reports as non-public resolves provenance
to `false`, while an unmatched or unverifiable repository leaves it unset.
When `provenance` is `true`, npm also requires a `repository` field in the
published `package.json` to generate provenance attestations.
Set `provenance: false` to publish without provenance attestations: npm and
pnpm publishes pass `--no-provenance`, which also suppresses the provenance
npm 11.5.0 and newer and pnpm 11 and newer enable on their own for OIDC
trusted-publishing publishes; older pnpm releases reach it through their npm
publish delegate. pnpm 12.0.0 through 12.10.x ignore the flag and still
attest (fixed in pnpm 12.11.0).

The `stage` option controls npm staged publishing: `true` stages every
package for later approval instead of publishing it immediately, `false`
publishes directly and fails when the registry requires staging, and the
default publishes directly but falls back to staging a package when the
registry rejects its direct publish with `E_STAGE_REQUIRED`. The fallback
runs per package and only for the public npm registry; when packages were
staged, the run ends with a warning that lists them alongside the package
manager's `stage list` and `stage approve <stage-id>` commands. Approving a
staged publication requires an interactive 2FA prompt, so it stays a manual
step.

Before publishing, the plugin verifies each scheduled package's registry
authentication and publish permission. A package whose registry has no
configured credentials and no OIDC authentication fails a strict release or
skips a non-strict release's publish phase, so a multi-registry release
never publishes some packages before discovering that another cannot
authenticate. The access checks compare existing packages with their
maintainers, new scoped packages with the user or organization owning the
scope, and remaining scoped packages through npm collaborator and team
permissions. A missing permission fails the release before anything is
published; checks that cannot reach a verdict, such as registries without
npm's access endpoints, only warn. OIDC trusted publishing is verified
beforehand through the registry's token exchange, and its exchanged token
authenticates metadata probes, tarball downloads, and dist-tag
synchronization — private packages included. Registry configuration is read
where the publish itself reads it: npm from the package's project `.npmrc`,
pnpm from the pnpm workspace directory's `.npmrc` for pnpm 11 and newer,
and Yarn Classic from its `.npmrc` and `.yarnrc` files and ancestors.

The release channel is applied as the npm dist-tag: publishing passes the
configured channel to the package manager's `--tag` flag, and a version
skipped as already published with identical content has its channel
dist-tag — `latest` when no channel is configured — synced to the released
version.

## API

Key exports include:

- **Plugin** — `npm` (default export).
- **Publishing** — `publishPackage`, `prepareAuth`, `prepareYarnClassicEnv`, `resolvePublishRegistry`, `verifyRegistryPublishing`, `verifyPublishAccess`, `probePublishedVersion`, `downloadPublishedTarball`, and `proveSamePublication`.
- **Manifests** — `readPackageJson`, `writePackageJson`, `updatePackageJson`, `removePackageJson`, `bumpPackageDependencies`.
- **Workspaces** — `resolveWorkspaceMembers`, `loadWorkspacePackages`, `loadPackages`, `loadRootPackage`.
- **Package managers** — `resolvePackageManager`, `inspectPackageManager`, `inspectVersionedPackageManager`, `resolveActiveCliVersion`, `getPackageManagerMajorVersion`, and `getPackageManagerVersion`.
- **Registry** — `normalizeRegistry`, `getRegistryCredentialAliases`, `getAuthTokenKey`, `loadConfig`, `loadYarnConfig`, and `resolveGitRepositoryFromPackage`.
- **Registry auth** — `hasAuth` (registry authentication detection), `hasConfiguredAuth` (ambient credential detection), `resolveConfiguredAuth` (configured registry credential source resolution), `readYarnClassicEnvToken` (Yarn Classic environment token detection), `loadYarnClassicConfig` (Yarn Classic registry and credential configuration), `isPnpmEnvCredentialDeadZone` (pnpm URL-scoped environment credential dead zone), `isCredentialRejection` (credential-rejection detection), `isOtpRejection` (one-time-password-requirement detection), `otpRejectionError` (one-time-password rejection diagnosis), and the OIDC trusted-publishing helpers: `verifyTrustedPublishing`, `hasTrustedPublishingAuth`, `hasOidcPlatform`, `isGitHubActionsOrGitLabCI`, `usesOidcTrustedPublishing`, `usesCliOidcExchange`, `describeCliOidcExchangeBlocker`, `usesYarnOidcTrustedPublishing`, `describeYarnOidcVersionBlocker`, `storeTrustedPublishingToken`, `getTrustedPublishingToken`, `trustedPublishingTokenEnv`, `MINIMUM_YARN_GITHUB_ACTIONS_OIDC_VERSION`, `MINIMUM_YARN_GITLAB_OIDC_VERSION`, `MINIMUM_YARN_CIRCLECI_OIDC_VERSION`, `MINIMUM_NPM_OIDC_VERSION`, `MINIMUM_NPM_CIRCLECI_OIDC_VERSION`, and `MINIMUM_PNPM_OIDC_VERSION`.

## Documentation

- [Getting started](https://github.com/reelout/reelout/blob/main/docs/01-getting-started.md)
- [Configuration](https://github.com/reelout/reelout/blob/main/docs/02-config.md)
- [API reference](https://reelout.overview.vercel.app/)
