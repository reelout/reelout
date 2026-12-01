// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { ALL_FILES, formatError, isSemVer, type Package } from '@reelout/core'
import type { ConsolaInstance } from 'consola/core'
import { colors } from 'consola/utils'
import { glob } from 'glob'
import path from 'node:path'
import { hasCargoManifest } from './hasCargoManifest'
import {
  CARGO_DEPENDENCY_TABLES,
  CARGO_LOCK_FILE,
  CARGO_MANIFEST_FILE,
  readCargoToml,
} from './readCargoToml'
import type { CargoPackageTable, CargoTargetTables, CargoToml } from './types'

/** Characters a crate name may contain when passed to `cargo publish -p` or used in sparse index paths. */
const CRATE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/

/** Options for loading the crates of a Cargo workspace. */
export interface LoadCargoPackagesOptions {
  /**
   * Logger receiving load-failure messages; load failures stay silent
   * when absent.
   */
  logger?: ConsolaInstance | undefined
}

/** Inputs for building metadata for one crate of a Cargo workspace. */
interface BuildCargoPackageOptions {
  rootDir: string
  packageDir: string
  manifest: CargoToml
  inheritedVersion: string | undefined
  files: string | string[]
}

/**
 * Load the crates of the Cargo workspace rooted at a directory.
 *
 * Reads the root `Cargo.toml` and discovers its crates: the workspace
 * members listed under `[workspace] members` (globs expanded, `exclude`
 * respected) plus the root crate itself when the root manifest defines a
 * `[package]` table. Repositories without a root manifest yield no crates,
 * and a root manifest without `[workspace] members` is treated as a single
 * crate when it defines a `[package]` table. Each crate is returned as a
 * settled result, so one unreadable manifest does not hide the others.
 *
 * Crates that fail to load are logged through the provided logger: the
 * root crate, including an unparsable root manifest, at debug level,
 * every member crate as a warning.
 *
 * @param cwd Repository working directory holding the root Cargo manifest
 * @param options Loading options; a provided logger receives one message
 * per crate that fails to load
 * @returns Promise resolving to a settled load result per discovered crate,
 * root crate first, then members in directory order
 */
export async function loadCargoPackages(
  cwd: string,
  options: LoadCargoPackagesOptions = {}
): Promise<PromiseSettledResult<Package>[]> {
  const { logger } = options

  if (!(await hasCargoManifest(cwd))) {
    return []
  }

  let rootManifest: CargoToml

  try {
    rootManifest = await readCargoToml(cwd)
  } catch (err) {
    logLoadFailure(logger, 'debug', err)

    return [
      {
        status: 'rejected',
        reason: err,
      },
    ]
  }

  const rootPackage = rootManifest.package

  const members = rootManifest.workspace?.members

  const memberDirs =
    Array.isArray(members) && members.length > 0
      ? await resolveMemberDirs(cwd, members, rootManifest.workspace?.exclude)
      : []

  const inheritedVersion = rootManifest.workspace?.package?.version

  const results: PromiseSettledResult<Package>[] = []

  if (rootPackage) {
    results.push(
      await settle(logger, 'debug', () =>
        buildCargoPackage({
          rootDir: cwd,
          packageDir: '.',
          manifest: rootManifest,
          inheritedVersion,
          files:
            memberDirs.length > 0
              ? buildWorkspaceRootFilePattern(memberDirs)
              : ALL_FILES,
        })
      )
    )
  }

  for (const memberDir of memberDirs) {
    results.push(
      await settle(logger, 'warn', async () =>
        buildCargoPackage({
          rootDir: cwd,
          packageDir: memberDir,
          manifest: await readCargoToml(path.resolve(cwd, memberDir)),
          inheritedVersion,
          files: buildMemberFilePattern(memberDir),
        })
      )
    )
  }

  return results
}

