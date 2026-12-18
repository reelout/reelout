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
import {
  DEFAULT_REGISTRY,
  DEFAULT_YARN_REGISTRY,
  normalizeRegistry,
} from './normalizeRegistry'
import { packageDirectory } from './packageDirectory'
import { readPackageJson } from './readPackageJson'
import { resolvePnpmVersion } from './resolveActiveCliVersion'
import { loadYarnClassicConfig } from './yarnClassicConfig'

export { DEFAULT_REGISTRY, DEFAULT_YARN_REGISTRY }

/**
 * The first pnpm release that reads the project `.npmrc` from the pnpm
 * workspace directory.
 *
 * pnpm 11.0.0 rewrote its configuration resolution: it stopped
 * delegating `pnpm publish` to the npm CLI, stopped reading
 * `npm_config_*` environment variables, and moved the project `.npmrc`
 * to the pnpm workspace directory, the nearest ancestor carrying a
 * `pnpm-workspace.yaml`, whose `.npmrc` applies to every workspace
 * member.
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
 * configuration is anchored where the publish itself resolves it — for
 * pnpm, the directory whose project `.npmrc` `pnpm publish` itself
 * reads; for npm, the package's directory; and for Yarn Classic, the
 * package's directory, its ancestors, and its `.yarnrc` files, the way
 * `yarn publish` resolves them — so `.npmrc`, `.yarnrc.yml`, and
 * `.yarnrc` files apply here the same way they apply at publish time.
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

  if (packageManager.isYarnClassic) {
    const configuration = await loadYarnClassicConfig(context, pkg)

    const registry = configuration.getRegistry(pkg.name)

    return normalizeRegistry(registry) ?? registry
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
 * `pnpm-workspace.yaml` — and no `.npmrc` inside the workspace, so
 * those releases load the `.npmrc` from there, the directory
 * `pnpm publish` reads it from. pnpm releases before 11.0.0 — and a
 * pnpm version that cannot be resolved — delegate `pnpm publish` to
 * npm from a temporary pack directory, copying in the package's own
 * `.npmrc` or, when the package carries none, the pnpm workspace
 * directory's, so those releases load the `.npmrc` from the package's
 * directory when it carries one and from the pnpm workspace directory
 * otherwise. npm itself reads the project `.npmrc` from the package
 * directory, and keeps that anchor.
 *
 * @param context Release context containing environment and working directory
 * @param packageDir The package's directory
 * @param packageManager Information about the active package manager
 * @returns The directory whose `.npmrc` the registry resolution loads
 */
export async function resolveProjectNpmrcDirectory(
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
    version !== undefined &&
    semver.gte(version, PNPM_WORKSPACE_ROOT_NPMRC_VERSION)
  ) {
    return workspaceDir
  }

  return (await hasNpmrc(packageDir)) ? packageDir : workspaceDir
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
 * Determine whether a directory holds an `.npmrc` file.
 *
 * @param dir Directory that may contain an `.npmrc` file
 * @returns True when an `.npmrc` file exists in the directory
 */
async function hasNpmrc(dir: string): Promise<boolean> {
  try {
    return (await stat(path.join(dir, '.npmrc'))).isFile()
  } catch {
    return false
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
