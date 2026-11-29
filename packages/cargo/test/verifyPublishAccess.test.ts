// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  verifyPublishAccess,
  type CompleteReleasePlan,
  type SparseIndexClient,
} from '@reelout/cargo'
import { beforeEach, expect, test, vi } from 'vitest'
import { context, logger } from '../../../test/mock/context'

const getRecords = vi.hoisted(() => vi.fn())

const index: SparseIndexClient = { getRecords, reload: vi.fn() }

function createPlan(name: string, version: string): CompleteReleasePlan {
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
    release: { type: 'patch', version },
  }
}

const plan = createPlan('a', '1.2.3')

const verify = (plans: readonly CompleteReleasePlan[]) =>
  verifyPublishAccess(context, plans, index)

const warnCalls = (): string[] =>
  logger.mock.calls.flatMap(([message]) =>
    typeof message === 'string' ? [message] : []
  )

beforeEach(() => {
  vi.resetAllMocks()
})

test('allows new crates without a warning', async () => {
  getRecords.mockResolvedValue({ status: 'absent' })

  await verify([plan])

  expect(warnCalls()).toEqual([])
})

test('allows versions that are already published without a warning', async () => {
  getRecords.mockResolvedValue({
    status: 'found',
    records: [{ vers: '1.2.3', cksum: 'checksum-a', yanked: false }],
  })

  await verify([plan])

  expect(warnCalls()).toEqual([])
})

test('warns for existing crates whose target version is missing', async () => {
  getRecords.mockResolvedValue({
    status: 'found',
    records: [{ vers: '0.1.0', cksum: 'checksum-old', yanked: false }],
  })

  await verify([plan])

  expect(
    warnCalls().some((message) =>
      message.includes(
        'Publish access could not be verified for "a@1.2.3": publishing will proceed and fail if access is missing.'
      )
    )
  ).toBe(true)
})

test('warns for each crate whose access cannot be verified', async () => {
  getRecords.mockImplementation(async (name: string) =>
    name === 'a'
      ? { status: 'absent' }
      : {
          status: 'found',
          records: [{ vers: '0.1.0', cksum: 'checksum-old', yanked: false }],
        }
  )

  await verify([plan, createPlan('b', '2.0.0')])

  expect(
    warnCalls().some((message) =>
      message.includes(
        'Publish access could not be verified for "b@2.0.0": publishing will proceed and fail if access is missing.'
      )
    )
  ).toBe(true)
  expect(
    warnCalls().some((message) =>
      message.includes(
        'Publish access could not be verified for "a@1.2.3": publishing will proceed and fail if access is missing.'
      )
    )
  ).toBe(false)
})

test('warns when the sparse index cannot be read', async () => {
  getRecords.mockRejectedValue(new Error('mock index failure'))

  await verify([plan])

  expect(
    warnCalls().some((message) =>
      message.includes(
        'Publish access could not be verified for "a@1.2.3": publishing will proceed and fail if access is missing.'
      )
    )
  ).toBe(true)
})
