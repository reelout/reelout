// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CompleteReleasePlan } from './isCompleteReleasePlan'

/**
 * Quote the package names of release plans for a message.
 *
 * @param plans The plans whose package names are quoted
 * @returns The quoted names, joined with commas
 */
export function quotedPackageNames(
  plans: ReadonlyArray<CompleteReleasePlan>
): string {
  return plans.map((plan) => `"${plan.package.name}"`).join(', ')
}

/**
 * Describe the packages a failed publish left unpublished.
 *
 * Names the failed plan and the complete plans behind it, so the
 * operator knows a re-run is safe: published packages are detected and
 * skipped. Private, unnamed, or unversioned plans never reach a
 * publish — `publishPackage` skips them without a fallible step — so
 * only the complete plans count.
 *
 * @param plan The complete plan whose publish failed
 * @param unpublished The complete plans the failure left unpublished
 * @returns The sentence naming the unpublished packages, undefined when
 * the failed publish was the last one
 */
export function unpublishedPackagesMessage(
  plan: CompleteReleasePlan,
  unpublished: ReadonlyArray<CompleteReleasePlan>
): string | undefined {
  if (unpublished.length === 0) {
    return undefined
  }

  return `Packages ${quotedPackageNames([plan, ...unpublished])} were not published because the publish of "${plan.package.name}" failed. Re-running the release is safe: published packages are detected and skipped.`
}
