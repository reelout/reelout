// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { formatError } from '@reelout/core'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import semver from 'semver'
import { extractPackageScope } from './extractPackageScope'
import type { PackageManagerInfo } from './inspectPackageManager'
import { loadConfig } from './loadConfig'
import { loadYarnConfig } from './loadYarnConfig'
import { normalizeRegistry } from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import { readPackageJson } from './readPackageJson'
import { resolvePnpmVersion } from './resolveActiveCliVersion'

export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/'

export const DEFAULT_YARN_REGISTRY = 'https://registry.yarnpkg.com/'

/**
 * The first pnpm release that reads the project `.npmrc` from the pnpm
 * workspace directory instead of the package directory.
 *
 * pnpm 11.0.0 rewrote its configuration resolution: it stopped
 * delegating `pnpm publish` to the npm CLI, stopped reading
 * `npm_config_*` environment variables, and moved the project `.npmrc`
 * from the package directory — where earlier pnpm releases read it, the
 * way npm still does — to the pnpm workspace directory, the nearest
 * ancestor carrying a `pnpm-workspace.yaml`, whose `.npmrc` applies to
 * every workspace member.
 */
const PNPM_WORKSPACE_ROOT_NPMRC_VERSION = '11.0.0'

/**
 * Resolve the publish registry URL for a package.
 *
 * Inspects `package.json` settings, scoped overrides, and package manager files
 * to determine the target endpoint. Falls back to default npm or Yarn registries
 * when no explicit configuration exists. Configuration files that fail to load
 * fail the resolution, because silently falling back to a default registry
 * could publish a package to a registry it was never configured for. All
 * configuration is anchored where the publish itself resolves it — the
 * package's directory, except for pnpm 11.0.0 and newer inside a pnpm
 * workspace, whose project `.npmrc` pnpm reads from the pnpm workspace
 * directory — so `.npmrc` and `.yarnrc.yml` files apply here the same
 * way they apply at publish time.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @returns Resolved publish registry URL string
 * @throws If the package manifest or the active package manager's
 * configuration could not be read
 */
export async function resolvePublishRegistry(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>
): Promise<string> {
  const packageDir = packageDirectory(context, pkg)

  const packageScope = extractPackageScope(pkg.name)

  try {
    const packageJson = await readPackageJson(packageDir)

    const registry = normalizeRegistry(packageJson.publishConfig?.registry)

    if (registry) {
      return registry
    }
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause

    if ((cause as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
      throw new Error(
        'The package manifest could not be read while resolving the publish registry.',
        { cause: error }
      )
    }

    context.logger.debug(
      `Package manifest could not be read while resolving the publish registry: ${formatError(error)}`
    )
  }

  if (packageManager.isYarnBerry) {
    const config = await loadYarnConfigOrFail(packageDir)

    if (packageScope) {
      const scopeSettings = config.get('npmScopes').get(packageScope)

      const registry = normalizeRegistry(
        scopeSettings?.get('npmPublishRegistry')
      )

      if (registry) {
        return registry
      }
    }

    const registry =
      normalizeRegistry(config.get('npmPublishRegistry')) ??
      normalizeRegistry(config.get('npmRegistryServer'))

    if (registry) {
      return registry
    }

    return DEFAULT_YARN_REGISTRY
  }

  const config = await loadConfigOrFail(
    context,
    await resolveProjectNpmrcDirectory(context, packageDir, packageManager)
  )

  if (packageScope) {
    const registry = normalizeRegistry(
      config.get(`@${packageScope}:registry`) as string
    )

    if (registry) {
      return registry
    }
  }

  const registry = normalizeRegistry(config.get('registry') as string)

  if (registry) {
    return registry
  }

  return DEFAULT_REGISTRY
}

/**
 * Load Yarn configuration settings or fail with a contextual error.
 *
 * @param packageDir Directory whose Yarn configuration is loaded, the
 * package's directory
 * @returns Resolved Yarn configuration instance
 * @throws If the Yarn configuration could not be loaded
 */
async function loadYarnConfigOrFail(packageDir: string) {
  try {
    return await loadYarnConfig(packageDir)
  } catch (error) {
    throw new Error(
      'The Yarn configuration could not be loaded while resolving the publish registry.',
      { cause: error }
    )
  }
}

/**
 * Resolve the directory whose `.npmrc` holds the project-level npm
 * configuration for a package.
 *
 * pnpm 11.0.0 and newer read the project `.npmrc` from the pnpm
 * workspace directory — the nearest ancestor carrying a
 * `pnpm-workspace.yaml` — and no `.npmrc` inside the workspace, so for
 * those releases the `.npmrc` loads from there, the directory
 * `pnpm publish` reads it from. pnpm releases before 11.0.0 — and npm
 * itself — read the project `.npmrc` from the package directory, so
 * those releases keep that anchor. A pnpm version that cannot be
 * resolved keeps the package directory, the anchor of the pnpm
 * releases before 11.0.0.
 *
 * @param context Release context containing environment and working directory
 * @param packageDir The package's directory
 * @param packageManager Information about the active package manager
 * @returns The directory whose `.npmrc` the registry resolution loads
 */
async function resolveProjectNpmrcDirectory(
  context: ReleaseContext,
  packageDir: string,
  packageManager: Partial<PackageManagerInfo>
): Promise<string> {
  if (!packageManager.isPnpm) {
    return packageDir
  }

  const workspaceDir = await findPnpmWorkspaceDirectory(packageDir)

  if (workspaceDir === undefined || workspaceDir === packageDir) {
    return packageDir
  }

  const version = packageManager.version ?? (await resolvePnpmVersion(context))

  if (
    version === undefined ||
    semver.lt(version, PNPM_WORKSPACE_ROOT_NPMRC_VERSION)
  ) {
    return packageDir
  }

  return workspaceDir
}

/**
 * Find the pnpm workspace directory at or above a directory.
 *
 * Mirrors pnpm's own workspace discovery, which anchors at the nearest
 * directory carrying a `pnpm-workspace.yaml`.
 *
 * @param startDir Directory at which the search starts
 * @returns The pnpm workspace directory, or undefined when no
 * `pnpm-workspace.yaml` sits at or above the start directory
 */
async function findPnpmWorkspaceDirectory(
  startDir: string
): Promise<string | undefined> {
  let directory = startDir

  for (;;) {
    try {
      const stats = await stat(path.join(directory, 'pnpm-workspace.yaml'))

      if (stats.isFile()) {
        return directory
      }
    } catch {}

    const parent = path.dirname(directory)

    if (parent === directory) {
      return undefined
    }

    directory = parent
  }
}

/**
 * Load npm configuration settings or fail with a contextual error.
 *
 * @param context Release context containing the environment
 * @param configDir Directory whose npm configuration is loaded
 * @returns Resolved npm configuration instance
 * @throws If the npm configuration could not be loaded
 */
async function loadConfigOrFail(context: ReleaseContext, configDir: string) {
  try {
    return await loadConfig(configDir, { env: context.env })
  } catch (error) {
    throw new Error(
      'The npm configuration could not be loaded while resolving the publish registry.',
      { cause: error }
    )
  }
}
