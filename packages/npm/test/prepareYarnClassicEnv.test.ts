// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import { prepareYarnClassicEnv } from '@reelout/npm'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const loadConfig = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/loadConfig'), () => ({
  loadConfig,
}))

const NPMJS = 'https://registry.npmjs.org/'

const pkg = { location: '/repo', name: 'a' }

beforeEach(() => {
  vi.resetAllMocks()
})

test('maps the Yarn Classic environment token onto the npm configuration key', async () => {
  const context = createMockContext()

  context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

  loadConfig.mockResolvedValue({
    getCredentialsByURI: () => undefined,
  })

  const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

  expect(env).toMatchObject({
    'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
  })
})

test('maps the NPM_AUTH_TOKEN fallback when Yarn Classic carries no YARN_AUTH_TOKEN', async () => {
  const context = createMockContext()

  context.env = { NPM_AUTH_TOKEN: 'mock-npm-auth-token' }

  loadConfig.mockResolvedValue({
    getCredentialsByURI: () => undefined,
  })

  const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

  expect(env).toMatchObject({
    'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-auth-token',
  })
})

test('returns undefined when the npm configuration already authenticates the registry', async () => {
  const context = createMockContext()

  context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

  loadConfig.mockResolvedValue({
    getCredentialsByURI: () => ({ token: 'configured-token' }),
  })

  expect(await prepareYarnClassicEnv(context, pkg, NPMJS)).toBeUndefined()
})

test('returns undefined when the npm configuration carries basic credentials', async () => {
  const context = createMockContext()

  context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

  loadConfig.mockResolvedValue({
    getCredentialsByURI: () => ({ auth: 'dXNlcjpwYXNz' }),
  })

  expect(await prepareYarnClassicEnv(context, pkg, NPMJS)).toBeUndefined()
})

test('still maps the token when the npm configuration cannot be loaded', async () => {
  const context = createMockContext()

  context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

  loadConfig.mockRejectedValue(new Error('The npm CLI could not be resolved.'))

  const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

  expect(env).toMatchObject({
    'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
  })
})
