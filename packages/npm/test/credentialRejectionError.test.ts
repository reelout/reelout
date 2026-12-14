// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import {
  credentialRejectionError,
  INVALID_CREDENTIALS_MESSAGE,
  markAmbientCredentialPlaceholder,
  markTestedCredentialSource,
  type PackageManagerInfo,
} from '@reelout/npm'
import { beforeEach, expect, test, vi } from 'vitest'
import { context, createMockContext } from '../../../test/mock/context'

const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/getPackageManagerVersion'), () => ({
  getPackageManagerVersion,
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

  const error = await credentialRejectionError(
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

  const error = await credentialRejectionError(
    context,
    NPMJS,
    cause,
    npmPackageManager('11.5.1')
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
  expect(error.cause).toBe(cause)
})

test('reports the plain invalid-credentials message for a pnpm release older than 11', async () => {
  const error = await credentialRejectionError(
    context,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager('10.17.0')
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
})

test('reports the plain invalid-credentials message for a pnpm 11 release carrying an NPM_TOKEN', async () => {
  context.env = { NPM_TOKEN: 'mock-registry-token' }

  const error = await credentialRejectionError(
    context,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager('11.0.0')
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
})

test('appends the hint for a pnpm 11 release with a whitespace-only NPM_TOKEN', async () => {
  context.env = { NPM_TOKEN: '   ' }

  const error = await credentialRejectionError(
    context,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager('11.0.0')
  )

  expect(error.message).toContain(HINT_MARKER)
})

test('reports the plain invalid-credentials message without package manager information', async () => {
  const cause = new Error('registry rejected the credentials')

  const error = await credentialRejectionError(context, NPMJS, cause)

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
  expect(error.cause).toBe(cause)
})

test('resolves the pnpm version to append the hint', async () => {
  getPackageManagerVersion.mockResolvedValue('11.1.0')

  const local = createMockContext()

  const error = await credentialRejectionError(
    local,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager()
  )

  expect(getPackageManagerVersion).toHaveBeenCalledTimes(1)
  expect(error.message).toContain(HINT_MARKER)
})

test('reports the plain invalid-credentials message when the pnpm version cannot be resolved', async () => {
  getPackageManagerVersion.mockResolvedValue(undefined)

  const local = createMockContext()

  const error = await credentialRejectionError(
    local,
    NPMJS,
    new Error('registry rejected the credentials'),
    pnpmPackageManager()
  )

  expect(error.message).toBe(INVALID_CREDENTIALS_MESSAGE)
})

test('reports the injected-token diagnosis for a registry tested with the injected NPM_TOKEN', async () => {
  markTestedCredentialSource(context, NPMJS, 'injected')

  const cause = new Error('registry rejected the credentials')

  const error = await credentialRejectionError(
    context,
    NPMJS,
    cause,
    npmPackageManager('11.5.1')
  )

  expect(error.message).toBe('The injected NPM_TOKEN is invalid or expired.')
  expect(error.cause).toBe(cause)
})

test('reports the ambient-credentials diagnosis for a registry tested with ambient credentials', async () => {
  markTestedCredentialSource(context, NPMJS, 'ambient')

  const error = await credentialRejectionError(
    context,
    NPMJS,
    new Error('registry rejected the credentials')
  )

  expect(error.message).toBe(
    'The ambient registry credentials are invalid or expired.'
  )
})

test('mentions the shadowed NPM_TOKEN when ambient credentials were tested alongside a configured NPM_TOKEN', async () => {
  context.env = { NPM_TOKEN: 'mock-npm-token' }

  markTestedCredentialSource(context, NPMJS, 'ambient')

  const error = await credentialRejectionError(
    context,
    NPMJS,
    new Error('registry rejected the credentials')
  )

  expect(error.message).toBe(
    'The ambient registry credentials are invalid or expired. They take precedence over the configured NPM_TOKEN.'
  )
})

test('reports the environment-token diagnosis for a registry tested with Yarn Classic environment tokens', async () => {
  markTestedCredentialSource(context, NPMJS, 'yarn-classic-env')

  const error = await credentialRejectionError(
    context,
    NPMJS,
    new Error('registry rejected the credentials')
  )

  expect(error.message).toBe(
    'The YARN_AUTH_TOKEN or NPM_AUTH_TOKEN environment registry token is invalid or expired.'
  )
})

test('names the unset variable behind an ambient placeholder credential', async () => {
  const local = createMockContext()

  markTestedCredentialSource(local, NPMJS, 'ambient')
  markAmbientCredentialPlaceholder(local, NPMJS, 'NPM_TOKEN')

  const error = await credentialRejectionError(
    local,
    NPMJS,
    new Error('registry rejected the credentials')
  )

  expect(error.message).toBe(
    'The ambient registry credentials are the unexpanded "${NPM_TOKEN}" placeholder: NPM_TOKEN is not set, or the placeholder is escaped in the ".npmrc" file, so the placeholder is sent to the registry verbatim. Set NPM_TOKEN, or remove or replace the placeholder in the ".npmrc" file, then retry the release.'
  )
})

test('mentions the configured NPM_TOKEN an ambient placeholder credential shadows', async () => {
  const local = createMockContext()

  local.env = { NPM_TOKEN: 'mock-npm-token' }

  markTestedCredentialSource(local, NPMJS, 'ambient')
  markAmbientCredentialPlaceholder(local, NPMJS, 'NODE_AUTH_TOKEN')

  const error = await credentialRejectionError(
    local,
    NPMJS,
    new Error('registry rejected the credentials')
  )

  expect(error.message).toBe(
    'The ambient registry credentials are the unexpanded "${NODE_AUTH_TOKEN}" placeholder: NODE_AUTH_TOKEN is not set, or the placeholder is escaped in the ".npmrc" file, so the placeholder is sent to the registry verbatim. They take precedence over the configured NPM_TOKEN. Set NODE_AUTH_TOKEN, or remove or replace the placeholder in the ".npmrc" file, then retry the release.'
  )
})
