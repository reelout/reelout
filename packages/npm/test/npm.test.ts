// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'
import '../../../test/mock/fs'

import {
  executeReleaseWorkflow,
  type GitCommit,
  type Package,
  type ReleasePlan,
  type ReleasePlugin,
} from '@reelout/core'
import plugin, {
  buildPackage,
  loadPackages,
  PLUGIN_NAME,
  writePackageJson,
} from '@reelout/npm'
import { markCredentialFallbacks } from '@reelout/npm/prepareAuth'
import { vol } from 'memfs'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { c as tarCreate } from 'tar'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  context,
  createMockContext,
  createMockRepository,
  logger,
  repository,
  workspace,
} from '../../../test/mock/context'
import { HOME_DIR } from '../../../test/mock/env'

const execCommand = vi.hoisted(() => vi.fn())

const prepareAuth = vi.hoisted(() =>
  vi.fn(async (...args: unknown[]): Promise<undefined> => {})
)

const publishPackage = vi.hoisted(() =>
  vi.fn(async (cwd: string, ...args: unknown[]): Promise<undefined> => {
    await prepareAuth({ cwd })
  })
)

const isGitHubRepositoryPublic = vi.hoisted(() => vi.fn())

const isGitLabRepositoryPublic = vi.hoisted(() => vi.fn())

const isPackageTarballIdentical = vi.hoisted(() => vi.fn())

const downloadPublishedTarball = vi.hoisted(() => vi.fn())

const resolvePackageManager = vi.hoisted(() => vi.fn())

const getPackageManagerMajorVersion = vi.hoisted(() => vi.fn())

const verifyTrustedPublishing = vi.hoisted(() => vi.fn())

const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command, args, options) => execCommand(command, args, options),
}))

vi.mock(
  import('@reelout/npm/downloadPublishedTarball'),
  async (importActual) => ({
    downloadPublishedTarball: async (...args) =>
      downloadPublishedTarball(...args) ??
      (await importActual()).downloadPublishedTarball(...args),
  })
)

vi.mock(
  import('@reelout/npm/isPackageTarballIdentical'),
  async (importActual) => {
    const actual = await importActual()

    return {
      isPackageTarballIdentical: (published, local) =>
        isPackageTarballIdentical(published, local) ??
        actual.isPackageTarballIdentical(published, local),
    }
  }
)

vi.mock(import('@reelout/npm/getPackageManagerVersion'), () => ({
  getPackageManagerVersion,
}))

vi.mock(import('@reelout/npm/getPackageManagerMajorVersion'), () => ({
  getPackageManagerMajorVersion,
}))

vi.mock(import('@reelout/npm/loadPackages'), async (importActual) => ({
  loadPackages: vi.fn((await importActual()).loadPackages),
}))

vi.mock(import('@reelout/npm/prepareAuth'), async (importActual) => ({
  ...(await importActual()),
  prepareAuth: async (...args) => {
    await prepareAuth(...args)
    return (await importActual()).prepareAuth(...args)
  },
}))

vi.mock(import('@reelout/npm/publishPackage'), () => ({
  publishPackage: (context, ...args) => publishPackage(context.cwd, ...args),
}))

vi.mock(import('@reelout/npm/resolvePackageManager'), () => ({
  resolvePackageManager,
}))

vi.mock(import('@reelout/npm/verifyTrustedPublishing'), () => ({
  verifyTrustedPublishing,
}))

vi.mock(import('@reelout/github/isRepositoryPublic'), () => ({
  isRepositoryPublic: isGitHubRepositoryPublic,
}))

vi.mock(import('@reelout/gitlab/isRepositoryPublic'), () => ({
  isRepositoryPublic: isGitLabRepositoryPublic,
}))

const provideAmbientAuth = () =>
  writeFile(
    path.join(HOME_DIR, '.npmrc'),
    '//registry.npmjs.org/:_authToken=mock-ambient-token\n'
  )

const NPMJS = 'https://registry.npmjs.org/'

interface CreateReleasePlanOptions {
  name: string
  location: string
  releaseVersion?: string | null | undefined
  private?: boolean | undefined
  provider?: string | undefined
}

function createReleasePlan(options: CreateReleasePlanOptions): ReleasePlan {
  return {
    package: {
      provider: options.provider ?? PLUGIN_NAME,
      name: options.name,
      version: '1.2.2',
      private: options.private ?? false,
      root: false,
      entry: false,
      dependencies: [],
      location: options.location,
    },
    history: [],
    release:
      options.releaseVersion == null
        ? null
        : { type: 'patch', version: options.releaseVersion },
  }
}

function createCompleteReleasePlan(
  options: Partial<CreateReleasePlanOptions> = {}
): ReleasePlan {
  return createReleasePlan({
    name: 'a',
    location: 'a',
    releaseVersion: '1.2.3',
    ...options,
  })
}

async function writePackedTarball(
  args: readonly string[],
  content: string | Buffer
): Promise<void> {
  const flag = ['--pack-destination', '--filename', '--out'].find((candidate) =>
    args.includes(candidate)
  )

  if (!flag) {
    throw new Error(`No pack destination flag found in: ${args.join(' ')}`)
  }

  const destination = args[args.indexOf(flag) + 1]

  if (destination === undefined) {
    throw new Error(
      `No pack destination found after ${flag} in: ${args.join(' ')}`
    )
  }

  const filePath =
    flag === '--pack-destination'
      ? path.join(destination, 'package.tgz')
      : destination

  await writeFile(filePath, content)
}

function publishedManifest(
  distTags: Record<string, string> = { latest: '1.0.0' },
  integrity?: string
): string {
  return JSON.stringify({
    _id: 'a@1.2.3',
    name: 'a',
    version: '1.2.3',
    dist: { tarball: `${NPMJS}a/-/a-1.2.3.tgz`, integrity },
    'dist-tags': distTags,
  })
}

const notFoundError = () =>
  new Error(
    `Command 'npm view a@1.2.3 --json --registry ${NPMJS}' failed (exit code 1)
npm error code E404
npm error 404 No match found for version 1.2.3`
  )

const publishOverError = () =>
  new Error(
    `Command 'npm publish' failed (exit code 1)
npm error code EPUBLISHCONFLICT
npm error 409 Conflict - You cannot publish over the previously published versions: 1.2.3.`
  )

const stageRequiredError = () =>
  new Error(
    `Command 'npm publish' failed (exit code 1)
npm error code E_STAGE_REQUIRED
npm error 403 Forbidden - direct publishing is disabled for this package: use staged publishing`
  )

const otpError = () =>
  new Error(
    `Command 'npm publish' failed (exit code 1)
npm error code EOTP
npm error This operation requires a one-time password from your authenticator.
npm error You can provide a one-time password by passing --otp=<code> to the command you ran.`
  )

const provideOidcEnvironmentTokens = () => {
  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    GITLAB_CI: 'true',
  }
}

function mountPackageFixture(): void {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '1.2.2' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '2.0.0' }),
    '/repo/c/package.json': JSON.stringify({ name: 'c', version: '3.0.0' }),
  })
}

const warnCalls = (): string[] =>
  logger.mock.calls.flatMap(([message]) =>
    typeof message === 'string' ? [message] : []
  )

let fixtureCounter = 0

interface FixtureFile {
  path: string
  content: string
}

