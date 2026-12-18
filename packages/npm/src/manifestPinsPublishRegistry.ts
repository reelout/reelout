// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { readPackageJson } from './readPackageJson'

/**
 * Determine whether a package manifest pins its publish registry.
 *
 * A `publishConfig.registry` entry makes the publish resolve its registry
 * from the manifest itself, so callers that mirror the package manager's
 * registry-credential resolution need to skip configured-registry
 * fallbacks. An unreadable manifest reports false, leaving the caller to
 * surface the read failure where it matters.
 *
 * @param packageDir The package's directory
 * @returns True when the manifest defines `publishConfig.registry`
 */
export async function manifestPinsPublishRegistry(
  packageDir: string
): Promise<boolean> {
  try {
    const packageJson = await readPackageJson(packageDir)

    return Boolean(packageJson.publishConfig?.registry)
  } catch {
    return false
  }
}