/**
 * Run a build and wrap its outcome in a settled result.
 *
 * A failure is logged through the given logger at the given level before
 * the rejected result is returned.
 *
 * @param build Deferred crate build
 * @param logger Logger receiving the failure message; nothing is logged
 * when absent
 * @param level Level the failure message is logged at
 * @returns A fulfilled result on success, or a rejected result carrying the
 * build error
 */
async function settle(
  logger: ConsolaInstance | undefined,
  level: 'debug' | 'warn',
  build: () => Promise<Package>
): Promise<PromiseSettledResult<Package>> {
  try {
    return {
      status: 'fulfilled',
      value: await build(),
    }
  } catch (err) {
    logLoadFailure(logger, level, err)

    return {
      status: 'rejected',
      reason: err,
    }
  }
}

/**
 * Log a crate load failure at the given level.
 *
 * @param logger Logger receiving the message; nothing is logged when absent
 * @param level Level the message is logged at
 * @param err The load failure
 */
function logLoadFailure(
  logger: ConsolaInstance | undefined,
  level: 'debug' | 'warn',
  err: unknown
): void {
  if (!logger) {
    return
  }

  const message = `Package could not be loaded: ${formatError(err)}`

  if (level === 'debug') {
    logger.debug(message)
  } else {
    logger.warn(colors.yellow(message))
  }
}

/**
 * Expand workspace member globs into the directories holding crates.
 *
 * @param cwd Repository working directory
 * @param members Member glob patterns from `[workspace] members`
 * @param exclude Exclude patterns from `[workspace] exclude`
 * @returns Sorted member directories, relative to the repository root
 */
async function resolveMemberDirs(
  cwd: string,
  members: readonly string[],
  exclude: readonly string[] | undefined
): Promise<string[]> {
  const manifestFiles = await glob(
    members.map((pattern) => path.posix.join(pattern, CARGO_MANIFEST_FILE)),
    exclude !== undefined && exclude.length > 0
      ? {
          cwd,
          ignore: exclude.map((pattern) => path.posix.join(pattern, '**')),
        }
      : { cwd }
  )

  return manifestFiles
    .map((filePath) => path.posix.dirname(filePath))
    .sort((a, b) => a.localeCompare(b))
}

/**
 * Build the file pattern for a workspace member crate.
 *
 * Attributes the member directory plus the shared root manifest and
 * lockfile to the member, so manifest, workspace inheritance, and lockfile
 * changes release every crate they can affect.
 *
 * @param memberDir Member directory relative to the repository root
 * @returns Glob patterns for the files owned by the member crate
 */
function buildMemberFilePattern(memberDir: string): string[] {
  return [
    path.posix.join(memberDir, ALL_FILES),
    CARGO_MANIFEST_FILE,
    CARGO_LOCK_FILE,
  ]
}

/**
 * Build the file pattern for a crate defined by the workspace root
 * manifest.
 *
 * Excludes the member directories, which belong to the member crates, so
 * the root crate's own files, including the shared lockfile, remain.
 *
 * @param memberDirs Member directories relative to the repository root
 * @returns Negated glob pattern matching everything but the members
 */
function buildWorkspaceRootFilePattern(memberDirs: readonly string[]): string {
  const excluded = memberDirs
    .map((dir) => path.posix.join(dir, ALL_FILES))
    .join(',')

  return `!{${excluded}}`
}

/**
 * Build metadata for one crate of a Cargo workspace.
 *
 * Resolves the crate name, version (literal or inherited through
 * `version.workspace = true`), publish restriction, dependency names, and
 * the crate's location and file ownership pattern. A crate without a name
 * is loaded as the anonymous crate named `""` when it is the root crate,
 * which is always the Cargo workspace entry, so unnamed root crates can
 * still release under the `v{version}` tag.
 *
 * @param options Crate build inputs
 * @returns Crate metadata object
 * @throws If the manifest defines no `[package]` table, the crate has no
 * version or a version that is not valid semver, the crate name contains
 * characters outside `[A-Za-z0-9_-]`, or a non-root crate is missing a name
 */
