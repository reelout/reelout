// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CompleteReleasePlan } from './isCompleteReleasePlan'

function quotedPackageNames(plans: ReadonlyArray<CompleteReleasePlan>): string {
  return plans.map((plan) => `"${plan.package.name}"`).join(', ')
}

/**
 * Describe packages a failure left unpublished.
 *
 * @param plans The complete plans the failure left unpublished — the
 * failed plan included when its publish failed
 * @param because The reason the packages were not published
 * @returns The sentence naming the packages, with the safe-re-run note
 */
export function unpublishedPackagesSentence(
  plans: ReadonlyArray<CompleteReleasePlan>,
  because: string
): string {
  const names = quotedPackageNames(plans)

  const subject =
    plans.length === 1
      ? `Package ${names} was not published`
      : `Packages ${names} were not published`

  return `${subject} because ${because}. Re-running the release is safe: published packages are detected and skipped.`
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

  return unpublishedPackagesSentence(
    [plan, ...unpublished],
    `the publish of "${plan.package.name}" failed`
  )
}
