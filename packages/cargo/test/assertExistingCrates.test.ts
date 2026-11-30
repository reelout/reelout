// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  assertExistingCrates,
  type CompleteReleasePlan,
  type SparseIndexClient,
} from '@reelout/cargo'
import { beforeEach, expect, test, vi } from 'vitest'

const getRecords = vi.hoisted(() => vi.fn())

const index: SparseIndexClient = { getRecords, reload: vi.fn() }

function createPlan(name: string): CompleteReleasePlan {
  return {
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
  }
}

beforeEach(() => {
  vi.resetAllMocks()
})

test('resolves when every planned crate exists', async () => {
  getRecords.mockResolvedValue({
    status: 'found',
    records: [{ vers: '1.2.3', cksum: 'checksum-a', yanked: false }],
  })

  const plans = [createPlan('a'), createPlan('b')]

  await expect(assertExistingCrates(plans, index)).resolves.toBeUndefined()

  expect(getRecords).toHaveBeenCalledTimes(2)
})

test('fails listing a crate that is absent from the index', async () => {
  getRecords.mockImplementation(async (name: string) =>
    name === 'a'
      ? {
          status: 'found',
          records: [{ vers: '1.2.3', cksum: 'checksum-a', yanked: false }],
        }
      : { status: 'absent' }
  )

  const error: unknown = await assertExistingCrates(
    [createPlan('a'), createPlan('b')],
    index
  ).catch((err: unknown) => err)

  expect(getRecords).toHaveBeenCalledTimes(2)

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing cannot create the new crate "b": crates.io rejects trusted-publishing tokens for new crates ("Trusted Publishing tokens do not support creating new crates"). Publish this crate manually with a registry token first, then retry the release.]`
  )
})

test('lists every absent crate once', async () => {
  getRecords.mockResolvedValue({ status: 'absent' })

  const error: unknown = await assertExistingCrates(
    [createPlan('a'), createPlan('b'), createPlan('a')],
    index
  ).catch((err: unknown) => err)

  expect(getRecords).toHaveBeenCalledTimes(2)

  expect(error).toMatchInlineSnapshot(
    `[Error: Trusted publishing cannot create the new crates "a", "b": crates.io rejects trusted-publishing tokens for new crates ("Trusted Publishing tokens do not support creating new crates"). Publish these crates manually with a registry token first, then retry the release.]`
  )
})

test('propagates sparse index read failures', async () => {
  getRecords.mockRejectedValue(new Error('mock index failure'))

  await expect(assertExistingCrates([createPlan('a')], index)).rejects.toThrow(
    'mock index failure'
  )
})
