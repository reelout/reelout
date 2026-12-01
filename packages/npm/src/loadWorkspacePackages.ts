// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, Workspace } from '@reelout/core'
import { glob } from 'glob'
import fs from 'node:fs'
import path from 'node:path'
import { buildPackage } from './buildPackage'
import type { LoadPackagesOptions } from './loadPackages'
import { logPackageLoadFailure } from './logPackageLoadFailure'
import { resolvePackageManager } from './resolvePackageManager'

/**
 * Load all workspace packages defined in the workspace configuration.
 *
 * Discovers packages matching workspace member glob patterns and loads each
 * one, returning an array of settled results. Packages that fail to load are
 * logged through the provided logger: the workspace entry at debug level,
 * every other package as a warning.
 *
 * @param cwd Repository working directory
 * @param workspace Workspace configuration containing member glob patterns
 * @param options Loading options; a provided logger receives one message
 * per package that fails to load
 * @returns Promise resolving to an array of settled package load results
 */
export async function loadWorkspacePackages(
  cwd: string,
  workspace: Workspace,
  options: LoadPackagesOptions = {}
): Promise<PromiseSettledResult<Package>[]> {
  const { members } = workspace

  if (!members) {
    return []
  }

  const packageJsonFiles = await glob(
    members.map((pattern) => path.join(pattern, 'package.json')),
    { cwd, ignore: ['**/node_modules/**'], fs }
  )

  const packageManager = await resolvePackageManager(cwd)

  const packageDirs = packageJsonFiles
    .sort((a, b) => a.localeCompare(b))
    .map((filePath) => path.normalize(path.dirname(filePath)))

  const results = await Promise.allSettled(
    packageDirs.map((packageDir) =>
      buildPackage({
        rootDir: cwd,
        packageDir,
        workspace,
        packageManager,
      })
    )
  )

  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      logPackageLoadFailure(
        options.logger,
        packageDirs[index] === workspace.entry,
        result.reason
      )
    }
  }

  return results
}
