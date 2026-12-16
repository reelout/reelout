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
 * The outcome of recovering from an already-published rejection.
 *
 * `recovered` when the concurrently published version was verified as
 * identical content and the dist-tag synced, `unverifiable` when any
 * other outcome left the publication unverified — the caller rethrows
 * the original publish error then, because the recovery could not
 * establish that the rejected version was published.
 */
export type AlreadyPublishedRecovery = 'recovered' | 'unverifiable'

/**
 * Recover from an already-published rejection by verifying the
 * concurrently published version.
 *
 * Re-probes the registry and compares the published content with the local
 * package: an identical version completes the plan with its dist-tag synced,
 * while any other outcome reports the publication unverified.
 *
 * @param context Release context containing environment, plans, and logger
 * @param plan The publishable plan whose publish was rejected as already published
 * @param packageManager Information about the active package manager
 * @param originalError The publish error reporting the already-published version
 * A step after the verified publication — the dist-tag sync — rejects
 * the returned promise when it fails, because the verified plan cannot
 * complete then.
 *
 * @returns The recovery outcome: `recovered` when the concurrent
 * publication was verified as identical, `unverifiable` otherwise
 */
export async function recoverFromAlreadyPublishedRejection(
  context: ReleaseContext,
  plan: CompleteReleasePlan,
  packageManager: PackageManagerInfo,
  originalError: unknown
): Promise<AlreadyPublishedRecovery> {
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
    return 'unverifiable'
  }

  const identical = await proveSamePublication(
    context,
    plan,
    packageManager,
    probe.tarballUrl,
    probe.integrity
  )

  if (!identical) {
    return 'unverifiable'
  }

  context.logger.warn(
    colors.yellow(
      `Treating publish of "${target}" as complete: an identical version was published concurrently.`
    )
  )

  await syncDistTag(context, plan, packageManager, probe.distTags)

  return 'recovered'
}
