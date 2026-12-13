// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import semver from 'semver'
import type { PackageManagerInfo } from './inspectPackageManager'
import {
  getTestedCredentialSource,
  getTokenInjectionFailure,
  type TestedCredentialSource,
} from './prepareAuth'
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
 * the registry, or the credential source the rejected lookup tested —
 * the injected `NPM_TOKEN`, the ambient registry credentials, or Yarn
 * Classic's environment registry token — instead of the generic
 * invalid-credentials message, so a skipped injection or a shadowed
 * token surfaces its own diagnosis, appends the pnpm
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
export async function credentialRejectionError(
  context: ReleaseContext,
  registry: string,
  error: unknown,
  packageManager?: Partial<PackageManagerInfo>
): Promise<Error> {
  const message =
    getTokenInjectionFailure(context, registry) ??
    describeTestedCredentialSource(
      context,
      getTestedCredentialSource(context, registry)
    ) ??
    INVALID_CREDENTIALS_MESSAGE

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

/**
 * Describe the credential source a rejected registry lookup tested.
 *
 * Names the credentials that actually failed — the injected `NPM_TOKEN`,
 * the ambient registry credentials, or Yarn Classic's environment
 * registry token — instead of the generic invalid-credentials message,
 * and mentions the configured `NPM_TOKEN` the ambient registry
 * credentials shadow, so a shadowed token surfaces its own diagnosis.
 *
 * @param context Release context carrying the tested source
 * @param source The tested credential source, when one was recorded
 * @returns The diagnosis for the tested credential source, or undefined
 * when no source was recorded
 */
function describeTestedCredentialSource(
  context: ReleaseContext,
  source: TestedCredentialSource | undefined
): string | undefined {
  if (source === 'injected') {
    return 'The injected NPM_TOKEN is invalid or expired.'
  }

  if (source === 'ambient') {
    return context.env.NPM_TOKEN?.trim()
      ? 'The ambient registry credentials are invalid or expired. They take precedence over the configured NPM_TOKEN.'
      : 'The ambient registry credentials are invalid or expired.'
  }

  if (source === 'yarn-classic-env') {
    return 'The YARN_AUTH_TOKEN or NPM_AUTH_TOKEN environment registry token is invalid or expired.'
  }

  return undefined
}
