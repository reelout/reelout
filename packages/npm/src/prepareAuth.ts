// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { colors } from 'consola/utils'
import semver from 'semver'
import { getAuthTokenKey } from './getAuthTokenKey'
import { getPackageManagerFullVersion } from './getPackageManagerFullVersion'
import { hasAuth, hasConfiguredAuth } from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import { loadYarnConfig } from './loadYarnConfig'
import {
  getRegistryCredentialAliases,
  normalizeRegistry,
} from './normalizeRegistry'
import {
  DEFAULT_YARN_REGISTRY,
  resolvePublishRegistry,
} from './resolvePublishRegistry'

export interface Env extends Readonly<NodeJS.ProcessEnv>, AsyncDisposable {}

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
 * Registries whose token injection warning was already logged, keyed by
 * release context, so a multi-package release warns once per registry
 * instead of once per package without leaking state into other releases.
 */
const warnedTokenRegistries = new WeakMap<ReleaseContext, Set<string>>()

/**
 * The first pnpm release whose configuration schema validation rejects
 * URL-scoped environment credential keys. Its prereleases sort before
 * it and are gated as part of the dead zone too.
 */
const PNPM_ENV_CREDENTIAL_DEAD_ZONE_START = '11.0.0'

/**
 * The first pnpm release that reads URL-scoped environment credential
 * keys again. Earlier pnpm releases were not verified to read them, so
 * treating them as dead keeps the release conservative, and pnpm
 * prereleases sort before this release and stay in the dead zone.
 */
const PNPM_ENV_CREDENTIAL_DEAD_ZONE_END = '11.6.0'

/**
 * In-flight pnpm version queries, keyed by release context, so the
 * `pnpm -v` version query runs once per release instead of once per
 * package, with concurrent callers sharing the same query.
 */
const pnpmVersions = new WeakMap<ReleaseContext, Promise<string | undefined>>()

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
 * Configure target registry authentication tokens in the runtime environment.
 *
 * Verifies authentication state and applies environment overrides: Yarn
 * Berry receives `YARN_NPM_AUTH_TOKEN` when its publish registry matches
 * Yarn's default registry — Yarn Berry applies the token to every registry
 * without its own credentials, so other registries are skipped with a
 * warning — Yarn Classic receives `NPM_AUTH_TOKEN` for its publish command
 * and `npm_config_<authTokenKey>` for npm CLI commands, pnpm receives
 * both `npm_config_<authTokenKey>` and `pnpm_config_<authTokenKey>`,
 * because pnpm releases read the two prefixes differently, and npm
 * receives `npm_config_<authTokenKey>`. Packages whose trusted publishing
 * `verifyTrustedPublishing` marked as credential fallbacks skip the
 * authentication check that OIDC environment tokens satisfy and inject
 * the `NPM_TOKEN` — ambient registry credentials still take precedence —
 * because the OIDC tokens no longer authenticate their publish. Returns
 * an async disposable environment object carrying the credential
 * overrides; nothing is persisted, so disposal is a no-op.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns Disposable environment object or undefined when skipping auth
 * @throws If the active pnpm release falls into the 11.0.0 through 11.5.x
 * schema-validation dead zone, where no URL-scoped environment credential
 * key reaches the registry
 */
export async function prepareAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<Env | undefined> {
  const token = context.env.NPM_TOKEN?.trim()

  if (!token) return

  if (isCredentialFallback(context, pkg.name)) {
    if (await hasConfiguredAuth(context, pkg, packageManager)) return
  } else if (await hasAuth(context, pkg, packageManager)) {
    return
  }

  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  if (packageManager.isYarnBerry) {
    const configuration = await loadYarnConfig(context.cwd)

    const defaultRegistry =
      normalizeRegistry(configuration.get('npmPublishRegistry')) ??
      normalizeRegistry(configuration.get('npmRegistryServer')) ??
      DEFAULT_YARN_REGISTRY

    if (!getRegistryCredentialAliases(defaultRegistry).includes(registry)) {
      warnUninjectableRegistryOnce(context, registry)

      return
    }

    return hideSymbols<Env>({
      YARN_NPM_AUTH_TOKEN: token,
      async [Symbol.asyncDispose]() {},
    })
  }

  if (packageManager.isYarnClassic) {
    return hideSymbols<Env>({
      NPM_AUTH_TOKEN: token,
      [`npm_config_${getAuthTokenKey(registry)}`]: token,
      async [Symbol.asyncDispose]() {},
    })
  }

  if (packageManager.isPnpm) {
    const version =
      packageManager.version ?? (await resolvePnpmVersion(context))

    // An unresolvable version skips the dead-zone gate: dead-zone pnpm
    // releases drop these environment keys during their configuration
    // schema validation, so an injected token never reaches the
    // registry through them either way.
    if (
      version !== undefined &&
      semver.major(version) ===
        semver.major(PNPM_ENV_CREDENTIAL_DEAD_ZONE_START) &&
      semver.lt(version, PNPM_ENV_CREDENTIAL_DEAD_ZONE_END)
    ) {
      throw new Error(
        `NPM_TOKEN cannot be injected for pnpm ${version}: pnpm releases 11.0.0 through 11.5.x read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer.`
      )
    }

    return hideSymbols<Env>({
      [`npm_config_${getAuthTokenKey(registry)}`]: token,
      [`pnpm_config_${getAuthTokenKey(registry)}`]: token,
      async [Symbol.asyncDispose]() {},
    })
  }

  return hideSymbols<Env>({
    [`npm_config_${getAuthTokenKey(registry)}`]: token,
    async [Symbol.asyncDispose]() {},
  })
}

/**
 * Resolve the full semantic version of the active pnpm release.
 *
 * Queries `pnpm -v` once per release context and caches the in-flight
 * query for the release's remaining version-gated steps — concurrent
 * callers share one query — so the version query does not repeat for
 * every package. A query that fails or prints an unparseable version
 * resolves to undefined, leaving callers to apply their conservative
 * fallbacks.
 *
 * @param context Release context containing environment and working directory
 * @returns The full semantic pnpm version, or undefined when it cannot be
 * resolved
 */
export async function resolvePnpmVersion(
  context: ReleaseContext
): Promise<string | undefined> {
  const cached = pnpmVersions.get(context)

  if (cached) {
    return cached
  }

  const version = getPackageManagerFullVersion(context.cwd, 'pnpm', {
    env: context.env,
    signal: context.signal,
  })

  pnpmVersions.set(context, version)

  return version
}

/**
 * Warn that an injected `NPM_TOKEN` cannot target a registry, once per
 * registry per release.
 *
 * @param context Release context the warning state is recorded for
 * @param registry Registry the token was not injected for
 */
function warnUninjectableRegistryOnce(
  context: ReleaseContext,
  registry: string
): void {
  let registries = warnedTokenRegistries.get(context)

  if (registries === undefined) {
    registries = new Set<string>()

    warnedTokenRegistries.set(context, registries)
  }

  if (registries.has(registry)) return

  registries.add(registry)

  context.logger.warn(
    colors.yellow(
      `NPM_TOKEN was not injected for "${registry}": Yarn Berry would apply it to every registry without its own credentials.`
    )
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
