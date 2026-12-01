// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import path from 'node:path'

/**
 * Resolve a package's absolute directory path.
 *
 * Centralizes the release-context-relative package path the registry
 * commands resolve configuration from, so workspace members run their
 * commands from their own directories while inheriting workspace-level
 * configuration through the loaders' ancestor resolution.
 *
 * @param context Release context containing the working directory
 * @param pkg Target package metadata object
 * @returns The package's absolute directory path
 */
export function packageDirectory(
  context: Pick<ReleaseContext, 'cwd'>,
  pkg: Pick<Package, 'location'>
): string {
  return path.resolve(context.cwd, pkg.location)
}
