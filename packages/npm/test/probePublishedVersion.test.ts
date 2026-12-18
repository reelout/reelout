// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { Package, ReleasePlan } from '@reelout/core'
import type { PackageManagerInfo } from '@reelout/npm'
import {
  markVerifiedRegistryCredentials,
  probePublishedVersion,
  storeTrustedPublishingToken,
  writePackageJson,
} from '@reelout/npm'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { stringify } from 'yaml'
import { context, createMockContext, logger } from '../../../test/mock/context'

const execCommand = vi.hoisted(() => vi.fn())

const fetchMock = vi.hoisted(() => vi.fn())

const prepareYarnClassicEnv = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command: string, args: readonly string[], options: unknown) =>
    execCommand(command, args, options),
}))

vi.mock(import('@reelout/npm/prepareAuth'), () => ({
  prepareAuth: async () => undefined,
  prepareYarnClassicEnv,
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', (...args: unknown[]) => fetchMock(...args))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const packageManager = { name: 'npm' } as PackageManagerInfo

const yarnBerryPackageManager = {
  name: 'yarn',
  isYarn: true,
  isYarnBerry: true,
} as PackageManagerInfo

const pkg = { name: 'a', location: 'a' } as Package

const plan = {
  package: pkg,
  history: [],
  release: { type: 'patch', version: '1.2.3' },
} as ReleasePlan

const scopedPkg = { name: '@babel/a', location: 'a' } as Package

const scopedPlan = {
  package: scopedPkg,
  history: [],
  release: { type: 'patch', version: '1.2.3' },
} as ReleasePlan

const NPMJS = 'https://registry.npmjs.org/'
const YARNPKG = 'https://registry.yarnpkg.com/'

const MIRROR = 'https://mirror.example.com/'

const PACKUMENT_URL = `${NPMJS}@babel%2Fa`

/**
 * Yarn Berry scope settings written to the fixture's `.yarnrc.yml`.
 */
interface YarnScopeSettings {
  npmRegistryServer?: string
  npmAuthToken?: string
}

/**
 * Write a Yarn Berry project whose `@babel/a` package publishes to the npm
 * registry while its scope resolves through the given settings.
 */
const writeScopedYarnProject = async (
  cwd: string,
  babelScope: YarnScopeSettings
) => {
  await mkdir(path.join(cwd, 'a'), { recursive: true })

  await writeFile(
    path.join(cwd, '.yarnrc.yml'),
    stringify({ npmScopes: { babel: babelScope } })
  )

  await writePackageJson(path.join(cwd, 'a'), {
    name: '@babel/a',
    publishConfig: { registry: NPMJS },
  })
}

/**
 * Mock a packument response with the given status and body.
 */
const mockPackumentResponse = (status: number, body?: string) =>
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body ?? '',
  })

test('drops non-string dist-tag values from the published probe result', async () => {
  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      dist: { tarball: 'https://registry.npmjs.org/a/-/a-1.2.3.tgz' },
      'dist-tags': { latest: 42, next: '2.0.0' },
    })
  )

  const probe = await probePublishedVersion(context, plan, packageManager)

  expect(probe).toEqual({
    status: 'published',
    tarballUrl: 'https://registry.npmjs.org/a/-/a-1.2.3.tgz',
    distTags: { next: '2.0.0' },
  })
})

test('surfaces the recorded integrity value of the published version', async () => {
  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      dist: {
        tarball: 'https://registry.npmjs.org/a/-/a-1.2.3.tgz',
        integrity: 'sha512-recorded-digest',
      },
      'dist-tags': { latest: '1.0.0' },
    })
  )

  const probe = await probePublishedVersion(context, plan, packageManager)

  expect(probe).toEqual({
    status: 'published',
    tarballUrl: 'https://registry.npmjs.org/a/-/a-1.2.3.tgz',
    integrity: 'sha512-recorded-digest',
    distTags: { latest: '1.0.0' },
  })
})

test('omits the tarball URL when the manifest has no dist object', async () => {
  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      'dist-tags': { latest: '1.2.3' },
    })
  )

  const probe = await probePublishedVersion(context, plan, packageManager)

  expect(probe).toEqual({
    status: 'published',
    distTags: { latest: '1.2.3' },
  })
})

test('omits the tarball URL when the dist entry has no string tarball', async () => {
  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      dist: {},
      'dist-tags': { latest: '1.2.3' },
    })
  )

  const probe = await probePublishedVersion(context, plan, packageManager)

  expect(probe).toEqual({
    status: 'published',
    distTags: { latest: '1.2.3' },
  })
})

test('defaults to empty dist-tags when the manifest omits them', async () => {
  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
    })
  )

  const probe = await probePublishedVersion(context, plan, packageManager)

  expect(probe).toEqual({
    status: 'published',
    distTags: {},
  })
})

