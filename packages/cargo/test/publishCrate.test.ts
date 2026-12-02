// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleasePlan } from '@reelout/core'
import { publishCrate } from '@reelout/cargo'
import { Writable } from 'node:stream'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'
import { createRecordingStream, writeThrough } from '../../../test/mock/stream'

const execCommand = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command: string, args: readonly string[], options: unknown) =>
    execCommand(command, args, options),
}))

interface CommandStreams {
  stdout?: NodeJS.WritableStream | undefined
  stderr?: NodeJS.WritableStream | undefined
}

interface CreatePlanOptions {
  name: string
  private?: boolean | undefined
  releaseVersion?: string | null | undefined
}

function createPlan(options: CreatePlanOptions): ReleasePlan {
  return {
    package: {
      provider: '@reelout/cargo',
      name: options.name,
      version: '1.2.2',
      private: options.private ?? false,
      root: true,
      entry: true,
      dependencies: [],
      location: '.',
    },
    history: [],
    release:
      options.releaseVersion == null
        ? null
        : { type: 'patch', version: options.releaseVersion },
  }
}

beforeEach(() => {
  vi.resetAllMocks()
})

test('skips private crates', async () => {
  await expect(
    publishCrate(context, createPlan({ name: 'a', private: true }), {})
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('skips crates with an empty name', async () => {
  await expect(
    publishCrate(context, createPlan({ name: '' }), {})
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('skips crates without a release version', async () => {
  await expect(
    publishCrate(context, createPlan({ name: 'a', releaseVersion: null }))
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('publishes a crate with cargo publish', async () => {
  await expect(
    publishCrate(
      context,
      createPlan({ name: 'a', releaseVersion: '1.2.3' }),
      {}
    )
  ).resolves.toBe('')

  expect(execCommand.mock.calls).toEqual([
    [
      'cargo',
      ['publish', '-p', 'a'],
      {
        cwd: '/repo',
        env: {},
        signal: undefined,
        stdout: expect.any(Writable),
        stderr: expect.any(Writable),
      },
    ],
  ])
})

test('forwards the dry-run, allow-dirty, and no-verify flags', async () => {
  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    {
      dryRun: true,
      allowDirty: true,
      noVerify: true,
    }
  )

  expect(execCommand.mock.calls[0]?.slice(0, 2)).toEqual([
    'cargo',
    ['publish', '-p', 'a', '--dry-run', '--allow-dirty', '--no-verify'],
  ])
})

test('implies --allow-dirty for dry runs', async () => {
  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    { dryRun: true }
  )

  expect(execCommand.mock.calls[0]?.slice(0, 2)).toEqual([
    'cargo',
    ['publish', '-p', 'a', '--dry-run', '--allow-dirty'],
  ])
})

test('forwards allow-dirty without a dry run', async () => {
  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    { allowDirty: true }
  )

  expect(execCommand.mock.calls[0]?.slice(0, 2)).toEqual([
    'cargo',
    ['publish', '-p', 'a', '--allow-dirty'],
  ])
})

test('injects the trusted-publishing registry token into the environment', async () => {
  context.env = { CARGO_HOME: '/cargo-home' }

  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    { registryToken: 'mock-publish-token' }
  )

  expect(execCommand.mock.calls[0]?.[2]).toEqual({
    cwd: '/repo',
    env: {
      CARGO_HOME: '/cargo-home',
      CARGO_REGISTRY_TOKEN: 'mock-publish-token',
    },
    signal: undefined,
    stdout: expect.any(Writable),
    stderr: expect.any(Writable),
  })
})

test('keeps the trusted-publishing registry token out of dry runs', async () => {
  context.env = { CARGO_HOME: '/cargo-home' }

  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    { dryRun: true, registryToken: 'mock-publish-token' }
  )

  expect(execCommand.mock.calls[0]?.[2]).toEqual({
    cwd: '/repo',
    env: {
      CARGO_HOME: '/cargo-home',
    },
    signal: undefined,
    stdout: expect.any(Writable),
    stderr: expect.any(Writable),
  })
})

test('keeps publish output out of CI logs when debug is disabled', async () => {
  context.env = { CI: 'true' }

  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  Object.assign(context.stdout, { isTTY: true })

  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    {}
  )

  const options = execCommand.mock.calls[0]?.[2] as CommandStreams

  expect(options.stdout).toBeInstanceOf(Writable)
  expect(options.stderr).toBeInstanceOf(Writable)

  await writeThrough(options.stdout, 'publish output')
  await writeThrough(options.stderr, 'publish diagnostics')

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual([])
})

test('streams publish output when attached to a terminal', async () => {
  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  Object.assign(context.stdout, { isTTY: true })

  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    {}
  )

  const options = execCommand.mock.calls[0]?.[2] as CommandStreams

  expect(options.stdout).toBeInstanceOf(Writable)
  expect(options.stdout).not.toBe(context.stdout)
  expect(options.stderr).toBeInstanceOf(Writable)
  expect(options.stderr).not.toBe(context.stderr)

  await writeThrough(options.stdout, 'publish output')
  await writeThrough(options.stderr, 'publish diagnostics')

  expect(stdout.chunks).toEqual(['publish output'])
  expect(stderr.chunks).toEqual(['publish diagnostics'])
})

test('streams publish output into the CI job log when debug is enabled', async () => {
  context.env = { CI: 'true' }
  context.debug = true

  const stdout = createRecordingStream()

  context.stdout = stdout.stream

  await publishCrate(
    context,
    createPlan({ name: 'a', releaseVersion: '1.2.3' }),
    {}
  )

  const options = execCommand.mock.calls[0]?.[2] as CommandStreams

  expect(options.stdout).toBeInstanceOf(Writable)
  expect(options.stdout).not.toBe(context.stdout)

  await writeThrough(options.stdout, 'publish output')

  expect(stdout.chunks).toEqual(['publish output'])
})

test('attaches streamed publish output to the failure error', async () => {
  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  Object.assign(context.stdout, { isTTY: true })

  execCommand.mockImplementation(async (_command, _args, options) => {
    const { stderr } = options as CommandStreams

    stderr?.write('error: failed to publish')

    await new Promise((resolve) => setImmediate(resolve))

    throw new Error("Command 'cargo publish -p a' failed (exit code 101)")
  })

  await expect(
    publishCrate(
      context,
      createPlan({ name: 'a', releaseVersion: '1.2.3' }),
      {}
    )
  ).rejects.toThrow(
    "Command 'cargo publish -p a' failed (exit code 101)\nerror: failed to publish"
  )

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual(['error: failed to publish'])
})

test('attaches captured publish output to the failure error in quiet runs', async () => {
  const stdout = createRecordingStream()

  context.stdout = stdout.stream

  execCommand.mockImplementation(async (_command, _args, options) => {
    const { stderr } = options as CommandStreams

    await writeThrough(stderr, 'error: failed to publish')

    throw new Error("Command 'cargo publish -p a' failed (exit code 101)")
  })

  await expect(
    publishCrate(
      context,
      createPlan({ name: 'a', releaseVersion: '1.2.3' }),
      {}
    )
  ).rejects.toThrow(
    "Command 'cargo publish -p a' failed (exit code 101)\nerror: failed to publish"
  )

  expect(stdout.chunks).toEqual([])
})

test('resolves with the captured publish output', async () => {
  execCommand.mockImplementation(async (_command, _args, options) => {
    const { stderr } = options as CommandStreams

    await writeThrough(stderr, '  Published crate a v1.2.3\n')
  })

  await expect(
    publishCrate(
      context,
      createPlan({ name: 'a', releaseVersion: '1.2.3' }),
      {}
    )
  ).resolves.toBe('Published crate a v1.2.3')
})
