// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CompleteReleasePlan } from './isCompleteReleasePlan'
import type { SparseIndexClient } from './sparseIndex'

/**
 * Assert that every planned crate already exists in the sparse index.
 *
 * Trusted-publishing tokens cannot create new crates — crates.io
 * rejects them with "Trusted Publishing tokens do not support creating
 * new crates" — so a trusted-publishing release fails fast, before any
 * token exchange, when a planned crate is absent from the index. The
 * error lists the missing crates, which must be published manually
 * with a registry token first. Reads reuse the shared index client's
 * cache.
 *
 * @param plans The complete release plans whose crates are checked
 * @param index The shared sparse index client
 * @returns A promise that resolves when every planned crate exists
 * @throws If a planned crate is absent from the sparse index, or the
 * index could not be read
 */
export async function assertExistingCrates(
  plans: readonly CompleteReleasePlan[],
  index: SparseIndexClient
): Promise<void> {
  const newCrates: string[] = []

  const seen = new Set<string>()

  for (const plan of plans) {
    const name = plan.package.name

    if (seen.has(name)) {
      continue
    }

    seen.add(name)

    const records = await index.getRecords(name)

    if (records.status === 'absent') {
      newCrates.push(name)
    }
  }

  if (newCrates.length === 0) {
    return
  }

  const quotedCrates = newCrates.map((name) => `"${name}"`).join(', ')

  const crateNoun = newCrates.length === 1 ? 'crate' : 'crates'

  const demonstrative = newCrates.length === 1 ? 'this crate' : 'these crates'

  throw new Error(
    `Trusted publishing cannot create the new ${crateNoun} ${quotedCrates}: crates.io rejects trusted-publishing tokens for new crates ("Trusted Publishing tokens do not support creating new crates"). Publish ${demonstrative} manually with a registry token first, then retry the release.`
  )
}
