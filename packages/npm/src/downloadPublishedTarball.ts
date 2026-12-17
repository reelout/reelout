// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import type { PackageManagerInfo } from './inspectPackageManager'
import { requestSignal } from './requestSignal'
import { resolveRegistryAuthorization } from './resolveRegistryAuthorization'

/** Timeout for published-tarball downloads, in milliseconds. */
const DOWNLOAD_TIMEOUT_MS = 60_000

/**
 * Options for downloading a published tarball.
 */
export interface DownloadPublishedTarballOptions {
  /**
   * The registry the package publishes to, when already known. Its
   * credentials, resolved with the publish flow's key derivation, are
   * preferred over the tarball URL's own registry.
   */
  publishRegistry?: string | undefined
}

/**
 * Download the published tarball of a package version from its registry.
 *
 * Resolves registry credentials the same way the package managers do —
 * the package's exchanged trusted-publishing token first, then ambient
 * configuration, preferring the publish registry's credentials when
 * `publishRegistry` is provided, then Yarn Classic's file or environment
 * registry credential, then the `NPM_TOKEN` environment variable when the
 * tarball URL stays inside the publish registry's path — and fetches the
 * tarball over HTTP with an `Authorization` header when credentials
 * exist. OIDC identity tokens are not sent because registry tarball
 * endpoints do not accept them; an exchanged trusted-publishing token
 * is.
 * The download aborts when the release is aborted or it outlives its
 * timeout.
 *
 * @param context Release context containing environment and working directory
 * @param plan Release plan describing the target package
 * @param packageManager Information about the active package manager
 * @param tarballUrl Absolute URL of the published tarball
 * @param options Download options, defaulting to ambient resolution only
 * @returns The downloaded tarball bytes
 * @throws If the registry responds with a non-OK status
 */
export async function downloadPublishedTarball(
  context: ReleaseContext,
  plan: ReleasePlan,
  packageManager: Partial<PackageManagerInfo>,
  tarballUrl: string,
  options: DownloadPublishedTarballOptions = {}
): Promise<Buffer> {
  const authorization = await resolveRegistryAuthorization(
    context,
    plan.package,
    packageManager,
    tarballUrl,
    options.publishRegistry
  )

  const response = await fetch(tarballUrl, {
    headers: authorization ? { authorization } : {},
    signal: requestSignal(context.signal, DOWNLOAD_TIMEOUT_MS),
  })

  if (!response.ok) {
    throw new Error(
      `Published tarball at "${tarballUrl}" could not be downloaded: HTTP ${response.status}.`
    )
  }

  return Buffer.from(await response.arrayBuffer())
}
