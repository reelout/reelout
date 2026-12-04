// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { hasOIDCAuth, hasOidcPlatform } from './hasAuth'
import {
  inspectPackageManager,
  type PackageManagerInfo,
} from './inspectPackageManager'
import { resolveActiveCliVersion } from './resolveActiveCliVersion'

/**
 * Inspect the active package manager for a release, resolving the full
 * CLI version when OIDC environment tokens could publish with it.
 *
 * Inspects the package manager like `inspectPackageManager` and,
 * additionally, resolves the full semantic version the release needs
 * for its OIDC decisions: a Yarn Berry release on a supported CI
 * platform with OIDC environment tokens resolves its full version so
 * the release can decide whether the Yarn release publishes with OIDC
 * trusted publishing, and an npm or pnpm release with OIDC
 * environment tokens resolves its full version so the release can
 * decide whether the CLI exchanges the tokens in this environment.
 * Package managers and token-less environments skip the extra version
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

  if (packageManager.isYarnBerry) {
    if (!hasOIDCAuth(context.env) || !hasOidcPlatform(context.env)) {
      return packageManager
    }

    const version = await resolveActiveCliVersion(context, packageManager)

    return version === undefined
      ? packageManager
      : { ...packageManager, version }
  }

  if (
    (packageManager.isNpm || packageManager.isPnpm) &&
    hasOIDCAuth(context.env)
  ) {
    const version = await resolveActiveCliVersion(context, packageManager)

    return version === undefined
      ? packageManager
      : { ...packageManager, version }
  }

  return packageManager
}
