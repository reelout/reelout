// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import { execCommand } from '@reelout/core'
import {
  hasAuth,
  hasOIDCAuth,
  prefersConfiguredYarnAuth,
  usesYarnOidcTrustedPublishing,
} from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import { inspectVersionedPackageManager } from './inspectVersionedPackageManager'
import { isAuthenticatedRequestRejected } from './isCredentialsRejected'
import { getTokenInjectionFailure, prepareAuth, type Env } from './prepareAuth'
import { resolvePublishRegistry } from './resolvePublishRegistry'
import { markVerifiedRegistryCredentials } from './verifiedRegistryCredentials'

/**
 * Report that the registry credentials are invalid or expired.
 */
export const INVALID_CREDENTIALS_MESSAGE =
  'NPM_TOKEN or ambient registry credentials are invalid or expired.'

/**
 * Build the error for a registry lookup that rejected the configured
 * credentials.
 *
 * Reports the recorded reason the `NPM_TOKEN` could not be injected for
 * the registry instead of the generic invalid-credentials message, so a
 * skipped injection surfaces its own diagnosis, and carries the rejected
 * lookup's error as the cause.
 *
 * @param context Release context carrying the injection state
 * @param registry Registry URL the rejected lookup ran against
 * @param error The error from the rejected lookup
 * @returns The error reporting the rejected credentials
 */
export function credentialsRejectedError(
  context: ReleaseContext,
  registry: string,
  error: unknown
): Error {
  return new Error(
    getTokenInjectionFailure(context, registry) ?? INVALID_CREDENTIALS_MESSAGE,
    { cause: error }
  )
}

/**
 * The kind of registry authentication detected for a release.
 *
 * - `none`: no registry credentials are configured.
 * - `oidc`: OIDC environment tokens are present.
 * - `token`: `NPM_TOKEN` or ambient registry credentials are present.
 */
export type AuthKind = 'none' | 'oidc' | 'token'

/**
 * Describe the remedies for a release without registry credentials.
 *
 * Reports the configuration a release without registry credentials
 * plausibly carries, so the missing-credentials failure names what to
 * change: a `NODE_AUTH_TOKEN` environment variable — GitHub Actions'
 * convention for npm publishing, which the release does not read in
 * favor of `NPM_TOKEN` — and OIDC environment tokens under Yarn
 * Classic, whose registry offers no OIDC exchange for Yarn Classic's
 * publish command.
 *
 * @param context Release context containing environment variables
 * @param packageManager Information about the active package manager
 * @returns Remedies for the detected configuration, empty when none apply
 */
export function describeMissingAuthRemedies(
  context: Pick<ReleaseContext, 'env'>,
  packageManager: Partial<PackageManagerInfo>
): string[] {
  const remedies: string[] = []

  if (context.env.NODE_AUTH_TOKEN?.trim()) {
    remedies.push(
      'NODE_AUTH_TOKEN was detected, but ReelOut reads NPM_TOKEN: set NPM_TOKEN to its value to authenticate the release.'
    )
  }

  if (packageManager.isYarnClassic && hasOIDCAuth(context.env)) {
    remedies.push(
      'OIDC environment tokens cannot publish with Yarn Classic: publish with Yarn Berry 4.11.0 or newer (4.15.0 or newer on CircleCI), or provide NPM_TOKEN or ambient ".npmrc" registry credentials.'
    )
  }

  return remedies
}

/**
 * Format the missing-credentials remedies for appending to a failure
 * message.
 *
 * Joins the remedies `describeMissingAuthRemedies` reports with a
 * leading space, so appending the result to a message adds the
 * remedies and leaves the message unchanged when none apply.
 *
 * @param context Release context containing environment variables
 * @param packageManager Information about the active package manager
 * @returns The formatted remedies, empty when none apply
 */
export function describeMissingAuthRemedySuffix(
  context: Pick<ReleaseContext, 'env'>,
  packageManager: Partial<PackageManagerInfo>
): string {
  const remedies = describeMissingAuthRemedies(context, packageManager)

  return remedies.length > 0 ? ` ${remedies.join(' ')}` : ''
}

