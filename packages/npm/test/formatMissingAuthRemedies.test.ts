// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { formatMissingAuthRemedies } from '@reelout/npm'
import { expect, test } from 'vitest'

test('formats the missing-credentials remedies with a leading space', () => {
  expect(
    formatMissingAuthRemedies(
      { env: { NODE_AUTH_TOKEN: 'mock-node-auth-token' } },
      { isNpm: true }
    )
  ).toBe(
    ' NODE_AUTH_TOKEN was detected, but ReelOut reads NPM_TOKEN: set NPM_TOKEN to its value to authenticate the release.'
  )
})

test('formats an empty suffix when no missing-credentials remedies apply', () => {
  expect(formatMissingAuthRemedies({ env: {} }, { isNpm: true })).toBe('')
})
