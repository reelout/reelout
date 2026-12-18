// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import { fallbackToStagedPublish } from './fallbackToStagedPublish'
import type { PackageManagerInfo } from './inspectPackageManager'
import {
  isCompleteReleasePlan,
  type CompleteReleasePlan,
} from './isCompleteReleasePlan'
import { isAlreadyPublishedRejection } from './isAlreadyPublishedRejection'
import { isOtpRejection } from './isOtpRejection'
import { isStageRequiredRejection } from './isStageRequiredRejection'
import { otpRejectionError } from './otpRejectionError'
import { publishPackage, type PublishPackageOptions } from './publishPackage'
import {
  recoverFromAlreadyPublishedRejection,
  type AlreadyPublishedRecovery,
} from './recoverFromAlreadyPublishedRejection'
import {
  unpublishedPackagesMessage,
  unpublishedPackagesSentence,
} from './unpublishedPackagesMessage'

/**
 * Publish a plugin's release plans with the staged-publishing and
 * already-published fallbacks applied.
 *
 * Publishes the plans the plugin provided and the probe did not skip. Falls
 * back to staged publishing when the registry rejects a direct publish with
 * a staged-publishing requirement, recovers from an already-published
 * rejection by verifying the concurrently published version, diagnoses a
 * one-time-password rejection — the direct publish's or the staged
 * fallback's — with the remedies npm supports for non-interactive
 * publishes, and names the packages a failed publish left
 * unpublished — a staged-publishing fallback that does not apply or fails
 * included — so the operator knows a re-run is safe: published packages are
 * detected and skipped. A recovery that cannot verify the concurrent
 * publication rethrows the original rejection without the naming, because
 * the recovery could not establish that the rejected version was
 * published, so the naming's promise that a re-run is safe cannot be
 * made.
 *
 * @param context Release context containing plans and logger
 * @param pluginName Name of the plugin whose plans are published
 * @param packageManager Information about the active package manager, or
 * undefined when no plan is publishable
 * @param publishOptions Publishing flags the plans are published with
 * @param skipped Plans the probe marked as already published
 * @returns The plans that were staged instead of published
 * @throws If a publish fails and no fallback recovers it
 */
