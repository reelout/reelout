// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CommitClassifier, ReleaseConfig, ReleaseType } from '#types'

/**
 * Normalize a commit classifier into a consistent function.
 *
 * Accepts `null`/`undefined` (returns no-op classifier), a function classifier,
 * or a config object mapping commit types to release types. Returns a classifier
 * function that maps commits to their corresponding release types. Object
 * entries must be arrays of commit types, and each commit type may only be
 * classified under a single release type.
 *
 * @param classifier Commit classifier config, function, or falsy value
 * @returns Normalized classifier function
 * @throws If an object classifier entry is not an array, or a commit type is
 * classified under more than one release type
 */
export function normalizeCommitClassifier(
  classifier: ReleaseConfig['classifier'] | null | undefined
): CommitClassifier {
  if (classifier == null) {
    return () => null
  }

  if (typeof classifier === 'function') {
    return classifier
  }

  const map = new Map<string, ReleaseType>()

  for (const [releaseType, commitTypes] of Object.entries(classifier)) {
    if (!Array.isArray(commitTypes)) {
      throw new Error(
        `The "${releaseType}" classifier entry must be an array of commit types.`
      )
    }

    for (const commitType of commitTypes) {
      const existing = map.get(commitType)

      if (existing !== undefined && existing !== releaseType) {
        throw new Error(
          `The "${commitType}" commit type is classified as both "${existing}" and "${releaseType}": classify each commit type under exactly one release type.`
        )
      }

      map.set(commitType, releaseType as ReleaseType)
    }
  }

  return (commit) => (commit.type ? map.get(commit.type) : null)
}
