// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import {
  credentialsRejectedError,
  INVALID_CREDENTIALS_MESSAGE,
  type PackageManagerInfo,
} from '@reelout/npm'
import { beforeEach, expect, test, vi } from 'vitest'
import { context, createMockContext } from '../../../test/mock/context'

const getPackageManagerFullVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/getPackageManagerFullVersion'), () => ({
  getPackageManagerFullVersion,
}))

const NPMJS = 'https://registry.npmjs.org/'

const HINT_MARKER = 'pnpm 11 and newer read registry configuration'

const pnpmPackageManager = (version?: string): PackageManagerInfo => ({
  name: 'pnpm',
  isNpm: false,
  isPnpm: true,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
  ...(version === undefined ? {} : { version }),
})

const npmPackageManager = (version?: string): PackageManagerInfo => ({
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
  ...(version === undefined ? {} : { version }),
})

beforeEach(() => {
  vi.resetAllMocks()
})

test('appends the pnpm configuration-reading hint for a pnpm 11 release without an NPM_TOKEN', async () => {
  const cause = new Error('registry rejected the credentials')

  const error = await credentialsRejectedError(
    context,
    NPMJS,
    cause,
    pnpmPackageManager('11.0.0')
  )

  expect(error.message).toContain(INVALID_CREDENTIALS_MESSAGE)
  expect(error.message).toContain(HINT_MARKER)
  expect(error.cause).toBe(cause)
})

test('reports the plain invalid-credentials message for an npm release', async () => {
  const cause = new Error('registry rejected the credentials')

  const error = await credentialsRejectedError(
    context,
    NPMJS,
    cause,
    npmPackageManager('11.5.1')
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
  expect(error.cause).toBe(cause)
})

test('reports the plain invalid-credentials message for a pnpm release older than 11', async () => {
  const error = await credentialsRejectedError(
    context,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager('10.17.0')
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
})

test('reports the plain invalid-credentials message for a pnpm 11 release carrying an NPM_TOKEN', async () => {
  context.env = { NPM_TOKEN: 'mock-registry-token' }

  const error = await credentialsRejectedError(
    context,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager('11.0.0')
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
})

test('appends the hint for a pnpm 11 release with a whitespace-only NPM_TOKEN', async () => {
  context.env = { NPM_TOKEN: '   ' }

  const error = await credentialsRejectedError(
    context,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager('11.0.0')
  )

  expect(error.message).toContain(HINT_MARKER)
})

test('reports the plain invalid-credentials message without package manager information', async () => {
  const cause = new Error('registry rejected the credentials')

  const error = await credentialsRejectedError(context, NPMJS, cause)

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
  expect(error.cause).toBe(cause)
})

test('resolves the pnpm version to append the hint', async () => {
  getPackageManagerFullVersion.mockResolvedValue('11.1.0')

  const local = createMockContext()

  const error = await credentialsRejectedError(
    local,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager()
  )

  expect(getPackageManagerFullVersion).toHaveBeenCalledTimes(1)
  expect(error.message).toContain(HINT_MARKER)
})

test('reports the plain invalid-credentials message when the pnpm version cannot be resolved', async () => {
  getPackageManagerFullVersion.mockResolvedValue(undefined)

  const local = createMockContext()

  const error = await credentialsRejectedError(
    local,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager()
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
})
