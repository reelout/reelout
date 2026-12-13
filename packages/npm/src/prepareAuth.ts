// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { npmConfigUtils } from '@yarnpkg/plugin-npm'
import { colors } from 'consola/utils'
import semver from 'semver'
import { getAuthTokenKey } from './getAuthTokenKey'
import { getOrCreateWeakMapValue } from './getOrCreateWeakMapValue'
import {
  type ConfiguredCredentialSource,
  hasAuth,
  hasTrustedPublishingAuth,
  isGitHubActionsOrGitLabCI,
  MINIMUM_PNPM_OIDC_VERSION,
  readYarnClassicEnvToken,
  resolveConfiguredAuth,
  usesOidcTrustedPublishing,
} from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import { loadConfig } from './loadConfig'
import { loadYarnConfig } from './loadYarnConfig'
import {
  getRegistryCredentialAliases,
  normalizeRegistry,
} from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import { resolvePnpmVersion } from './resolveActiveCliVersion'
import {
  DEFAULT_REGISTRY,
  DEFAULT_YARN_REGISTRY,
  resolvePublishRegistry,
} from './resolvePublishRegistry'

export interface PrepareAuthEnv
  extends Readonly<NodeJS.ProcessEnv>, AsyncDisposable {}

/**
 * The kind of registry credentials a release's registry lookups tested.
 *
 * - `injected`: the injected `NPM_TOKEN`.
 * - `ambient`: the ambient registry credentials, which take precedence
 *   over an injected token.
 * - `yarn-classic-env`: Yarn Classic's `YARN_AUTH_TOKEN` — or
 *   `NPM_AUTH_TOKEN` — environment registry token.
 */
export type TestedCredentialSource = 'injected' | 'ambient' | 'yarn-classic-env'

/**
 * Packages whose OIDC trusted publishing fell back to `NPM_TOKEN` or
 * ambient registry credentials, keyed by release context so the fallback
 * state stays scoped to one release and disappears with its context.
 */
const credentialFallbackPackages = new WeakMap<
  ReleaseContext,
  ReadonlySet<string>
>()

/**
 * The credential source a registry's lookups tested, keyed by release
 * context and registry, so a rejected lookup reports the credentials
 * that actually failed instead of the generic invalid-credentials
 * diagnosis.
 */
const testedCredentialSources = new WeakMap<
  ReleaseContext,
  Map<string, TestedCredentialSource>
>()

/**
 * Registries whose shadowed-`NPM_TOKEN` warning was already logged, keyed
 * by release context, so a multi-package release warns once per registry
 * instead of once per package without leaking state into other releases.
 */
const warnedShadowedTokenRegistries = new WeakMap<ReleaseContext, Set<string>>()

/**
 * Registries whose token injection warning was already logged, keyed by
 * release context, so a multi-package release warns once per registry
 * instead of once per package without leaking state into other releases.
 */
const warnedTokenRegistries = new WeakMap<ReleaseContext, Set<string>>()

/**
 * Diagnostics explaining why the `NPM_TOKEN` could not be injected for a
 * registry, keyed by release context and registry, so credential
 * validation can report why no token was injected without re-running
 * the injection decision.
 */
const tokenInjectionFailures = new WeakMap<
  ReleaseContext,
  Map<string, string>
>()

/**
 * The first pnpm release whose configuration schema validation drops
 * URL-scoped environment credential keys. Its prereleases sort before
 * it and are gated as part of the dead zone too.
 *
 * pnpm 11.0.0 stopped delegating its publish to the npm CLI and
 * stopped reading `npm_config_*` environment variables
 * (https://github.com/pnpm/pnpm/releases/tag/v11.0.0), so no layer
 * reads an injected URL-scoped credential anymore.
 */
const PNPM_ENV_CREDENTIAL_DEAD_ZONE_START = '11.0.0'

/**
 * The first pnpm release that reads URL-scoped environment credential
 * keys again. Earlier pnpm releases were not verified to read them, so
 * treating them as dead keeps the release conservative, and pnpm
 * prereleases sort before this release and stay in the dead zone.
 *
 * pnpm 11.6.0 added support for configuring URL-scoped registry
 * settings through `npm_config_//...` and `pnpm_config_//...`
 * environment variables
 * (https://github.com/pnpm/pnpm/releases/tag/v11.6.0).
 */
const PNPM_ENV_CREDENTIAL_DEAD_ZONE_END = '11.6.0'

