// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { redactSecrets, registerSecretValue } from '@reelout/core'
import { expect, test } from 'vitest'

test('redacts the password segment of credential-bearing URLs, keeping the username', () => {
  const redacted = redactSecrets(
    "fatal: unable to access 'https://x-access-token:ghp_0123456789abcdefghijklmnopqrstuvwxyz@github.com/owner/repo.git/'",
    {}
  )

  expect(redacted).toBe(
    "fatal: unable to access 'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'"
  )
})

test('keeps URLs without a password segment intact', () => {
  expect(redactSecrets('https://github.com/owner/repo.git', {})).toBe(
    'https://github.com/owner/repo.git'
  )
})

test('redacts URL passwords when the username is empty', () => {
  const redacted = redactSecrets(
    "cloning 'https://:mock-registry-token-value@github.com/owner/repo.git/'",
    {}
  )

  expect(redacted).toBe(
    "cloning 'https://:[REDACTED]@github.com/owner/repo.git/'"
  )
})

test('redacts known token prefixes with long tails', () => {
  const redacted = redactSecrets(
    [
      'ghp_0123456789abcdefghijklmnopqrstuvwxyz',
      'github_pat_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
      'glpat-0123456789abcdefghijk',
      'npm_0123456789abcdefghijklmnop',
    ].join(' '),
    {}
  )

  expect(redacted).toBe('[REDACTED] [REDACTED] [REDACTED] [REDACTED]')
})

test('fully redacts fine-grained GitHub tokens with underscore-separated segments', () => {
  const token =
    'github_pat_11ABCDEFGHIJKLMNOPQRST_49ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzghijk'

  expect(redactSecrets(`Authorization: ${token}`, {})).toBe(
    'Authorization: [REDACTED]'
  )
})

test('keeps short prefix lookalikes intact', () => {
  const text = 'npm_publish.js ghp_short npm_abc'

  expect(redactSecrets(text, {})).toBe(text)
})

test('redacts token prefixes preceded by an underscore', () => {
  const redacted = redactSecrets(
    [
      `x_github_pat_${'A'.repeat(22)}_${'B'.repeat(59)}`,
      `x_ghp_${'a'.repeat(36)}`,
    ].join(' '),
    {}
  )

  expect(redacted).toBe('x_[REDACTED] x_[REDACTED]')
})

test('keeps token prefixes preceded by a letter intact', () => {
  const text = `valueghp_${'a'.repeat(36)}`

  expect(redactSecrets(text, {})).toBe(text)
})

test('redacts values of secret environment entries', () => {
  const redacted = redactSecrets('publish failed: mock-registry-token-value', {
    CARGO_REGISTRY_TOKEN: 'mock-registry-token-value',
  })

  expect(redacted).toBe('publish failed: [REDACTED]')
})

test('matches secret environment keys case-insensitively', () => {
  const redacted = redactSecrets('auth failed: mock-github-token', {
    github_token: 'mock-github-token',
  })

  expect(redacted).toBe('auth failed: [REDACTED]')
})

test('replaces every occurrence of a secret value', () => {
  const redacted = redactSecrets(
    'a mock-registry-token-value b mock-registry-token-value c',
    { CARGO_REGISTRY_TOKEN: 'mock-registry-token-value' }
  )

  expect(redacted).toBe('a [REDACTED] b [REDACTED] c')
})

test('leaves secret values shorter than eight characters unredacted', () => {
  const text = 'NPM_TOKEN=short GITHUB_TOKEN=token'

  expect(
    redactSecrets(text, { NPM_TOKEN: 'short', GITHUB_TOKEN: 'token' })
  ).toBe(text)
})

test('skips whitespace-only secret values', () => {
  const text = 'plain output'

  expect(redactSecrets(text, { NPM_TOKEN: '   ' })).toBe(text)
})

test('keeps values of non-secret environment entries intact', () => {
  const text = 'release-2026.11.30'

  expect(redactSecrets(text, { BUILD_LABEL: 'release-2026.11.30' })).toBe(text)
})

test('redacts secret values containing regular-expression metacharacters', () => {
  const redacted = redactSecrets('failed with tok$en.*[]value', {
    NPM_TOKEN: 'tok$en.*[]value',
  })

  expect(redacted).toBe('failed with [REDACTED]')
})

test('leaves already redacted text unchanged', () => {
  const env = { NPM_TOKEN: 'mock-registry-token-value' }
  const text =
    "unable to access 'https://x-access-token:mock-registry-token-value@github.com/owner/repo.git/'"
  const once = redactSecrets(text, env)

  expect(redactSecrets(once, env)).toBe(once)
})

test('redacts nested secret values longest first', () => {
  const redacted = redactSecrets(
    'auth failed: prefix-mock-registry-token-value-suffix',
    {
      NPM_TOKEN: 'mock-registry-token-value',
      CARGO_REGISTRY_TOKEN: 'prefix-mock-registry-token-value-suffix',
    }
  )

  expect(redacted).toBe('auth failed: [REDACTED]')
})

test('redacts registered configuration-file credential values', () => {
  registerSecretValue('mock-config-file-token-value')

  expect(
    redactSecrets('registry echoed: mock-config-file-token-value', {})
  ).toBe('registry echoed: [REDACTED]')
})