test('passes the publish registry through the environment when probing with Yarn Berry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    execCommand.mockImplementationOnce(async () =>
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        dist: { tarball: 'https://registry.yarnpkg.com/a/-/a-1.2.3.tgz' },
        'dist-tags': { latest: '1.2.3' },
      })
    )

    const probe = await probePublishedVersion(
      context,
      plan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({
      status: 'published',
      tarballUrl: 'https://registry.yarnpkg.com/a/-/a-1.2.3.tgz',
      integrity: undefined,
      distTags: { latest: '1.2.3' },
    })

    expect(execCommand).toHaveBeenCalledWith(
      'yarn',
      ['npm', 'info', 'a@1.2.3', '--json'],
      {
        cwd: path.resolve(cwd, 'a'),
        env: { YARN_NPM_REGISTRY_SERVER: 'https://registry.yarnpkg.com/' },
      }
    )
  })
})

test('reports absent when Yarn Berry falls back to the latest manifest', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    execCommand.mockImplementationOnce(async () =>
      JSON.stringify({
        name: 'a',
        version: '1.0.0',
        'dist-tags': { latest: '1.0.0' },
      })
    )

    const probe = await probePublishedVersion(
      context,
      plan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({ status: 'absent' })
  })
})

test('reports absent when the probe fails with an authentication error after validation', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    markVerifiedRegistryCredentials(context, NPMJS)

    execCommand.mockRejectedValueOnce(
      new Error(
        "Command 'npm view a@1.2.3 --json --registry https://registry.npmjs.org/' failed (exit code 1)\nnpm error code E401\nnpm error 401 Unauthorized"
      )
    )

    const probe = await probePublishedVersion(context, plan, packageManager)

    expect(probe).toEqual({ status: 'absent' })
    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'The publish registry answered the version probe for "a@1.2.3" with an authentication error, but the credentials were already validated in this release, so the version is treated as absent.'
          )
      )
    ).toHaveLength(1)
  })
})

test('probes the publish registry directly when a Yarn Berry scope registry diverges', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeScopedYarnProject(cwd, { npmRegistryServer: MIRROR })

    mockPackumentResponse(
      200,
      JSON.stringify({
        versions: {
          '1.2.3': {
            dist: {
              tarball: 'https://registry.npmjs.org/@babel/a/-/a-1.2.3.tgz',
              integrity: 'sha512-recorded-digest',
            },
          },
        },
        'dist-tags': { latest: '1.2.3' },
      })
    )

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({
      status: 'published',
      tarballUrl: 'https://registry.npmjs.org/@babel/a/-/a-1.2.3.tgz',
      integrity: 'sha512-recorded-digest',
      distTags: { latest: '1.2.3' },
    })

    expect(fetchMock.mock.calls[0]).toEqual([
      PACKUMENT_URL,
      { headers: {}, signal: expect.any(AbortSignal) },
    ])

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('sends the Yarn scope credentials with the direct registry request', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeScopedYarnProject(cwd, {
      npmRegistryServer: MIRROR,
      npmAuthToken: 'mock-scope-token',
    })

    mockPackumentResponse(200, JSON.stringify({ versions: { '1.2.3': {} } }))

    await probePublishedVersion(context, scopedPlan, yarnBerryPackageManager)

    expect(fetchMock.mock.calls[0]?.[1]).toEqual({
      headers: { authorization: 'Bearer mock-scope-token' },
      signal: expect.any(AbortSignal),
    })
  })
})

test('joins the packument URL against a path-prefixed publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await mkdir(path.join(cwd, 'a'), { recursive: true })

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      stringify({ npmScopes: { babel: { npmRegistryServer: MIRROR } } })
    )

    await writePackageJson(path.join(cwd, 'a'), {
      name: '@babel/a',
      publishConfig: { registry: 'https://reg.example.com/repository/npm' },
    })

    mockPackumentResponse(200, JSON.stringify({ versions: { '1.2.3': {} } }))

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe.status).toBe('published')

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://reg.example.com/repository/npm/@babel%2Fa'
    )
  })
})

test('reads the Yarn scope settings from the workspace member directory', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await mkdir(path.join(cwd, 'a'), { recursive: true })

    await writeFile(
      path.join(cwd, 'a', '.yarnrc.yml'),
      stringify({ npmScopes: { babel: { npmRegistryServer: MIRROR } } })
    )

    await writePackageJson(path.join(cwd, 'a'), {
      name: '@babel/a',
      publishConfig: { registry: NPMJS },
    })

    mockPackumentResponse(
      200,
      JSON.stringify({
        versions: {
          '1.2.3': {
            dist: {
              tarball: 'https://registry.npmjs.org/@babel/a/-/a-1.2.3.tgz',
              integrity: 'sha512-recorded-digest',
            },
          },
        },
        'dist-tags': { latest: '1.2.3' },
      })
    )

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({
      status: 'published',
      tarballUrl: 'https://registry.npmjs.org/@babel/a/-/a-1.2.3.tgz',
      integrity: 'sha512-recorded-digest',
      distTags: { latest: '1.2.3' },
    })

    expect(fetchMock.mock.calls[0]).toEqual([
      PACKUMENT_URL,
      { headers: {}, signal: expect.any(AbortSignal) },
    ])

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('reports absent when the direct registry request returns not found', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeScopedYarnProject(cwd, { npmRegistryServer: MIRROR })

    mockPackumentResponse(404)

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({ status: 'absent' })
  })
})

