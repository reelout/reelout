// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { ReleasePlan } from '@reelout/core'
import { publishPackage } from '@reelout/npm'
import { createConsola } from 'consola/core'
import { Writable } from 'node:stream'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const execCommand = vi.hoisted(() => vi.fn())
const outputStreams = vi.hoisted(
  () =>
    [] as {
      stdout?: NodeJS.WritableStream | undefined
      stderr?: NodeJS.WritableStream | undefined
    }[]
)
const resolvePackageManager = vi.hoisted(() => vi.fn())
const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command, args, options) => {
    outputStreams.push({ stdout: options?.stdout, stderr: options?.stderr })
    return execCommand(command, args, { cwd: options?.cwd, env: options?.env })
  },
}))

vi.mock(import('@reelout/npm/resolvePackageManager'), () => ({
  resolvePackageManager,
}))

vi.mock(import('@reelout/npm/getPackageManagerVersion'), () => ({
  getPackageManagerVersion,
}))

const plan = {
  package: { location: '.', private: false, name: 'foo', version: '1.0.0' },
  release: { type: 'minor', version: '1.1.0' },
} as ReleasePlan

beforeEach(() => {
  context.env = {
    NPM_TOKEN: 'mock-npm-token',
  }
})

afterEach(() => {
  vi.resetAllMocks()
  outputStreams.length = 0
})

function createRecordingStream(): { stream: Writable; chunks: string[] } {
  const chunks: string[] = []

  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  return { stream, chunks }
}

function writeThrough(
  stream: NodeJS.WritableStream | undefined,
  chunk: string
): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>()

  stream?.write(chunk, (error) => {
    if (error) {
      reject(error)
    } else {
      resolve()
    }
  })

  return promise
}

test('streams publish output when attached to an interactive terminal', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const stdoutChunks: string[] = []
  const stderrChunks: string[] = []

  context.stdout = new Writable({
    write(chunk, _encoding, callback) {
      stdoutChunks.push(String(chunk))
      callback()
    },
  })

  context.stderr = new Writable({
    write(chunk, _encoding, callback) {
      stderrChunks.push(String(chunk))
      callback()
    },
  })

  Object.assign(context.stdout, { isTTY: true })

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stdout).not.toBe(context.stdout)
  expect(streams?.stderr).toBeInstanceOf(Writable)
  expect(streams?.stderr).not.toBe(context.stderr)

  streams?.stdout?.write('publish output')
  streams?.stderr?.write('publish diagnostics')

  await new Promise((resolve) => setImmediate(resolve))

  expect(stdoutChunks).toEqual(['publish output'])
  expect(stderrChunks).toEqual(['publish diagnostics'])
})

test('judges the environment from stdout alone', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  Object.assign(context.stderr, { isTTY: true })

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stderr).toBeInstanceOf(Writable)

  await writeThrough(streams?.stdout, 'publish output')
  await writeThrough(streams?.stderr, 'publish diagnostics')

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual([])
})

test('suppresses publish output when no terminal is attached', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stderr).toBeInstanceOf(Writable)

  await writeThrough(streams?.stdout, 'publish output')
  await writeThrough(streams?.stderr, 'publish diagnostics')

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual([])
})

test('keeps publish output out of CI logs when debug is disabled', async () => {
  resolvePackageManager.mockResolvedValue('npm')
  context.env = { ...context.env, CI: 'true' }

  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stderr).toBeInstanceOf(Writable)

  await writeThrough(streams?.stdout, 'publish output')
  await writeThrough(streams?.stderr, 'publish diagnostics')

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual([])
})

test('streams publish output into the CI job log when debug is enabled', async () => {
  resolvePackageManager.mockResolvedValue('npm')
  context.env = { ...context.env, CI: 'true' }
  context.debug = true

  const chunks: string[] = []

  context.stdout = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stdout).not.toBe(context.stdout)

  streams?.stdout?.write('publish output')

  await new Promise((resolve) => setImmediate(resolve))

  expect(chunks).toEqual(['publish output'])
})

test('attaches streamed publish output to the failure error', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const chunks: string[] = []

  context.stdout = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  context.stderr = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  Object.assign(context.stdout, { isTTY: true })

  execCommand.mockImplementation(async () => {
    outputStreams.at(-1)?.stderr?.write('npm ERR! code EPUBLISHCONFLICT')

    await new Promise((resolve) => setImmediate(resolve))

    throw new Error("Command 'npm publish' failed (exit code 1)")
  })

  await expect(publishPackage(context, plan)).rejects.toThrow(
    "Command 'npm publish' failed (exit code 1)\nnpm ERR! code EPUBLISHCONFLICT"
  )

  expect(chunks).toEqual(['npm ERR! code EPUBLISHCONFLICT'])
})

test('attaches captured publish output to the failure error in quiet runs', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const stdout = createRecordingStream()

  context.stdout = stdout.stream

  execCommand.mockImplementation(async () => {
    await writeThrough(
      outputStreams.at(-1)?.stderr,
      'npm ERR! code EPUBLISHCONFLICT'
    )

    throw new Error("Command 'npm publish' failed (exit code 1)")
  })

  await expect(publishPackage(context, plan)).rejects.toThrow(
    "Command 'npm publish' failed (exit code 1)\nnpm ERR! code EPUBLISHCONFLICT"
  )

  expect(stdout.chunks).toEqual([])
})

