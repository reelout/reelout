// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

const ALREADY_PUBLISHED_REJECTION_PATTERN = /already (?:exists|uploaded)/i

/**
 * Determine whether an error reports an already-published crate version.
 *
 * Matches the "crate version `<version>` is already uploaded" detail
 * crates.io responds with when a publish targets a version the registry
 * already holds, tolerating the "already exists" conflict phrasing other
 * registries use.
 *
 * @param error The error thrown by a publish command
 * @returns True when the error reports an already-published version,
 * otherwise false
 */
export function isAlreadyPublishedRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)

  return ALREADY_PUBLISHED_REJECTION_PATTERN.test(message)
}