/**
 * Record the packages whose OIDC trusted publishing fell back to
 * `NPM_TOKEN` or ambient registry credentials for a release.
 *
 * `verifyTrustedPublishing` calls this for the plans whose token exchange
 * the registry rejected while static credentials exist, so the release's
 * authentication preparation injects the `NPM_TOKEN` for them instead of
 * short-circuiting on the OIDC environment tokens that no longer
 * authenticate the publish.
 *
 * @param context Release context the fallback state is recorded for
 * @param packageNames Names of the packages whose publishing fell back
 */
export function markCredentialFallbacks(
  context: ReleaseContext,
  packageNames: Iterable<string>
): void {
  const existing = credentialFallbackPackages.get(context)

  const merged = new Set(existing)

  for (const name of packageNames) {
    merged.add(name)
  }

  credentialFallbackPackages.set(context, merged)
}

/**
 * Determine whether a package's publishing fell back to `NPM_TOKEN` or
 * ambient registry credentials for a release.
 *
 * @param context Release context carrying the fallback state
 * @param packageName Name of the package to look up
 * @returns True when the package's trusted publishing fell back
 */
export function isCredentialFallback(
  context: ReleaseContext,
  packageName: string | undefined
): boolean {
  if (packageName === undefined) return false

  return credentialFallbackPackages.get(context)?.has(packageName) === true
}

/**
 * Record why the `NPM_TOKEN` could not be injected for a registry.
 *
 * The Yarn Berry injection paths report this through
 * `reportTokenInjectionFailure` when the release configuration keeps
 * the injected token from authenticating the publish, so credential
 * validation can report the recorded reason instead of the generic
 * invalid-credentials diagnosis.
 *
 * @param context Release context the injection state is recorded for
 * @param registry Registry URL the token was not injected for
 * @param message Diagnostic explaining why the token was not injected
 */
function markTokenInjectionFailure(
  context: ReleaseContext,
  registry: string,
  message: string
): void {
  const normalized = normalizeRegistry(registry) ?? registry

  getOrCreateWeakMapValue(
    tokenInjectionFailures,
    context,
    () => new Map<string, string>()
  ).set(normalized, message)
}

/**
 * Determine why the `NPM_TOKEN` could not be injected for a registry.
 *
 * @param context Release context carrying the injection state
 * @param registry Registry URL to look up
 * @returns The recorded diagnostic, or undefined when the token was
 * injected or no token was configured
 */
export function getTokenInjectionFailure(
  context: ReleaseContext,
  registry: string
): string | undefined {
  const normalized = normalizeRegistry(registry) ?? registry

  return tokenInjectionFailures.get(context)?.get(normalized)
}

/**
 * Record the credential source a registry's lookups tested.
 *
 * `verifyAuth` and the publish access checks call this before spawning
 * their registry lookups, so a rejected lookup reports the credentials
 * that actually failed.
 *
 * @param context Release context the tested source is recorded for
 * @param registry Registry URL the lookups run against
 * @param source The credential source the lookups test
 */
export function markTestedCredentialSource(
  context: ReleaseContext,
  registry: string,
  source: TestedCredentialSource
): void {
  const normalized = normalizeRegistry(registry) ?? registry

  getOrCreateWeakMapValue(
    testedCredentialSources,
    context,
    () => new Map<string, TestedCredentialSource>()
  ).set(normalized, source)
}

/**
 * Determine the credential source a registry's lookups tested.
 *
 * @param context Release context carrying the tested source
 * @param registry Registry URL to look up
 * @returns The tested credential source, or undefined when no lookups
 * recorded one
 */
export function getTestedCredentialSource(
  context: ReleaseContext,
  registry: string
): TestedCredentialSource | undefined {
  const normalized = normalizeRegistry(registry) ?? registry

  return testedCredentialSources.get(context)?.get(normalized)
}

