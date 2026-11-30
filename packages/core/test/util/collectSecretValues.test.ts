// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { collectSecretValues } from '@reelout/core'
import { expect, test } from 'vitest'

test('collects redactable secret environment values longest first', () => {
  const values = collectSecretValues({
    NPM_TOKEN: 'mock-registry-token-value',
    CARGO_REGISTRY_TOKEN: 'prefix-mock-registry-token-value-suffix',
    GITHUB_TOKEN: 'short',
    GITLAB_TOKEN: 'mock-registry-token-value',
    BUILD_LABEL: 'release-2026.11.30',
  })

  expect(values).toEqual([
    'prefix-mock-registry-token-value-suffix',
    'mock-registry-token-value',
  ])
})
