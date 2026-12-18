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
import {
  credentialPlaceholderVariable,
  markAmbientCredentialPlaceholder,
} from './ambientCredentialPlaceholder'
import type { PackageManagerInfo } from './inspectPackageManager'
import { loadConfig } from './loadConfig'
import { loadYarnConfig, type YarnConfigurationSection } from './loadYarnConfig'
import { normalizeRegistry } from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import { loadYarnClassicConfig } from './yarnClassicConfig'
import {
  DEFAULT_REGISTRY,
  DEFAULT_YARN_REGISTRY,
  resolveProjectNpmrcDirectory,
  resolvePublishRegistry,
} from './resolvePublishRegistry'

/**
 * The first Yarn release that publishes with OIDC trusted publishing on
 * GitHub Actions.
 *
 * Yarn's npm plugin exchanges OIDC tokens from 4.10.0, the release of
 * https://github.com/yarnpkg/berry/pull/6898, but its exchange broke
 * scoped-package publishes until 4.10.3, the release of
 * https://github.com/yarnpkg/berry/pull/6911 — so 4.10.3 is the first
 * release whose GitHub Actions exchange publishes every package shape.
 */
export const MINIMUM_YARN_GITHUB_ACTIONS_OIDC_VERSION = '4.10.3'

/**
 * The first Yarn release that publishes with OIDC trusted publishing on
 * GitLab CI.
 *
 * Yarn's npm plugin detects its CI platforms through the environment,
 * a detection whose 4.10.0 exchange missed GitLab CI until 4.11.0, the
 * release of https://github.com/yarnpkg/berry/pull/6938 — so 4.11.0 is
 * the first release whose exchange covers GitLab CI.
 */
export const MINIMUM_YARN_GITLAB_OIDC_VERSION = '4.11.0'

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
 * The minimum npm release this library accepts for OIDC trusted publishing.
 *
 * npm 11.5.0 added the OIDC publish support of
 * https://github.com/npm/cli/pull/8336, which detects the supported CI
 * environments — GitHub Actions and GitLab CI — and 11.5.1 followed
 * the same day with https://github.com/npm/cli/pull/8457, which keeps
 * provenance defaulting scoped to OIDC publishes. The bound takes
 * that same-day fix rather than 11.5.0, whose provenance default
 * also reached publishes that fell back from the OIDC exchange. It
 * tracks trusted publishing, not the provenance self-enablement that
 * `publishPackage` documents from 11.5.0.
 */
export const MINIMUM_NPM_OIDC_VERSION = '11.5.1'

/**
 * The first npm release that publishes with OIDC trusted publishing on
 * CircleCI.
 *
 * npm reads a pre-issued `NPM_ID_TOKEN` on CircleCI from 11.11.0,
 * the release that extended its OIDC exchange to the platform.
 */
export const MINIMUM_NPM_CIRCLECI_OIDC_VERSION = '11.11.0'

/**
 * The first pnpm release that publishes with OIDC trusted publishing.
 *
 * pnpm 11.0.0 made the publish native — exchanging the OIDC identity
 * token with the registry itself
 * (https://github.com/pnpm/pnpm/releases/tag/v11.0.0) on GitHub
 * Actions and GitLab CI, where pnpm releases before it delegated the
 * publish to the npm CLI — but its native publish skipped the
 * exchange as soon as static registry credentials such as an
 * `_authToken` existed, with no way for the exchanged token to
 * override them, until 11.0.7, the release of
 * https://github.com/pnpm/pnpm/pull/11495, which lets the exchange
 * take precedence over a static `_authToken` and reads a pre-issued
 * `NPM_ID_TOKEN` on any platform — so 11.0.7 is the first release
 * whose exchange works everywhere pnpm attempts it.
 */
export const MINIMUM_PNPM_OIDC_VERSION = '11.0.7'

