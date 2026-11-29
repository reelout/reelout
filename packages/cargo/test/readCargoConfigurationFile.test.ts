// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { readCargoConfigurationFile } from '@reelout/cargo'
import { createConsola } from 'consola/core'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const readFile = vi.hoisted(() => vi.fn())

vi.mock('node:fs/promises', () => ({
  readFile,
  default: { readFile },
}))

beforeEach(() => {
  vi.resetAllMocks()
})

test('reads and parses a cargo configuration file', async () => {
  readFile.mockResolvedValueOnce('[registry]\ntoken = "mock-token"\n')

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ registry: { token: 'mock-token' } })
})

test('resolves undefined for a missing file without logging', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockRejectedValueOnce(
    Object.assign(new Error('no such file'), { code: 'ENOENT' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).not.toHaveBeenCalled()
})

test('resolves undefined for a missing parent directory without logging', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockRejectedValueOnce(
    Object.assign(new Error('not a directory'), { code: 'ENOTDIR' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).not.toHaveBeenCalled()
})

test('logs a debug message when the file cannot be read', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockRejectedValueOnce(
    Object.assign(new Error('permission denied'), { code: 'EACCES' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    'The cargo configuration file "/home/user/.cargo/config.toml" could not be read: permission denied'
  )
})

test('logs a debug message when the file is not valid TOML', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockResolvedValueOnce('not = [valid')

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('could not be parsed')
  )
})