/**
 * Configure target registry authentication tokens in the runtime environment.
 *
 * Verifies authentication state and applies environment overrides: Yarn
 * Berry receives `YARN_NPM_AUTH_TOKEN` when its publish registry matches
 * Yarn's configured default registry (`npmPublishRegistry` or
 * `npmRegistryServer`, falling back to Yarn's built-in default) — Yarn
 * Berry applies the token to every registry
 * without its own credentials, so other registries are skipped with a
 * warning, and a matching registry whose `npmRegistries` entry carries no
 * credentials is skipped too, because the entry would shadow the injected
 * token — Yarn Classic receives `NPM_AUTH_TOKEN` for its publish command
 * and `npm_config_<authTokenKey>` for npm CLI commands, pnpm receives
 * both `npm_config_<authTokenKey>` and `pnpm_config_<authTokenKey>`,
 * because pnpm releases read the two prefixes differently, and npm
 * receives `npm_config_<authTokenKey>`. Packages whose trusted publishing
 * `verifyTrustedPublishing` marked as credential fallbacks skip the
 * authentication check that OIDC environment tokens satisfy and inject
 * the `NPM_TOKEN` — ambient registry credentials still take precedence —
 * because the OIDC tokens no longer authenticate their publish.
 * Packages that stay authenticated through trusted publishing skip the
 * injection without a warning — their OIDC tokens replace the
 * configured `NPM_TOKEN`, with no ambient registry credentials
 * shadowing it — while a skip caused by ambient registry credentials
 * warns once per registry that they take precedence over the
 * configured `NPM_TOKEN`, keeping the release's credential decisions
 * visible, except that npm and pnpm releases publishing through the
 * OIDC exchange stay silent, because the exchange outranks the ambient
 * credentials for their publish. The
 * injected token is the release's `NPM_TOKEN`, the only token variable
 * `prepareAuth` reads as a source, and `NODE_AUTH_TOKEN` — which
 * GitHub Actions examples interpolate into a generated `.npmrc` — is
 * deliberately not read: a detected `NODE_AUTH_TOKEN` without other
 * credentials surfaces in the missing-credential remedy, which points
 * at `NPM_TOKEN` instead. A skipped
 * Yarn Berry injection records why the token could not be injected for
 * the registry, so a failing credential check reports that reason. The
 * Yarn configuration is read from the package directory, so workspace
 * members resolve their own registry settings while inheriting the
 * workspace's configuration through Yarn's ancestor resolution.
 * Returns an async disposable environment object carrying the credential
 * overrides; nothing is persisted, so disposal is a no-op.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns Disposable environment object or undefined when skipping auth
 * @throws If the active pnpm release is one of the pnpm 11 releases
 * before 11.6.0, which read no URL-scoped environment credential
 * keys, unless the CLI's exchange covers the environment and registry
 * — naming the trusted-publishing remedy, upgrading pnpm to 11.0.7 or
 * newer, only when the resolved pnpm predates it and OIDC environment
 * tokens cover the publish — or if the pnpm version cannot be
 * resolved to rule those releases out
 */
