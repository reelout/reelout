// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext, ReleasePlan } from '@reelout/core'
import { execCommand, formatError, isJsonObject } from '@reelout/core'
import { structUtils } from '@yarnpkg/core'
import { npmConfigUtils } from '@yarnpkg/plugin-npm'
import type { PackageManagerInfo } from './inspectPackageManager'
import { isAuthenticatedRequestRejected } from './isCredentialRejection'
import { loadYarnConfig } from './loadYarnConfig'
import { normalizeRegistry } from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import { isPnpmEnvCredentialDeadZone } from './pnpmEnvCredentialDeadZone'
import { prepareAuth, prepareYarnClassicEnv } from './prepareAuth'
import { resolvePnpmVersion } from './resolveActiveCliVersion'
import { trustedPublishingTokenEnv } from './trustedPublishingTokens'
import { requestSignal } from './requestSignal'
import { resolvePublishRegistry } from './resolvePublishRegistry'
import { resolveRegistryAuthorization } from './resolveRegistryAuthorization'
import { getTrustedPublishingToken } from './trustedPublishingTokens'
import { warnValidatedRegistryAuthError } from './verifiedRegistryCredentials'

/** Timeout for direct packument probes, in milliseconds. */
const PROBE_TIMEOUT_MS = 60_000

/**
 * The result of probing the publish registry for a plan's target package
 * version.
 *
 * - `absent`: the registry does not hold the target version.
 * - `published`: the registry holds the target version, along with its
 *   tarball URL, integrity, and dist-tags.
 */
export type PublishedVersionStatus =
  | { status: 'absent' }
  | {
      status: 'published'
      tarballUrl: string | undefined
      integrity: string | undefined
      distTags: Record<string, string>
    }

/**
 * Match a registry's response for a missing package.
 */
export const NOT_FOUND_PATTERN =
  /E404|ERR_PNPM_PACKAGE_NOT_FOUND|Response Code: 404|Not Found - 404/i

/**
 * Probe the publish registry for a plan's target package version.
 *
 * Queries `<name>@<version>` with the package manager's metadata command in
 * the plan's package directory, targeting the plan's resolved publish
 * registry and using the same authentication environment a publish would
 * use. Yarn Classic's file or environment registry credential is mapped
 * onto the npm CLI's registry token key, which the spawned npm CLI would
 * otherwise not read. A trusted-publishing release authenticates the probe
 * with the package's exchanged registry token. Yarn Berry receives its
 * registry through the environment, because
 * `yarn npm info` otherwise resolves its own default registry instead of
 * the manifest's publish registry. A not-found response reports the
 * version as absent, while any other command failure propagates so
 * authentication and network problems surface before anything is
 * published. Yarn Berry reports missing versions by falling back to the
 * latest manifest, so a manifest whose version differs from the target
 * counts as absent as well. A registry whose credentials the release
 * already validated through a `whoami` and that still answers the probe
 * with an authentication error reports the version as absent with a
 * warning, because registries such as GitHub Packages and GitLab's npm
 * registry answer a missing package that way.
 *
 * A Yarn Berry scope's `npmRegistryServer` overrides that environment
 * variable, so a scoped package whose Yarn scope resolves through a
 * different registry is probed with a direct registry request instead.
 * Its packument is fetched from the publish registry with the same
 * credential resolution a published-tarball download uses, including the
 * package's exchanged trusted-publishing token when the release verified
 * one — OIDC identity tokens are not sent, because registry metadata
 * endpoints do not accept them. The same absent and published semantics
 * apply to its response.
 *
 * @param context Release context containing environment and working directory
 * @param plan Release plan whose package version is probed
 * @param packageManager Information about the active package manager
 * @returns The published version's tarball URL, integrity, and dist-tags,
 * or absent status
 * @throws If the probe command fails without reporting not found, its
 * output cannot be parsed as registry metadata, or the direct registry
 * request fails or returns unparseable metadata
 */
