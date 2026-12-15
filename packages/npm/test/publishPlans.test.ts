// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { ReleasePlan } from '@reelout/core'
import type { CompleteReleasePlan, PackageManagerInfo } from '@reelout/npm'
import { PLUGIN_NAME, publishPlans } from '@reelout/npm'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const isAlreadyPublishedRejection = vi.hoisted(() => vi.fn())

const publishPackage = vi.hoisted(() => vi.fn())

const recoverFromAlreadyPublishedRejection = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/isAlreadyPublishedRejection'), () => ({
  isAlreadyPublishedRejection,
}))

vi.mock(import('@reelout/npm/publishPackage'), () => ({
  publishPackage,
}))

vi.mock(import('@reelout/npm/recoverFromAlreadyPublishedRejection'), () => ({
  recoverFromAlreadyPublishedRejection,
}))

const packageManager = { name: 'npm' } as PackageManagerInfo

const createPlan = (name: string, isPrivate = false): CompleteReleasePlan => ({
  package: {
    provider: PLUGIN_NAME,
    name,
    version: '1.2.2',
    private: isPrivate,
    root: false,
    entry: false,
    dependencies: [],
    location: name,
  },
  history: [],
  release: { type: 'patch', version: '1.2.3' },
})

beforeEach(() => {
  vi.resetAllMocks()

  isAlreadyPublishedRejection.mockReturnValue(false)

  context.plans = []
})

test('rethrows the original rejection without the unpublished naming when the recovery cannot verify the concurrent publication', async () => {
  const publishError = new Error(
    'You cannot publish over the previously published versions: 1.2.3.'
  )

  publishPackage.mockRejectedValueOnce(publishError)

  isAlreadyPublishedRejection.mockReturnValueOnce(true)

  recoverFromAlreadyPublishedRejection.mockResolvedValueOnce('unverifiable')

  const planA = createPlan('a')

  context.plans = [planA, createPlan('b'), createPlan('c')]

  await expect(
    publishPlans(
      context,
      PLUGIN_NAME,
      packageManager,
      {},
      new Set<ReleasePlan>()
    )
  ).rejects.toBe(publishError)

  expect(recoverFromAlreadyPublishedRejection).toHaveBeenCalledWith(
    context,
    planA,
    packageManager,
    publishError
  )
})

test('names the packages a failure after the verified recovery left unpublished', async () => {
  const publishError = new Error(
    'You cannot publish over the previously published versions: 1.2.3.'
  )

  const distTagError = new Error('the dist-tag command failed')

  publishPackage.mockRejectedValueOnce(publishError)

  isAlreadyPublishedRejection.mockReturnValueOnce(true)

  recoverFromAlreadyPublishedRejection.mockRejectedValueOnce(distTagError)

  context.plans = [createPlan('a'), createPlan('b'), createPlan('c')]

  const failure = await publishPlans(
    context,
    PLUGIN_NAME,
    packageManager,
    {},
    new Set<ReleasePlan>()
  ).then(
    () => undefined,
    (error: unknown) => error
  )

  expect((failure as Error).message).toBe(
    'Packages "b", "c" were not published because the recovery of the already-published rejection of "a@1.2.3" failed after the concurrent publication was verified. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect((failure as Error).cause).toBe(distTagError)
})

test('names a single package a failure after the verified recovery left unpublished', async () => {
  const publishError = new Error(
    'You cannot publish over the previously published versions: 1.2.3.'
  )

  const distTagError = new Error('the dist-tag command failed')

  publishPackage.mockRejectedValueOnce(publishError)

  isAlreadyPublishedRejection.mockReturnValueOnce(true)

  recoverFromAlreadyPublishedRejection.mockRejectedValueOnce(distTagError)

  context.plans = [createPlan('a'), createPlan('b')]

  const failure = await publishPlans(
    context,
    PLUGIN_NAME,
    packageManager,
    {},
    new Set<ReleasePlan>()
  ).then(
    () => undefined,
    (error: unknown) => error
  )

  expect((failure as Error).message).toBe(
    'Package "b" was not published because the recovery of the already-published rejection of "a@1.2.3" failed after the concurrent publication was verified. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect((failure as Error).cause).toBe(distTagError)
})

test('rethrows the recovery failure unwrapped when no plan remains unpublished', async () => {
  const publishError = new Error(
    'You cannot publish over the previously published versions: 1.2.3.'
  )

  const distTagError = new Error('the dist-tag command failed')

  publishPackage.mockRejectedValueOnce(publishError)

  isAlreadyPublishedRejection.mockReturnValueOnce(true)

  recoverFromAlreadyPublishedRejection.mockRejectedValueOnce(distTagError)

  context.plans = [createPlan('a')]

  await expect(
    publishPlans(
      context,
      PLUGIN_NAME,
      packageManager,
      {},
      new Set<ReleasePlan>()
    )
  ).rejects.toBe(distTagError)
})

test('continues publishing the remaining plans after a successful recovery', async () => {
  const publishError = new Error(
    'You cannot publish over the previously published versions: 1.2.3.'
  )

  publishPackage
    .mockRejectedValueOnce(publishError)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined)

  isAlreadyPublishedRejection.mockReturnValueOnce(true)

  recoverFromAlreadyPublishedRejection.mockResolvedValueOnce('recovered')

  context.plans = [createPlan('a'), createPlan('b'), createPlan('c')]

  await expect(
    publishPlans(
      context,
      PLUGIN_NAME,
      packageManager,
      {},
      new Set<ReleasePlan>()
    )
  ).resolves.toEqual([])

  expect(publishPackage).toHaveBeenCalledTimes(3)
  expect(recoverFromAlreadyPublishedRejection).toHaveBeenCalledTimes(1)
})

test('wraps a failed publish with the unpublished-packages naming and its cause', async () => {
  const publishError = new Error(
    "Command 'npm publish' failed (exit code 1) network unreachable"
  )

  publishPackage.mockRejectedValueOnce(publishError)

  context.plans = [createPlan('a'), createPlan('b'), createPlan('c')]

  const failure = await publishPlans(
    context,
    PLUGIN_NAME,
    packageManager,
    {},
    new Set<ReleasePlan>()
  ).then(
    () => undefined,
    (error: unknown) => error
  )

  expect((failure as Error).message).toBe(
    'Packages "a", "b", "c" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect((failure as Error).cause).toBe(publishError)
})

test('rethrows the failure of the last complete plan without wrapping', async () => {
  const publishError = new Error(
    "Command 'npm publish' failed (exit code 1) network unreachable"
  )

  publishPackage
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(publishError)

  context.plans = [createPlan('a'), createPlan('b')]

  await expect(
    publishPlans(
      context,
      PLUGIN_NAME,
      packageManager,
      {},
      new Set<ReleasePlan>()
    )
  ).rejects.toBe(publishError)
})

test('does not name private plans as unpublished', async () => {
  const publishError = new Error(
    "Command 'npm publish' failed (exit code 1) network unreachable"
  )

  publishPackage.mockRejectedValueOnce(publishError)

  context.plans = [createPlan('a'), createPlan('b', true)]

  await expect(
    publishPlans(
      context,
      PLUGIN_NAME,
      packageManager,
      {},
      new Set<ReleasePlan>()
    )
  ).rejects.toBe(publishError)
})
