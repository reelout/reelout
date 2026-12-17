// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { colors } from 'consola/utils'
import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import type { SparseIndexClient } from './sparseIndex'

/** New crates crates.io accepts per 10 minutes. */
const MAX_NEW_CRATES = 5

/** Versions of existing crates crates.io accepts per minute. */
const MAX_UPDATED_CRATES = 30

/**
 * Check the pending publishes against the crates.io rate limits.
 *
 * crates.io applies its per-user buckets — at most 5 new crate
 * publishes per 10 minutes and at most 30 version publishes of existing
 * crates per minute — only to token-authenticated users. A release
 * exceeding a limit would fail partway — the crates after the rejected
 * publish stay unpublished — so the check counts the pending plans
 * through the shared sparse index client, reusing the records the
 * probes read. The caller runs it for token- and provider-authenticated
 * releases; trusted-publishing releases have no user id and skip the
 * buckets, so the check would only fail them falsely. Strict releases
 * fail before the token exchange and the first publish; non-strict
 * releases warn and continue, failing on their own when the registry
 * rejects a publish. Dry runs check as well: failing before anything is
 * published is their purpose.
 *
 * The check stays heuristic: it counts only this release's pending
 * plans against crates.io's default limits, holding no state of the
 * registry's windows, and a crates.io deployment configures its own
 * limits and enforces further ones — a daily new-version limit among
 * them — so a release under these limits can still be rejected
 * server-side.
 *
 * @param context Release context containing strict mode and logger
 * @param plans The complete release plans pending publish
 * @param index The shared sparse index client
 * @returns A promise that resolves when the limits have been checked
 * @throws In strict mode, when the pending publishes exceed either
 * crates.io per-user rate limit
 */
export async function assertCratesIoRateLimits(
  context: Pick<ReleaseContext, 'strict' | 'logger'>,
  plans: readonly CompleteReleasePlan[],
  index: SparseIndexClient
): Promise<void> {
  let newCrates = 0

  let updatedCrates = 0

  for (const plan of plans) {
    const records = await index.getRecords(plan.package.name)

    if (records.status === 'absent') {
      newCrates += 1
    } else {
      updatedCrates += 1
    }
  }

  if (newCrates > MAX_NEW_CRATES) {
    if (context.strict) {
      throw new Error(
        `The release would publish ${newCrates} new crates, but crates.io accepts at most ${MAX_NEW_CRATES} new crate publishes per 10 minutes, so publishing would fail partway. Reduce the release to at most ${MAX_NEW_CRATES} new crates, or wait for the rate-limit window to reset, then retry the release.`
      )
    }

    context.logger.warn(
      colors.yellow(
        `The release publishes ${newCrates} new crates, but crates.io accepts at most ${MAX_NEW_CRATES} new crate publishes per 10 minutes, so publishing may fail partway.`
      )
    )
  }

  if (updatedCrates > MAX_UPDATED_CRATES) {
    if (context.strict) {
      throw new Error(
        `The release would publish ${updatedCrates} versions of existing crates, but crates.io accepts at most ${MAX_UPDATED_CRATES} version publishes per minute, so publishing would fail partway. Reduce the release to at most ${MAX_UPDATED_CRATES} updated crates, then retry the release.`
      )
    }

    context.logger.warn(
      colors.yellow(
        `The release publishes ${updatedCrates} versions of existing crates, but crates.io accepts at most ${MAX_UPDATED_CRATES} version publishes per minute, so publishing may fail partway.`
      )
    )
  }
}