export async function prepareAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<PrepareAuthEnv | undefined> {
  const token = context.env.NPM_TOKEN?.trim()

  if (!token) return

  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  if (isCredentialFallback(context, pkg.name)) {
    const source = await resolveConfiguredAuth(context, pkg, packageManager)

    if (source !== undefined) {
      warnShadowedTokenOnce(context, source, registry)

      return
    }
  } else if (await hasAuth(context, pkg, packageManager)) {
    // npm and pnpm hand their publish to the OIDC exchange when it
    // covers the environment and registry, so the ambient registry
    // credentials do not receive it there; Yarn Berry prefers its
    // configured credentials over the exchange, so its warning stays
    // accurate.
    const source = await resolveConfiguredAuth(context, pkg, packageManager)

    if (
      source !== undefined &&
      (packageManager.isYarnBerry ||
        !usesOidcTrustedPublishing(packageManager, context.env, registry))
    ) {
      warnShadowedTokenOnce(context, source, registry)
    }

    return
  }

  if (packageManager.isYarnBerry) {
    const configuration = await loadYarnConfig(packageDirectory(context, pkg))

    const defaultRegistry =
      normalizeRegistry(configuration.get('npmPublishRegistry')) ??
      normalizeRegistry(configuration.get('npmRegistryServer')) ??
      DEFAULT_YARN_REGISTRY

    if (!getRegistryCredentialAliases(defaultRegistry).includes(registry)) {
      reportTokenInjectionFailure(
        context,
        registry,
        'Yarn Berry would apply it to every registry without its own credentials.'
      )

      return
    }

    const registryConfiguration = npmConfigUtils.getRegistryConfiguration(
      registry,
      { configuration }
    )

    const registryToken = registryConfiguration?.get('npmAuthToken')
    const registryIdent = registryConfiguration?.get('npmAuthIdent')

    if (
      registryConfiguration !== null &&
      !(typeof registryToken === 'string' && registryToken) &&
      !(typeof registryIdent === 'string' && registryIdent)
    ) {
      reportTokenInjectionFailure(
        context,
        registry,
        "the registry's npmRegistries entry in the Yarn configuration carries no credentials and would shadow the injected token."
      )

      return
    }

    return hideSymbols<PrepareAuthEnv>({
      YARN_NPM_AUTH_TOKEN: token,
      async [Symbol.asyncDispose]() {},
    })
  }

  if (packageManager.isYarnClassic) {
    return hideSymbols<PrepareAuthEnv>({
      NPM_AUTH_TOKEN: token,
      [`npm_config_${getAuthTokenKey(registry)}`]: token,
      async [Symbol.asyncDispose]() {},
    })
  }

  if (packageManager.isPnpm) {
    const version =
      packageManager.version ?? (await resolvePnpmVersion(context))

    if (version === undefined) {
      throw new Error(
        'NPM_TOKEN could not be injected: the pnpm version could not be resolved, so configure the token in an .npmrc file, then retry the release.'
      )
    }

    if (isInPnpmEnvCredentialDeadZone(version)) {
      // The versioned flows skip the injection when the CLI's exchange
      // covers the environment and registry; resolving the version here
      // realigns this path with them, so a trusted-publishing publish is
      // not aborted for a token it would never receive.
      if (
        usesOidcTrustedPublishing(
          { ...packageManager, version },
          context.env,
          registry
        )
      ) {
        return
      }

      const upgradeUnlocksTrustedPublishing =
        semver.lt(version, MINIMUM_PNPM_OIDC_VERSION) &&
        normalizeRegistry(registry) === DEFAULT_REGISTRY &&
        hasTrustedPublishingAuth(context.env) &&
        (isGitHubActionsOrGitLabCI(context.env) ||
          Boolean(context.env.NPM_ID_TOKEN?.trim()))

      throw new Error(
        upgradeUnlocksTrustedPublishing
          ? `NPM_TOKEN could not be injected for pnpm ${version}: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to ${MINIMUM_PNPM_OIDC_VERSION} or newer to publish through trusted publishing, then retry the release.`
          : `NPM_TOKEN could not be injected for pnpm ${version}: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.`
      )
    }

    return hideSymbols<PrepareAuthEnv>({
      [`npm_config_${getAuthTokenKey(registry)}`]: token,
      [`pnpm_config_${getAuthTokenKey(registry)}`]: token,
      async [Symbol.asyncDispose]() {},
    })
  }

  return hideSymbols<PrepareAuthEnv>({
    [`npm_config_${getAuthTokenKey(registry)}`]: token,
    async [Symbol.asyncDispose]() {},
  })
}

/**
 * Map Yarn Classic's environment registry token onto the npm CLI
 * environment for a registry.
 *
 * Yarn Classic reads its registry token — `YARN_AUTH_TOKEN`, or
 * `NPM_AUTH_TOKEN` as its fallback — directly from the environment,
 * without touching npm configuration, while the npm CLI its pre-flight
 * and verification commands spawn resolves registry credentials only
 * from npm configuration, so those commands would report missing
 * credentials for a release Yarn Classic publishes successfully. This
 * helper reads Yarn Classic's environment token and maps it onto the
 * `npm_config_<authTokenKey>` variable the npm CLI reads, unless npm
 * configuration already carries credentials for the registry, which
 * take precedence over the environment token. Returns an async
 * disposable environment object carrying the credential override;
 * nothing is persisted, so disposal is a no-op.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param registry Registry URL the token is mapped for
 * @returns Disposable environment object carrying the credential
 * override, or undefined when Yarn Classic's environment token is absent
 * or npm configuration already authenticates the registry
 */
export async function prepareYarnClassicEnv(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  registry: string
): Promise<PrepareAuthEnv | undefined> {
  const token = readYarnClassicEnvToken(context.env)

  if (token === undefined) return

  const config = await loadConfig(packageDirectory(context, pkg), {
    env: context.env,
  }).catch(() => undefined)

  const credentials = config?.getCredentialsByURI(registry)

  if (credentials?.token || credentials?.auth) return

  return hideSymbols<PrepareAuthEnv>({
    [`npm_config_${getAuthTokenKey(registry)}`]: token,
    async [Symbol.asyncDispose]() {},
  })
}