export async function probePublishedVersion(
  context: ReleaseContext,
  plan: ReleasePlan,
  packageManager: PackageManagerInfo
): Promise<PublishedVersionStatus> {
  const name = plan.package.name
  const version = plan.release?.version

  /* istanbul ignore if -- publishable plans guarantee a name and version */
  // The name check guards against third-party plans that bypass the
  // complete-plan filter at runtime.
  if (name == null || version == null) {
    return { status: 'absent' }
  }

  const target = `${name}@${version}`

  const packageDir = packageDirectory(context, plan.package)

  const registry = await resolvePublishRegistry(
    context,
    plan.package,
    packageManager
  )

  if (
    packageManager.isYarnBerry &&
    (await resolvesThroughDifferentScopeRegistry(
      context,
      plan.package,
      registry
    ))
  ) {
    return probeWithPackumentRequest(
      context,
      plan.package,
      packageManager,
      name,
      version,
      registry
    )
  }

  // pnpm 11 releases before 11.6.0 read no URL-scoped environment
  // credentials, so the exchanged trusted-publishing token cannot reach
  // their metadata command. Probe with a direct registry request
  // instead, which authenticates with the token the same way the
  // published-tarball download does.
  if (packageManager.isPnpm) {
    const pnpmVersion =
      packageManager.version ?? (await resolvePnpmVersion(context))

    if (
      pnpmVersion !== undefined &&
      isPnpmEnvCredentialDeadZone(pnpmVersion) &&
      getTrustedPublishingToken(context, name) !== undefined
    ) {
      return probeWithPackumentRequest(
        context,
        plan.package,
        packageManager,
        name,
        version,
        registry
      )
    }
  }

  await using env = await prepareAuth(context, plan.package, packageManager)

  // Yarn Classic resolves its registry credential from its `.npmrc`
  // files and ancestors, or its environment token, while the spawned npm
  // CLI resolves registry credentials only from npm configuration, so the
  // credential is mapped onto the npm CLI's registry token key for the
  // spawned command.
  await using yarnClassicEnv =
    packageManager.isYarnClassic && env === undefined
      ? await prepareYarnClassicEnv(context, plan.package, registry)
      : undefined

  // Trusted-publishing releases keep the registry token they exchanged,
  // so the probe authenticates with the same package-scoped credential
  // the publish uses — private packages included.
  const oidcEnv = trustedPublishingTokenEnv(
    context,
    plan.package,
    packageManager,
    registry
  )

  let stdout: string

  try {
    if (packageManager.isYarnBerry) {
      stdout = await execCommand('yarn', ['npm', 'info', target, '--json'], {
        cwd: packageDir,
        env: {
          ...context.env,
          ...env,
          ...oidcEnv,
          YARN_NPM_REGISTRY_SERVER: registry,
        },
        signal: context.signal,
      })
    } else {
      stdout = await execCommand(
        packageManager.isPnpm ? 'pnpm' : 'npm',
        ['view', target, '--json', '--registry', registry],
        {
          cwd: packageDir,
          env: { ...context.env, ...env, ...yarnClassicEnv, ...oidcEnv },
          signal: context.signal,
        }
      )
    }
  } catch (error) {
    if (NOT_FOUND_PATTERN.test(String(formatError(error)))) {
      return { status: 'absent' }
    }

    if (
      isAuthenticatedRequestRejected(error) &&
      warnValidatedRegistryAuthError(
        context,
        registry,
        `The publish registry answered the version probe for "${target}" with an authentication error, but the credentials were already validated in this release, so the version is treated as absent.`
      )
    ) {
      return { status: 'absent' }
    }

    throw error
  }

  const metadata = parseRegistryMetadata(target, stdout)

  if (metadata.version !== version) {
    return { status: 'absent' }
  }

  return {
    status: 'published',
    tarballUrl: readTarballUrl(metadata),
    integrity: readIntegrity(metadata),
    distTags: readDistTags(metadata),
  }
}

/**
 * Check whether Yarn Berry resolves a package's registry requests through
 * a scope registry other than the given one.
 *
 * Reads the package scope's `npmRegistryServer` setting the same way the
 * Yarn CLI does, because that setting overrides the registry passed
 * through the environment. The Yarn configuration is read from the
 * package directory, so workspace members resolve their own scope
 * settings while inheriting the workspace's configuration through
 * Yarn's ancestor resolution. An unreadable Yarn configuration reports
 * no divergence, leaving the caller to surface the failure.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param publishRegistry Registry URL the package publishes to
 * @returns True when the scope's registry differs from the publish registry
 */
export async function resolvesThroughDifferentScopeRegistry(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  publishRegistry: string
): Promise<boolean> {
  const ident = pkg.name ? structUtils.parseIdent(pkg.name) : undefined

  if (!ident?.scope) {
    return false
  }

  let configuration

  try {
    configuration = await loadYarnConfig(packageDirectory(context, pkg))
  } catch (error) {
    context.logger.debug(
      `Yarn configuration could not be loaded while resolving the package's scope registry: ${formatError(error)}`
    )

    return false
  }

  const scopeRegistry = npmConfigUtils
    .getScopeConfiguration(ident.scope, { configuration })
    ?.get('npmRegistryServer')

  return (
    typeof scopeRegistry === 'string' &&
    normalizeRegistry(scopeRegistry) !== normalizeRegistry(publishRegistry)
  )
}

/**
 * Probe a package version with a direct registry request.
 *
 * Fetches the package's packument from the publish registry with the
 * credential resolution a published-tarball download uses, including the
 * package's exchanged trusted-publishing token when the release verified
 * one. A
 * missing packument, or a packument without the target version, reports
 * the version as absent, matching how the metadata commands report a
 * version that was never published. A response the release's
 * already-validated credentials still fail with an authentication error
 * reports the version as absent with a warning, matching the metadata
 * commands' treatment of registries that answer a missing package that
 * way.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param name Package name the packument is addressed by
 * @param version Package version the probe looks for
 * @param publishRegistry Registry URL the package publishes to
 * @returns The published version's tarball URL, integrity, and dist-tags,
 * or absent status
 * @throws If the packument cannot be fetched or parsed
 */
