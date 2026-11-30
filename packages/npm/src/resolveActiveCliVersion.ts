// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { getPackageManagerFullVersion } from './getPackageManagerFullVersion'
import type { PackageManagerInfo } from './inspectPackageManager'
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

  return resolveQueriedCliVersion(context, packageManager.name)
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
  return resolveQueriedCliVersion(context, 'pnpm')
}

/**
 * Query the version of a package manager CLI, serving concurrent and
 * repeated calls from one cached in-flight query per release context.
 *
 * @param context Release context containing environment, working
 * directory, and abort signal
 * @param packageManager Name of the package manager CLI to query
 * @returns The queried full CLI version, or undefined when it cannot be
 * resolved
 */
async function resolveQueriedCliVersion(
  context: ReleaseContext,
  packageManager: PackageManager
): Promise<string | undefined> {
  let contextVersions = queriedCliVersions.get(context)

  if (contextVersions === undefined) {
    contextVersions = new Map()

    queriedCliVersions.set(context, contextVersions)
  }

  let version = contextVersions.get(packageManager)

  if (version === undefined) {
    version = getPackageManagerFullVersion(context.cwd, packageManager, {
      env: context.env,
      signal: context.signal,
    })

    contextVersions.set(packageManager, version)
  }

  return version
}
