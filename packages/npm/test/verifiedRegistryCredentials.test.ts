// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  hasVerifiedRegistryCredentials,
  markVerifiedRegistryCredentials,
  warnValidatedRegistryAuthError,
} from '@reelout/npm'
import { expect, test } from 'vitest'
import { createMockContext, logger } from '../../../test/mock/context'

test('marks registry credentials as verified for the release', () => {
  const context = createMockContext()

  markVerifiedRegistryCredentials(context, 'https://registry.npmjs.org/')

  expect(
    hasVerifiedRegistryCredentials(context, 'https://registry.npmjs.org/')
  ).toBe(true)
})

test('reports unmarked registries as unverified', () => {
  const context = createMockContext()

  expect(
    hasVerifiedRegistryCredentials(context, 'https://registry.npmjs.org/')
  ).toBe(false)
})

test('scopes the verified credentials to one release context', () => {
  const first = createMockContext()
  const second = createMockContext()

  markVerifiedRegistryCredentials(first, 'https://registry.npmjs.org/')

  expect(
    hasVerifiedRegistryCredentials(first, 'https://registry.npmjs.org/')
  ).toBe(true)

  expect(
    hasVerifiedRegistryCredentials(second, 'https://registry.npmjs.org/')
  ).toBe(false)
})

test('matches the marked registry across equivalent URL forms', () => {
  const context = createMockContext()

  markVerifiedRegistryCredentials(context, 'https://registry.npmjs.org')

  expect(
    hasVerifiedRegistryCredentials(context, 'https://registry.npmjs.org/')
  ).toBe(true)
})

test('strips embedded credentials while matching registry URLs', () => {
  const context = createMockContext()

  markVerifiedRegistryCredentials(
    context,
    'https://user:token@registry.npmjs.org/'
  )

  expect(
    hasVerifiedRegistryCredentials(context, 'https://registry.npmjs.org/')
  ).toBe(true)
})

test('falls back to the raw registry string when it cannot be normalized', () => {
  const context = createMockContext()

  markVerifiedRegistryCredentials(context, 'not-a-url')

  expect(hasVerifiedRegistryCredentials(context, 'not-a-url')).toBe(true)
})

test('warns about an authentication error of a verified registry', () => {
  const context = createMockContext()

  markVerifiedRegistryCredentials(context, 'https://registry.npmjs.org/')

  expect(
    warnValidatedRegistryAuthError(
      context,
      'https://registry.npmjs.org/',
      'The verified registry answered with an authentication error.'
    )
  ).toBe(true)

  expect(
    logger.mock.calls.filter(
      ([message]) =>
        typeof message === 'string' &&
        message.includes(
          'The verified registry answered with an authentication error.'
        )
    )
  ).toHaveLength(1)
})

test('returns false without warning for an unverified registry', () => {
  const context = createMockContext()

  expect(
    warnValidatedRegistryAuthError(
      context,
      'https://registry.npmjs.org/',
      'The verified registry answered with an authentication error.'
    )
  ).toBe(false)

  expect(logger.mock.calls).toHaveLength(0)
})
