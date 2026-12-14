// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { CompleteReleasePlan } from '@reelout/npm'
import { unpublishedPackagesMessage } from '@reelout/npm/unpublishedPackagesMessage'
import { expect, test } from 'vitest'

const plan = (name: string): CompleteReleasePlan => ({
  package: {
    provider: '@reelout/npm',
    name,
    version: '1.0.0',
    private: false,
    root: false,
    entry: false,
    dependencies: [],
    location: '.',
  },
  history: [],
  release: { type: 'minor', version: '1.1.0' },
})

test('names the failed and the unpublished packages', () => {
  expect(unpublishedPackagesMessage(plan('a'), [plan('b'), plan('c')])).toBe(
    'Packages "a", "b", "c" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )
})

test('returns undefined when no package remains unpublished', () => {
  expect(unpublishedPackagesMessage(plan('a'), [])).toBeUndefined()
})
