// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  getTrustedPublishingToken,
  storeTrustedPublishingToken,
  trustedPublishingTokenEnv,
} from '@reelout/npm'
import { expect, test } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

test('stores and resolves a trusted-publishing token per package and context', () => {
  const context = createMockContext()

  storeTrustedPublishingToken(context, 'a', 'token-a', undefined)
  storeTrustedPublishingToken(context, 'b', 'token-b', undefined)

  expect(getTrustedPublishingToken(context, 'a')).toBe('token-a')
  expect(getTrustedPublishingToken(context, 'b')).toBe('token-b')
  expect(getTrustedPublishingToken(createMockContext(), 'a')).toBeUndefined()
  expect(getTrustedPublishingToken(context, undefined)).toBeUndefined()
})

test('drops an expired trusted-publishing token', () => {
  const context = createMockContext()

  storeTrustedPublishingToken(context, 'a', 'token', Date.now() - 1)

  expect(getTrustedPublishingToken(context, 'a')).toBeUndefined()
})

test('builds npm URL-scoped credential environment for a stored token', () => {
  const context = createMockContext()

  storeTrustedPublishingToken(context, 'a', 'token', undefined)

  expect(
    trustedPublishingTokenEnv(
      context,
      { name: 'a' },
      { isNpm: true, name: 'npm' },
      'https://registry.npmjs.org/'
    )
  ).toEqual({
    'npm_config_//registry.npmjs.org/:_authToken': 'token',
    NPM_TOKEN: 'token',
  })
})

test('builds both pnpm credential channels for a stored token', () => {
  const context = createMockContext()

  storeTrustedPublishingToken(context, 'a', 'token', undefined)

  expect(
    trustedPublishingTokenEnv(
      context,
      { name: 'a' },
      { isPnpm: true, name: 'pnpm' },
      'https://registry.npmjs.org/'
    )
  ).toEqual({
    'npm_config_//registry.npmjs.org/:_authToken': 'token',
    'pnpm_config_//registry.npmjs.org/:_authToken': 'token',
    NPM_TOKEN: 'token',
  })
})

test('builds the Yarn Berry environment for a stored token', () => {
  const context = createMockContext()

  storeTrustedPublishingToken(context, 'a', 'token', undefined)

  expect(
    trustedPublishingTokenEnv(
      context,
      { name: 'a' },
      { isYarnBerry: true, name: 'yarn' },
      'https://registry.yarnpkg.com/'
    )
  ).toEqual({ YARN_NPM_AUTH_TOKEN: 'token', NPM_TOKEN: 'token' })
})

test('never builds an environment for Yarn Classic or without a token', () => {
  const context = createMockContext()

  storeTrustedPublishingToken(context, 'a', 'token', undefined)

  expect(
    trustedPublishingTokenEnv(
      context,
      { name: 'a' },
      { isYarnClassic: true, name: 'yarn' },
      'https://registry.npmjs.org/'
    )
  ).toBeUndefined()

  expect(
    trustedPublishingTokenEnv(
      context,
      { name: 'missing' },
      { isNpm: true, name: 'npm' },
      'https://registry.npmjs.org/'
    )
  ).toBeUndefined()
})