/**
 * Determine whether authentication credentials exist for a package registry.
 *
 * Checks OIDC environment tokens and configured registry credentials: npm
 * and pnpm releases count OIDC environment tokens on the public npm
 * registry, the only registry known to offer the trusted-publishing
 * exchange, where their CLI attempts the exchange — npm from 11.5.1 on
 * GitHub Actions and GitLab CI and from 11.11.0 on CircleCI, and pnpm
 * from 11.0.7 on GitHub Actions and GitLab CI and with a pre-issued
 * `NPM_ID_TOKEN` anywhere — while Yarn Berry releases count them only
 * when a supported CI platform issued them and the resolved Yarn
 * release is 4.10.3 or newer on GitHub Actions, 4.11.0 or newer on
 * GitLab CI, or 4.15.0 or newer on CircleCI, whose OIDC publish
 * support Yarn added later. Yarn Classic releases
 * never count OIDC environment tokens. All releases then check
 * scope-level settings, registry configs, and standard auth
 * credentials to verify registry access — for Yarn Classic releases
 * the `YARN_AUTH_TOKEN` and `NPM_AUTH_TOKEN` environment variables
 * count too, because Yarn Classic reads its registry token straight
 * from the environment.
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
 * false. Yarn Classic releases also count their `YARN_AUTH_TOKEN` —
 * and its `NPM_AUTH_TOKEN` fallback — environment variables, which
 * its CLI reads without any configuration file.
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
 * The configured registry credential source a release found.
 *
 * - `ambient`: the ambient registry credentials — an `.npmrc` entry or
 *   a Yarn registry configuration.
 * - `yarn-classic-env`: Yarn Classic's `YARN_AUTH_TOKEN` — or
 *   `NPM_AUTH_TOKEN` — environment registry token.
 */
export type ConfiguredCredentialSource = 'ambient' | 'yarn-classic-env'

/**
 * Resolve the configured registry credential source for a package.
 *
 * Resolves the package's publish registry, then returns the configured
 * registry credentials that take precedence over a configured
 * `NPM_TOKEN` — the ambient registry credentials, or Yarn Classic's
 * environment registry token — so callers can name the winning source,
 * ignoring OIDC environment tokens, which never resolve.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns The configured credential source, or undefined when no
 * configured registry credentials exist
 */
export async function resolveConfiguredAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<ConfiguredCredentialSource | undefined> {
  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  return resolveConfiguredAuthForRegistry(
    context,
    pkg,
    packageManager,
    registry
  )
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
  return (
    (await resolveConfiguredAuthForRegistry(
      context,
      pkg,
      packageManager,
      registry
    )) !== undefined
  )
}

/**
 * Resolve the configured registry credential source for a resolved
 * registry.
 *
 * Yarn Berry releases resolve ambient credentials from Yarn
 * configuration — scope settings, registry settings, and the top-level
 * settings, which apply to any registry without a registry-specific
 * entry, mirroring how Yarn itself resolves npmAuthToken and
 * npmAuthIdent values — while npm and pnpm releases resolve them from
 * the npm configuration's registry credentials. Yarn Classic releases
 * resolve them through `loadYarnClassicConfig`, which mirrors Yarn
 * Classic's own reads: `.npmrc` files from the package directory, the
 * user and global configuration, and the ancestors, with `.yarnrc`
 * registry settings as the fallback and `YARN_AUTH_TOKEN` — or
 * `NPM_AUTH_TOKEN` as its fallback — after the file credentials. pnpm
 * releases read that npm configuration more narrowly
 * from pnpm 11 on — no npm global configuration file, and no `${ENV}`
 * expansion in a project `.npmrc` since 11.6 — so a detection through
 * npm's semantics can overestimate the credentials pnpm itself sees;
 * the credential pre-flight catches the difference, though it reports
 * invalid credentials rather than the narrower reads behind them. Yarn
 * lookups anchor at the package directory, while npm lookups anchor at
 * the package directory and pnpm lookups at the directory `pnpm publish`
 * itself reads — the package directory for pnpm releases before 11, and
 * the pnpm workspace directory for pnpm 11 and newer — so the detected
 * credentials match the file the publish reads. The npm-configuration
 * branch also records the environment variable an ambient credential
 * references as an unexpanded `${NAME}` placeholder — npm's
 * configuration expansion keeps such a placeholder verbatim when the
 * variable is not set, and an escaped `\${NAME}` placeholder verbatim
 * regardless of the variable — so a rejected lookup reports the
 * variable behind the credential that the expansion left
 * unsubstituted.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param registry The package's resolved publish registry
 * @returns The configured credential source, or undefined when no
 * configured registry credentials exist
 */