async function packFixtureTarball(
  files: FixtureFile[],
  options: { prefix?: string; mtime?: Date } = {}
): Promise<Buffer> {
  fixtureCounter += 1

  return await temporaryDirectoryTask(async (cwd) => {
    const stagingDir = path.join(cwd, 'staging')

    for (const file of files) {
      const filePath = path.join(stagingDir, file.path)

      await mkdir(path.dirname(filePath), { recursive: true })
      await writeFile(filePath, file.content)
    }

    const tarballPath = path.join(cwd, `fixture-${fixtureCounter}.tgz`)

    tarCreate.syncFile(
      {
        sync: true,
        file: tarballPath,
        cwd: stagingDir,
        gzip: true,
        ...(options.prefix !== undefined ? { prefix: options.prefix } : {}),
        ...(options.mtime !== undefined ? { mtime: options.mtime } : {}),
      },
      files.map((file) => file.path)
    )

    return await readFile(tarballPath)
  })
}

const fixtureFiles: FixtureFile[] = [
  {
    path: 'package.json',
    content: JSON.stringify({ name: 'a', version: '1.2.3' }),
  },
  { path: 'index.js', content: 'export const value = 42\n' },
]

beforeEach(() => {
  vi.resetAllMocks()

  getPackageManagerVersion.mockResolvedValue('11.5.1')

  resolvePackageManager.mockResolvedValue('npm')

  execCommand.mockImplementation(
    async (command: string, args: readonly string[]) => {
      if (args.includes('whoami')) return ''

      if (args.includes('view') || args.includes('info')) {
        throw notFoundError()
      }

      if (args.includes('pack')) {
        await writePackedTarball(args, 'packed-tarball')
        return ''
      }

      return ''
    }
  )

  downloadPublishedTarball.mockRejectedValue(
    new Error('downloadPublishedTarball was not configured for this test')
  )
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('preserves null repository context when omitted from package manifest and git remote', async () => {
  await writePackageJson(context.cwd, {})

  context.repository = null

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.repository).toBe(null)
})

test('overrides repository context with manifest configuration when package manifest defines repository', async () => {
  await writePackageJson(context.cwd, {
    repository: {
      type: 'git',
      url: 'https://github.com/user/repo2.git',
    },
  })

  context.repository = createMockRepository('gitlab')

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.repository).toEqual({
    host: 'github',
    owner: 'user',
    repo: 'repo2',
    url: 'https://github.com/user/repo2',
  })
})

test('resolves workspace members when defined in package.json or pnpm-workspace.yaml', async () => {
  const plugins = [plugin({ workspace })]

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
  })

  vi.mocked(loadPackages).mockClear()

  await executeReleaseWorkflow(context, plugins)

  expect(vi.mocked(loadPackages).mock.calls.map((call) => call.slice(0, 2)))
    .toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "entry": ".",
          "members": null,
        },
      ],
    ]
  `)

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ workspaces: ['packages/*'] }),
  })

  vi.mocked(loadPackages).mockClear()

  await executeReleaseWorkflow(context, plugins)

  expect(vi.mocked(loadPackages).mock.calls.map((call) => call.slice(0, 2)))
    .toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "entry": ".",
          "members": [
            "packages/*",
          ],
        },
      ],
    ]
  `)

  vol.fromJSON({
    '/repo/pnpm-workspace.yaml': 'packages:\n  - "apps/*"\n  - "packages/*"',
  })

  vi.mocked(loadPackages).mockClear()

  await executeReleaseWorkflow(context, plugins)

  expect(vi.mocked(loadPackages).mock.calls.map((call) => call.slice(0, 2)))
    .toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "entry": ".",
          "members": [
            "apps/*",
            "packages/*",
          ],
        },
      ],
    ]
  `)
})

test('stays inactive without a root package manifest', async () => {
  vol.fromJSON({
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { name: 'a', provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(loadPackages).not.toHaveBeenCalled()
  expect(publishPackage).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')

  expect(JSON.parse(await readFile('/repo/a/package.json', 'utf8'))).toEqual({
    name: 'a',
    version: '0.0.0',
  })
})

test('stays inactive when Yarn is the active package manager', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(4)

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(loadPackages).not.toHaveBeenCalled()
  expect(publishPackage).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('stays inactive in strict mode when Yarn is the active package manager', async () => {
  resolvePackageManager.mockResolvedValue('yarn')
  getPackageManagerMajorVersion.mockResolvedValue(4)

  context.strict = true

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(loadPackages).not.toHaveBeenCalled()
  expect(publishPackage).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('preserves configured workspace members when workspace options are explicitly provided', async () => {
  workspace.entry = '.'
  workspace.members = ['apps/*']

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ workspaces: ['packages/*'] }),
  })

  await executeReleaseWorkflow(context, [plugin({ workspace })])

  expect(vi.mocked(loadPackages).mock.calls.map((call) => call.slice(0, 2)))
    .toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "entry": ".",
          "members": [
            "apps/*",
          ],
        },
      ],
    ]
  `)
})

