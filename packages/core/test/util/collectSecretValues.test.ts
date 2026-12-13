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

test('collects npm and yarn registry token environment values', () => {
  const values = collectSecretValues({
    NPM_ID_TOKEN: 'mock-identity-token-value',
    NPM_AUTH_TOKEN: 'mock-auth-token-value',
    YARN_NPM_AUTH_TOKEN: 'mock-yarn-auth-token-value',
    YARN_AUTH_TOKEN: 'mock-yarn-classic-token-value',
  })

  expect(values).toEqual([
    'mock-yarn-classic-token-value',
    'mock-yarn-auth-token-value',
    'mock-identity-token-value',
    'mock-auth-token-value',
  ])
})