test('resolves with the captured publish output', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  execCommand.mockImplementation(async () => {
    await writeThrough(outputStreams.at(-1)?.stdout, '+ foo@1.1.0\n')
  })

  await expect(publishPackage(context, plan)).resolves.toBe('+ foo@1.1.0')
})

test('propagates publish failures instead of swallowing them', async () => {
  resolvePackageManager.mockResolvedValue('npm')
  execCommand.mockRejectedValue(new Error('publish failed'))

  await expect(publishPackage(context, plan)).rejects.toThrow('publish failed')
})

test('skips publishing when package is marked as private', async () => {
  await expect(
    publishPackage(context, {
      ...plan,
      package: { ...plan.package, private: true },
    })
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('skips publishing when package name is missing', async () => {
  await expect(
    publishPackage(context, {
      ...plan,
      package: { ...plan.package, name: undefined },
    })
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('skips publishing when release plan is null', async () => {
  await expect(
    publishPackage(context, {
      ...plan,
      release: null,
    })
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('skips publishing when release version is null', async () => {
  await expect(
    publishPackage(context, {
      ...plan,
      release: { version: null },
    } as ReleasePlan)
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()
})

test('publishes package successfully using npm with various command options', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  await publishPackage(context, plan)
  await publishPackage(context, plan, { dryRun: true })
  await publishPackage(context, plan, { tag: 'beta' })
  await publishPackage(context, plan, { access: 'restricted' })
  await publishPackage(context, plan, { provenance: true, stage: true })
  await publishPackage(context, plan, { stage: true })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "npm",
        [
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "npm",
        [
          "publish",
          "--dry-run",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "npm",
        [
          "publish",
          "--tag",
          "beta",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "npm",
        [
          "publish",
          "--access",
          "restricted",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "npm",
        [
          "stage",
          "publish",
          "--provenance",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "npm",
        [
          "stage",
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('publishes package successfully using pnpm with git check bypass flags and options', async () => {
  resolvePackageManager.mockResolvedValue('pnpm')

  await publishPackage(context, plan)
  await publishPackage(context, plan, { dryRun: true })
  await publishPackage(context, plan, { tag: 'beta' })
  await publishPackage(context, plan, { access: 'restricted' })
  await publishPackage(context, plan, { provenance: true, stage: true })
  await publishPackage(context, plan, { stage: true })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "pnpm",
        [
          "publish",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "pnpm",
        [
          "publish",
          "--dry-run",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "pnpm",
        [
          "publish",
          "--tag",
          "beta",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "pnpm",
        [
          "publish",
          "--access",
          "restricted",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "pnpm",
        [
          "stage",
          "publish",
          "--provenance",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "pnpm",
        [
          "stage",
          "publish",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('logs a debug diagnostic when a yarn 1 dry-run publish is skipped', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerVersion.mockResolvedValue(1)

  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  await expect(
    publishPackage(context, plan, { dryRun: true })
  ).resolves.toBeUndefined()

  expect(execCommand).not.toHaveBeenCalled()

  expect(debugLogger).toHaveBeenCalledWith(
    '[DRY RUN] The publish was skipped: Yarn Classic does not support dry-run publishing.'
  )
})

test('publishes package successfully using yarn version 1 with supported options', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerVersion.mockResolvedValue(1)

  await publishPackage(context, plan)
  await publishPackage(context, plan, { dryRun: true })
  await publishPackage(context, plan, { tag: 'beta' })
  await publishPackage(context, plan, { access: 'restricted' })
  await publishPackage(context, plan, { provenance: true })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "yarn",
        [
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_AUTH_TOKEN": "mock-npm-token",
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "publish",
          "--tag",
          "beta",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_AUTH_TOKEN": "mock-npm-token",
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "publish",
          "--access",
          "restricted",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_AUTH_TOKEN": "mock-npm-token",
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_AUTH_TOKEN": "mock-npm-token",
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('rejects staged publishing when yarn classic is active', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerVersion.mockResolvedValue(1)

  await expect(publishPackage(context, plan, { stage: true })).rejects.toThrow(
    'Staged publishing is not supported by Yarn Classic.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('publishes package successfully using yarn version 2 or higher with npm workspace options', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerVersion.mockResolvedValue(2)

  await publishPackage(context, plan)
  await publishPackage(context, plan, { dryRun: true })
  await publishPackage(context, plan, { tag: 'beta' })
  await publishPackage(context, plan, { access: 'restricted' })
  await publishPackage(context, plan, { provenance: true, stage: true })
  await publishPackage(context, plan, { stage: true })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "yarn",
        [
          "npm",
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "npm",
          "publish",
          "--dry-run",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "npm",
          "publish",
          "--tag",
          "beta",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "npm",
          "publish",
          "--access",
          "restricted",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "npm",
          "publish",
          "--staged",
          "--provenance",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
          },
        },
      ],
      [
        "yarn",
        [
          "npm",
          "publish",
          "--staged",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})
