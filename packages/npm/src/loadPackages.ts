// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, Workspace } from '@reelout/core'
import type { ConsolaInstance } from 'consola/core'
import { loadRootPackage } from './loadRootPackage'
import { loadWorkspacePackages } from './loadWorkspacePackages'

/** Options shared by the package loading functions. */
export interface LoadPackagesOptions {
  /**
   * Logger receiving load-failure messages; load failures stay silent
   * when absent.
   */
  logger?: ConsolaInstance | undefined
}

/**
 * Load the root and workspace packages for release planning.
 *
 * Loads the root package first, then all workspace packages, returning
 * an array of settled results in order.
 *
 * @param cwd Repository working directory
 * @param workspace Workspace configuration
 * @param options Loading options; a provided logger receives one message
 * per package that fails to load
 * @returns Promise resolving to an array of settled package load results (root first, then workspace packages)
 */
export async function loadPackages(
  cwd: string,
  workspace: Workspace,
  options: LoadPackagesOptions = {}
): Promise<PromiseSettledResult<Package>[]> {
  const rootPackage = await loadRootPackage(cwd, workspace, options)

  const workspacePackages = await loadWorkspacePackages(cwd, workspace, options)

  return [rootPackage, ...workspacePackages]
}
