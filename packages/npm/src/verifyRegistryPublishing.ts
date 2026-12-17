// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { colors } from 'consola/utils'
import { formatMissingAuthRemedies } from './formatMissingAuthRemedies'
import {
  describeCliOidcExchangeBlocker,
  describeYarnOidcVersionBlocker,
} from './hasAuth'
import { hasPackageManifest } from './hasPackageManifest'
import type { PackageManagerInfo } from './inspectPackageManager'
import { inspectVersionedPackageManager } from './inspectVersionedPackageManager'
import {
  isCompleteReleasePlan,
  type CompleteReleasePlan,
} from './isCompleteReleasePlan'
import { resolvePublishRegistry } from './resolvePublishRegistry'
import { verifyPublishAccess } from './verifyPublishAccess'
import { verifyTrustedPublishing } from './verifyTrustedPublishing'

/**
 * The plugin state a registry verification runs against.
 */
export interface RegistryVerification {
  /** Reason the plugin is inactive, undefined when it is active */
  inactiveReason: string | undefined
  /** Whether an earlier stage already found no registry authentication */
  publishSkipped: boolean
  /** Name of the plugin whose plans are verified */
  pluginName: string
  /** Label naming the plugin in the verification's skip logs */
  label: string
}

/**
 * A publishable plan whose registry has no configured credentials.
 */
interface UnauthenticatedPlan {
  /** The plan whose registry has no configured credentials. */
  plan: CompleteReleasePlan

  /** The plan's resolved publish registry. */
  registry: string
}

/**
 * The outcome of verifying a registry plugin's publishable plans.
 */
export interface RegistryVerificationResult {
  /**
   * Whether the release's publish phase must be skipped because no
   * registry credentials authenticate at least one publishable plan.
   */
  publishSkipped: boolean
}

/**
 * Verify a registry plugin's publishable plans before anything is written.
 *
 * Skips when the plugin is inactive, no package workspace was found, or
 * the configure hook already found no registry authentication. Otherwise
 * verifies trusted publishing through the registry's token exchange,
 * verifies each publishable plan's publish permission against its
 * resolved registry, and fails or skips the release when a plan's registry
 * has no configured credentials at all — so an authentication failure
 * fails the release before manifests are bumped or the release commit is
 * created, and a multi-registry release never publishes some packages
 * before discovering that another package cannot authenticate.
 *
 * A strict release fails when a publishable plan has no registry
 * credentials and OIDC trusted publishing does not authenticate it. A
 * non-strict release warns and reports that its publish phase must be
 * skipped instead, so no package is published with a half-authenticated
 * release. The failure names the affected packages and registries, the
 * OIDC platform or version that blocks the environment's OIDC tokens when
 * one does, and the missing-authentication remedies for the detected
 * configuration.
 *
 * @param context Release context containing plans and logger
 * @param verification The plugin state the verification runs against
 * @returns The verification outcome, whose `publishSkipped` asks the
 * publish phase to skip
 * @throws If the registry rejects the trusted-publishing exchange,
 * definitively denies a plan's publish permission, or a strict release
 * has a publishable plan without registry credentials
 */
export async function verifyRegistryPublishing(
  context: ReleaseContext,
  verification: RegistryVerification
): Promise<RegistryVerificationResult> {
  if (verification.inactiveReason) {
    context.logger.debug(
      `${verification.label} plugin is inactive: ${verification.inactiveReason}`
    )

    return { publishSkipped: false }
  }

  if (!(await hasPackageManifest(context.cwd))) {
    context.logger.debug(
      `${verification.label} verification was skipped: no ${verification.label} workspace was found.`
    )

    return { publishSkipped: false }
  }

  if (verification.publishSkipped) {
    context.logger.debug(
      `${verification.label} verification was skipped: no registry authentication was found.`
    )

    return { publishSkipped: true }
  }

  const publishable = context.plans.filter((plan) =>
    isCompleteReleasePlan(plan, verification.pluginName)
  )

  if (publishable.length === 0) {
    return { publishSkipped: false }
  }

  const packageManager = await inspectVersionedPackageManager(context)

  const trustedPublishing = await verifyTrustedPublishing(
    context,
    publishable,
    packageManager,
    verification.pluginName
  )

  const verdicts = await verifyPublishAccess(
    context,
    publishable,
    packageManager,
    verification.pluginName,
    trustedPublishing
  )

  const unauthenticated: UnauthenticatedPlan[] = []

  for (const plan of publishable) {
    if (verdicts.get(plan) !== 'unauthenticated') {
      continue
    }

    const registry = await resolvePublishRegistry(
      context,
      plan.package,
      packageManager
    )

    unauthenticated.push({ plan, registry })
  }

  if (unauthenticated.length === 0) {
    return { publishSkipped: false }
  }

  return reportMissingRegistryAuth(context, packageManager, unauthenticated)
}

/**
 * Report publishable plans whose registries have no configured
 * credentials, failing a strict release or skipping a non-strict
 * release's publish phase.
 *
 * @param context Release context containing plans and logger
 * @param packageManager Information about the active package manager
 * @param unauthenticated The plans whose registries have no configured
 * credentials, with their resolved registries
 * @returns The verification outcome skipping the publish phase
 * @throws If the release is strict
 */
function reportMissingRegistryAuth(
  context: ReleaseContext,
  packageManager: PackageManagerInfo,
  unauthenticated: ReadonlyArray<UnauthenticatedPlan>
): RegistryVerificationResult {
  const targets = unauthenticated
    .map(
      ({ plan, registry }) =>
        `"${plan.package.name}@${plan.release.version}" (${registry})`
    )
    .join(', ')

  const ambientCredentialFile = packageManager.isYarnBerry
    ? '(".yarnrc.yml")'
    : '(".npmrc")'

  const oidcBlocker = packageManager.isYarnBerry
    ? describeYarnOidcVersionBlocker(packageManager, context.env)
    : describeCliOidcExchangeBlocker(packageManager, context.env)

  const blocker = oidcBlocker === undefined ? '' : ` ${oidcBlocker}`

  const remedies = formatMissingAuthRemedies(context, packageManager)

  const remedy = `set NPM_TOKEN or configure ambient registry credentials ${ambientCredentialFile} for each publish registry.${blocker}${remedies}`

  if (context.strict) {
    throw new Error(
      `No registry credentials are configured for ${targets} in strict mode: ${remedy}`
    )
  }

  const warningRemedy = remedy.charAt(0).toUpperCase() + remedy.slice(1)

  context.logger.warn(
    colors.yellow(
      `Packages will not be published: no registry credentials are configured for ${targets}. ${warningRemedy}`
    )
  )

  return { publishSkipped: true }
}