test('discovers valid packages and logs warnings when encountering invalid manifests', async () => {
  await provideAmbientAuth()

  workspace.entry = '.'
  workspace.members = ['packages/*']

  vol.fromJSON({
    '/repo/packages/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
      dependencies: { 'bar': 'workspace:^' },
    }),
    '/repo/packages/bar/package.json': JSON.stringify({
      name: 'bar',
      version: '1.0.0',
      dependencies: {},
    }),
    '/repo/packages/baz/package.json': JSON.stringify({
      name: 'baz',
      version: null,
      dependencies: {},
    }),
    '/repo/packages/qux/package.json': 'not a valid package.json',
    '/repo/pnpm-workspace.yaml': 'packages:\n  - packages/*',
    '/repo/package.json': JSON.stringify({
      version: '0.0.0',
      dependencies: { 'foo': 'workspace:^' },
    }),
  })

  context.packages = [
    {
      provider: undefined,
      name: '',
      entry: false,
      location: 'docs',
      dependencies: [] as string[],
    },
  ] as Package[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.packages).toMatchInlineSnapshot(`
    [
      {
        "dependencies": [],
        "entry": false,
        "files": "packages/bar/**/*",
        "location": "packages/bar",
        "name": "bar",
        "private": undefined,
        "provider": "@reelout/npm",
        "root": false,
        "version": "1.0.0",
      },
      {
        "dependencies": [
          "bar",
        ],
        "entry": false,
        "files": "packages/foo/**/*",
        "location": "packages/foo",
        "name": "foo",
        "private": undefined,
        "provider": "@reelout/npm",
        "root": false,
        "version": "1.0.0",
      },
      {
        "dependencies": [
          "foo",
        ],
        "entry": true,
        "files": "!{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,yarn.lock,packages/*/**/*}",
        "location": ".",
        "name": "",
        "private": undefined,
        "provider": "@reelout/npm",
        "root": true,
        "version": "0.0.0",
      },
      {
        "dependencies": [],
        "entry": false,
        "location": "docs",
        "name": "",
        "provider": undefined,
      },
    ]
  `)
  expect(logger.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "[33mPackage could not be loaded: Package version "null" in "packages/baz" is not a valid SemVer.[39m",
      ],
      [
        "[33mPackage could not be loaded: JSON file at "/repo/packages/qux/package.json" could not be parsed.[39m",
      ],
      [
        "Status: [32mSUCCESS[39m",
      ],
      [
        "Release complete: [33mNo packages are scheduled for release.[39m",
      ],
    ]
  `)
})

test('filters discovered packages against the context filter patterns', async () => {
  workspace.entry = '.'
  workspace.members = ['packages/*']

  vol.fromJSON({
    '/repo/packages/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
      dependencies: {},
    }),
    '/repo/packages/bar/package.json': JSON.stringify({
      name: 'bar',
      version: '1.0.0',
      dependencies: {},
    }),
    '/repo/pnpm-workspace.yaml': 'packages:\n  - packages/*',
    '/repo/package.json': JSON.stringify({
      version: '0.0.0',
      dependencies: {},
    }),
  })

  context.filter = ['bar']

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.packages.map((pkg) => pkg.name)).toEqual(['bar'])
})

test('keeps every named non-excluded package for negation-only filters', async () => {
  workspace.entry = '.'
  workspace.members = ['packages/*']

  vol.fromJSON({
    '/repo/packages/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
      dependencies: {},
    }),
    '/repo/packages/bar/package.json': JSON.stringify({
      name: 'bar',
      version: '1.0.0',
      dependencies: {},
    }),
    '/repo/pnpm-workspace.yaml': 'packages:\n  - packages/*',
    '/repo/package.json': JSON.stringify({
      version: '0.0.0',
      dependencies: {},
    }),
  })

  context.filter = ['!foo']

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.packages.map((pkg) => pkg.name)).toEqual(['bar'])
})

test('updates dependency versions in package manifests when release plans are present', async () => {
  const cwd = '/repo'
  workspace.entry = '.'
  workspace.members = ['*']

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({
      name: 'a',
      version: '1.0.0',
      dependencies: {
        x: '^9.0.0',
      },
      devDependencies: {
        b: '^2.0.0',
        c: '^3.0.0',
        y: '^9.0.0',
      },
      peerDependencies: {
        b: '^2.0.0',
        c: 'workspace:^',
      },
    }),
    '/repo/b/package.json': JSON.stringify({
      name: 'b',
      version: '2.0.0',
    }),
    '/repo/c/package.json': JSON.stringify({
      name: 'c',
      version: '3.0.0',
    }),
  })

  context.plans = [
    {
      package: {
        ...(await buildPackage({
          rootDir: cwd,
          packageDir: 'a',
          workspace,
          packageManager: 'npm',
        })),
        provider: PLUGIN_NAME,
      },
      history: [],
      release: null,
    },
    {
      package: {
        ...(await buildPackage({
          rootDir: cwd,
          packageDir: 'b',
          workspace,
          packageManager: 'npm',
        })),
        provider: PLUGIN_NAME,
      },
      history: [],
      release: { type: 'patch', version: '2.0.1' },
    },
    {
      package: {
        ...(await buildPackage({
          rootDir: cwd,
          packageDir: 'c',
          workspace,
          packageManager: 'npm',
        })),
        provider: PLUGIN_NAME,
      },
      history: [],
      release: { type: 'minor', version: '3.1.0' },
    },
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(vol.toJSON()).toMatchInlineSnapshot(`
    {
      "/repo/a/package.json": "{
      "name": "a",
      "version": "1.0.0",
      "dependencies": {
        "x": "^9.0.0"
      },
      "devDependencies": {
        "b": "^2.0.1",
        "c": "^3.1.0",
        "y": "^9.0.0"
      },
      "peerDependencies": {
        "b": "^2.0.1",
        "c": "workspace:^"
      }
    }
    ",
      "/repo/b/package.json": "{
      "name": "b",
      "version": "2.0.1"
    }
    ",
      "/repo/c/package.json": "{
      "name": "c",
      "version": "3.1.0"
    }
    ",
      "/repo/package.json": "{"name":"root","version":"0.0.0"}",
    }
  `)
})

test('does not modify package manifests when dry-run mode is enabled', async () => {
  await provideAmbientAuth()

  vi.spyOn(context, 'dryRun', 'get').mockReturnValue(true)

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: {
        name: 'a',
        provider: PLUGIN_NAME,
        location: 'a',
        version: '1.2.2',
      },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
    {
      package: { location: 'b' },
      history: [] as GitCommit[],
      release: null,
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(vol.toJSON()).toEqual({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })
  expect(logger.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "[33mCould not verify publish permission for "a@1.2.3": the registry will reject the publish if access is missing.[39m",
      ],
      [
        "Status: [32mSUCCESS[39m [33m(dry run)[39m",
      ],
      [
        "Release complete: [1m[32m1 released[39m[22m [90m(1)[39m

    [44m a [49m[42m 1.2.3 ← 1.2.2 [49m
    ",
      ],
    ]
  `)
})

