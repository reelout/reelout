// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { formatError } from '@reelout/core'
import { colors } from 'consola/utils'
import type { PackageManagerInfo } from './inspectPackageManager'
import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import { probePublishedVersion } from './probePublishedVersion'
import { proveSamePublication } from './proveSamePublication'
import { syncDistTag } from './syncDistTag'

/**
 * Recover from an already-published rejection by verifying the
 * concurrently published version.
 *
 * Re-probes the registry and compares the published content with the local
 * package: an identical version completes the plan with its dist-tag synced,
 * while any other outcome rethrows the original publish error.
 *
 * @param context Release context containing environment, plans, and logger
 * @param plan The publishable plan whose publish was rejected as already published
 * @param packageManager Information about the active package manager
 * @param originalError The publish error reporting the already-published version
 * @returns A promise that resolves when the concurrent publication is verified
 * @throws The original publish error — the very object passed as
 * `originalError`, rethrown verbatim — when the concurrent publication
 * cannot be verified as identical content; callers rely on that
 * identity to distinguish an unverifiable recovery, where re-running
 * the release is not safe, from a failure after the verified
 * publication
 */
export async function recoverFromAlreadyPublishedRejection(
  context: ReleaseContext,
  plan: CompleteReleasePlan,
  packageManager: PackageManagerInfo,
  originalError: unknown
): Promise<void> {
  const target = `${plan.package.name}@${plan.release.version}`

  const probe = await probePublishedVersion(
    context,
    plan,
    packageManager
  ).catch((error: unknown) => {
    context.logger.debug(
      `Version "${target}" could not be re-probed after an already-published rejection: ${formatError(error)}`
    )

    return null
  })

  if (probe === null || probe.status === 'absent') {
    throw originalError
  }

  const identical = await proveSamePublication(
    context,
    plan,
    packageManager,
    probe.tarballUrl,
    probe.integrity
  )

  if (!identical) {
    throw originalError
  }

  context.logger.warn(
    colors.yellow(
      `Treating publish of "${target}" as complete: an identical version was published concurrently.`
    )
  )

  await syncDistTag(context, plan, packageManager, probe.distTags)
}