export async function publishPlans(
  context: ReleaseContext,
  pluginName: string,
  packageManager: PackageManagerInfo | undefined,
  publishOptions: PublishPackageOptions,
  skipped: ReadonlySet<ReleasePlan>
): Promise<CompleteReleasePlan[]> {
  const staged: CompleteReleasePlan[] = []

  // Complete plans this loop can publish: private, unnamed, or
  // unversioned plans never reach a publish — publishPackage skips them
  // without a fallible step — so the partway-failure wrapper below
  // counts and names only the complete plans, the ones a re-run can
  // still publish.
  const isPublishablePlan = (plan: ReleasePlan): plan is CompleteReleasePlan =>
    !skipped.has(plan) && isCompleteReleasePlan(plan, pluginName)

  const publishQueue = context.plans.filter(isPublishablePlan)

  for (const plan of context.plans) {
    if (plan.package.provider !== pluginName || skipped.has(plan)) {
      continue
    }

    try {
      await publishPackage(context, plan, publishOptions)
    } catch (error) {
      if (
        packageManager === undefined ||
        !isCompleteReleasePlan(plan, pluginName)
      ) {
        throw error
      }

      // More packages can remain unpublished after this failure: name
      // them so the operator knows re-running the release is safe —
      // published packages are detected and skipped. Only a complete
      // plan fails a publish, so the failed plan sits in the
      // complete-plan queue and the plans behind it are the packages a
      // re-run can still publish.
      const unpublished = publishQueue.slice(
        publishQueue.findIndex((queued) => queued === plan) + 1
      )

      if (isStageRequiredRejection(error)) {
        try {
          if (
            await fallbackToStagedPublish(
              context,
              plan,
              packageManager,
              publishOptions,
              error
            )
          ) {
            staged.push(plan)
          } else {
            throw error
          }
        } catch (stageFailure) {
          // A staged retry the registry rejected with a one-time-password
          // requirement gets the one-time-password diagnosis without the
          // staged-publishing remedy — staging was just tried and failed —
          // so only the bypass-2FA and two-factor-authentication remedies
          // remain.
          if (isOtpRejection(stageFailure)) {
            throw otpRejectionError(
              plan,
              pluginName,
              packageManager,
              { ...publishOptions, stage: true },
              unpublished,
              stageFailure
            )
          }

          // The staged retry can be rejected because the version was
          // published concurrently. Verify the concurrent publication the
          // same way the direct publish's rejection is verified, so a
          // published package is not reported as unpublished.
          if (isAlreadyPublishedRejection(stageFailure)) {
            let recovered: AlreadyPublishedRecovery

            try {
              recovered = await recoverFromAlreadyPublishedRejection(
                context,
                plan,
                packageManager
              )
            } catch (recoveryFailure) {
              throw recoveredPublicationFailure(
                plan,
                unpublished,
                recoveryFailure
              )
            }

            if (recovered === 'recovered') {
              continue
            }

            // The recovery could not establish that the rejected version
            // was published, so rethrow the staged rejection without the
            // naming, the same way the direct publish's rejection is
            // rethrown.
            throw stageFailure
          }

          throw partwayFailure(plan, unpublished, stageFailure)
        }
      } else if (isAlreadyPublishedRejection(error)) {
        let recovered: AlreadyPublishedRecovery

        try {
          recovered = await recoverFromAlreadyPublishedRejection(
            context,
            plan,
            packageManager
          )
        } catch (recoveryFailure) {
          // The recovery verified an identical concurrent publication —
          // only a step after that verification failed — so the plan
          // itself is published and a re-run detects and skips it: name
          // the packages the failure left unpublished.
          throw recoveredPublicationFailure(plan, unpublished, recoveryFailure)
        }

        if (recovered === 'unverifiable') {
          // The recovery could not establish that the rejected version
          // was published, so the naming's promise that a re-run is
          // safe cannot be made: rethrow the original rejection.
          throw error
        }
      } else {
        if (isOtpRejection(error)) {
          throw otpRejectionError(
            plan,
            pluginName,
            packageManager,
            publishOptions,
            unpublished,
            error
          )
        }

        throw partwayFailure(plan, unpublished, error)
      }
    }
  }

  return staged
}

/**
 * Wrap a failed publish with the packages it left unpublished.
 *
 * @param plan The complete plan whose publish failed
 * @param unpublished The complete plans the failure left unpublished
 * @param error The error the failed publish raised
 * @returns The error naming the unpublished packages, or the original
 * error when the failed publish was the last one
 */
function partwayFailure(
  plan: CompleteReleasePlan,
  unpublished: ReadonlyArray<CompleteReleasePlan>,
  error: unknown
): unknown {
  return wrappedUnpublishedFailure(
    unpublishedPackagesMessage(plan, unpublished),
    error
  )
}

/**
 * Wrap a failure with the message naming the packages it left
 * unpublished.
 *
 * @param message The sentence naming the unpublished packages, or
 * undefined when no plan remains unpublished
 * @param cause The failure the naming wraps
 * @returns The naming error carrying the failure as its cause, or the
 * failure itself when no plan remains unpublished
 */
function wrappedUnpublishedFailure(
  message: string | undefined,
  cause: unknown
): unknown {
  return message !== undefined ? new Error(message, { cause }) : cause
}

/**
 * Describe the packages a failed recovery of an already-published
 * rejection left unpublished.
 *
 * Only a step after the recovery verified the rejected version's
 * concurrent publication as identical can fail this way, so the failed
 * plan itself is published and only the complete plans behind it
 * remain unpublished.
 *
 * @param plan The complete plan whose recovery failed after the
 * verification
 * @param unpublished The complete plans the failure left unpublished
 * @param recoveryFailure The error the recovery raised after the
 * verification
 * @returns The error naming the unpublished packages, or the recovery
 * failure when the failed plan was the last one
 */
function recoveredPublicationFailure(
  plan: CompleteReleasePlan,
  unpublished: ReadonlyArray<CompleteReleasePlan>,
  recoveryFailure: unknown
): unknown {
  return wrappedUnpublishedFailure(
    unpublished.length === 0
      ? undefined
      : unpublishedPackagesSentence(
          unpublished,
          `the recovery of the already-published rejection of "${plan.package.name}@${plan.release.version}" failed after the concurrent publication was verified`
        ),
    recoveryFailure
  )
}