test('does not modify package manifests when owned by another provider', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({
      name: 'a',
      version: '1.0.0',
      devDependencies: { b: '^1.0.0' },
    }),
    '/repo/b/package.json': JSON.stringify({
      name: 'b',
      version: '1.0.0',
    }),
  })

  context.plans = [
    {
      package: {
        name: 'a',
        provider: PLUGIN_NAME,
        location: 'a',
        version: '1.0.0',
        private: false,
      },
      history: [] as GitCommit[],
      release: { type: 'patch', version: '1.0.1' },
    },
    {
      package: {
        name: 'b',
        provider: '@reelout/cargo',
        location: 'b',
        version: '1.0.0',
        private: false,
      },
      history: [] as GitCommit[],
      release: { type: 'patch', version: '1.0.1' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(vol.toJSON()).toMatchInlineSnapshot(`
    {
      "/repo/a/package.json": "{
      "name": "a",
      "version": "1.0.1",
      "devDependencies": {
        "b": "^1.0.0"
      }
    }
    ",
      "/repo/b/package.json": "{"name":"b","version":"1.0.0"}",
      "/repo/package.json": "{"name":"root","version":"0.0.0"}",
    }
  `)
})

test('does not publish packages when owned by another provider', async () => {
  await provideAmbientAuth()

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: {
        provider: PLUGIN_NAME,
        location: 'a',
        version: '1.0.0',
        private: false,
      },
      history: [] as GitCommit[],
      release: { type: 'patch', version: '1.0.1' },
    },
    {
      package: {
        provider: '@reelout/cargo',
        location: 'b',
        version: '1.0.0',
        private: false,
      },
      history: [] as GitCommit[],
      release: { type: 'patch', version: '1.0.1' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(1)
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "private": false,
            "provider": "@reelout/npm",
            "version": "1.0.0",
          },
          "release": {
            "type": "patch",
            "version": "1.0.1",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('skips authentication and publishing when packages are private', async () => {
  await provideAmbientAuth()

  prepareAuth.mockRejectedValue(new Error('Auth token is missing.'))

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { location: 'a', version: '1.2.2', private: true },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
    {
      package: { location: 'b', version: '2.0.0-rc', private: true },
      history: [] as GitCommit[],
      release: { version: '2.0.0' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(prepareAuth).toHaveBeenCalledTimes(0)
  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(logger.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Status: [32mSUCCESS[39m",
      ],
      [
        "Release complete: [1m[32m2 released[39m[22m [90m(1)[39m

    [90m ./a [39m[42m 1.2.3 ← 1.2.2 [49m

    [90m ./b [39m[42m 2.0.0 ← 2.0.0-rc [49m
    ",
      ],
    ]
  `)
})

test('forwards dryRun flag to publisher when dry-run mode is enabled', async () => {
  await provideAmbientAuth()

  vi.spyOn(context, 'dryRun', 'get').mockReturnValue(true)

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', version: '1.2.2' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
    {
      package: { provider: PLUGIN_NAME, location: 'b', version: '1.2.3' },
      history: [] as GitCommit[],
      release: { version: '2.0.0' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(prepareAuth).toHaveBeenCalledTimes(2)
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
            "version": "1.2.2",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": true,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "b",
            "provider": "@reelout/npm",
            "version": "1.2.3",
          },
          "release": {
            "version": "2.0.0",
          },
        },
        {
          "access": undefined,
          "dryRun": true,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
  expect(logger.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Status: [32mSUCCESS[39m [33m(dry run)[39m",
      ],
      [
        "Release complete: [1m[32m2 released[39m[22m [90m(1)[39m

    [90m ./a [39m[42m 1.2.3 ← 1.2.2 [49m

    [90m ./b [39m[42m 2.0.0 ← 1.2.3 [49m
    ",
      ],
    ]
  `)
})

test('forwards access, provenance, and stage options to publisher when explicitly configured', async () => {
  await provideAmbientAuth()

  vi.spyOn(context, 'releaseChannel', 'get').mockReturnValue('beta')

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
    {
      package: { provider: PLUGIN_NAME, location: 'b' },
      history: [] as GitCommit[],
      release: { version: '2.0.0' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [
    plugin({ access: 'restricted', provenance: true, stage: false }),
  ])

  expect(prepareAuth.mock.calls).toMatchInlineSnapshot(`
    [
      [
        {
          "cwd": "/repo",
        },
      ],
      [
        {
          "cwd": "/repo",
        },
      ],
    ]
  `)
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": "restricted",
          "dryRun": false,
          "provenance": true,
          "stage": false,
          "tag": "beta",
        },
      ],
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "b",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "2.0.0",
          },
        },
        {
          "access": "restricted",
          "dryRun": false,
          "provenance": true,
          "stage": false,
          "tag": "beta",
        },
      ],
    ]
  `)
})

test('enables provenance automatically when publishing to a public GitHub repository', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': 'mock-github-token',
  }

  isGitHubRepositoryPublic.mockResolvedValueOnce(true)

  context.repository = repository

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://github.com/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitHubRepositoryPublic).toHaveBeenCalledWith(
    'mock-github-token',
    context.repository
  )
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": true,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('enables provenance automatically when publishing to a public GitLab repository', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITLAB_TOKEN': 'mock-gitlab-token',
  }

  isGitLabRepositoryPublic.mockResolvedValueOnce(true)

  context.repository = createMockRepository('gitlab')

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://gitlab.com/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitLabRepositoryPublic).toHaveBeenCalledWith(
    'mock-gitlab-token',
    context.repository
  )
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": true,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('disables provenance automatically when publishing to a private GitHub repository', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': 'mock-github-token',
  }

  isGitHubRepositoryPublic.mockResolvedValueOnce(false)

  context.repository = repository

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://github.com/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitHubRepositoryPublic).toHaveBeenCalledWith(
    'mock-github-token',
    context.repository
  )
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": false,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('leaves provenance undefined when repository visibility check fails', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': 'mock-github-token',
  }

  isGitHubRepositoryPublic.mockRejectedValueOnce(new Error('API error'))

  context.repository = repository

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://github.com/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitHubRepositoryPublic).toHaveBeenCalledWith(
    'mock-github-token',
    context.repository
  )
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('leaves provenance undefined when repository host is unsupported', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': 'mock-github-token',
    'GITLAB_TOKEN': 'mock-gitlab-token',
  }

  context.repository = createMockRepository('bitbucket')

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://bitbucket.org/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitHubRepositoryPublic).not.toHaveBeenCalled()
  expect(isGitLabRepositoryPublic).not.toHaveBeenCalled()
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('leaves provenance undefined when repository host tokens are missing', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': undefined,
    'GITLAB_TOKEN': undefined,
  }

  context.repository = repository

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://github.com/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitHubRepositoryPublic).not.toHaveBeenCalled()
  expect(isGitLabRepositoryPublic).not.toHaveBeenCalled()
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('leaves provenance undefined when the package manifest does not define a repository', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': 'mock-github-token',
  }

  isGitHubRepositoryPublic.mockResolvedValueOnce(true)

  context.repository = repository

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(isGitHubRepositoryPublic).not.toHaveBeenCalled()
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('leaves provenance undefined when the context repository no longer matches the manifest repository', async () => {
  await provideAmbientAuth()

  context.env = {
    'GITHUB_TOKEN': 'mock-github-token',
  }

  isGitHubRepositoryPublic.mockResolvedValueOnce(true)

  context.repository = repository

  const mutator: ReleasePlugin = {
    name: 'mutator',
    version: '0.0.0',
    write: async (mutatedContext, next) => {
      mutatedContext.repository = createMockRepository('gitlab')
      return next(mutatedContext)
    },
  }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root',
      repository: {
        type: 'git',
        url: 'https://github.com/mock-owner/mock-repo.git',
      },
    }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin(), mutator])

  expect(isGitHubRepositoryPublic).not.toHaveBeenCalled()
  expect(publishPackage.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "/repo",
        {
          "history": [],
          "package": {
            "location": "a",
            "provider": "@reelout/npm",
          },
          "release": {
            "version": "1.2.3",
          },
        },
        {
          "access": undefined,
          "dryRun": false,
          "provenance": undefined,
          "stage": undefined,
          "tag": undefined,
        },
      ],
    ]
  `)
})

test('rejects workflow execution when auth token setup fails', async () => {
  await provideAmbientAuth()

  prepareAuth.mockRejectedValue(new Error('Auth token is missing.'))

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
    {
      package: { provider: PLUGIN_NAME, location: 'b' },
      history: [] as GitCommit[],
      release: { version: '2.0.0' },
    },
  ] as ReleasePlan[]

  await expect(
    executeReleaseWorkflow(context, [plugin()])
  ).rejects.toMatchInlineSnapshot(`[Error: Auth token is missing.]`)

  expect(prepareAuth).toHaveBeenCalledTimes(1)
  expect(publishPackage).toHaveBeenCalledTimes(1)
  expect(logger.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Status: [31mFAILURE[39m",
      ],
      [
        "Release complete: [31mAuth token is missing.[39m",
      ],
    ]
  `)
})

test('skips publishing when registry authentication is unavailable', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
    '/repo/b/package.json': JSON.stringify({ name: 'b', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
    {
      package: { provider: PLUGIN_NAME, location: 'b', name: 'b' },
      history: [] as GitCommit[],
      release: { version: '2.0.0' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(execCommand).toHaveBeenCalledTimes(0)
  expect(
    logger.mock.calls.filter(
      ([message]) =>
        typeof message === 'string' &&
        message.includes(
          'Packages will not be published: no registry credentials are configured for "a@1.2.3"'
        ) &&
        message.includes('Set NPM_TOKEN')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('fails fast before publishing when registry authentication is unavailable in strict mode', async () => {
  context.strict = true

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'in strict mode. Set NPM_TOKEN'
  )

  expect(vol.toJSON()).toEqual({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })
  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(execCommand).toHaveBeenCalledTimes(0)
})

test('names the NODE_AUTH_TOKEN remedy when registry authentication is unavailable', async () => {
  context.env = { NODE_AUTH_TOKEN: 'mock-node-auth-token' }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(execCommand).toHaveBeenCalledTimes(0)
  expect(
    logger.mock.calls.filter(
      ([message]) =>
        typeof message === 'string' &&
        message.includes(
          'Packages will not be published: no registry credentials are configured for "a@1.2.3"'
        ) &&
        message.includes('Set NPM_TOKEN')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('names the NODE_AUTH_TOKEN remedy when registry authentication is unavailable in strict mode', async () => {
  context.strict = true

  context.env = { NODE_AUTH_TOKEN: 'mock-node-auth-token' }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'in strict mode. Set NPM_TOKEN'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(execCommand).toHaveBeenCalledTimes(0)
})

test('rejects workflow execution when registry authentication verification fails', async () => {
  context.env = { NPM_TOKEN: 'mock-expired-token' }

  execCommand.mockRejectedValueOnce(
    new Error('401 Unauthorized: invalid auth token')
  )

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The injected NPM_TOKEN is invalid or expired.'
  )

  expect(execCommand).toHaveBeenCalledTimes(2)
  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('verifies NPM_TOKEN with a whoami pre-flight before publishing', async () => {
  context.env = { NPM_TOKEN: 'mock-npm-token' }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a', '--json', '--registry', 'https://registry.npmjs.org/'],
      {
        cwd: '/repo/a',
        env: {
          NPM_TOKEN: 'mock-npm-token',
          'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
        },
        signal: undefined,
      },
    ],
    [
      'npm',
      ['whoami', '--registry', 'https://registry.npmjs.org/'],
      {
        cwd: '/repo/a',
        env: {
          NPM_TOKEN: 'mock-npm-token',
          'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
        },
        signal: undefined,
      },
    ],
    [
      'npm',
      [
        'view',
        'a@1.2.3',
        '--json',
        '--registry',
        'https://registry.npmjs.org/',
      ],
      {
        cwd: '/repo/a',
        env: {
          NPM_TOKEN: 'mock-npm-token',
          'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
        },
        signal: undefined,
      },
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('verifies ambient registry credentials with a whoami pre-flight before publishing', async () => {
  await provideAmbientAuth()

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a', '--json', '--registry', 'https://registry.npmjs.org/'],
      { cwd: '/repo/a', env: {}, signal: undefined },
    ],
    [
      'npm',
      ['whoami', '--registry', 'https://registry.npmjs.org/'],
      { cwd: '/repo/a', env: {}, signal: undefined },
    ],
    [
      'npm',
      [
        'view',
        'a@1.2.3',
        '--json',
        '--registry',
        'https://registry.npmjs.org/',
      ],
      { cwd: '/repo/a', env: {}, signal: undefined },
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('rejects workflow execution when ambient registry credentials fail verification', async () => {
  await provideAmbientAuth()

  execCommand.mockRejectedValueOnce(
    new Error('401 Unauthorized: invalid auth token')
  )

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The ambient registry credentials are invalid or expired.'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('publishes without a whoami pre-flight when NPM_ID_TOKEN is available', async () => {
  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    GITLAB_CI: 'true',
  }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand).toHaveBeenCalledTimes(0)
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('verifies trusted publishing before probing publishable plans', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createReleasePlan({ name: 'b', location: 'b', releaseVersion: '2.0.0' }),
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(verifyTrustedPublishing).toHaveBeenCalledTimes(1)

  expect(verifyTrustedPublishing).toHaveBeenCalledBefore(execCommand)

  expect(verifyTrustedPublishing).toHaveBeenCalledWith(
    context,
    context.plans,
    expect.objectContaining({ name: 'npm', isNpm: true }),
    PLUGIN_NAME
  )
})

test('verifies trusted publishing in dry-run mode', async () => {
  vi.spyOn(context, 'dryRun', 'get').mockReturnValue(true)

  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(verifyTrustedPublishing).toHaveBeenCalledTimes(1)
})

test('verifies publish access and probes with the injected NPM_TOKEN when trusted publishing falls back to credentials', async () => {
  const context = createMockContext()

  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    NPM_TOKEN: 'mock-npm-token',
    GITHUB_ACTIONS: 'true',
  }

  verifyTrustedPublishing.mockImplementation(async () => {
    markCredentialFallbacks(context, ['a'])

    return new Set()
  })

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  const injectedEnv = {
    NPM_ID_TOKEN: 'mock-id-token',
    NPM_TOKEN: 'mock-npm-token',
    GITHUB_ACTIONS: 'true',
    'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
  }

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a', '--json', '--registry', NPMJS],
      { cwd: '/repo/a', env: injectedEnv, signal: undefined },
    ],
    [
      'npm',
      ['whoami', '--registry', NPMJS],
      { cwd: '/repo/a', env: injectedEnv, signal: undefined },
    ],
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      { cwd: '/repo/a', env: injectedEnv, signal: undefined },
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(1)
  expect(context.outcome?.status).toBe('success')
})

test('fails configuration when the package manager cannot publish with OIDC trusted publishing', async () => {
  const context = createMockContext()

  context.strict = true

  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    GITLAB_CI: 'true',
  }

  getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing requires npm >= 11.5.1, but "11.0.0" was found.'
  )

  expect(publishPackage).not.toHaveBeenCalled()
})

test('fails configuration when npm predates the CircleCI OIDC exchange', async () => {
  const context = createMockContext()

  context.strict = true

  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    CIRCLECI: 'true',
  }

  getPackageManagerVersion.mockResolvedValueOnce('11.5.1')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing requires npm >= 11.11.0, but "11.5.1" was found.'
  )

  expect(publishPackage).not.toHaveBeenCalled()
})

test('warns and skips publishing when OIDC environment tokens cannot publish with the npm CLI', async () => {
  context.env = { NPM_ID_TOKEN: 'mock-id-token' }

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).not.toHaveBeenCalled()

  expect(
    warnCalls().filter((message) =>
      message.includes(
        'OIDC environment tokens cannot publish with npm here: npm attempts its trusted-publishing exchange only on GitHub Actions and GitLab CI, and on CircleCI since 11.11.0.'
      )
    )
  ).toHaveLength(1)

  expect(
    warnCalls().filter(
      (message) =>
        message.includes(
          'Packages will not be published: no registry credentials are configured for "a@1.2.3"'
        ) && message.includes('Set NPM_TOKEN')
    )
  ).toHaveLength(1)
})

test('fails configuration when pnpm predates the pre-issued NPM_ID_TOKEN exchange', async () => {
  const context = createMockContext()

  context.strict = true

  context.env = { NPM_ID_TOKEN: 'mock-id-token' }

  resolvePackageManager.mockResolvedValue('pnpm')

  getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing requires pnpm >= 11.0.7, but "11.0.0" was found.'
  )

  expect(publishPackage).not.toHaveBeenCalled()
})

test('fails configuration when pnpm predates the OIDC exchange on GitHub Actions', async () => {
  const context = createMockContext()

  context.strict = true

  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    GITHUB_ACTIONS: 'true',
  }

  resolvePackageManager.mockResolvedValue('pnpm')

  getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing requires pnpm >= 11.0.7, but "11.0.0" was found.'
  )

  expect(publishPackage).not.toHaveBeenCalled()
})

test('fails configuration when pnpm 11.0.6 predates the pre-issued NPM_ID_TOKEN exchange', async () => {
  const context = createMockContext()

  context.strict = true

  context.env = { NPM_ID_TOKEN: 'mock-id-token' }

  resolvePackageManager.mockResolvedValue('pnpm')

  getPackageManagerVersion.mockResolvedValueOnce('11.0.6')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing requires pnpm >= 11.0.7, but "11.0.6" was found.'
  )

  expect(publishPackage).not.toHaveBeenCalled()
})

test('publishes with the pre-issued NPM_ID_TOKEN when pnpm reaches 11.0.7', async () => {
  const context = createMockContext()

  context.env = { NPM_ID_TOKEN: 'mock-id-token' }

  resolvePackageManager.mockResolvedValue('pnpm')

  getPackageManagerVersion.mockResolvedValue('11.0.7')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('previews the authentication skip identically in dry-run mode', async () => {
  vi.spyOn(context, 'dryRun', 'get').mockReturnValue(true)

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a', name: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(execCommand).toHaveBeenCalledTimes(0)
  expect(
    logger.mock.calls.filter(
      ([message]) =>
        typeof message === 'string' &&
        message.includes(
          'Packages will not be published: no registry credentials are configured for "a@1.2.3"'
        ) &&
        message.includes('Set NPM_TOKEN')
    )
  ).toHaveLength(1)
})

test('publishes without a whoami pre-flight when GitHub Actions OIDC tokens are available', async () => {
  context.env = {
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://mock.url',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
    GITHUB_ACTIONS: 'true',
  }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({ name: 'a', version: '0.0.0' }),
  })

  context.plans = [
    {
      package: { provider: PLUGIN_NAME, location: 'a' },
      history: [] as GitCommit[],
      release: { version: '1.2.3' },
    },
  ] as ReleasePlan[]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand).toHaveBeenCalledTimes(0)
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('probes each complete release plan before publishing when the version is absent', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createReleasePlan({ name: 'b', location: 'b', releaseVersion: '2.0.0' }),
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      {
        cwd: '/repo/a',
        env: { NPM_ID_TOKEN: 'mock-id-token', GITLAB_CI: 'true' },
        signal: undefined,
      },
    ],
    [
      'npm',
      ['view', 'b@2.0.0', '--json', '--registry', NPMJS],
      {
        cwd: '/repo/b',
        env: { NPM_ID_TOKEN: 'mock-id-token', GITLAB_CI: 'true' },
        signal: undefined,
      },
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(2)
  expect(context.outcome?.status).toBe('success')
})

test('skips the publish and syncs the dist-tag when the registry already has an identical version', async () => {
  provideOidcEnvironmentTokens()

  context.releaseChannel = 'next'

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => publishedManifest())

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      {
        cwd: '/repo/a',
        env: { NPM_ID_TOKEN: 'mock-id-token', GITLAB_CI: 'true' },
        signal: undefined,
      },
    ],
    [
      'npm',
      ['pack', '--pack-destination', expect.any(String)],
      {
        cwd: '/repo/a',
        env: { NPM_ID_TOKEN: 'mock-id-token', GITLAB_CI: 'true' },
        signal: undefined,
      },
    ],
    [
      'npm',
      ['dist-tag', 'add', 'a@1.2.3', 'next', '--registry', NPMJS],
      {
        cwd: '/repo/a',
        env: { NPM_ID_TOKEN: 'mock-id-token', GITLAB_CI: 'true' },
        signal: undefined,
      },
    ],
  ])
  expect(downloadPublishedTarball).toHaveBeenCalledTimes(1)
  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(
    warnCalls().filter((message) =>
      message.includes('Skipping publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('does not run a dist-tag command when the channel tag already points at the released version', async () => {
  provideOidcEnvironmentTokens()

  context.releaseChannel = 'next'

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () =>
    publishedManifest({ next: '1.2.3' })
  )

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      expect.anything(),
    ],
    [
      'npm',
      ['pack', '--pack-destination', expect.any(String)],
      expect.anything(),
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('syncs the default latest dist-tag when no release channel is set', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => publishedManifest())

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls[2]).toEqual([
    'npm',
    ['dist-tag', 'add', 'a@1.2.3', 'latest', '--registry', NPMJS],
    expect.anything(),
  ])
})

test('skips the publish of an identical version reported as a one-element array', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () =>
    JSON.stringify([JSON.parse(publishedManifest())])
  )

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(
    warnCalls().filter((message) =>
      message.includes('Skipping publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
})

test('skips downloading the published tarball when its recorded integrity matches the packed tarball', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () =>
    publishedManifest(
      { latest: '1.0.0' },
      `sha512-${createHash('sha512').update('packed-tarball').digest('base64')}`
    )
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(downloadPublishedTarball).toHaveBeenCalledTimes(0)
  expect(isPackageTarballIdentical).toHaveBeenCalledTimes(0)
  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(
    warnCalls().filter((message) =>
      message.includes('Skipping publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('compares content after download when the recorded integrity does not match the packed tarball', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () =>
    publishedManifest(
      { latest: '1.0.0' },
      `sha512-${createHash('sha512').update('other-tarball').digest('base64')}`
    )
  )

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(downloadPublishedTarball).toHaveBeenCalledTimes(1)
  expect(isPackageTarballIdentical).toHaveBeenCalledTimes(1)
  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(
    warnCalls().filter((message) =>
      message.includes('Skipping publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('rejects before any publish when the registry version content cannot be verified as identical', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createReleasePlan({ name: 'b', location: 'b', releaseVersion: '2.0.0' }),
  ]

  execCommand.mockImplementationOnce(async () => publishedManifest())

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValueOnce(false)

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
  )

  expect(execCommand).toHaveBeenCalledTimes(2)
  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('rejects before any publish when the published manifest lacks a tarball URL', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () =>
    JSON.stringify({
      name: 'a',
      version: '1.2.3',
      'dist-tags': { latest: '1.2.3' },
    })
  )

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
  )

  expect(downloadPublishedTarball).toHaveBeenCalledTimes(0)
  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('rejects before any publish when the published tarball cannot be downloaded', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => publishedManifest())

  downloadPublishedTarball.mockRejectedValueOnce(
    new Error('network unreachable')
  )

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('rejects before any publish when the local tarball cannot be packed', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand
    .mockImplementationOnce(async () => publishedManifest())
    .mockImplementationOnce(async () => {
      throw new Error("Command 'npm pack' failed (exit code 1)")
    })

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('rejects when the probe fails with an authentication error', async () => {
  const context = createMockContext()

  context.env = {
    NPM_ID_TOKEN: 'mock-id-token',
    GITLAB_CI: 'true',
  }

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => {
    throw new Error(
      "Command 'npm view a@1.2.3 --json' failed (exit code 1)\nnpm error code E401\nnpm error 401 Unauthorized"
    )
  })

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'E401'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('rejects when the probe output cannot be parsed', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => 'not-json')

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Registry metadata for "a@1.2.3" could not be parsed'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('rejects when the probe output is not a manifest object', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => 'null')

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Registry metadata for "a@1.2.3" could not be parsed: unexpected metadata format'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})

test('previews identical-version skips in dry-run without publishing or syncing dist-tags', async () => {
  provideOidcEnvironmentTokens()

  context.dryRun = true
  context.releaseChannel = 'next'

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => publishedManifest())

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      expect.anything(),
    ],
    [
      'npm',
      ['pack', '--pack-destination', expect.any(String)],
      expect.anything(),
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(
    warnCalls().filter((message) =>
      message.includes('Skipping publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('treats a mid-publish already-published rejection with identical content as published', async () => {
  provideOidcEnvironmentTokens()

  context.releaseChannel = 'next'

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand
    .mockImplementationOnce(async () => {
      throw notFoundError()
    })
    .mockImplementationOnce(async () => publishedManifest({}))

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  publishPackage.mockRejectedValueOnce(publishOverError())

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      expect.anything(),
    ],
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      expect.anything(),
    ],
    [
      'npm',
      ['pack', '--pack-destination', expect.any(String)],
      expect.anything(),
    ],
    [
      'npm',
      ['dist-tag', 'add', 'a@1.2.3', 'next', '--registry', NPMJS],
      expect.anything(),
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(1)
  expect(
    warnCalls().filter((message) =>
      message.includes('Treating publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('names the packages a failed dist-tag sync after a verified recovery left unpublished', async () => {
  context.env = { NPM_TOKEN: 'mock-npm-token' }

  context.releaseChannel = 'next'

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createCompleteReleasePlan({ name: 'b', location: 'b' }),
  ]

  let aViews = 0

  execCommand.mockImplementation(
    async (command: string, args: readonly string[]) => {
      if (args.includes('whoami')) return ''

      if (args.includes('dist-tag')) {
        throw new Error('the dist-tag command failed')
      }

      if (args.includes('view') || args.includes('info')) {
        if (args[0] === 'view' && args[1] === 'a@1.2.3') {
          aViews += 1

          if (aViews === 1) {
            throw notFoundError()
          }

          return publishedManifest()
        }

        throw notFoundError()
      }

      if (args.includes('pack')) {
        await writePackedTarball(args, 'packed-tarball')
        return ''
      }

      return ''
    }
  )

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  publishPackage.mockRejectedValueOnce(publishOverError())

  const failure = await executeReleaseWorkflow(context, [plugin()]).then(
    () => undefined,
    (error: unknown) => error
  )

  expect((failure as Error).message).toBe(
    'Package "b" was not published because the recovery of the already-published rejection of "a@1.2.3" failed after the concurrent publication was verified. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('rethrows the original publish error when the mid-publish race published different content', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand
    .mockImplementationOnce(async () => {
      throw notFoundError()
    })
    .mockImplementationOnce(async () => publishedManifest())

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValueOnce(false)

  publishPackage.mockRejectedValueOnce(publishOverError())

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'You cannot publish over the previously published versions: 1.2.3.'
  )
})

test('rethrows the original publish error when the version is still absent after the race', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => {
    throw notFoundError()
  })

  publishPackage.mockRejectedValueOnce(publishOverError())

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'You cannot publish over the previously published versions: 1.2.3.'
  )
})

test('rethrows the original publish error when the version cannot be re-probed after the race', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand
    .mockImplementationOnce(async () => {
      throw notFoundError()
    })
    .mockImplementationOnce(async () => {
      throw new Error(
        `Command 'npm view a@1.2.3 --json --registry ${NPMJS}' failed (exit code 1)
npm error code E500
npm error 500 Internal server error`
      )
    })

  publishPackage.mockRejectedValueOnce(publishOverError())

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'You cannot publish over the previously published versions: 1.2.3.'
  )

  expect(execCommand).toHaveBeenCalledTimes(2)
})

test('rethrows non-race publish failures without re-probing', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  publishPackage.mockRejectedValueOnce(
    new Error("Command 'npm publish' failed (exit code 1) network unreachable")
  )

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'network unreachable'
  )

  expect(execCommand).toHaveBeenCalledTimes(1)
})

test('names the packages a failed publish left unpublished', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createCompleteReleasePlan({ name: 'b', location: 'b' }),
  ]

  publishPackage.mockRejectedValueOnce(
    new Error("Command 'npm publish' failed (exit code 1) network unreachable")
  )

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Packages "a", "b" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )

  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('diagnoses a one-time-password rejection with the npm remedies', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  const cause = otpError()

  publishPackage.mockRejectedValueOnce(cause)

  const error = await executeReleaseWorkflow(context, [plugin()]).then(
    () => undefined,
    (failure: unknown) => failure
  )

  expect((error as Error).message).toBe(
    'The registry rejected the publish of "a" with a one-time-password requirement: a non-interactive release cannot provide one. Publish with a granular access token whose Bypass-2FA setting is enabled (npm removes direct publishing with bypass-2FA tokens in January 2027), enable the "stage" option of the @reelout/npm plugin to stage versions for approval instead (npm 11.15.0 or newer), or turn off the npm account\'s two-factor authentication requirement for publishing, then retry the release.'
  )
  expect((error as Error).cause).toBe(cause)
})

test('names the packages a one-time-password rejection left unpublished', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createCompleteReleasePlan({ name: 'b', location: 'b' }),
  ]

  publishPackage.mockRejectedValueOnce(otpError())

  const error = await executeReleaseWorkflow(context, [plugin()]).then(
    () => undefined,
    (failure: unknown) => failure
  )

  expect((error as Error).message).toContain(
    'The registry rejected the publish of "a" with a one-time-password requirement'
  )
  expect((error as Error).message).toContain(
    'Packages "a", "b" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('falls back to staged publishing when the registry requires staging', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  publishPackage.mockRejectedValueOnce(stageRequiredError())

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(2)
  expect(
    publishPackage.mock.calls.map(
      (call) => (call[2] as { stage: boolean | undefined }).stage
    )
  ).toEqual([undefined, true])
  expect(
    warnCalls().filter((message) =>
      message.includes('Falling back to staged publish of "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(
    warnCalls().filter((message) =>
      message.includes('Packages were staged instead of published: "a@1.2.3"')
    )
  ).toHaveLength(1)
  expect(context.outcome?.status).toBe('success')
})

test('names the pnpm stage commands in the staged summary', async () => {
  provideOidcEnvironmentTokens()

  resolvePackageManager.mockResolvedValue('pnpm')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  publishPackage.mockRejectedValueOnce(stageRequiredError())

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().filter((message) =>
      message.includes(
        'with "pnpm stage list" and finish the release with "pnpm stage approve <stage-id>"'
      )
    )
  ).toHaveLength(1)
})

test('rethrows the stage-required rejection when the stage option disables the fallback', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  publishPackage.mockRejectedValueOnce(stageRequiredError())

  await expect(
    executeReleaseWorkflow(context, [plugin({ stage: false })])
  ).rejects.toThrow('E_STAGE_REQUIRED')

  expect(publishPackage).toHaveBeenCalledTimes(1)
  expect(
    warnCalls().filter((message) =>
      message.includes(
        'Staged publish fallback for "a@1.2.3" is disabled by the "stage" option, but the registry requires staged publishing. Set "stage" to true or remove the option to enable staged publishing.'
      )
    )
  ).toHaveLength(1)
})

test('rethrows the stage-required rejection when the package targets another registry', async () => {
  provideOidcEnvironmentTokens()

  context.env = { ...context.env, NPM_TOKEN: 'mock-npm-token' }

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ name: 'root', version: '0.0.0' }),
    '/repo/a/package.json': JSON.stringify({
      name: 'a',
      version: '1.2.2',
      publishConfig: { registry: 'https://registry.example.com/' },
    }),
  })

  context.plans = [createCompleteReleasePlan()]

  publishPackage.mockRejectedValueOnce(stageRequiredError())

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'E_STAGE_REQUIRED'
  )

  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('names the packages a declined staged-publishing fallback left unpublished', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createCompleteReleasePlan({ name: 'b', location: 'b' }),
  ]

  const cause = stageRequiredError()

  publishPackage.mockRejectedValueOnce(cause)

  const error = await executeReleaseWorkflow(context, [
    plugin({ stage: false }),
  ]).then(
    () => undefined,
    (failure: unknown) => failure
  )

  expect((error as Error).message).toBe(
    'Packages "a", "b" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect((error as Error).cause).toBe(cause)
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('fails the release when the staged retry also fails', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  publishPackage
    .mockRejectedValueOnce(stageRequiredError())
    .mockRejectedValueOnce(new Error('staged publish failed'))

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'staged publish failed'
  )

  expect(publishPackage).toHaveBeenCalledTimes(2)
})

test('diagnoses a one-time-password rejection from the staged retry without the staged-publishing remedy', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createCompleteReleasePlan(),
    createCompleteReleasePlan({ name: 'b', location: 'b' }),
  ]

  const cause = otpError()

  publishPackage
    .mockRejectedValueOnce(stageRequiredError())
    .mockRejectedValueOnce(cause)

  const error = await executeReleaseWorkflow(context, [plugin()]).then(
    () => undefined,
    (failure: unknown) => failure
  )

  expect((error as Error).message).toBe(
    'The registry rejected the publish of "a" with a one-time-password requirement: a non-interactive release cannot provide one. Publish with a granular access token whose Bypass-2FA setting is enabled (npm removes direct publishing with bypass-2FA tokens in January 2027), or turn off the npm account\'s two-factor authentication requirement for publishing, then retry the release. Packages "a", "b" were not published because the publish of "a" failed. Re-running the release is safe: published packages are detected and skipped.'
  )
  expect((error as Error).cause).toBe(cause)
  expect(publishPackage).toHaveBeenCalledTimes(2)
})

test('does not probe private, unnamed, unversioned, or foreign-provider plans', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [
    createReleasePlan({
      name: 'a',
      location: 'a',
      releaseVersion: '1.2.3',
      private: true,
    }),
    createReleasePlan({ name: '', location: 'b', releaseVersion: '2.0.0' }),
    createReleasePlan({ name: 'c', location: 'c', releaseVersion: null }),
    createReleasePlan({
      name: 'd',
      location: 'd',
      releaseVersion: '3.0.0',
      provider: '@reelout/cargo',
    }),
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand).toHaveBeenCalledTimes(0)
  expect(publishPackage).toHaveBeenCalledTimes(3)
  expect(
    publishPackage.mock.calls.map(
      (call) => (call[1] as ReleasePlan).package.name
    )
  ).toEqual(['a', '', 'c'])
})

test('probes with pnpm view and syncs the dist-tag when the workspace uses pnpm', async () => {
  provideOidcEnvironmentTokens()

  context.releaseChannel = 'next'

  resolvePackageManager.mockResolvedValue('pnpm')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => publishedManifest({}))

  downloadPublishedTarball.mockResolvedValue(Buffer.from('published-tarball'))

  isPackageTarballIdentical.mockReturnValue(true)

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'pnpm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      expect.anything(),
    ],
    [
      'pnpm',
      ['pack', '--pack-destination', expect.any(String)],
      expect.anything(),
    ],
    [
      'pnpm',
      ['dist-tag', 'add', 'a@1.2.3', 'next', '--registry', NPMJS],
      expect.anything(),
    ],
  ])
})

test('publishes when pnpm reports the version as missing', async () => {
  provideOidcEnvironmentTokens()

  resolvePackageManager.mockResolvedValue('pnpm')

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  execCommand.mockImplementationOnce(async () => {
    throw new Error(
      `Command 'pnpm view a@1.2.3 --json --registry ${NPMJS}' failed (exit code 1)
{
  "error": {
    "code": "ERR_PNPM_PACKAGE_NOT_FOUND",
    "message": "No matching version found for a@1.2.3"
  }
}`
    )
  })

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('probes with injected NPM_TOKEN credentials and publishes when the version is absent', async () => {
  context.env = { NPM_TOKEN: 'mock-npm-token' }

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(execCommand.mock.calls).toEqual([
    [
      'npm',
      ['view', 'a', '--json', '--registry', NPMJS],
      {
        cwd: '/repo/a',
        env: {
          NPM_TOKEN: 'mock-npm-token',
          'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
        },
        signal: undefined,
      },
    ],
    [
      'npm',
      ['whoami', '--registry', NPMJS],
      {
        cwd: '/repo/a',
        env: {
          NPM_TOKEN: 'mock-npm-token',
          'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
        },
        signal: undefined,
      },
    ],
    [
      'npm',
      ['view', 'a@1.2.3', '--json', '--registry', NPMJS],
      {
        cwd: '/repo/a',
        env: {
          NPM_TOKEN: 'mock-npm-token',
          'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
        },
        signal: undefined,
      },
    ],
  ])
  expect(publishPackage).toHaveBeenCalledTimes(1)
})

test('skips the publish after comparing real fixture tarballs end to end', async () => {
  provideOidcEnvironmentTokens()

  context.releaseChannel = 'next'

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  const publishedTarball = await packFixtureTarball(fixtureFiles, {
    prefix: 'package',
    mtime: new Date('2026-01-01T00:00:00.000Z'),
  })

  const localTarball = await packFixtureTarball(fixtureFiles, {
    mtime: new Date('2026-06-15T12:30:00.000Z'),
  })

  execCommand.mockImplementationOnce(async () => publishedManifest({}))

  downloadPublishedTarball.mockResolvedValue(publishedTarball)

  execCommand.mockImplementationOnce(
    async (command: string, args: readonly string[]) => {
      await writePackedTarball(args, localTarball)
      return ''
    }
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishPackage).toHaveBeenCalledTimes(0)
  expect(execCommand.mock.calls[2]).toEqual([
    'npm',
    ['dist-tag', 'add', 'a@1.2.3', 'next', '--registry', NPMJS],
    expect.anything(),
  ])
  expect(context.outcome?.status).toBe('success')
})

test('rejects before any publish when real fixture tarball content differs', async () => {
  provideOidcEnvironmentTokens()

  mountPackageFixture()

  context.plans = [createCompleteReleasePlan()]

  const publishedTarball = await packFixtureTarball(fixtureFiles, {
    prefix: 'package',
  })

  const localTarball = await packFixtureTarball(
    [
      ...fixtureFiles,
      { path: 'extra.js', content: 'export const extra = 1\n' },
    ],
    {}
  )

  execCommand.mockImplementationOnce(async () => publishedManifest({}))

  downloadPublishedTarball.mockResolvedValue(publishedTarball)

  execCommand.mockImplementationOnce(
    async (command: string, args: readonly string[]) => {
      await writePackedTarball(args, localTarball)
      return ''
    }
  )

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
  )

  expect(publishPackage).toHaveBeenCalledTimes(0)
})
