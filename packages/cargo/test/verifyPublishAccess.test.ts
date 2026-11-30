// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  verifyPublishAccess,
  type CompleteReleasePlan,
  type SparseIndexClient,
} from '@reelout/cargo'
import { createConsola } from 'consola/core'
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

test('does not warn for existing crates whose target version is missing', async () => {
  getRecords.mockResolvedValue({
    status: 'found',
    records: [{ vers: '0.1.0', cksum: 'checksum-old', yanked: false }],
  })

  await verify([plan])

  expect(warnCalls()).toEqual([])
})

test('logs a debug message when the target version of an existing crate is missing', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  getRecords.mockResolvedValue({
    status: 'found',
    records: [{ vers: '0.1.0', cksum: 'checksum-old', yanked: false }],
  })

  await verify([plan])

  expect(debugLogger).toHaveBeenCalledWith(
    `Publish access is not checked for "a@1.2.3": the sparse index cannot report a registry token's publish permission for a new version of an existing crate, so crates.io will enforce it when the crate is published.`
  )
})

test('does not warn for crates whose access is not checked', async () => {
  getRecords.mockImplementation(async (name: string) =>
    name === 'a'
      ? { status: 'absent' }
      : {
          status: 'found',
          records: [{ vers: '0.1.0', cksum: 'checksum-old', yanked: false }],
        }
  )

  await verify([plan, createPlan('b', '2.0.0')])

  expect(warnCalls()).toEqual([])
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
