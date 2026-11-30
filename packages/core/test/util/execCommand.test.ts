// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../../test/mock/env'

import { execCommand } from '@reelout/core'
import { expect, test } from 'vitest'

const EXEC_OPTIONS = { cwd: process.cwd() }

test('redacts secret environment values from the failure diagnostics', async () => {
  const error: unknown = await execCommand(
    process.execPath,
    ['-e', 'console.error(process.env.NPM_TOKEN); process.exitCode = 1'],
    { ...EXEC_OPTIONS, env: { NPM_TOKEN: 'mock-registry-token-value' } }
  ).catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(Error)

  const message = (error as Error).message

  expect(message).toContain('[REDACTED]')
  expect(message).not.toContain('mock-registry-token-value')

  const cause = (error as Error).cause as { diagnostics?: string } | undefined

  expect(cause?.diagnostics).toBe('[REDACTED]')
})

test('redacts credential-bearing URLs from the failure diagnostics', async () => {
  const error: unknown = await execCommand(
    process.execPath,
    [
      '-e',
      "console.error('fatal: unable to access https://x-access-token:' + process.env.NPM_TOKEN + '@github.com/owner/repo.git/'); process.exitCode = 1",
    ],
    { ...EXEC_OPTIONS, env: { NPM_TOKEN: 'mock-registry-token-value' } }
  ).catch((caught: unknown) => caught)

  const message = (error as Error).message

  expect(message).toContain(
    'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'
  )
  expect(message).not.toContain('mock-registry-token-value')
})

test('redacts token arguments from the quoted command line', async () => {
  const error: unknown = await execCommand(
    process.execPath,
    ['-e', 'process.exitCode = 1', 'npm_SecretToken1234567890abcdef'],
    EXEC_OPTIONS
  ).catch((caught: unknown) => caught)

  const message = (error as Error).message

  expect(message).toContain('[REDACTED]')
  expect(message).not.toContain('npm_SecretToken1234567890abcdef')
})

test('keeps plain failure diagnostics intact', async () => {
  const error: unknown = await execCommand(
    process.execPath,
    [
      '-e',
      "console.error('npm ERR! code EPUBLISHCONFLICT'); process.exitCode = 1",
    ],
    EXEC_OPTIONS
  ).catch((caught: unknown) => caught)

  expect((error as Error).message).toContain('npm ERR! code EPUBLISHCONFLICT')
})