/**
 * Determine whether a pnpm release falls into the URL-scoped
 * environment credential dead zone.
 *
 * Checks the release's major version against the dead zone's starting
 * major version instead of a plain `semver.gte` lower bound, so the
 * starting release's prereleases — which sort before it — stay inside
 * the dead zone too, and compares against the first release that reads
 * the keys again, because earlier pnpm releases were not verified to
 * read them.
 *
 * @param version The resolved full pnpm version
 * @returns True when the pnpm release reads no URL-scoped environment
 * credential keys
 */
function isInPnpmEnvCredentialDeadZone(version: string): boolean {
  return (
    semver.major(version) ===
      semver.major(PNPM_ENV_CREDENTIAL_DEAD_ZONE_START) &&
    semver.lt(version, PNPM_ENV_CREDENTIAL_DEAD_ZONE_END)
  )
}

/**
 * Warn that the `NPM_TOKEN` could not be injected for a registry, once
 * per registry per release.
 *
 * @param context Release context the warning state is recorded for
 * @param registry Registry the token was not injected for
 * @param message Warning explaining why the token was not injected
 */
function warnTokenInjectionFailureOnce(
  context: ReleaseContext,
  registry: string,
  message: string
): void {
  const warnedRegistries = getOrCreateWeakMapValue(
    warnedTokenRegistries,
    context,
    () => new Set<string>()
  )

  if (warnedRegistries.has(registry)) return

  warnedRegistries.add(registry)

  context.logger.warn(colors.yellow(message))
}

/**
 * Warn that other registry credentials take precedence over the
 * configured `NPM_TOKEN`, once per registry per release.
 *
 * A release whose configured registry credentials shadow the configured
 * `NPM_TOKEN` publishes with those credentials, so the shadowed token
 * surfaces in a warning that names the winning source — the ambient
 * registry credentials, or Yarn Classic's environment registry token —
 * instead of passing silently.
 *
 * @param context Release context the warning state is recorded for
 * @param source Configured credential source that takes precedence over
 * the configured `NPM_TOKEN`
 * @param registry Registry URL whose credentials take precedence
 */
function warnShadowedTokenOnce(
  context: ReleaseContext,
  source: ConfiguredCredentialSource,
  registry: string
): void {
  const warnedRegistries = getOrCreateWeakMapValue(
    warnedShadowedTokenRegistries,
    context,
    () => new Set<string>()
  )

  if (warnedRegistries.has(registry)) return

  warnedRegistries.add(registry)

  if (source === 'yarn-classic-env') {
    const envTokenName = context.env.YARN_AUTH_TOKEN
      ? 'YARN_AUTH_TOKEN'
      : 'NPM_AUTH_TOKEN'

    context.logger.warn(
      colors.yellow(
        `NPM_TOKEN is configured, but Yarn Classic's ${envTokenName} environment registry token for "${registry}" takes precedence: the release publishes with the environment registry token.`
      )
    )

    return
  }

  context.logger.warn(
    colors.yellow(
      `NPM_TOKEN is configured, but ambient registry credentials for "${registry}" take precedence: the release publishes with the ambient credentials.`
    )
  )
}

/**
 * Report why the `NPM_TOKEN` could not be injected for a registry.
 *
 * Warns once per registry per release and records the diagnostic for
 * the registry, so a failing credential check reports the recorded
 * reason instead of the generic invalid-credentials message.
 *
 * @param context Release context the failure is reported for
 * @param registry Registry URL the token was not injected for
 * @param reason Reason explaining why the token was not injected
 */
function reportTokenInjectionFailure(
  context: ReleaseContext,
  registry: string,
  reason: string
): void {
  warnTokenInjectionFailureOnce(
    context,
    registry,
    `NPM_TOKEN was not injected for "${registry}": ${reason}`
  )

  markTokenInjectionFailure(
    context,
    registry,
    `NPM_TOKEN could not be injected for "${registry}": ${reason}`
  )
}

/**
 * Hide symbol-keyed properties, such as `Symbol.asyncDispose`, from
 * enumeration so spreading the environment object into a child process
 * environment drops them.
 */
function hideSymbols<T extends object>(object: T): T {
  for (const key of Reflect.ownKeys(object)) {
    if (typeof key === 'symbol') {
      Object.defineProperty(object, key, {
        configurable: true,
        enumerable: false,
        writable: true,
      })
    }
  }

  return object
}
