// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import semver from 'semver'
import type { PackageManagerInfo } from './inspectPackageManager'
import { getTokenInjectionFailure } from './prepareAuth'
import { resolvePnpmVersion } from './resolveActiveCliVersion'

/**
 * Report that the registry credentials are invalid or expired.
 */
export const INVALID_CREDENTIALS_MESSAGE =
  'NPM_TOKEN or ambient registry credentials are invalid or expired.'

/**
 * Hint appended to a rejected-credentials diagnosis for pnpm releases
 * whose configuration reads diverge from the credential detection.
 *
 * The credential detection models pnpm's ambient credentials through
 * npm's configuration semantics, which pnpm 11 and newer read more
 * narrowly, so a rejection may stem from the divergence rather than
 * from the token itself.
 */
const PNPM_CREDENTIAL_READING_HINT =
  'pnpm 11 and newer read registry configuration more narrowly than this detection: they no longer read npm\'s global configuration file, and pnpm 11.6 and newer no longer expand ${ENV} placeholders in a project ".npmrc", so credentials detected through either may not reach the publish. Configure the token in a user or project ".npmrc" directly, or set NPM_TOKEN.'

/**
 * Build the error for a registry lookup that rejected the configured
 * credentials.
 *
 * Reports the recorded reason the `NPM_TOKEN` could not be injected for
 * the registry instead of the generic invalid-credentials message, so a
 * skipped injection surfaces its own diagnosis, appends the pnpm
 * configuration-reading hint for a pnpm 11 or newer release without an
 * `NPM_TOKEN` whose rejected lookup ran through the pnpm CLI, and
 * carries the rejected lookup's error as the cause.
 *
 * @param context Release context carrying the injection state
 * @param registry Registry URL the rejected lookup ran against
 * @param error The error from the rejected lookup
 * @param packageManager Information about the active package manager,
 * whose pnpm releases receive the configuration-reading hint; omit it
 * for lookups the pnpm CLI did not run
 * @returns A promise resolving to the error reporting the rejected
 * credentials
 */
export async function credentialsRejectedError(
  context: ReleaseContext,
  registry: string,
  error: unknown,
  packageManager?: Partial<PackageManagerInfo>
): Promise<Error> {
  const message =
    getTokenInjectionFailure(context, registry) ?? INVALID_CREDENTIALS_MESSAGE

  if (packageManager?.isPnpm && !context.env.NPM_TOKEN?.trim()) {
    const version =
      packageManager.version ?? (await resolvePnpmVersion(context))

    if (version !== undefined && semver.gte(version, '11.0.0')) {
      return new Error(`${message} ${PNPM_CREDENTIAL_READING_HINT}`, {
        cause: error,
      })
    }
  }

  return new Error(message, { cause: error })
}
