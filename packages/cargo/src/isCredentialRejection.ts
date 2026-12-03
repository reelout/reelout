// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/**
 * Match the 401 and 403 error shapes cargo reports when a registry
 * refuses its credentials.
 */
const CREDENTIAL_REJECTION_PATTERNS: RegExp[] = [
  /\(status 40[13]\b/i,
  /failed to get a 200 OK response, got 40[13]\b/i,
  /failed to get successful HTTP response from [^\n]*got 40[13]\b/i,
]

/**
 * Determine whether an error rejects a `cargo publish` because the
 * registry refused its credentials.
 *
 * Matches the HTTP 401 and 403 failures the `cargo publish` command
 * reports, in every shape the cargo clients render them: the "the
 * remote server responded with an error (status 401)" and "(status
 * 403)" details of registry rejections, which older cargo versions
 * spell with the status reason, and the "failed to get a 200 OK
 * response, got 401" and "failed to get successful HTTP response
 * from `url`, got 401" phrasings of unsuccessful responses without a
 * JSON error body. The crates.io client of the publish command emits
 * the first two shapes verbatim from cargo 1.66 through at least
 * 1.100, and cargo's sparse-index HTTP remote renders the third, so
 * its pattern keeps the classifier's coverage complete.
 * A trusted-publishing publish token that expired mid-release surfaces
 * exactly this way: the session renews the token once and retries the
 * publish. Other statuses keep their original meaning: 400 reports a
 * malformed publish, 404 a missing crate, and 500 a broken registry,
 * none of which a fresh token fixes.
 *
 * @param error The error thrown by a publish command
 * @returns True when the error reports refused credentials, otherwise
 * false
 */
export function isCredentialRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)

  return CREDENTIAL_REJECTION_PATTERNS.some((pattern) => pattern.test(message))
}
