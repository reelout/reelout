// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import { colors } from 'consola/utils'
import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import { proveSameCratePublication } from './proveSameCratePublication'
import { probePublishedCrate } from './probePublishedCrate'
import type { SparseIndexClient } from './sparseIndex'

/**
 * Probe a complete release plan and mark it skipped when its version is
 * already published with identical content.
 *
 * Dry runs downgrade both rejections to warnings that skip the publish:
 * the dry run packs the crate without its version bump, so the content
 * comparison against a published version is not meaningful, and a
 * yanked version that fails the real release is reported without
 * failing the dry run.
 *
 * @param context Release context containing environment, plans, and logger
 * @param plan The complete release plan to probe
 * @param index The shared sparse index client
 * @param skipped Set collecting plans whose publish is skipped
 * @returns A promise that resolves when the plan's registry version is
 * probed
 * @throws In real runs, if the registry version is yanked, or holds
 * content that cannot be verified as identical to the local crate;
 * always, rethrown unchanged, when the sparse index cannot be read,
 * after warning that the release fails before anything is published
 */
export async function probeCrateReleasePlan(
  context: ReleaseContext,
  plan: CompleteReleasePlan,
  index: SparseIndexClient,
  skipped: Set<ReleasePlan>
): Promise<void> {
  const target = `${plan.package.name}@${plan.release.version}`

  let probe: Awaited<ReturnType<typeof probePublishedCrate>>

  try {
    probe = await probePublishedCrate(plan.package.name, plan.release.version, {
      index,
    })
  } catch (error) {
    context.logger.warn(
      `The sparse index could not be read for "${target}": already-published versions cannot be detected, so the release fails before anything is published.`
    )

    throw error
  }

  if (probe.status === 'absent') {
    return
  }

  if (probe.yanked) {
    if (!context.dryRun) {
      throw new Error(
        `Version "${target}" was not published: the registry already has this version and it is yanked. Un-yank it and retry the release.`
      )
    }

    skipDryRunPlan(
      context,
      plan,
      target,
      'the registry already has this version and it is yanked. The real release will fail until the version is un-yanked.',
      skipped
    )

    return
  }

  const identical = await proveSameCratePublication(context, plan, probe.cksum)

  if (!identical) {
    if (!context.dryRun) {
      throw new Error(
        `Version "${target}" was not published: the registry already has this version and its content could not be verified as identical.`
      )
    }

    skipDryRunPlan(
      context,
      plan,
      target,
      'the dry run packs the crate without its version bump, so the content comparison against the published version is not meaningful. The real release compares the bumped crate and skips only identical content.',
      skipped
    )

    return
  }

  context.logger.warn(
    colors.yellow(
      `Skipping publish of "${target}": already published with identical content.`
    )
  )

  skipped.add(plan)
}

/**
 * Skip a plan's publish in a dry run, warning with the reason.
 *
 * @param context Release context containing the logger
 * @param plan The plan whose publish is skipped
 * @param target The "name@version" release target
 * @param reason Why the publish is skipped, without the dry-run prefix
 * @param skipped Set collecting plans whose publish is skipped
 */
function skipDryRunPlan(
  context: ReleaseContext,
  plan: ReleasePlan,
  target: string,
  reason: string,
  skipped: Set<ReleasePlan>
): void {
  context.logger.warn(
    colors.yellow(`[DRY RUN] Skipping publish of "${target}": ${reason}`)
  )

  skipped.add(plan)
}
