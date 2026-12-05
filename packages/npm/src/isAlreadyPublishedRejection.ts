// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

const ALREADY_PUBLISHED_REJECTION_PATTERN =
  /EPUBLISHCONFLICT|publish over|previously published/i

/**
 * Determine whether an error reports an already-published version.
 *
 * Matches the conflict markers used across npm-compatible registries and
 * package managers: npm's `EPUBLISHCONFLICT` error code and the "cannot
 * publish over the previously published versions" wording shared by npm,
 * pnpm, and Yarn.
 *
 * @param error The error thrown by a publish command
 * @returns True when the error reports an already-published version,
 * otherwise false
 */
export function isAlreadyPublishedRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)

  return ALREADY_PUBLISHED_REJECTION_PATTERN.test(message)
}
