// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  assertCratesIoRateLimits,
  type CompleteReleasePlan,
  type SparseIndexClient,
} from '@reelout/cargo'
import { beforeEach, expect, test, vi } from 'vitest'
import { context, logger } from '../../../test/mock/context'

const getRecords = vi.fn()

const reload = vi.fn()

const index: SparseIndexClient = { getRecords, reload }

const crate = (name: string): CompleteReleasePlan => ({
  package: {
    provider: '@reelout/cargo',
    name,
    version: '1.2.2',
    private: false,
    root: true,
    entry: true,
    dependencies: [],
    location: '.',
  },
  history: [],
  release: { type: 'patch', version: '1.2.3' },
})

const crates = (count: number, prefix: string): CompleteReleasePlan[] =>
  Array.from({ length: count }, (_, position) => crate(`${prefix}-${position}`))

/** Answer index reads with the given absent crate names. */
const absentCrates = (names: readonly string[]): void => {
  getRecords.mockImplementation(async (name: string) =>
    names.includes(name)
      ? { status: 'absent' }
      : { status: 'found', records: [] }
  )
}

const warnCalls = (): string[] =>
  logger.mock.calls.flatMap(([message]) =>
    typeof message === 'string' ? [message] : []
  )

beforeEach(() => {
  vi.resetAllMocks()
})

test('passes releases within both limits', async () => {
  absentCrates(['crate-0', 'crate-1', 'crate-2'])

  await assertCratesIoRateLimits(context, crates(6, 'crate'), index)

  expect(warnCalls()).toEqual([])
})

test('counts new and updated crates through the shared index', async () => {
  absentCrates(['crate-0'])

  await assertCratesIoRateLimits(context, crates(3, 'crate'), index)

  expect(getRecords).toHaveBeenCalledTimes(3)

  expect(getRecords).toHaveBeenNthCalledWith(1, 'crate-0')
  expect(getRecords).toHaveBeenNthCalledWith(2, 'crate-1')
  expect(getRecords).toHaveBeenNthCalledWith(3, 'crate-2')
})

test('fails strict releases exceeding the new-crate limit', async () => {
  context.strict = true

  absentCrates(crates(6, 'crate').map((plan) => plan.package.name))

  await expect(
    assertCratesIoRateLimits(context, crates(6, 'crate'), index)
  ).rejects.toThrow(
    'The release would publish 6 new crates, but crates.io accepts at most 5 new crate publishes per 10 minutes, so publishing would fail partway. Reduce the release to at most 5 new crates, or wait for the rate-limit window to reset, then retry the release.'
  )
})

test('warns non-strict releases exceeding the new-crate limit', async () => {
  absentCrates(crates(6, 'crate').map((plan) => plan.package.name))

  await assertCratesIoRateLimits(context, crates(6, 'crate'), index)

  expect(
    warnCalls().some((message) =>
      message.includes(
        'The release publishes 6 new crates, but crates.io accepts at most 5 new crate publishes per 10 minutes, so publishing may fail partway.'
      )
    )
  ).toBe(true)
})

test('fails strict releases exceeding the updated-crate limit', async () => {
  context.strict = true

  getRecords.mockResolvedValue({ status: 'found', records: [] })

  await expect(
    assertCratesIoRateLimits(context, crates(31, 'crate'), index)
  ).rejects.toThrow(
    'The release would publish 31 versions of existing crates, but crates.io accepts at most 30 version publishes per minute, so publishing would fail partway. Reduce the release to at most 30 updated crates, then retry the release.'
  )
})

test('warns non-strict releases exceeding the updated-crate limit', async () => {
  getRecords.mockResolvedValue({ status: 'found', records: [] })

  await assertCratesIoRateLimits(context, crates(31, 'crate'), index)

  expect(
    warnCalls().some((message) =>
      message.includes(
        'The release publishes 31 versions of existing crates, but crates.io accepts at most 30 version publishes per minute, so publishing may fail partway.'
      )
    )
  ).toBe(true)
})

test('fails on the new-crate limit first when both limits are exceeded', async () => {
  context.strict = true

  absentCrates(crates(6, 'crate').map((plan) => plan.package.name))

  const plans = [
    ...crates(6, 'crate'),
    ...crates(31, 'existing').map((plan) => ({
      ...plan,
      package: { ...plan.package, name: plan.package.name },
    })),
  ]

  await expect(assertCratesIoRateLimits(context, plans, index)).rejects.toThrow(
    'The release would publish 6 new crates'
  )
})