test('reports absent when the packument lacks the target version', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeScopedYarnProject(cwd, { npmRegistryServer: MIRROR })

    mockPackumentResponse(
      200,
      JSON.stringify({
        versions: { '1.0.0': {} },
        'dist-tags': { latest: '1.0.0' },
      })
    )

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({ status: 'absent' })
  })
})

test('fails the probe when the direct registry request errors', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeScopedYarnProject(cwd, { npmRegistryServer: MIRROR })

    mockPackumentResponse(500)

    await expect(
      probePublishedVersion(context, scopedPlan, yarnBerryPackageManager)
    ).rejects.toThrow(
      'Registry metadata for "@babel/a@1.2.3" could not be fetched: HTTP 500.'
    )
  })
})

test('reports absent when the direct registry request is unauthorized after validation', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    await writeScopedYarnProject(cwd, { npmRegistryServer: MIRROR })

    markVerifiedRegistryCredentials(context, NPMJS)

    mockPackumentResponse(401)

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({ status: 'absent' })
    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'The publish registry answered the packument request for "@babel/a@1.2.3" with HTTP 401, but the credentials were already validated in this release, so the version is treated as absent.'
          )
      )
    ).toHaveLength(1)
  })
})

test('keeps probing through the CLI when the Yarn Berry scope registry matches the publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeScopedYarnProject(cwd, { npmRegistryServer: NPMJS })

    execCommand.mockImplementationOnce(async () =>
      JSON.stringify({
        name: '@babel/a',
        version: '1.2.3',
        'dist-tags': { latest: '1.2.3' },
      })
    )

    const probe = await probePublishedVersion(
      context,
      scopedPlan,
      yarnBerryPackageManager
    )

    expect(probe).toEqual({
      status: 'published',
      distTags: { latest: '1.2.3' },
    })

    expect(execCommand).toHaveBeenCalledWith(
      'yarn',
      ['npm', 'info', '@babel/a@1.2.3', '--json'],
      {
        cwd: path.resolve(cwd, 'a'),
        env: { YARN_NPM_REGISTRY_SERVER: NPMJS },
      }
    )

    expect(fetchMock).not.toHaveBeenCalled()
  })
})

test('maps the Yarn Classic environment token onto the version probe', async () => {
  prepareYarnClassicEnv.mockResolvedValue({
    'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
    [Symbol.asyncDispose]: async () => {},
  })

  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      'dist-tags': { latest: '1.2.3' },
    })
  )

  const probe = await probePublishedVersion(context, plan, {
    name: 'yarn',
    isYarn: true,
    isYarnClassic: true,
  } as PackageManagerInfo)

  expect(probe).toEqual({
    status: 'published',
    distTags: { latest: '1.2.3' },
  })

  expect(prepareYarnClassicEnv).toHaveBeenCalledWith(
    context,
    plan.package,
    YARNPKG
  )

  expect(execCommand).toHaveBeenCalledWith(
    'npm',
    ['view', 'a@1.2.3', '--json', '--registry', YARNPKG],
    expect.objectContaining({
      env: expect.objectContaining({
        'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
      }),
    })
  )
})

test('does not map the Yarn Classic environment token for npm releases', async () => {
  execCommand.mockImplementationOnce(async () => '{}')

  await probePublishedVersion(context, plan, packageManager)

  expect(prepareYarnClassicEnv).not.toHaveBeenCalled()
})

test('authenticates the probe with the exchanged trusted-publishing token', async () => {
  storeTrustedPublishingToken(context, pkg.name, 'oidc-token', undefined)

  execCommand.mockResolvedValueOnce(
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      'dist-tags': { latest: '1.2.3' },
    })
  )

  await probePublishedVersion(context, plan, packageManager)

  expect(execCommand).toHaveBeenCalledWith(
    'npm',
    ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
    expect.objectContaining({
      env: expect.objectContaining({
        'npm_config_//registry.npmjs.org/:_authToken': 'oidc-token',
      }),
    })
  )
})

test('probes a pnpm 11 credential-dead-zone release directly with the exchanged token', async () => {
  storeTrustedPublishingToken(context, pkg.name, 'oidc-token', undefined)

  mockPackumentResponse(
    200,
    JSON.stringify({
      versions: {
        '1.2.3': {
          dist: { tarball: 'https://registry.npmjs.org/a/-/a-1.2.3.tgz' },
        },
      },
      'dist-tags': { latest: '1.2.3' },
    })
  )

  const probe = await probePublishedVersion(context, plan, {
    name: 'pnpm',
    isPnpm: true,
    version: '11.5.0',
  } as PackageManagerInfo)

  expect(probe).toEqual({
    status: 'published',
    tarballUrl: 'https://registry.npmjs.org/a/-/a-1.2.3.tgz',
    integrity: undefined,
    distTags: { latest: '1.2.3' },
  })

  expect(execCommand).not.toHaveBeenCalled()
  expect(fetchMock.mock.calls[0]).toEqual([
    'https://registry.npmjs.org/a',
    {
      headers: { authorization: 'Bearer oidc-token' },
      signal: expect.any(AbortSignal),
    },
  ])
})
