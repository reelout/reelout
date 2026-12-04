// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  collectSecretValues,
  registerSecretValues,
  resetRegisteredSecretValues,
} from '@reelout/core'
import { beforeEach, expect, test } from 'vitest'

beforeEach(() => {
  resetRegisteredSecretValues()
})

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
  })

  expect(values).toEqual([
    'mock-yarn-auth-token-value',
    'mock-identity-token-value',
    'mock-auth-token-value',
  ])
})

test('collects registered credential values alongside the environment values', () => {
  registerSecretValues('file-resolved-registry-token-value')

  const values = collectSecretValues({
    NPM_TOKEN: 'env-registry-token-value',
  })

  expect(values).toEqual([
    'file-resolved-registry-token-value',
    'env-registry-token-value',
  ])
})

test('skips short, blank, and undefined registered values', () => {
  registerSecretValues(
    'short',
    '   ',
    undefined,
    'valid-registered-token-value'
  )

  expect(collectSecretValues({})).toEqual(['valid-registered-token-value'])
})

test('trims registered values before collecting them', () => {
  registerSecretValues('  padded-registry-token-value  ')

  expect(collectSecretValues({})).toEqual(['padded-registry-token-value'])
})

test('forgets registered values on reset', () => {
  registerSecretValues('file-resolved-registry-token-value')

  resetRegisteredSecretValues()

  expect(collectSecretValues({})).toEqual([])
})
