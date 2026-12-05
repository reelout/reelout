// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { formatError } from '@reelout/core'
import { colors } from 'consola/utils'
import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import { proveSameCratePublication } from './proveSameCratePublication'
import { probePublishedCrate } from './probePublishedCrate'
import type { SparseIndexClient } from './sparseIndex'

/**
 * Recover from an already-published rejection by verifying the concurrently
 * published crate version.
 *
 * Re-reads the sparse index without the cache and compares the published
 * crate's checksum with a local pack: an identical, un-yanked version
 * completes the plan, while any other outcome rethrows the original
 * publish error.
 *
 * @param context Release context containing environment, plans, and logger
 * @param plan The publishable plan whose publish was rejected as already published
 * @param index The shared sparse index client
 * @param originalError The publish error reporting the already-published version
 * @returns A promise that resolves when the concurrent publication is
 * verified
 * @throws The original publish error when the concurrent publication is
 * absent, yanked, or cannot be verified as identical content
 */
export async function recoverFromAlreadyPublishedRejection(
  context: ReleaseContext,
  plan: CompleteReleasePlan,
  index: SparseIndexClient,
  originalError: unknown
): Promise<void> {
  const target = `${plan.package.name}@${plan.release.version}`

  const probe = await probePublishedCrate(
    plan.package.name,
    plan.release.version,
    { index, fresh: true }
  ).catch((error: unknown) => {
    context.logger.debug(
      `Version "${target}" could not be re-probed after an already-published rejection: ${formatError(error)}`
    )

    return null
  })

  if (probe === null || probe.status === 'absent') {
    throw originalError
  }

  if (probe.yanked) {
    context.logger.debug(
      `Version "${target}" was yanked after being published concurrently, so the already-published rejection cannot be treated as resolved.`
    )

    throw originalError
  }

  const identical = await proveSameCratePublication(context, plan, probe.cksum)

  if (!identical) {
    throw originalError
  }

  context.logger.warn(
    colors.yellow(
      `Treating publish of "${target}" as complete: an identical version was published concurrently.`
    )
  )
}
