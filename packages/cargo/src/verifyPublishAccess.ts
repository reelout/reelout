// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { formatError } from '@reelout/core'
import { colors } from 'consola/utils'
import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import type { SparseIndexClient, SparseIndexResult } from './sparseIndex'

/**
 * The verdict of a crates.io publish-access check for a crate.
 *
 * - `allowed`: the crate's sparse-index state permits the publish.
 * - `unknown`: publish access could not be determined, because the
 *   sparse index could not be read.
 */
export type PublishAccessVerdict = 'allowed' | 'unknown'

/**
 * The internal verdict of one plan's publish-access check, adding the
 * routine case that is not checked at all.
 */
type Verdict = PublishAccessVerdict | 'unchecked'

/**
 * Verify that the crates.io sparse index permits publishing the planned
 * crates.
 *
 * Checks each publishable plan before anything is published: new crates
 * and versions already in the sparse index are allowed, because
 * crates.io accepts a new crate from any user and the
 * published-version probe owns the overlap. Publish access for a new
 * version of an existing crate is not checked — the routine case for
 * every non-first release — because the sparse index cannot report a
 * registry token's publish permission, so crates.io enforces it when
 * the crate is published. Crates whose index records could not be
 * read cannot be verified either and warn instead — crates.io rejects
 * unauthorized publishes on its own.
 *
 * @param context Release context containing environment, plans, and logger
 * @param plans The complete release plans to verify
 * @param index Sparse-index client the crate records are read from
 * @returns A promise that resolves when every plan's access is verified
 */
export async function verifyPublishAccess(
  context: ReleaseContext,
  plans: readonly CompleteReleasePlan[],
  index: SparseIndexClient
): Promise<void> {
  for (const plan of plans) {
    const verdict = await resolveVerdict(context, plan, index)

    if (verdict !== 'unknown') continue

    const target = `${plan.package.name}@${plan.release.version}`

    context.logger.warn(
      colors.yellow(
        `Publish access could not be verified for "${target}": publishing will proceed and fail if access is missing.`
      )
    )
  }
}

/**
 * Resolve the publish-access verdict for one release plan.
 *
 * Reads the crate's sparse index records to short-circuit the check for
 * new crates and already published versions.
 *
 * @param context Release context containing environment and logger
 * @param plan The complete release plan to verify
 * @param index Sparse-index client the crate records are read from
 * @returns The internal publish-access verdict for the plan, including
 * the routine `'unchecked'` case
 */
async function resolveVerdict(
  context: ReleaseContext,
  plan: CompleteReleasePlan,
  index: SparseIndexClient
): Promise<Verdict> {
  const target = `${plan.package.name}@${plan.release.version}`

  let records: SparseIndexResult

  try {
    records = await index.getRecords(plan.package.name)
  } catch (error) {
    context.logger.debug(
      `Publish access could not be verified for "${target}": ${formatError(error)}`
    )

    return 'unknown'
  }

  if (records.status === 'absent') {
    context.logger.debug(
      `Publish access is allowed for "${target}": the crate has not been published before.`
    )

    return 'allowed'
  }

  if (records.records.some((record) => record.vers === plan.release.version)) {
    context.logger.debug(
      `Publish access is not checked for "${target}": the version is already published.`
    )

    return 'allowed'
  }

  context.logger.debug(
    `Publish access is not checked for "${target}": the sparse index cannot report a registry token's publish permission for a new version of an existing crate, so crates.io will enforce it when the crate is published.`
  )

  return 'unchecked'
}
