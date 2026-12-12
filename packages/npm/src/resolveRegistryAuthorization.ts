// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { formatError } from '@reelout/core'
import { structUtils } from '@yarnpkg/core'
import { npmConfigUtils } from '@yarnpkg/plugin-npm'
import { readYarnClassicEnvToken } from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import { loadConfig } from './loadConfig'
import { loadYarnConfig, type YarnConfigurationSection } from './loadYarnConfig'
import { normalizeRegistry } from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import { resolvePublishRegistry } from './resolvePublishRegistry'

/**
 * Resolve the `Authorization` header value for a registry request.
 *
 * Derives the registry candidates from the request URL and, when
 * provided, the publish registry, and looks up ambient credentials for
 * each with the active package manager's configuration — the publish
 * registry first, because the publish flow derives its configuration
 * keys from it, then the request URL's path-scoped registry prefixes,
 * most specific first, down to its origin, because path-scoped
 * credentials such as a GitLab project's npm endpoint are keyed by the
 * full URL, not just its origin. The publish registry only contributes
 * while it serves the request URL — same origin, request path inside
 * its own — so its credentials never travel to another host or to a
 * path the registry does not serve. Every lookup is keyed by the
 * candidate registry itself — an alias domain such as the public npm
 * registry's `registry.yarnpkg.com` host never contributes the other
 * host's credentials — mirroring how the package managers resolve
 * registry credentials. Yarn Classic then falls back to its environment
 * registry token — `YARN_AUTH_TOKEN`, or `NPM_AUTH_TOKEN` as its
 * fallback — which Yarn Classic reads for its publish, outranking a
 * configured `NPM_TOKEN` the same way its presence keeps the token
 * uninjected, while other package managers ignore both variables.
 * Finally falls back to an `NPM_TOKEN` bearer token when no ambient
 * credentials or Yarn Classic environment token exist, each fallback
 * gated on the request staying inside the publish registry's path on
 * its origin, so its token is never sent to another host or to a path
 * the registry does not serve.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param requestUrl Absolute URL of the registry request
 * @param publishRegistry The registry the package publishes to, when known
 * @returns The authorization header value, or undefined for anonymous access
 */
export async function resolveRegistryAuthorization(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>,
  requestUrl: string,
  publishRegistry: string | undefined
): Promise<string | undefined> {
  const normalizedPublishRegistry = normalizeRegistry(publishRegistry)

  const registries: string[] = []

  if (
    normalizedPublishRegistry !== undefined &&
    registryServesRequest(normalizedPublishRegistry, requestUrl)
  ) {
    registries.push(normalizedPublishRegistry)
  }

  for (const registry of registriesFromRequestUrl(requestUrl)) {
    if (!registries.includes(registry)) {
      registries.push(registry)
    }
  }

  const authorization = packageManager.isYarnBerry
    ? await resolveYarnRegistryAuthorization(context, pkg, registries)
    : await resolveNpmRegistryAuthorization(context, pkg, registries)

  if (authorization) {
    return authorization
  }

  // Yarn Classic reads its registry token straight from the environment,
  // and the token's presence keeps a configured NPM_TOKEN from being
  // injected for the publish, so the environment token outranks it here
  // too and the release never authenticates a request with a token its
  // publish does not use.
  if (packageManager.isYarnClassic) {
    const envToken = readYarnClassicEnvToken(context.env)

    if (envToken) {
      const envTokenPublishRegistry =
        normalizedPublishRegistry ??
        (await resolvePublishRegistry(context, pkg, packageManager))

      return registryServesRequest(envTokenPublishRegistry, requestUrl)
        ? `Bearer ${envToken}`
        : undefined
    }
  }

  const token = context.env.NPM_TOKEN?.trim()

  if (!token) {
    return undefined
  }

  const tokenPublishRegistry =
    normalizedPublishRegistry ??
    (await resolvePublishRegistry(context, pkg, packageManager))

  return registryServesRequest(tokenPublishRegistry, requestUrl)
    ? `Bearer ${token}`
    : undefined
}

/**
 * Check whether a registry serves a request URL.
 *
 * Matches when both URLs parse, share an origin, and the request path
 * stays inside the registry's path, so a token scoped to the registry
 * never travels to another path on the same host. The registry's path
 * counts as a directory prefix — a trailing slash is added when
 * missing — and a registry at the host root serves every path on it.
 *
 * @param registry Registry URL that may serve the request
 * @param requestUrl Absolute URL of the registry request
 * @returns True when the request stays inside the registry's path on
 * its origin, false otherwise
 */
function registryServesRequest(registry: string, requestUrl: string): boolean {
  try {
    const registryUrl = new URL(registry)
    const request = new URL(requestUrl)

    const registryPath = registryUrl.pathname.endsWith('/')
      ? registryUrl.pathname
      : `${registryUrl.pathname}/`

    return (
      registryUrl.origin === request.origin &&
      request.pathname.startsWith(registryPath)
    )
  } catch {
    return false
  }
}

