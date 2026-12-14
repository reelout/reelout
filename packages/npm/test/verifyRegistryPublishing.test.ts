// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { ReleasePlan } from '@reelout/core'
import { PLUGIN_NAME, verifyRegistryPublishing } from '@reelout/npm'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const hasPackageManifest = vi.hoisted(() => vi.fn())

const inspectVersionedPackageManager = vi.hoisted(() => vi.fn())

const verifyTrustedPublishing = vi.hoisted(() => vi.fn())

const verifyPublishAccess = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/hasPackageManifest'), () => ({
  hasPackageManifest,
}))

vi.mock(import('@reelout/npm/inspectVersionedPackageManager'), () => ({
  inspectVersionedPackageManager,
}))

vi.mock(import('@reelout/npm/verifyTrustedPublishing'), () => ({
  verifyTrustedPublishing,
}))

vi.mock(import('@reelout/npm/verifyPublishAccess'), () => ({
  verifyPublishAccess,
}))

const packageManager = {
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
}

interface CreatePlanOptions {
  name?: string
  provider?: string
  private?: boolean
  release?: boolean
}

function createPlan(options: CreatePlanOptions = {}): ReleasePlan {
  return {
    package: {
      provider: options.provider ?? PLUGIN_NAME,
      name: options.name ?? 'a',
      version: '1.2.2',
      private: options.private ?? false,
      root: false,
      entry: false,
      dependencies: [],
      location: '.',
    },
    history: [],
    release:
      options.release === false ? null : { type: 'patch', version: '1.2.3' },
  }
}

const verification = {
  inactiveReason: undefined,
  publishSkipped: false,
  pluginName: PLUGIN_NAME,
  label: 'NPM',
}

beforeEach(() => {
  vi.resetAllMocks()
  hasPackageManifest.mockResolvedValue(true)
  inspectVersionedPackageManager.mockResolvedValue(packageManager)
  verifyTrustedPublishing.mockResolvedValue(new Set<string>())
  verifyPublishAccess.mockResolvedValue(undefined)
})

test('skips the verification when the plugin is inactive', async () => {
  const context = createMockContext()

  context.plans = [createPlan()]

  await verifyRegistryPublishing(context, {
    ...verification,
    inactiveReason: 'no package manifest was found',
  })

  expect(hasPackageManifest).not.toHaveBeenCalled()
  expect(verifyTrustedPublishing).not.toHaveBeenCalled()
  expect(verifyPublishAccess).not.toHaveBeenCalled()
})

test('skips the verification when no package workspace was found', async () => {
  const context = createMockContext()

  context.plans = [createPlan()]

  hasPackageManifest.mockResolvedValue(false)

  await verifyRegistryPublishing(context, verification)

  expect(inspectVersionedPackageManager).not.toHaveBeenCalled()
  expect(verifyTrustedPublishing).not.toHaveBeenCalled()
  expect(verifyPublishAccess).not.toHaveBeenCalled()
})

test('skips the verification when the configure hook found no registry authentication', async () => {
  const context = createMockContext()

  context.plans = [createPlan()]

  await verifyRegistryPublishing(context, {
    ...verification,
    publishSkipped: true,
  })

  expect(inspectVersionedPackageManager).not.toHaveBeenCalled()
  expect(verifyTrustedPublishing).not.toHaveBeenCalled()
  expect(verifyPublishAccess).not.toHaveBeenCalled()
})

test('skips the verification when no plan is publishable', async () => {
  const context = createMockContext()

  context.plans = [
    createPlan({ name: '' }),
    createPlan({ private: true }),
    createPlan({ release: false }),
    createPlan({ provider: '@reelout/cargo' }),
  ]

  await verifyRegistryPublishing(context, verification)

  expect(inspectVersionedPackageManager).not.toHaveBeenCalled()
  expect(verifyTrustedPublishing).not.toHaveBeenCalled()
  expect(verifyPublishAccess).not.toHaveBeenCalled()
})

test('verifies trusted publishing and publish access for the publishable plans', async () => {
  const context = createMockContext()

  const publishable = createPlan()

  context.plans = [
    publishable,
    createPlan({ name: '' }),
    createPlan({ private: true }),
    createPlan({ release: false }),
    createPlan({ provider: '@reelout/cargo' }),
  ]

  const trustedPublishing = new Set<string>(['a'])

  verifyTrustedPublishing.mockResolvedValue(trustedPublishing)

  await verifyRegistryPublishing(context, verification)

  expect(inspectVersionedPackageManager).toHaveBeenCalledWith(context)
  expect(verifyTrustedPublishing).toHaveBeenCalledWith(
    context,
    [publishable],
    packageManager,
    PLUGIN_NAME
  )
  expect(verifyPublishAccess).toHaveBeenCalledWith(
    context,
    [publishable],
    packageManager,
    PLUGIN_NAME,
    trustedPublishing
  )
})
