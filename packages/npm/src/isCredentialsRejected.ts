// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { formatError } from '@reelout/core'

/**
 * Match registry errors that report rejected credentials.
 *
 * Yarn Berry answers a rejected token with `Invalid authentication`, a
 * missing token with `No authentication configured for request`, and a
 * wrong one-time password with `Invalid OTP token`, so those phrases join
 * the npm and pnpm rejection codes.
 */
const AUTH_REJECTED_PATTERN =
  /E401|ENEEDAUTH|401 Unauthorized|Response Code: 401|Unable to authenticate|not logged in|ERR_PNPM_WHOAMI_UNAUTHORIZED|Failed to find the current user: 401|Invalid authentication|No authentication configured for request|Invalid OTP token/i

/**
 * Match `whoami` errors that report rejected credentials beyond the shared
 * rejection phrases.
 *
 * Plain `403` statuses must stay out of the shared pattern, because
 * registries such as GitLab's npm registry also answer a missing package
 * with `403`, which a metadata lookup must treat as inconclusive. GitHub
 * Packages answers an under-scoped token with `E403`, pnpm reports it as
 * `Failed to find the current user: 403`, and Yarn Berry reports a
 * forbidden request as `Response Code: 403` and expired credentials as a
 * failed authentication.
 */
const WHOAMI_REJECTED_PATTERN =
  /E403|403 Forbidden|Response Code: 403|Failed to find the current user: 403|Authentication failed - your credentials may have expired/i

/**
 * Determine whether an error reports that the registry rejected the
 * configured credentials.
 *
 * Matches the error codes and phrases registries and package managers emit
 * for missing or invalid credentials, so credential rejections can be told
 * apart from unreachable registries and unrelated command failures.
 *
 * @param error The error from a failed registry command
 * @returns True when the error reports rejected credentials
 */
export function isCredentialsRejected(error: unknown): boolean {
  return AUTH_REJECTED_PATTERN.test(String(formatError(error)))
}

/**
 * Determine whether an error reports that the registry rejected the
 * configured credentials of an authenticated request.
 *
 * Matches every shared rejection phrase and the plain `403` and
 * expired-credential phrases that only an authenticated request — a
 * `whoami`, or a metadata request or version probe of a registry whose
 * credentials the release validated — can safely treat as a credential
 * rejection, because an unvalidated request must keep classifying a
 * bare `403` as inconclusive.
 *
 * @param error The error from a failed registry command
 * @returns True when the error reports rejected credentials
 */
export function isWhoamiRejected(error: unknown): boolean {
  return (
    isCredentialsRejected(error) ||
    WHOAMI_REJECTED_PATTERN.test(String(formatError(error)))
  )
}
