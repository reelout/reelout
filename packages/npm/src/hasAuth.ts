// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import {
  formatError,
  isCI,
  isGitHubActions,
  isTruthyString,
} from '@reelout/core'
import { structUtils } from '@yarnpkg/core'
import { npmConfigUtils } from '@yarnpkg/plugin-npm'
import semver from 'semver'
import type { PackageManagerInfo } from './inspectPackageManager'
import { loadConfig } from './loadConfig'
import { loadYarnConfig, type YarnConfigurationSection } from './loadYarnConfig'
import { normalizeRegistry } from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import {
  DEFAULT_REGISTRY,
  DEFAULT_YARN_REGISTRY,
  resolvePublishRegistry,
} from './resolvePublishRegistry'

/**
 * The first Yarn release that publishes with OIDC trusted publishing.
 *
 * Yarn's npm plugin exchanges OIDC tokens from 4.10.0, fixes scoped
 * packages in 4.10.3, and fixes GitLab CI detection in 4.11.0 — the
 * releases of https://github.com/yarnpkg/berry/pull/6898,
 * https://github.com/yarnpkg/berry/pull/6911, and
 * https://github.com/yarnpkg/berry/pull/6938 — so 4.11.0 is the first
 * release whose exchange covers scoped packages and every supported CI
 * platform.
 */
export const MINIMUM_YARN_OIDC_VERSION = '4.11.0'

/**
 * The first Yarn release that publishes with OIDC trusted publishing on
 * CircleCI.
 *
 * CircleCI could fetch identity tokens from 4.14.0 but could first
 * publish with them in 4.15.0 — the releases of
 * https://github.com/yarnpkg/berry/pull/7075 and
 * https://github.com/yarnpkg/berry/pull/7122.
 */
export const MINIMUM_YARN_CIRCLECI_OIDC_VERSION = '4.15.0'

/**
 * Determine whether authentication credentials exist for a package registry.
 *
 * Checks OIDC environment tokens and configured registry credentials: npm
 * and pnpm releases count OIDC environment tokens on the public npm
 * registry — the only registry whose trusted-publishing OIDC exchange
 * those package managers support — while Yarn Berry releases count them
 * only when a supported CI platform issued them and the resolved Yarn
 * release is 4.11.0 or newer, or 4.15.0 or newer on CircleCI, whose
 * OIDC publish support Yarn added later. Yarn Classic releases never
 * count OIDC environment tokens. All releases then check scope-level
 * settings, registry configs, and standard auth credentials to verify
 * registry access.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns True if authentication credentials exist, otherwise false
 */
export async function hasAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<boolean> {
  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  if (packageManager.isYarnBerry) {
    return (
      (await hasConfiguredAuthForRegistry(
        context,
        pkg,
        packageManager,
        registry
      )) || usesYarnOidcTrustedPublishing(packageManager, context.env, registry)
    )
  }

  return (
    usesOidcTrustedPublishing(packageManager, context.env, registry) ||
    (await hasConfiguredAuthForRegistry(context, pkg, packageManager, registry))
  )
}

/**
 * Determine whether ambient registry credentials are configured for a
 * package.
 *
 * Checks scope-level settings, registry configs, and standard auth
 * credentials to verify registry access, ignoring OIDC environment tokens,
 * so releases that authenticate through trusted publishing alone report
 * false.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns True if ambient registry credentials exist, otherwise false
 */
export async function hasConfiguredAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<boolean> {
  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  return hasConfiguredAuthForRegistry(context, pkg, packageManager, registry)
}

/**
 * Determine whether a Yarn Berry release publishes with configured
 * registry credentials, which take precedence over its OIDC environment
 * tokens.
 *
 * Yarn Berry applies its `npmAuthToken` and `npmAuthIdent` settings in
 * preference to the OIDC trusted-publishing exchange, so releases with
 * configured credentials publish with those instead of trusted
 * publishing. Other package managers take the OIDC exchange over ambient
 * credentials, so only Yarn Berry releases prefer the configured ones.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns True when the release is Yarn Berry with configured registry
 * credentials, otherwise false
 */
export async function prefersConfiguredYarnAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<boolean> {
  return (
    packageManager.isYarnBerry === true &&
    (await hasConfiguredAuth(context, pkg, packageManager))
  )
}

/**
 * Determine whether configured registry credentials exist for a resolved
 * registry.
 *
 * Yarn Berry releases resolve credentials from Yarn configuration — scope
 * settings, registry settings, and the top-level settings, which apply to
 * any registry without a registry-specific entry, mirroring how Yarn
 * itself resolves npmAuthToken and npmAuthIdent values — while every
 * other package manager resolves them from the npm configuration's
 * registry credentials. pnpm releases read that npm configuration
 * more narrowly from pnpm 11 on — no npm global configuration file,
 * and no `${ENV}` expansion in a project `.npmrc` since 11.6 — so a
 * detection through npm's semantics can overestimate the credentials
 * pnpm itself sees; the credential pre-flight catches the difference,
 * though it reports invalid credentials rather than the narrower
 * reads behind them. Both lookups anchor at the package directory,
 * so per-package credential files apply first and workspace-level
 * configuration still applies through the loaders' ancestor resolution.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param registry The package's resolved publish registry
 * @returns True if configured registry credentials exist, otherwise false
 */