async function buildCargoPackage(
  options: BuildCargoPackageOptions
): Promise<Package> {
  const { rootDir, manifest, inheritedVersion, files } = options

  const resolvedPackageDir = path.resolve(rootDir, options.packageDir)

  const packageDir = path.normalize(path.relative(rootDir, resolvedPackageDir))

  const pkg = manifest.package

  if (!pkg) {
    throw new Error(
      `Cargo manifest in "${packageDir}" does not define a [package] table.`
    )
  }

  const { version } = pkg

  const resolvedVersion =
    typeof version === 'string'
      ? version
      : version?.workspace === true
        ? inheritedVersion
        : undefined

  if (!isSemVer(resolvedVersion)) {
    throw new Error(
      `Package version "${resolvedVersion}" in "${packageDir}" is not a valid semantic version.`
    )
  }

  const name = typeof pkg.name === 'string' ? pkg.name : ''

  if (name && !CRATE_NAME_PATTERN.test(name)) {
    throw new Error(
      `Crate name "${name}" in "${packageDir}" contains characters outside [A-Za-z0-9_-].`
    )
  }

  const entry = packageDir === '.'

  if (!name && !entry) {
    throw new Error(`Crate in "${packageDir}" is missing a name.`)
  }

  return {
    name,
    version: resolvedVersion,
    private: isPrivateCrate(pkg.publish),
    root: entry,
    entry,
    dependencies: collectCargoDependencyNames(manifest),
    location: packageDir,
    files,
  }
}

/**
 * Determine whether a crate is private and cannot be published to
 * crates.io.
 *
 * Reads the manifest's `publish` restriction the way `cargo publish`
 * does: `publish = false` and allowlists without `"crates-io"` leave the
 * crate unpublishable to the crates.io registry this flow targets, while
 * `publish = true`, an omitted restriction, and allowlists containing
 * `"crates-io"` keep it publishable.
 *
 * @param publish The `publish` restriction of the crate's `[package]`
 * table
 * @returns True when the crate cannot be published to crates.io
 */
function isPrivateCrate(publish: CargoPackageTable['publish']): boolean {
  if (publish === false) {
    return true
  }

  if (Array.isArray(publish)) {
    return !publish.includes('crates-io')
  }

  return false
}

/**
 * Collect the dependency names a crate manifest declares.
 *
 * Reads the `dependencies`, `dev-dependencies`, and `build-dependencies`
 * tables, including their target-scoped variants under `[target.*]`, and
 * returns the declared names sorted and deduplicated. Workspace-inherited
 * references (`name.workspace = true`) declare the same names, so their
 * keys are included as well.
 *
 * @param manifest The parsed crate manifest
 * @returns Sorted dependency names declared by the manifest
 */
function collectCargoDependencyNames(manifest: CargoToml): string[] {
  const names = new Set<string>()

  for (const table of CARGO_DEPENDENCY_TABLES) {
    collectTableKeys(manifest[table], names)
  }

  if (manifest.target && typeof manifest.target === 'object') {
    // Target values come from user-authored TOML and can hold non-table
    // entries such as linker settings, so re-check each value's shape.
    for (const target of Object.values(manifest.target) as unknown[]) {
      if (!target || typeof target !== 'object') {
        continue
      }

      const tables = target as CargoTargetTables

      for (const table of CARGO_DEPENDENCY_TABLES) {
        collectTableKeys(tables[table], names)
      }
    }
  }

  return [...names].sort()
}

/**
 * Add the keys of a dependency table to a name set.
 *
 * @param table The dependency table read from a parsed manifest
 * @param names The set collecting dependency names
 */
function collectTableKeys(
  table: Record<string, unknown> | undefined,
  names: Set<string>
): void {
  if (!table || typeof table !== 'object') {
    return
  }

  for (const key of Object.keys(table)) {
    names.add(key)
  }
}
