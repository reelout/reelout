// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { getPackageManagerFullVersion } from './getPackageManagerFullVersion'
import { hasOIDCAuth, hasOidcPlatform } from './hasAuth'
import {
  inspectPackageManager,
  type PackageManagerInfo,
} from './inspectPackageManager'

/**
 * Inspect the active package manager for a release, resolving Yarn Berry's
 * full version when OIDC environment tokens could publish with it.
 *
 * Inspects the package manager like `inspectPackageManager` and, for a Yarn
 * Berry release on a supported CI platform with OIDC environment tokens,
 * additionally resolves the full semantic version so the release can decide
 * whether the Yarn release publishes with OIDC trusted publishing. Other
 * package managers and token-less environments skip the extra version
 * query.
 *
 * @param context Release context containing environment and working directory
 * @returns Metadata object describing the active package manager
 */
export async function inspectVersionedPackageManager(
  context: ReleaseContext
): Promise<PackageManagerInfo> {
  const packageManager = await inspectPackageManager(context.cwd, {
    env: context.env,
  })

  if (
    !packageManager.isYarnBerry ||
    !hasOIDCAuth(context.env) ||
    !hasOidcPlatform(context.env)
  ) {
    return packageManager
  }

  const version =
    packageManager.version ??
    (await getPackageManagerFullVersion(context.cwd, 'yarn', {
      env: context.env,
      signal: context.signal,
    }))

  return version === undefined ? packageManager : { ...packageManager, version }
}