async function hasConfiguredAuthForRegistry(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>,
  registry: string
): Promise<boolean> {
  if (packageManager.isYarnBerry) {
    const hasTokenOrIdent = (
      config: YarnConfigurationSection | null | undefined
    ) => {
      return Boolean(config?.get('npmAuthToken') || config?.get('npmAuthIdent'))
    }

    const configuration = await loadYarnConfig(packageDirectory(context, pkg))

    const ident = pkg.name ? structUtils.parseIdent(pkg.name) : undefined

    const scopeConfiguration = npmConfigUtils.getScopeConfiguration(
      ident ? ident.scope : null,
      { configuration }
    )

    if (hasTokenOrIdent(scopeConfiguration)) {
      return true
    }

    // Credentials configured under the registry's alias host do not
    // count: Yarn's own registry lookup — and npm's — reads credentials
    // keyed by the configured registry host only, so the alias host's
    // credentials never authenticate a publish to this registry.
    const registryConfiguration = npmConfigUtils.getRegistryConfiguration(
      registry,
      { configuration }
    )

    if (hasTokenOrIdent(registryConfiguration)) {
      return true
    }

    // Mirror Yarn's getAuthConfiguration: only registries without their
    // own npmRegistries entry fall back to the top-level credentials.
    if (registryConfiguration === null) {
      return hasTokenOrIdent(configuration)
    }

    return false
  }

  const config = await loadConfigOrFail(context, pkg)

  const credentials = config.getCredentialsByURI(registry)

  return Boolean(credentials.token || credentials.auth)
}

/**
 * Load npm configuration settings for a package or fail with a
 * contextual error.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @returns Loaded npm configuration instance
 * @throws If the npm configuration could not be loaded
 */
async function loadConfigOrFail(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>
) {
  try {
    return await loadConfig(packageDirectory(context, pkg), {
      env: context.env,
    })
  } catch (error) {
    throw new Error(
      `The npm configuration of "${pkg.name}" could not be loaded while detecting ambient registry credentials: ${formatError(error)}`,
      { cause: error }
    )
  }
}

/**
 * Determine whether OpenID Connect environment tokens are configured.
 *
 * Detects a pre-issued `NPM_ID_TOKEN` or a GitHub Actions OIDC token pair
 * without reading configuration files or spawning package manager commands.
 * Whitespace-only values count as absent.
 *
 * @param env Environment variables to inspect
 * @returns True if OIDC environment tokens exist, otherwise false
 */
export function hasOIDCAuth(env: Readonly<NodeJS.ProcessEnv>): boolean {
  if (env.NPM_ID_TOKEN?.trim()) {
    return true
  }

  const requestUrl = env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim()

  const requestToken = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN?.trim()

  if (requestUrl && requestToken) {
    return true
  }

  return false
}

/**
 * Determine whether a release authenticates through OIDC trusted publishing.
 *
 * OIDC environment tokens authenticate npm and pnpm releases to the public
 * npm registry — the only registry whose trusted-publishing OIDC exchange
 * those package managers support — and Yarn Berry releases to the public
 * npm registry or its alias domain when a supported CI platform issued
 * the tokens and the resolved Yarn release is 4.11.0 or newer, or
 * 4.15.0 or newer on CircleCI, whose OIDC publish support Yarn added
 * later. Yarn Classic releases and other registries never count them
 * as credentials.
 *
 * npm and pnpm releases count the tokens without a platform gate, a
 * deliberate difference from the Yarn Berry gate above: `NPM_ID_TOKEN`
 * is an explicitly configured token that counts wherever it is set —
 * only the `ACTIONS_*` pair is bound to GitHub Actions, the sole
 * platform that issues it — and while the CLIs do not attempt the
 * exchange everywhere ReelOut counts the tokens — npm attempts it on
 * GitHub Actions and GitLab CI, and
 * CircleCI since 11.11.0, while pnpm attempts it on GitHub Actions
 * and, through a pre-issued `NPM_ID_TOKEN`, on GitLab CI at 11.0.0
 * and on any platform since 11.1.0 — a token issued beyond a CLI's
 * reach still verifies in ReelOut's own exchange, so the release is
 * classified and verified as trusted publishing even though the CLI
 * never exchanges the token.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @param registry The release's resolved publish registry
 * @returns True if the release authenticates through OIDC trusted publishing
 */
export function usesOidcTrustedPublishing(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>,
  registry: string
): boolean {
  if (packageManager.isYarnBerry) {
    return usesYarnOidcTrustedPublishing(packageManager, env, registry)
  }

  if (packageManager.isYarn) {
    return false
  }

  return hasOIDCAuth(env) && normalizeRegistry(registry) === DEFAULT_REGISTRY
}