/**
 * Verify that registry authentication is available for a release.
 *
 * Classifies the configured authentication as `oidc` when the release
 * publishes with OIDC environment tokens — npm and pnpm releases
 * whenever the tokens exist, mirroring their OIDC-first preference, and
 * Yarn Berry releases only when a supported CI platform issued them, the
 * resolved Yarn release is 4.11.0 or newer — 4.15.0 or newer on
 * CircleCI, whose OIDC publish support Yarn added later — and no
 * ambient registry credentials take precedence — `token` when
 * `NPM_TOKEN` or ambient registry credentials exist, and `none` when no
 * credentials are configured. Yarn Classic releases never classify as
 * `oidc`: the registry offers no OIDC exchange for Yarn Classic, so their
 * OIDC environment tokens are ignored and token-shaped credentials decide.
 * Token-shaped credentials are validated with a `whoami` pre-flight
 * against the publish registry so expired tokens fail before packages
 * are published, reporting rejected credentials as invalid, missing
 * package manager executables as a command failure, and other failures
 * as an unreachable registry; OIDC tokens are trusted without
 * verification.
 *
 * The `oidc` classification is deliberately registry-agnostic.
 * Verification runs before packages are discovered, and a release may
 * publish to several registries, so no single registry could gate the
 * classification; whether OIDC trusted publishing applies to a package
 * is decided later, once its plans and publish registries are known.
 *
 * @param context Release context containing environment and working directory
 * @param packageManager Information about the active package manager, inspected from the working directory when omitted
 * @returns The detected authentication kind
 */
export async function verifyAuth(
  context: ReleaseContext,
  packageManager?: PackageManagerInfo
): Promise<AuthKind> {
  const rootPackage: Pick<Package, 'location' | 'name'> = {
    location: '.',
    name: '',
  }

  const manager =
    packageManager ?? (await inspectVersionedPackageManager(context))

  if (manager.isYarnBerry) {
    if (
      usesYarnOidcTrustedPublishing(manager, context.env) &&
      !(await prefersConfiguredYarnAuth(context, rootPackage, manager))
    ) {
      return 'oidc'
    }
  } else if (!manager.isYarn && hasOIDCAuth(context.env)) {
    return 'oidc'
  }

  if (context.env.NPM_TOKEN?.trim()) {
    await using env = await prepareAuth(context, rootPackage, manager)

    await assertRegistryAuth(context, rootPackage, manager, env)

    return 'token'
  }

  if (await hasAuth(context, rootPackage, manager)) {
    await assertRegistryAuth(context, rootPackage, manager)

    return 'token'
  }

  return 'none'
}

/**
 * Report that the publish registry could not be reached to verify
 * credentials.
 *
 * @param registry The publish registry that could not be reached
 * @returns The unreachable-registry error message
 */
function registryUnreachableMessage(registry: string): string {
  return `The publish registry "${registry}" could not be reached to verify credentials.`
}

/**
 * Confirm registry credentials by querying the authenticated registry user.
 *
 * Runs the package manager's `whoami` command against the publish registry
 * and classifies failures: rejections that report invalid or expired
 * credentials are rethrown naming the invalid credentials — or naming the
 * recorded reason the token injection was skipped, when the release
 * configuration kept the token from being injected — a missing
 * package manager executable is rethrown naming the command, and any
 * other failure is rethrown naming the unreachable registry, so a network
 * outage is not misreported as a credentials problem. A successful
 * validation is recorded for the release, so later registry lookups can
 * tell that registry's authentication errors for missing packages apart
 * from rejected credentials.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @param packageManager Information about the active package manager
 * @param env Prepared authentication environment, if credentials were injected
 * @returns A promise that resolves when the registry accepts the credentials
 * @throws If the `whoami` command fails, carrying the original error as the cause
 */
async function assertRegistryAuth(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>,
  packageManager: Partial<PackageManagerInfo>,
  env?: Env
): Promise<void> {
  const registry = await resolvePublishRegistry(context, pkg, packageManager)

  const command = packageManager.isYarnBerry
    ? 'yarn'
    : packageManager.isPnpm
      ? 'pnpm'
      : 'npm'

  try {
    if (packageManager.isYarnBerry) {
      await execCommand(command, ['npm', 'whoami', '--publish'], {
        cwd: context.cwd,
        env: { ...context.env, ...env },
        signal: context.signal,
      })

      markVerifiedRegistryCredentials(context, registry)

      return
    }

    await execCommand(command, ['whoami', '--registry', registry], {
      cwd: context.cwd,
      env: { ...context.env, ...env },
      signal: context.signal,
    })
  } catch (error) {
    if (isAuthenticatedRequestRejected(error)) {
      throw credentialsRejectedError(context, registry, error)
    }

    if (isCommandNotFound(error)) {
      throw new Error(
        `The "${command}" command could not be run to verify credentials.`,
        { cause: error }
      )
    }

    throw new Error(registryUnreachableMessage(registry), { cause: error })
  }

  markVerifiedRegistryCredentials(context, registry)
}

/**
 * Determine whether a `whoami` failure reports a missing package manager
 * executable.
 *
 * Detects the `ENOENT` error code Node reports when the spawned executable
 * does not exist, which is a local installation problem rather than a
 * registry or credentials problem.
 *
 * @param error The `whoami` failure to classify
 * @returns True when the package manager executable is missing
 */
function isCommandNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}
