// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { describeMissingAuthRemedies } from './describeMissingAuthRemedies'
import type { PackageManagerInfo } from './inspectPackageManager'

/**
 * Format the missing-credentials remedies for appending to a failure
 * message.
 *
 * Joins the remedies `describeMissingAuthRemedies` reports with a
 * leading space, so appending the result to a message adds the
 * remedies and leaves the message unchanged when none apply.
 *
 * @param context Release context containing environment variables
 * @param packageManager Information about the active package manager
 * @returns The formatted remedies, empty when none apply
 */
export function describeMissingAuthRemedySuffix(
  context: Pick<ReleaseContext, 'env'>,
  packageManager: Partial<PackageManagerInfo>
): string {
  const remedies = describeMissingAuthRemedies(context, packageManager)

  return remedies.length > 0 ? ` ${remedies.join(' ')}` : ''
}