async function resolveConfiguredAuthForRegistry(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>,
  registry: string
): Promise<ConfiguredCredentialSource | undefined> {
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
      return 'ambient'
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
      return 'ambient'
    }

    // Mirror Yarn's getAuthConfiguration: only registries without their
    // own npmRegistries entry fall back to the top-level credentials.
    if (registryConfiguration === null) {
      return hasTokenOrIdent(configuration) ? 'ambient' : undefined
    }

    return undefined
  }

  if (packageManager.isYarnClassic === true) {
    const configuration = await loadYarnClassicConfig(context, pkg)

    const auth = configuration.getAuth(pkg.name, registry)

    if (auth === undefined) {
      return undefined
    }

    return auth.source === 'env' ? 'yarn-classic-env' : 'ambient'
  }

  const config = await loadConfigOrFail(context, pkg, packageManager)

  const credentials = config.getCredentialsByURI(registry)

  markAmbientCredentialPlaceholder(
    context,
    registry,
    credentialPlaceholderVariable(credentials.token) ??
      credentialPlaceholderVariable(credentials.auth)
  )

  return credentials.token || credentials.auth ? 'ambient' : undefined
}

/**
 * Load npm configuration settings for a package or fail with a
 * contextual error.
 *
 * pnpm releases read their project `.npmrc` from the directory
 * `resolveProjectNpmrcDirectory` resolves — the pnpm workspace directory
 * for pnpm 11 and newer — so the configuration is loaded from there, the
 * same file `pnpm publish` reads. npm releases keep the package's own
 * directory, where npm resolves its project configuration.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns Loaded npm configuration instance
 * @throws If the npm configuration could not be loaded
 */
