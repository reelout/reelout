// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execCommand } from '@reelout/core'
import { Writable } from 'node:stream'
import { expect, test } from 'vitest'

const SECRET = 'npm_SecretToken1234567890abcdef'

const EXEC_OPTIONS = { cwd: process.cwd() }

test('masks secret environment values in the resolved output', async () => {
  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.NPM_TOKEN ?? "")'],
    { ...EXEC_OPTIONS, env: { NPM_TOKEN: SECRET } }
  )

  expect(output).toBe('[REDACTED]')
})

test('masks secret environment values in the failure diagnostics', async () => {
  const error: unknown = await execCommand(
    process.execPath,
    ['-e', 'console.error(process.env.NPM_TOKEN); process.exitCode = 1'],
    { ...EXEC_OPTIONS, env: { NPM_TOKEN: SECRET } }
  ).catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(Error)

  const message = (error as Error).message

  expect(message).toContain('[REDACTED]')
  expect(message).not.toContain(SECRET)

  const cause = (error as Error).cause as { diagnostics?: string } | undefined

  expect(cause?.diagnostics).toBe('[REDACTED]')
})

test('masks AWS access key identifiers', async () => {
  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.AWS_ACCESS_KEY_ID ?? "")'],
    {
      ...EXEC_OPTIONS,
      env: { AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE' },
    }
  )

  expect(output).toBe('[REDACTED]')
})

test('masks signing keys', async () => {
  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.GPG_KEY ?? "")'],
    { ...EXEC_OPTIONS, env: { GPG_KEY: 'gpg-secret-key-0123456789' } }
  )

  expect(output).toBe('[REDACTED]')
})

test('masks secrets streamed through a sink, split across chunks', async () => {
  const chunks: string[] = []

  const sink = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString())
      callback()
    },
  })

  await execCommand(
    process.execPath,
    [
      '-e',
      'const token = process.env.NPM_TOKEN ?? ""; process.stdout.write(token.slice(0, 10)); setTimeout(() => process.stdout.write(token.slice(10)), 100)',
    ],
    { ...EXEC_OPTIONS, env: { NPM_TOKEN: SECRET }, stdout: sink }
  )

  for (const chunk of chunks) {
    expect(chunk).not.toContain(SECRET)
  }

  expect(chunks.join('')).toBe('[REDACTED]')
})

test('keeps values of non-credential environment entries', async () => {
  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.BUILD_LABEL ?? "")'],
    { ...EXEC_OPTIONS, env: { BUILD_LABEL: 'release-2026.11.30' } }
  )

  expect(output).toBe('release-2026.11.30')
})

test('keeps values of known non-secret credential-like entries', async () => {
  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.SSH_AUTH_SOCK ?? "")'],
    {
      ...EXEC_OPTIONS,
      env: { SSH_AUTH_SOCK: '/tmp/ssh-agent.socket.12345' },
    }
  )

  expect(output).toBe('/tmp/ssh-agent.socket.12345')
})

test('keeps git author and committer dates despite credential-like names', async () => {
  const date = '2026-01-01T00:00:00.000Z'

  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.GIT_AUTHOR_DATE ?? "")'],
    { ...EXEC_OPTIONS, env: { GIT_AUTHOR_DATE: date } }
  )

  expect(output).toBe(date)
})

test('keeps request addresses of credential-like entries', async () => {
  const output = await execCommand(
    process.execPath,
    [
      '-e',
      'process.stdout.write(process.env.ACTIONS_ID_TOKEN_REQUEST_URL ?? "")',
    ],
    {
      ...EXEC_OPTIONS,
      env: { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.example/token' },
    }
  )

  expect(output).toBe('https://actions.example/token')
})

test('keeps credential values shorter than the masking threshold', async () => {
  const output = await execCommand(
    process.execPath,
    ['-e', 'process.stdout.write(process.env.NPM_TOKEN ?? "")'],
    { ...EXEC_OPTIONS, env: { NPM_TOKEN: 'short' } }
  )

  expect(output).toBe('short')
})
