// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { hasPackageManifest } from './hasPackageManifest'
import { inspectVersionedPackageManager } from './inspectVersionedPackageManager'
import { isCompleteReleasePlan } from './isCompleteReleasePlan'
import { verifyPublishAccess } from './verifyPublishAccess'
import { verifyTrustedPublishing } from './verifyTrustedPublishing'

/**
 * The plugin state a registry verification runs against.
 */
export interface RegistryVerification {
  /** Reason the plugin is inactive, undefined when it is active */
  inactiveReason: string | undefined
  /** Whether the configure hook found no registry authentication */
  publishSkipped: boolean
  /** Name of the plugin whose plans are verified */
  pluginName: string
  /** Label naming the plugin in the verification's skip logs */
  label: string
}

/**
 * Verify a registry plugin's publishable plans before anything is written.
 *
 * Skips when the plugin is inactive, no package workspace was found, or
 * the configure hook found no registry authentication. Otherwise verifies
 * trusted publishing through the registry's token exchange and each
 * publishable plan's publish permission against its resolved registry, so
 * an authentication or permission failure fails the release before
 * manifests are bumped or the release commit is created.
 *
 * @param context Release context containing plans and logger
 * @param verification The plugin state the verification runs against
 * @throws If the registry rejects the trusted-publishing exchange or
 * definitively denies a plan's publish permission
 */
export async function verifyRegistryPublishing(
  context: ReleaseContext,
  verification: RegistryVerification
): Promise<void> {
  if (verification.inactiveReason) {
    context.logger.debug(
      `${verification.label} plugin is inactive: ${verification.inactiveReason}`
    )

    return
  }

  if (!(await hasPackageManifest(context.cwd))) {
    context.logger.debug(
      `${verification.label} verification was skipped: no ${verification.label} workspace was found.`
    )

    return
  }

  if (verification.publishSkipped) {
    context.logger.debug(
      `${verification.label} verification was skipped: no registry authentication was found.`
    )

    return
  }

  const publishable = context.plans.filter((plan) =>
    isCompleteReleasePlan(plan, verification.pluginName)
  )

  if (publishable.length === 0) {
    return
  }

  const packageManager = await inspectVersionedPackageManager(context)

  const trustedPublishing = await verifyTrustedPublishing(
    context,
    publishable,
    packageManager,
    verification.pluginName
  )

  await verifyPublishAccess(
    context,
    publishable,
    packageManager,
    verification.pluginName,
    trustedPublishing
  )
}
