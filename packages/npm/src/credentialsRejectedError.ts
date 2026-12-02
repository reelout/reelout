// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { getTokenInjectionFailure } from './prepareAuth'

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