async function probeWithPackumentRequest(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: PackageManagerInfo,
  name: string,
  version: string,
  publishRegistry: string
): Promise<PublishedVersionStatus> {
  const target = `${name}@${version}`

  // A path-prefixed registry keeps no trailing slash, so terminate the
  // registry URL before joining the packument path.
  const encodedName = name.replace('/', '%2F')

  const url = `${publishRegistry.replace(/\/?$/, '/')}${encodedName}`

  const authorization = await resolveRegistryAuthorization(
    context,
    pkg,
    packageManager,
    url,
    publishRegistry
  )

  const response = await fetch(url, {
    headers: authorization ? { authorization } : {},
    signal: requestSignal(context.signal, PROBE_TIMEOUT_MS),
  })

  if (response.status === 404) {
    return { status: 'absent' }
  }

  if (!response.ok) {
    if (
      (response.status === 401 || response.status === 403) &&
      warnValidatedRegistryAuthError(
        context,
        publishRegistry,
        `The publish registry answered the packument request for "${target}" with HTTP ${response.status}, but the credentials were already validated in this release, so the version is treated as absent.`
      )
    ) {
      return { status: 'absent' }
    }

    throw new Error(
      `Registry metadata for "${target}" could not be fetched: HTTP ${response.status}.`
    )
  }

  const packument = parsePackument(target, await response.text())

  const versions = packument.versions

  if (!isJsonObject(versions)) {
    return { status: 'absent' }
  }

  const manifest = versions[version]

  if (!isJsonObject(manifest)) {
    return { status: 'absent' }
  }

  return {
    status: 'published',
    tarballUrl: readTarballUrl(manifest),
    integrity: readIntegrity(manifest),
    distTags: readDistTags(packument),
  }
}

/**
 * Parse a fetched packument response body into an object.
 *
 * @param target The package version the packument was fetched for
 * @param body The response body to parse
 * @returns The parsed packument object
 * @throws If the body is not JSON or does not contain an object
 */
function parsePackument(target: string, body: string): Record<string, unknown> {
  let packument: unknown

  try {
    packument = JSON.parse(body)
  } catch (error) {
    throw new Error(
      `Registry metadata for "${target}" could not be parsed: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (!isJsonObject(packument)) {
    throw new Error(
      `Registry metadata for "${target}" could not be parsed: unexpected metadata format`
    )
  }

  return packument
}

/**
 * Parse registry metadata output into a manifest object.
 *
 * Accepts the object shapes printed by `npm view` (a one-element array for a
 * concrete version query), `pnpm view`, and `yarn npm info`, and throws so
 * unexpected output never masquerades as a published or absent version.
 *
 * @param target The package version the metadata was queried for
 * @param stdout The command output to parse
 * @returns The parsed registry manifest object
 * @throws If the output is not JSON or does not contain a manifest object
 */
function parseRegistryMetadata(
  target: string,
  stdout: string
): Record<string, unknown> {
  let metadata: unknown

  try {
    const parsed: unknown = JSON.parse(stdout)

    metadata = Array.isArray(parsed) ? parsed[0] : parsed
  } catch (error) {
    throw new Error(
      `Registry metadata for "${target}" could not be parsed: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (!isJsonObject(metadata)) {
    throw new Error(
      `Registry metadata for "${target}" could not be parsed: unexpected metadata format`
    )
  }

  return metadata
}

/**
 * Read the published tarball URL from a registry manifest.
 *
 * @param metadata The parsed registry manifest object
 * @returns The tarball URL, or undefined when the manifest omits it
 */
function readTarballUrl(metadata: Record<string, unknown>): string | undefined {
  const dist = metadata.dist

  if (!isJsonObject(dist)) {
    return undefined
  }

  return typeof dist.tarball === 'string' ? dist.tarball : undefined
}

/**
 * Read the recorded integrity value from a registry manifest.
 *
 * @param metadata The parsed registry manifest object
 * @returns The integrity value, or undefined when the manifest omits it
 */
function readIntegrity(metadata: Record<string, unknown>): string | undefined {
  const dist = metadata.dist

  if (!isJsonObject(dist)) {
    return undefined
  }

  return typeof dist.integrity === 'string' ? dist.integrity : undefined
}

/**
 * Read the registry's dist-tags from a registry manifest.
 *
 * @param metadata The parsed registry manifest object
 * @returns A map of dist-tag names to version strings
 */
function readDistTags(
  metadata: Record<string, unknown>
): Record<string, string> {
  const distTags = metadata['dist-tags']

  if (!isJsonObject(distTags)) {
    return {}
  }

  const result: Record<string, string> = {}

  for (const [tag, version] of Object.entries(distTags)) {
    if (typeof version === 'string') {
      result[tag] = version
    }
  }

  return result
}
