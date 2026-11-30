// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../../test/mock/env'

import { appendCapturedDiagnostics, captureCommandOutput } from '@reelout/core'
import { expect, test } from 'vitest'
import {
  createRecordingStream,
  writeThrough,
} from '../../../../test/mock/stream'

function createCapture(pipe: boolean, env: NodeJS.ProcessEnv = {}) {
  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  return {
    capture: captureCommandOutput(
      { env, stdout: stdout.stream, stderr: stderr.stream },
      { pipe }
    ),
    stdout,
    stderr,
  }
}

test('forwards output live to the wrapped streams when piping', async () => {
  const { capture, stdout, stderr } = createCapture(true)

  await writeThrough(capture.stdout, 'stdout output')
  await writeThrough(capture.stderr, 'stderr output')

  expect(stdout.chunks).toEqual(['stdout output'])
  expect(stderr.chunks).toEqual(['stderr output'])
})

test('keeps output out of the wrapped streams when not piping', async () => {
  const { capture, stdout, stderr } = createCapture(false)

  await writeThrough(capture.stdout, 'stdout output')
  await writeThrough(capture.stderr, 'stderr output')

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual([])
})

test('reads the captured stdout when output is not piped', async () => {
  const { capture } = createCapture(false)

  await writeThrough(capture.stdout, '  + foo@1.1.0\n')

  expect(capture.readStdout()).toBe('+ foo@1.1.0')
})

test('reads diagnostics from stderr first', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stdout, 'stdout noise')
  await writeThrough(capture.stderr, 'stderr details')

  expect(capture.readDiagnostics()).toBe('stderr details')
})

test('falls back to stdout when stderr stayed empty', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stdout, 'stdout details')

  expect(capture.readDiagnostics()).toBe('stdout details')
})

test('trims surrounding whitespace from the captured diagnostics', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stderr, '\n  failure details  \n')

  expect(capture.readDiagnostics()).toBe('failure details')
})

test('keeps the last 64 KiB of a single oversized write', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stderr, 'x'.repeat(64 * 1024) + 'tail marker')

  const diagnostics = capture.readDiagnostics()

  expect(Buffer.byteLength(diagnostics)).toBe(64 * 1024)
  expect(diagnostics.endsWith('tail marker')).toBe(true)
})

test('drops whole chunks once the tail bound is exceeded', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stderr, 'a'.repeat(70 * 1024))
  await writeThrough(capture.stderr, 'b'.repeat(100))

  expect(capture.readDiagnostics()).toBe('b'.repeat(100))
})

test('drops a partial UTF-8 character from the tail start', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stdout, 'é'.repeat(64 * 1024) + 'x')

  const stdout = capture.readStdout()

  expect(stdout).not.toContain('\uFFFD')
  expect(stdout.endsWith('x')).toBe(true)
  expect(Buffer.byteLength(stdout)).toBe(64 * 1024 - 1)
})

test('appends captured diagnostics to the failure error message', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stderr, 'npm ERR! code EPUBLISHCONFLICT')

  const failure = new Error("Command 'npm publish' failed (exit code 1)")

  const result = appendCapturedDiagnostics(failure, capture) as Error

  expect(result).toBe(failure)
  expect(result.message).toBe(
    "Command 'npm publish' failed (exit code 1)\nnpm ERR! code EPUBLISHCONFLICT"
  )
})

test('wraps non-error causes in an error carrying their message', async () => {
  const { capture } = createCapture(true)

  await writeThrough(capture.stderr, 'failure details')

  const result = appendCapturedDiagnostics('boom', capture) as Error

  expect(result).toBeInstanceOf(Error)
  expect(result.message).toBe('boom\nfailure details')
})

test('leaves the error message alone when nothing was captured', async () => {
  const { capture } = createCapture(true)

  const failure = new Error('boom')

  const result = appendCapturedDiagnostics(failure, capture) as Error

  expect(result).toBe(failure)
  expect(result.message).toBe('boom')
})

test('redacts secret environment values from the captured diagnostics', async () => {
  const { capture } = createCapture(true, {
    NPM_TOKEN: 'mock-registry-token-value',
  })

  await writeThrough(
    capture.stderr,
    'publish failed: mock-registry-token-value'
  )

  expect(capture.readDiagnostics()).toBe('publish failed: [REDACTED]')
})

test('redacts credential-bearing URLs from the captured output', async () => {
  const { capture } = createCapture(false)

  await writeThrough(
    capture.stdout,
    'fatal: unable to access https://x-access-token:ghp_0123456789abcdefghijklmnopqrstuvwxyz@github.com/owner/repo/'
  )

  expect(capture.readStdout()).toBe(
    'fatal: unable to access https://x-access-token:[REDACTED]@github.com/owner/repo/'
  )
})

test('appends redacted captured diagnostics to the failure error message', async () => {
  const { capture } = createCapture(true, {
    NPM_TOKEN: 'mock-registry-token-value',
  })

  await writeThrough(
    capture.stderr,
    'publish failed: mock-registry-token-value'
  )

  const result = appendCapturedDiagnostics(new Error('boom'), capture) as Error

  expect(result.message).toBe('boom\npublish failed: [REDACTED]')
})
