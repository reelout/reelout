// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { PackageManagerInfo } from './inspectPackageManager'
import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import { MINIMUM_STAGE_CLI_VERSIONS } from './minimumStageCliVersions'
import type { PublishPackageOptions } from './publishPackage'
import { unpublishedPackagesMessage } from './unpublishedPackagesMessage'

/**
 * Capitalize the first letter of a text.
 *
 * @param text The text to capitalize
 * @returns The text with its first letter capitalized
 */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Build the error for a publish the registry rejected with a
 * one-time-password requirement.
 *
 * A non-interactive release cannot answer the two-factor-authentication
 * prompt, so the error names the remedies npm supports: a granular
 * access token whose Bypass-2FA setting is enabled, the plugin's
 * staged-publishing option, and turning off the npm account's
 * two-factor authentication requirement for publishing. The staged
 * publishing remedy is dropped when the publish was already staged or
 * the active package manager is Yarn Classic, which cannot stage. The
 * message ends with the packages the failure left unpublished, so the
 * operator knows a re-run is safe.
 *
 * @param plan The complete plan whose publish was rejected
 * @param pluginName Name of the plugin whose plans are published
 * @param packageManager Information about the active package manager
 * @param publishOptions Publishing flags the rejected publish was invoked with
 * @param unpublished The complete plans the failure left unpublished
 * @param cause The error the publish was rejected with
 * @returns The error describing the one-time-password requirement
 */
export function otpRejectionError(
  plan: CompleteReleasePlan,
  pluginName: string,
  packageManager: PackageManagerInfo,
  publishOptions: PublishPackageOptions,
  unpublished: ReadonlyArray<CompleteReleasePlan>,
  cause: unknown
): Error {
  const stagedRemedy =
    publishOptions.stage !== true && !packageManager.isYarnClassic
      ? `, enable the "stage" option of the ${pluginName} plugin to stage versions for approval instead (${packageManager.name} ${MINIMUM_STAGE_CLI_VERSIONS[packageManager.name]} or newer)`
      : ''

  const remedies = `publish with a granular access token whose Bypass-2FA setting is enabled (npm removes direct publishing with bypass-2FA tokens in January 2027)${stagedRemedy}, or turn off the npm account's two-factor authentication requirement for publishing`

  const message = `The registry rejected the publish of "${plan.package.name}" with a one-time-password requirement: a non-interactive release cannot provide one. ${capitalize(remedies)}, then retry the release.`

  const partway = unpublishedPackagesMessage(plan, unpublished)

  return new Error(partway === undefined ? message : `${message} ${partway}`, {
    cause,
  })
}
