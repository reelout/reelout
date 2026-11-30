// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { getPackageManagerFullVersion } from './getPackageManagerFullVersion'
import type { PackageManagerInfo } from './inspectPackageManager'
import { resolvePnpmVersion } from './prepareAuth'
import type { PackageManager } from './resolvePackageManager'

/**
 * CLI versions queried from the package manager binary, keyed by
 * release context and package manager, so the `-v` version query runs
 * once per release instead of once per package.
 */
const queriedCliVersions = new WeakMap<
  ReleaseContext,
  Map<PackageManager, Promise<string | undefined>>
>()

/**
 * Resolve the full version of the active package manager CLI, preferring
 * the inspected version and falling back to querying the CLI once per
 * release context, with the pnpm query served by the cached
 * `resolvePnpmVersion` lookup.
 *
 * @param context Release context used to resolve the CLI version
 * @param packageManager Information about the active package manager
 * @returns The resolved CLI version, or undefined when it cannot be resolved
 */
export async function resolveActiveCliVersion(
  context: ReleaseContext,
  packageManager: PackageManagerInfo
): Promise<string | undefined> {
  if (packageManager.version) {
    return packageManager.version
  }

  if (packageManager.isPnpm) {
    return resolvePnpmVersion(context)
  }

  let contextVersions = queriedCliVersions.get(context)

  if (contextVersions === undefined) {
    contextVersions = new Map()

    queriedCliVersions.set(context, contextVersions)
  }

  let version = contextVersions.get(packageManager.name)

  if (version === undefined) {
    version = getPackageManagerFullVersion(context.cwd, packageManager.name, {
      env: context.env,
      signal: context.signal,
    })

    contextVersions.set(packageManager.name, version)
  }

  return version
}
