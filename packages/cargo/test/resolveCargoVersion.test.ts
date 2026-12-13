// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { resolveCargoVersion } from '@reelout/cargo'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const execCommand = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command, args, options) => execCommand(command, args, options),
}))

const cargoVersionOutput = (
  version: string,
  hash = '2f1ead15f',
  date = '2026-01-15'
) => `cargo ${version} (${hash} ${date})`

beforeEach(() => {
  vi.resetAllMocks()
  execCommand.mockResolvedValue('')
})

test('resolves the version from the cargo --version output', async () => {
  execCommand.mockResolvedValue(`${cargoVersionOutput('1.100.1')}\n`)

  await expect(resolveCargoVersion(createMockContext())).resolves.toBe(
    '1.100.1'
  )
})

test('resolves nightly versions with their prerelease', async () => {
  execCommand.mockResolvedValue(
    cargoVersionOutput('1.101.0-nightly', 'abc1234', '2026-01-01')
  )

  await expect(resolveCargoVersion(createMockContext())).resolves.toBe(
    '1.101.0-nightly'
  )
})

test('resolves undefined when the output carries no parsable version', async () => {
  execCommand.mockResolvedValue('cargo (unknown version)')

  await expect(resolveCargoVersion(createMockContext())).resolves.toBe(
    undefined
  )
})

test('resolves undefined when the probe fails', async () => {
  execCommand.mockRejectedValue(new Error('spawn cargo ENOENT'))

  await expect(resolveCargoVersion(createMockContext())).resolves.toBe(
    undefined
  )
})

test('caches the probe per release context', async () => {
  execCommand.mockResolvedValue(cargoVersionOutput('1.100.1'))

  const context = createMockContext()

  await expect(resolveCargoVersion(context)).resolves.toBe('1.100.1')
  await expect(resolveCargoVersion(context)).resolves.toBe('1.100.1')

  expect(execCommand).toHaveBeenCalledTimes(1)

  await expect(resolveCargoVersion(createMockContext())).resolves.toBe(
    '1.100.1'
  )

  expect(execCommand).toHaveBeenCalledTimes(2)
})

test('caches a failed probe per release context', async () => {
  execCommand.mockRejectedValue(new Error('spawn cargo ENOENT'))

  const context = createMockContext()

  await expect(resolveCargoVersion(context)).resolves.toBe(undefined)
  await expect(resolveCargoVersion(context)).resolves.toBe(undefined)

  expect(execCommand).toHaveBeenCalledTimes(1)
})

test('forwards the working directory, environment, and signal to the probe', async () => {
  execCommand.mockResolvedValue(cargoVersionOutput('1.100.1'))

  const context = createMockContext()

  const signal = new AbortController().signal

  context.cwd = '/repo'
  context.env = { CARGO_HOME: '/cargo-home' }
  context.signal = signal

  await resolveCargoVersion(context)

  expect(execCommand).toHaveBeenCalledWith('cargo', ['--version'], {
    cwd: '/repo',
    env: { CARGO_HOME: '/cargo-home' },
    signal,
  })
})