/**
 * Derive the registry URLs that could serve a request.
 *
 * Lists the request URL's path-scoped registry prefixes as '/'-terminated
 * directory URLs, most specific first, ending with the request's origin,
 * because path-scoped credentials — such as a GitLab project's npm
 * endpoint — are keyed by the full URL and matched exactly by both the
 * npm and the Yarn configuration lookups. The most specific prefix is
 * the full request path, so a request whose URL is itself a registry
 * URL finds its own credentials.
 *
 * @param requestUrl Absolute URL of the registry request
 * @returns The registry URL candidates, most specific first, or an
 * empty array when the request URL is invalid
 */
function registriesFromRequestUrl(requestUrl: string): string[] {
  let url: URL

  try {
    url = new URL(requestUrl)
  } catch {
    return []
  }

  const segments = url.pathname.split('/').filter((segment) => segment !== '')

  const registries: string[] = []

  for (let index = segments.length; index > 0; index -= 1) {
    url.pathname = `/${segments.slice(0, index).join('/')}/`

    const registry = normalizeRegistry(url.href)

    if (registry !== undefined) {
      registries.push(registry)
    }
  }

  url.pathname = '/'

  const origin = normalizeRegistry(url.href)

  if (origin !== undefined) {
    registries.push(origin)
  }

  return registries
}

/**
 * Resolve ambient Yarn Berry registry credentials for a registry
 * request.
 *
 * Checks the package scope's settings first, then each candidate
 * registry's `npmRegistries` entry, and finally the top-level
 * configuration, which applies to any registry without a
 * registry-specific entry of its own, mirroring how Yarn itself
 * resolves `npmAuthToken` and `npmAuthIdent` values. The Yarn
 * configuration is read from the package directory, so workspace
 * members resolve their own registry settings while inheriting the
 * workspace's configuration through Yarn's ancestor resolution.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param registries Registry URL candidates, most specific first
 * @returns The authorization header value, or undefined without credentials
 */
async function resolveYarnRegistryAuthorization(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  registries: string[]
): Promise<string | undefined> {
  let configuration

  try {
    configuration = await loadYarnConfig(packageDirectory(context, pkg))
  } catch (error) {
    context.logger.debug(
      `Yarn configuration could not be loaded for the registry request: ${formatError(error)}`
    )

    return undefined
  }

  const ident = pkg.name ? structUtils.parseIdent(pkg.name) : undefined

  const scopeConfiguration = npmConfigUtils.getScopeConfiguration(
    ident ? ident.scope : null,
    { configuration }
  )

  const scopeAuthorization = authorizationFromYarnConfig(scopeConfiguration)

  if (scopeAuthorization) {
    return scopeAuthorization
  }

  let hasRegistryEntry = false

  for (const registry of registries) {
    const registryConfiguration = npmConfigUtils.getRegistryConfiguration(
      registry,
      { configuration }
    )

    if (registryConfiguration !== null) {
      hasRegistryEntry = true
    }

    const registryAuthorization = authorizationFromYarnConfig(
      registryConfiguration
    )

    if (registryAuthorization) {
      return registryAuthorization
    }
  }

  // Mirror Yarn's getAuthConfiguration: only registries without their
  // own npmRegistries entry fall back to the top-level credentials.
  if (!hasRegistryEntry) {
    return authorizationFromYarnConfig(configuration)
  }

  return undefined
}

/**
 * Resolve ambient npm registry credentials for a registry request.
 *
 * Reads the effective `.npmrc` configuration and extracts each
 * candidate registry's bearer token or legacy basic-auth credentials.
 * The npm configuration is read from the package directory, so
 * workspace members resolve their own `.npmrc` credentials while
 * inheriting the workspace's configuration through the npm
 * configuration's ancestor resolution.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param registries Registry URL candidates, most specific first
 * @returns The authorization header value, or undefined without credentials
 */
async function resolveNpmRegistryAuthorization(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  registries: string[]
): Promise<string | undefined> {
  let config

  try {
    config = await loadConfig(packageDirectory(context, pkg), {
      env: context.env,
    })
  } catch (error) {
    context.logger.debug(
      `npm configuration could not be loaded for the registry request: ${formatError(error)}`
    )

    return undefined
  }

  for (const registry of registries) {
    const credentials = config.getCredentialsByURI(registry)

    if (credentials.token) {
      return `Bearer ${credentials.token}`
    }

    if (credentials.auth) {
      return `Basic ${credentials.auth}`
    }
  }

  return undefined
}

/**
 * Build an authorization header value from a Yarn registry configuration.
 *
 * Prefers the registry's bearer token and falls back to its basic-auth
 * ident, base64-encoding a plaintext `user:token` value the way Yarn
 * itself does while passing an already-encoded ident through unchanged.
 *
 * @param config The Yarn scope, registry, or top-level configuration to read
 * @returns The authorization header value, or undefined without credentials
 */
function authorizationFromYarnConfig(
  config: YarnConfigurationSection | null | undefined
): string | undefined {
  const token = config?.get('npmAuthToken')

  if (typeof token === 'string' && token) {
    return `Bearer ${token}`
  }

  const ident = config?.get('npmAuthIdent')

  if (typeof ident === 'string' && ident) {
    return ident.includes(':')
      ? `Basic ${Buffer.from(ident).toString('base64')}`
      : `Basic ${ident}`
  }

  return undefined
}
