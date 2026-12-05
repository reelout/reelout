// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ExecCommandOptions } from '@reelout/core'
import type { ConsolaInstance } from 'consola/core'
import { getPackageManagerMajorVersion } from './getPackageManagerMajorVersion'
import type { PackageManager } from './resolvePackageManager'
import { resolvePackageManager } from './resolvePackageManager'

export interface PackageManagerInfo {
  name: PackageManager
  isNpm: boolean
  isPnpm: boolean
  isYarn: boolean
  isYarnClassic: boolean
  isYarnBerry: boolean
  /**
   * Full semantic version of the active CLI release, resolved while the
   * release needs it for an OIDC decision: a Yarn Berry release on a
   * supported CI platform with OIDC environment tokens, or an npm or
   * pnpm release with OIDC environment tokens, resolves the full
   * version so the release can decide whether the CLI publishes with
   * the tokens; undefined otherwise.
   */
  version?: string | undefined
}

/**
 * Inspect the active package manager and its capabilities in a directory.
 *
 * Identifies the configured package manager executable and queries its major
 * version to distinguish between Yarn Classic and Yarn Berry releases. Fails
 * when the Yarn major version cannot be determined instead of guessing the
 * release family, because authentication and publish commands differ between
 * the two.
 *
 * @param cwd Working directory path to inspect
 * @param options Additional execution, environment, and stream options
 * @param logger Unused; retained for backward compatibility
 * @returns Metadata object describing the active package manager
 * @throws If Yarn is active but its version cannot be determined
 */
export async function inspectPackageManager(
  cwd: string,
  options?: Partial<ExecCommandOptions>,
  logger?: ConsolaInstance | undefined
): Promise<PackageManagerInfo> {
  const packageManager = await resolvePackageManager(cwd)
  let isYarnClassic = false
  let isYarnBerry = false

  if (packageManager === 'yarn') {
    const majorVersion = await getPackageManagerMajorVersion(
      cwd,
      'yarn',
      options
    )

    if (majorVersion == null) {
      throw new Error(
        'The Yarn version could not be determined: run "yarn --version" to check the installation.'
      )
    }

    if (majorVersion >= 2) {
      isYarnBerry = true
    } else {
      isYarnClassic = true
    }
  }

  return {
    name: packageManager,
    isNpm: packageManager === 'npm',
    isPnpm: packageManager === 'pnpm',
    isYarn: packageManager === 'yarn',
    isYarnClassic,
    isYarnBerry,
  }
}