async function loadConfigOrFail(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
) {
  try {
    const packageDir = packageDirectory(context, pkg)

    const configDir = await resolveProjectNpmrcDirectory(
      context,
      packageDir,
      packageManager
    )

    return await loadConfig(configDir, {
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
export function hasTrustedPublishingAuth(
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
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
 * Read the registry token Yarn Classic picks up from the environment.
 *
 * Yarn Classic reads its registry token from `YARN_AUTH_TOKEN` and falls
 * back to `NPM_AUTH_TOKEN` — with `YARN_AUTH_TOKEN` taking precedence —
 * without touching npm configuration, while npm and pnpm releases ignore
 * both variables, so only Yarn Classic releases count them. The values
 * are read the way Yarn Classic reads them, untrimmed, so a
 * whitespace-only token counts as present.
 *
 * @param env Environment variables to inspect
 * @returns The environment registry token when present, otherwise undefined
 */
export function readYarnClassicEnvToken(
  env: Readonly<NodeJS.ProcessEnv>
): string | undefined {
  return env.YARN_AUTH_TOKEN || env.NPM_AUTH_TOKEN || undefined
}

/**
 * Determine whether GitHub Actions or GitLab CI is running.
 *
 * Exported for callers that need pnpm's platform detection.
 *
 * @param env Environment variables to inspect
 * @returns True if either platform's CI environment is active
 */
export function isGitHubActionsOrGitLabCI(
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
  return isGitHubActions(env) || isTruthyString(env.GITLAB_CI)
}

/**
 * Determine whether a release authenticates through OIDC trusted publishing.
 *
 * OIDC environment tokens authenticate npm and pnpm releases to the public
 * npm registry, the only registry known to offer the trusted-publishing
 * exchange, and Yarn Berry releases to the public npm registry or its
 * alias domain when a supported CI platform issued the tokens and the
 * resolved Yarn release is 4.10.3 or newer on GitHub Actions, 4.11.0
 * or newer on GitLab CI, or 4.15.0 or newer on CircleCI, whose OIDC
 * publish support Yarn added later. Yarn Classic releases and other
 * registries never count them as credentials.
 *
 * npm and pnpm releases count the tokens only where their CLI attempts
 * the exchange, the detection `usesCliOidcExchange` mirrors: npm from
 * 11.5.1 on GitHub Actions and GitLab CI and from 11.11.0 on CircleCI,
 * and pnpm from 11.0.7 on GitHub Actions and GitLab CI and with a
 * pre-issued `NPM_ID_TOKEN` anywhere.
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

  return (
    usesCliOidcExchange(packageManager, env) &&
    normalizeRegistry(registry) === DEFAULT_REGISTRY
  )
}

/**
 * Determine whether the active npm or pnpm CLI publishes with OIDC
 * trusted publishing in this environment.
 *
 * Mirrors the CLIs' own detection, so a release classifies as trusted
 * publishing only where its package manager attempts the exchange:
 * npm publishes with OIDC from 11.5.1 on GitHub Actions and GitLab CI
 * and from 11.11.0 on CircleCI, whose support arrived later, and pnpm
 * publishes with OIDC from 11.0.7 — on GitHub Actions and GitLab CI,
 * and with a pre-issued `NPM_ID_TOKEN` on any platform. A
 * version that cannot be resolved fails closed, because an older
 * release cannot exchange the tokens it is handed, and Yarn releases
 * never pass this gate: Yarn Berry applies its own platform and
 * version gates, and Yarn Classic offers no exchange.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @returns True if the npm or pnpm CLI exchanges the OIDC tokens in
 * this environment
 */
export function usesCliOidcExchange(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>
): boolean {
  if (
    (!packageManager.isNpm && !packageManager.isPnpm) ||
    !hasTrustedPublishingAuth(env) ||
    packageManager.version === undefined
  ) {
    return false
  }

  if (packageManager.isPnpm) {
    return (
      (isGitHubActionsOrGitLabCI(env) || Boolean(env.NPM_ID_TOKEN?.trim())) &&
      semver.gte(packageManager.version, MINIMUM_PNPM_OIDC_VERSION)
    )
  }

  if (isGitHubActionsOrGitLabCI(env)) {
    return semver.gte(packageManager.version, MINIMUM_NPM_OIDC_VERSION)
  }

  return (
    isTruthyString(env.CIRCLECI) &&
    Boolean(env.NPM_ID_TOKEN?.trim()) &&
    semver.gte(packageManager.version, MINIMUM_NPM_CIRCLECI_OIDC_VERSION)
  )
}

/**
 * Describe why the active npm or pnpm CLI cannot publish with its OIDC
 * environment tokens, when they exist and the CLI leaves them unused.
 *
 * Returns the platform diagnosis when the environment is one the CLI's
 * trusted-publishing exchange does not cover and the version diagnosis
 * — the first release with OIDC publishing support — when the resolved
 * CLI predates it or cannot be resolved at all, and undefined when the
 * OIDC environment tokens are absent, the CLI is not npm or pnpm, or
 * the exchange covers the environment, leaving the caller free to
 * apply its normal no-credentials handling. The diagnosis names the
 * real blocker — the platform or the CLI version — instead of a
 * missing `NPM_TOKEN`.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @returns The diagnosis when the environment blocks the CLI's OIDC
 * exchange, otherwise undefined
 */
export function describeCliOidcExchangeBlocker(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>
): string | undefined {
  if (
    (!packageManager.isNpm && !packageManager.isPnpm) ||
    !hasTrustedPublishingAuth(env) ||
    usesCliOidcExchange(packageManager, env)
  ) {
    return undefined
  }

  const exchangeCoversPlatform = packageManager.isPnpm
    ? isGitHubActionsOrGitLabCI(env) || Boolean(env.NPM_ID_TOKEN?.trim())
    : isGitHubActionsOrGitLabCI(env) ||
      (isTruthyString(env.CIRCLECI) && Boolean(env.NPM_ID_TOKEN?.trim()))

  if (!exchangeCoversPlatform) {
    return packageManager.isPnpm
      ? 'OIDC environment tokens cannot publish with pnpm here: pnpm attempts its trusted-publishing exchange only on GitHub Actions and GitLab CI, or with a pre-issued NPM_ID_TOKEN on any platform.'
      : `OIDC environment tokens cannot publish with npm here: npm attempts its trusted-publishing exchange only on GitHub Actions and GitLab CI, and on CircleCI since ${MINIMUM_NPM_CIRCLECI_OIDC_VERSION}.`
  }

  const minimumVersion = minimumCliOidcVersion(packageManager, env)

  const version = packageManager.version

  return `Trusted publishing requires ${packageManager.name} >= ${minimumVersion}, but "${version ?? 'an unknown version'}" was found.`
}

/**
 * Resolve the minimum npm or pnpm release whose OIDC exchange covers
 * the active environment.
 *
 * @param packageManager Information about the active package manager
 * @param env Environment variables to inspect
 * @returns The minimum CLI version that exchanges the environment's
 * OIDC tokens
 */
function minimumCliOidcVersion(
  packageManager: Partial<PackageManagerInfo>,
  env: Readonly<NodeJS.ProcessEnv>
): string {
  if (packageManager.isPnpm) {
    return MINIMUM_PNPM_OIDC_VERSION
  }

  if (isTruthyString(env.CIRCLECI) && !isGitHubActionsOrGitLabCI(env)) {
    return MINIMUM_NPM_CIRCLECI_OIDC_VERSION
  }

  return MINIMUM_NPM_OIDC_VERSION
}

/**
 * Determine whether a Yarn Berry release authenticates through OIDC
 * trusted publishing.
 *
 * Counts OIDC environment tokens as Yarn Berry credentials when a
 * supported CI platform issued them, the resolved Yarn release is
 * 4.10.3 or newer on GitHub Actions, 4.11.0 or newer on GitLab CI —
 * the first releases whose npm plugin exchanges them there — or 4.15.0
 * or newer on CircleCI, the first release whose OIDC exchange
 * publishes there, and the publish registry is the public npm registry
 * or its alias
 * domain, the only registries known to offer the exchange. Fails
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
 * tokens — 4.10.3 on GitHub Actions, 4.11.0 on GitLab CI, or 4.15.0 on
 * CircleCI, whose OIDC publish support Yarn added later — or cannot be
 * resolved at all, and undefined when
 * the tokens are absent, an unsupported CI platform issued them, or the
 * Yarn release meets the gate, leaving the caller free to apply its
 * normal no-credentials handling. The diagnosis mirrors the OIDC
 * exchange gates' version floors so the real blocker — the Yarn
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
    hasTrustedPublishingAuth(env)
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
  // CircleCI is checked first, so an exotic environment carrying two
  // platform flags takes the highest floor: the gate never opens the
  // exchange further than the strictest detected platform supports.
  if (isTruthyString(env.CIRCLECI)) {
    return MINIMUM_YARN_CIRCLECI_OIDC_VERSION
  }

  if (isTruthyString(env.GITLAB_CI)) {
    return MINIMUM_YARN_GITLAB_OIDC_VERSION
  }

  return MINIMUM_YARN_GITHUB_ACTIONS_OIDC_VERSION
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
