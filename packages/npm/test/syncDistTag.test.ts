// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { ReleasePlan } from '@reelout/core'
import type { PackageManagerInfo } from '@reelout/npm'
import { storeTrustedPublishingToken, syncDistTag } from '@reelout/npm'
import path from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const NPMJS = 'https://registry.npmjs.org'

const execCommand = vi.hoisted(() => vi.fn())

const prepareYarnClassicEnv = vi.hoisted(() => vi.fn())

const resolvePublishRegistry = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command: string, args: readonly string[], options: unknown) =>
    execCommand(command, args, options),
}))

vi.mock(import('@reelout/npm/prepareAuth'), () => ({
  prepareAuth: async () => undefined,
  prepareYarnClassicEnv,
}))

vi.mock(import('@reelout/npm/resolvePublishRegistry'), () => ({
  resolvePublishRegistry,
}))

const createPackageManager = (
  overrides: Partial<PackageManagerInfo> = {}
): PackageManagerInfo => ({
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
  ...overrides,
})

const plan: ReleasePlan = {
  package: {
    provider: '@reelout/npm',
    name: 'a',
    version: '1.2.2',
    private: false,
    root: false,
    entry: false,
    dependencies: [],
    location: 'a',
  },
  history: [],
  release: { type: 'patch', version: '1.2.3' },
}

const packageDir = path.resolve(context.cwd, plan.package.location)

beforeEach(() => {
  vi.clearAllMocks()
  resolvePublishRegistry.mockResolvedValue(NPMJS)
})

test('skips the sync when the dist-tag already references the released version', async () => {
  await syncDistTag(context, plan, createPackageManager(), {
    latest: '1.2.3',
  })

  expect(execCommand).not.toHaveBeenCalled()
})

test('previews the dist-tag sync in dry-run mode', async () => {
  context.dryRun = true

  await syncDistTag(context, plan, createPackageManager(), {})

  expect(execCommand).not.toHaveBeenCalled()
})

test('syncs the dist-tag through npm with the resolved registry', async () => {
  await syncDistTag(context, plan, createPackageManager(), {
    latest: '1.0.0',
  })

  expect(execCommand).toHaveBeenCalledWith(
    'npm',
    ['dist-tag', 'add', 'a@1.2.3', 'latest', '--registry', NPMJS],
    expect.objectContaining({ cwd: packageDir })
  )
})

test('syncs the dist-tag through pnpm with the resolved registry', async () => {
  await syncDistTag(
    context,
    plan,
    createPackageManager({ name: 'pnpm', isNpm: false, isPnpm: true }),
    {}
  )

  expect(execCommand).toHaveBeenCalledWith(
    'pnpm',
    ['dist-tag', 'add', 'a@1.2.3', 'latest', '--registry', NPMJS],
    expect.objectContaining({ cwd: packageDir })
  )
})

test('syncs the dist-tag through yarn berry against the resolved registry', async () => {
  await syncDistTag(
    context,
    plan,
    createPackageManager({
      name: 'yarn',
      isNpm: false,
      isYarn: true,
      isYarnBerry: true,
    }),
    {}
  )

  expect(execCommand).toHaveBeenCalledWith(
    'yarn',
    ['npm', 'tag', 'add', 'a@1.2.3', 'latest'],
    expect.objectContaining({
      cwd: packageDir,
      env: expect.objectContaining({ YARN_NPM_REGISTRY_SERVER: NPMJS }),
    })
  )
})

test('syncs the configured release channel dist-tag', async () => {
  context.releaseChannel = 'next'

  await syncDistTag(context, plan, createPackageManager(), {
    latest: '1.2.3',
  })

  expect(execCommand).toHaveBeenCalledWith(
    'npm',
    ['dist-tag', 'add', 'a@1.2.3', 'next', '--registry', NPMJS],
    expect.objectContaining({ cwd: packageDir })
  )
})

test('maps the Yarn Classic environment token onto the spawned dist-tag command', async () => {
  prepareYarnClassicEnv.mockResolvedValue({
    'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
    [Symbol.asyncDispose]: async () => {},
  })

  await syncDistTag(
    context,
    plan,
    createPackageManager({
      name: 'yarn',
      isNpm: false,
      isYarn: true,
      isYarnClassic: true,
    }),
    {}
  )

  expect(prepareYarnClassicEnv).toHaveBeenCalledWith(
    context,
    plan.package,
    NPMJS
  )

  expect(execCommand).toHaveBeenCalledWith(
    'npm',
    ['dist-tag', 'add', 'a@1.2.3', 'latest', '--registry', NPMJS],
    expect.objectContaining({
      env: expect.objectContaining({
        'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
      }),
    })
  )
})

test('does not map the Yarn Classic environment token for other package managers', async () => {
  await syncDistTag(context, plan, createPackageManager(), {})

  expect(prepareYarnClassicEnv).not.toHaveBeenCalled()
})

test('authenticates the dist-tag with the exchanged trusted-publishing token', async () => {
  storeTrustedPublishingToken(
    context,
    plan.package.name,
    'oidc-token',
    undefined
  )

  await syncDistTag(context, plan, createPackageManager(), { latest: '1.2.0' })

  expect(execCommand).toHaveBeenCalledWith(
    'npm',
    ['dist-tag', 'add', 'a@1.2.3', 'latest', '--registry', NPMJS],
    expect.objectContaining({
      env: expect.objectContaining({
        'npm_config_//registry.npmjs.org/:_authToken': 'oidc-token',
      }),
    })
  )
})

test('warns instead of failing when an OIDC dist-tag sync is rejected', async () => {
  storeTrustedPublishingToken(
    context,
    plan.package.name,
    'oidc-token',
    undefined
  )

  execCommand.mockRejectedValue(new Error('E403 Forbidden'))

  const warn = vi.spyOn(context.logger, 'warn').mockImplementation(() => {})

  await expect(
    syncDistTag(context, plan, createPackageManager(), { latest: '1.2.0' })
  ).resolves.toBeUndefined()

  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining(
      'The "latest" dist-tag could not be synced to "a@1.2.3"'
    )
  )
})

test('rethrows an aborted OIDC dist-tag sync', async () => {
  storeTrustedPublishingToken(
    context,
    plan.package.name,
    'oidc-token',
    undefined
  )

  const signal = AbortSignal.abort()

  Object.defineProperty(context, 'signal', {
    configurable: true,
    value: signal,
  })

  const abortError = new Error('The operation was aborted')

  execCommand.mockRejectedValue(abortError)

  try {
    await expect(
      syncDistTag(context, plan, createPackageManager(), { latest: '1.2.0' })
    ).rejects.toBe(abortError)
  } finally {
    Reflect.deleteProperty(context, 'signal')
  }
})