/**
 * Determine whether a Yarn Berry release authenticates through OIDC
 * trusted publishing.
 *
 * Counts OIDC environment tokens as Yarn Berry credentials when a
 * supported CI platform issued them, the resolved Yarn release is
 * 4.11.0 or newer — the first release whose npm plugin exchanges them
 * for every supported platform and registry shape — or 4.15.0 or newer
 * on CircleCI, the first release whose OIDC exchange publishes there,
 * and the publish registry is the public npm registry or its alias
 * domain, the only registries whose exchange Yarn Berry supports. Fails
 * closed: a Yarn release with an unknown version never counts, because
 * older Yarn Berry releases cannot exchange the tokens they are handed.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @param registry The release's resolved publish registry, checked against
 * the public npm registry when provided
 * @returns True if the Yarn Berry release authenticates through OIDC
 * trusted publishing
 */
export function usesYarnOidcTrustedPublishing(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>,
  registry?: string | undefined
): boolean {
  if (
    !isEligibleForYarnOidc(packageManager, env) ||
    failsYarnOidcVersionGate(packageManager, env)
  ) {
    return false
  }

  if (registry === undefined) {
    return true
  }

  const normalizedRegistry = normalizeRegistry(registry)

  return (
    normalizedRegistry === DEFAULT_REGISTRY ||
    normalizedRegistry === DEFAULT_YARN_REGISTRY
  )
}

/**
 * Describe why a Yarn Berry release cannot authenticate with its OIDC
 * environment tokens, when they exist and a supported CI platform issued
 * them.
 *
 * Returns the trusted-publishing version diagnosis when the resolved Yarn
 * release predates the first release whose npm plugin exchanges the
 * tokens — 4.11.0, or 4.15.0 on CircleCI, whose OIDC publish support
 * Yarn added later — or cannot be resolved at all, and undefined when
 * the tokens are absent, an unsupported CI platform issued them, or the
 * Yarn release meets the gate, leaving the caller free to apply its
 * normal no-credentials handling. The diagnosis mirrors
 * `assertOidcCapablePackageManager` so the real blocker — the Yarn
 * version — is reported instead of a missing `NPM_TOKEN`.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @returns The version diagnosis when the Yarn release blocks the OIDC
 * environment tokens, otherwise undefined
 */
export function describeYarnOidcVersionBlocker(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>
): string | undefined {
  if (
    !isEligibleForYarnOidc(packageManager, env) ||
    !failsYarnOidcVersionGate(packageManager, env)
  ) {
    return
  }

  const minimumVersion = minimumYarnOidcVersion(env)

  const version = packageManager.version

  return `Trusted publishing requires yarn >= ${minimumVersion}, but "${version ?? 'an unknown version'}" was found.`
}

/**
 * Determine whether a Yarn release carries the prerequisites for OIDC
 * trusted publishing.
 *
 * Requires the Yarn Berry family, a supported CI platform, and OIDC
 * environment tokens, the shared guard every Yarn OIDC gate checks
 * before applying its version or registry rules.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @returns True when the Yarn release carries the OIDC prerequisites
 */
function isEligibleForYarnOidc(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
  return (
    packageManager.isYarnBerry === true &&
    hasOidcPlatform(env) &&
    hasOIDCAuth(env)
  )
}

/**
 * Determine whether the resolved Yarn release fails the OIDC
 * trusted-publishing version gate.
 *
 * Fails closed: a Yarn release whose version cannot be resolved fails
 * the gate, because older Yarn Berry releases cannot exchange the
 * tokens they are handed.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @returns True when the resolved version is unknown or predates the
 * first Yarn release whose npm plugin exchanges the OIDC tokens
 */
function failsYarnOidcVersionGate(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
  const version = packageManager.version

  return (
    version === undefined || semver.lt(version, minimumYarnOidcVersion(env))
  )
}

/**
 * Resolve the minimum Yarn release whose OIDC gate covers the active CI
 * platform.
 *
 * @param env Environment variables to inspect
 * @returns The minimum Yarn version that exchanges the platform's OIDC
 * tokens
 */
function minimumYarnOidcVersion(env: Readonly<NodeJS.ProcessEnv>): string {
  return isTruthyString(env.CIRCLECI)
    ? MINIMUM_YARN_CIRCLECI_OIDC_VERSION
    : MINIMUM_YARN_OIDC_VERSION
}

/**
 * Determine whether a supported CI platform issued the OIDC environment
 * tokens.
 *
 * Yarn Berry offers its OIDC trusted-publishing exchange only inside CI
 * on GitHub Actions, GitLab CI, and CircleCI — its gate requires the
 * generic `CI` flag alongside the platform variable — so tokens from any
 * other environment never count as Yarn Berry credentials.
 *
 * @param env Environment variables to inspect
 * @returns True if a supported CI platform is active
 */
export function hasOidcPlatform(env: Readonly<NodeJS.ProcessEnv>): boolean {
  return (
    isCI(env) &&
    (isGitHubActions(env) ||
      isTruthyString(env.GITLAB_CI) ||
      isTruthyString(env.CIRCLECI))
  )
}
