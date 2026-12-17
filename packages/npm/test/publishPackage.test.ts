// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { ReleasePlan } from '@reelout/core'
import {
  fallbackToStagedPublish,
  publishPackage,
  type CompleteReleasePlan,
  type PackageManagerInfo,
} from '@reelout/npm'
import { colors } from 'consola/utils'
import { Writable } from 'node:stream'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { context, createMockContext, logger } from '../../../test/mock/context'
import { createRecordingStream, writeThrough } from '../../../test/mock/stream'

const execCommand = vi.hoisted(() => vi.fn())
const outputStreams = vi.hoisted(
  () =>
    [] as {
      stdout?: NodeJS.WritableStream | undefined
      stderr?: NodeJS.WritableStream | undefined
    }[]
)
const resolvePackageManager = vi.hoisted(() => vi.fn())
const getPackageManagerMajorVersion = vi.hoisted(() => vi.fn())
const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command, args, options) => {
    outputStreams.push({ stdout: options.stdout, stderr: options.stderr })
    return execCommand(command, args, { cwd: options.cwd, env: options.env })
  },
}))

vi.mock(import('@reelout/npm/resolvePackageManager'), () => ({
  resolvePackageManager,
}))

vi.mock(import('@reelout/npm/getPackageManagerMajorVersion'), () => ({
  getPackageManagerMajorVersion,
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

test('streams publish output when attached to an interactive terminal', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  Object.assign(context.stdout, { isTTY: true })

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stdout).not.toBe(context.stdout)
  expect(streams?.stderr).toBeInstanceOf(Writable)
  expect(streams?.stderr).not.toBe(context.stderr)

  await writeThrough(streams?.stdout, 'publish output')
  await writeThrough(streams?.stderr, 'publish diagnostics')

  expect(stdout.chunks).toEqual(['publish output'])
  expect(stderr.chunks).toEqual(['publish diagnostics'])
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

  Object.assign(context.stdout, { isTTY: true })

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

  const stdout = createRecordingStream()

  context.stdout = stdout.stream

  await publishPackage(context, plan)

  const streams = outputStreams.at(-1)

  expect(streams?.stdout).toBeInstanceOf(Writable)
  expect(streams?.stdout).not.toBe(context.stdout)

  await writeThrough(streams?.stdout, 'publish output')

  expect(stdout.chunks).toEqual(['publish output'])
})

test('attaches streamed publish output to the failure error', async () => {
  resolvePackageManager.mockResolvedValue('npm')

  const stdout = createRecordingStream()
  const stderr = createRecordingStream()

  context.stdout = stdout.stream
  context.stderr = stderr.stream

  Object.assign(context.stdout, { isTTY: true })

  execCommand.mockImplementation(async () => {
    outputStreams.at(-1)?.stderr?.write('npm ERR! code EPUBLISHCONFLICT')

    await new Promise((resolve) => setImmediate(resolve))

    throw new Error("Command 'npm publish' failed (exit code 1)")
  })

  await expect(publishPackage(context, plan)).rejects.toThrow(
    "Command 'npm publish' failed (exit code 1)\nnpm ERR! code EPUBLISHCONFLICT"
  )

  expect(stdout.chunks).toEqual([])
  expect(stderr.chunks).toEqual(['npm ERR! code EPUBLISHCONFLICT'])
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

test('skips publishing when package name is empty', async () => {
  await expect(
    publishPackage(context, {
      ...plan,
      package: { ...plan.package, name: '' },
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
  getPackageManagerVersion.mockResolvedValue('12.1.0')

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

test('passes --no-provenance when npm provenance is explicitly disabled', async () => {
  resolvePackageManager.mockResolvedValue('npm')
  getPackageManagerVersion.mockResolvedValue('12.1.0')

  await publishPackage(context, plan, { provenance: false })
  await publishPackage(context, plan, { provenance: false, stage: true })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "npm",
        [
          "publish",
          "--no-provenance",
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
          "--no-provenance",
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

test('passes --no-provenance when pnpm provenance is explicitly disabled', async () => {
  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('11.6.0')

  await publishPackage(context, plan, { provenance: false })
  await publishPackage(context, plan, { provenance: false, stage: true })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "pnpm",
        [
          "publish",
          "--no-provenance",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
      [
        "pnpm",
        [
          "stage",
          "publish",
          "--no-provenance",
          "--no-git-checks",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('passes --no-provenance to legacy pnpm 10.18.0 alongside the git checks environment fallback', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('10.18.0')

  await publishPackage(context, plan, { provenance: false })

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "pnpm",
        [
          "publish",
          "--no-provenance",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
            "npm_config_git_checks": "false",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('omits provenance flags when provenance is explicitly disabled on yarn', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(2)
  getPackageManagerVersion.mockResolvedValue('4.16.0')

  await publishPackage(context, plan, { provenance: false })

  getPackageManagerMajorVersion.mockResolvedValue(1)

  await publishPackage(context, plan, { provenance: false })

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
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_AUTH_TOKEN": "mock-npm-token",
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.yarnpkg.com/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('publishes package successfully using pnpm with git check bypass flags and options', async () => {
  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('11.6.0')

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
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('warns once when a Yarn Classic dry-run publish is skipped', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(1)

  const releaseContext = createMockContext()

  releaseContext.env = { NPM_TOKEN: 'mock-npm-token' }

  await publishPackage(releaseContext, plan, { dryRun: true })
  await publishPackage(releaseContext, plan, { dryRun: true })

  expect(execCommand).not.toHaveBeenCalled()

  expect(logger).toHaveBeenCalledTimes(1)
  expect(logger).toHaveBeenCalledWith(
    colors.yellow(
      'Yarn Classic does not support dry-run publishing: the publish was skipped.'
    )
  )
})

test('warns once when Yarn Classic drops the provenance flag across packages', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(1)

  const releaseContext = createMockContext()

  releaseContext.env = { NPM_TOKEN: 'mock-npm-token' }

  await publishPackage(releaseContext, plan, { provenance: true })
  await publishPackage(releaseContext, plan, { provenance: true })

  expect(execCommand).toHaveBeenCalledTimes(2)

  expect(execCommand.mock.calls[0]?.[1]).not.toContain('--provenance')
  expect(execCommand.mock.calls[1]?.[1]).not.toContain('--provenance')

  expect(logger).toHaveBeenCalledTimes(1)
  expect(logger).toHaveBeenCalledWith(
    colors.yellow(
      'Yarn Classic does not support provenance: packages are published without provenance attestations.'
    )
  )
})

test('publishes package successfully using yarn version 1 with supported options', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(1)

  await publishPackage(context, plan)
  await publishPackage(context, plan, { tag: 'beta' })
  await publishPackage(context, plan, { access: 'restricted' })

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
            "npm_config_//registry.yarnpkg.com/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.yarnpkg.com/:_authToken": "mock-npm-token",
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
            "npm_config_//registry.yarnpkg.com/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('rejects staged publishing when yarn classic is active', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(1)

  await expect(publishPackage(context, plan, { stage: true })).rejects.toThrow(
    'Staged publishing is not supported by Yarn Classic.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('publishes package successfully using yarn version 2 or higher with npm workspace options', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(2)
  getPackageManagerVersion.mockResolvedValue('4.16.0')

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

test('rejects a staged npm publish when npm predates staged publishing support', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('npm')
  getPackageManagerVersion.mockResolvedValue('11.14.0')

  await expect(publishPackage(context, plan, { stage: true })).rejects.toThrow(
    'Staged publishing requires npm >= 11.15.0, but "11.14.0" was found. Upgrade npm to 11.15.0 or newer, or disable staged publishing, then retry the release.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('publishes a staged npm package once npm reaches the backported stage support', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('npm')
  getPackageManagerVersion.mockResolvedValue('11.15.0')

  await publishPackage(context, plan, { stage: true })

  expect(execCommand).toHaveBeenCalledTimes(1)
})

test('rejects a staged pnpm publish when pnpm predates staged publishing support', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('10.12.1')

  await expect(publishPackage(context, plan, { stage: true })).rejects.toThrow(
    'Staged publishing requires pnpm >= 11.3.0, but "10.12.1" was found. Upgrade pnpm to 11.3.0 or newer, or disable staged publishing, then retry the release.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('rejects a staged Yarn Berry publish when yarn predates staged publishing support', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(2)
  getPackageManagerVersion.mockResolvedValue('4.15.0')

  await expect(publishPackage(context, plan, { stage: true })).rejects.toThrow(
    'Staged publishing requires yarn >= 4.16.0, but "4.15.0" was found. Upgrade yarn to 4.16.0 or newer, or disable staged publishing, then retry the release.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('rejects a staged npm publish when the npm version cannot be resolved', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('npm')
  getPackageManagerVersion.mockResolvedValue(undefined)

  await expect(publishPackage(context, plan, { stage: true })).rejects.toThrow(
    'Staged publishing requires npm >= 11.15.0, but "an unknown version" was found. Upgrade npm to 11.15.0 or newer, or disable staged publishing, then retry the release.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('queries the package manager version once per release', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('npm')
  getPackageManagerVersion.mockResolvedValue('12.1.0')

  await publishPackage(context, plan, { stage: true })
  await publishPackage(context, plan, { stage: true })

  expect(getPackageManagerVersion).toHaveBeenCalledTimes(1)

  expect(execCommand).toHaveBeenCalledTimes(2)
})

const completePlan: CompleteReleasePlan = {
  package: {
    provider: '@reelout/npm',
    name: 'foo',
    version: '1.0.0',
    private: false,
    root: false,
    entry: false,
    dependencies: [],
    location: '.',
  },
  history: [],
  release: { type: 'minor', version: '1.1.0' },
}

const npmPackageManager: PackageManagerInfo = {
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
}

test('gates the staged publish fallback on the package manager version', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('npm')
  getPackageManagerVersion.mockResolvedValue('11.14.0')

  await expect(
    fallbackToStagedPublish(
      context,
      completePlan,
      npmPackageManager,
      {},
      new Error('npm error code E_STAGE_REQUIRED')
    )
  ).rejects.toThrow(
    'Staged publishing requires npm >= 11.15.0, but "11.14.0" was found. Upgrade npm to 11.15.0 or newer, or disable staged publishing, then retry the release.'
  )

  expect(execCommand).not.toHaveBeenCalled()
})

test('disables pnpm git checks through the environment for pnpm 9', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('9.15.9')

  await publishPackage(context, plan)

  expect(execCommand.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "pnpm",
        [
          "publish",
        ],
        {
          "cwd": "/repo",
          "env": {
            "NPM_TOKEN": "mock-npm-token",
            "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
            "npm_config_git_checks": "false",
            "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
          },
        },
      ],
    ]
  `)
})

test('disables pnpm git checks through the environment for pnpm 10 releases before 10.19.0', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('10.18.0')

  await publishPackage(context, plan)

  expect(execCommand.mock.calls[0]?.[1]).not.toContain('--no-git-checks')
  expect(execCommand.mock.calls[0]?.[2]?.env).toMatchObject({
    npm_config_git_checks: 'false',
  })
})

test('keeps the --no-git-checks flag for pnpm 10.19.0 and newer', async () => {
  const context = createMockContext()

  context.env = { NPM_TOKEN: 'mock-npm-token' }

  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue('10.19.0')

  await publishPackage(context, plan)

  expect(execCommand.mock.calls[0]?.[1]).toContain('--no-git-checks')
  expect(execCommand.mock.calls[0]?.[2]?.env).not.toHaveProperty(
    'npm_config_git_checks'
  )
})

test('keeps the --no-git-checks flag when the pnpm version cannot be resolved', async () => {
  const context = createMockContext()

  context.env = {}

  resolvePackageManager.mockResolvedValue('pnpm')
  getPackageManagerVersion.mockResolvedValue(undefined)

  await publishPackage(context, plan)

  expect(execCommand.mock.calls[0]?.[1]).toContain('--no-git-checks')
  expect(execCommand.mock.calls[0]?.[2]?.env).not.toHaveProperty(
    'npm_config_git_checks'
  )
})
