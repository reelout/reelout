// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import {
  DEFAULT_YARN_REGISTRY,
  hasVerifiedRegistryCredentials,
  verifyAuth,
  type PackageManagerInfo,
} from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context, createMockContext } from '../../../test/mock/context'

const execCommand = vi.hoisted(() => vi.fn())

const resolvePackageManager = vi.hoisted(() => vi.fn())

const getPackageManagerMajorVersion = vi.hoisted(() => vi.fn())

const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command, args, options) => execCommand(command, args, options),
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

const NPMJS = 'https://registry.npmjs.org/'

const yarnBerry = (version?: string): PackageManagerInfo => ({
  name: 'yarn',
  isNpm: false,
  isPnpm: false,
  isYarn: true,
  isYarnClassic: false,
  isYarnBerry: true,
  ...(version === undefined ? {} : { version }),
})

const npmPackageManager = (version?: string): PackageManagerInfo => ({
  name: 'npm',
  isNpm: true,
  isPnpm: false,
  isYarn: false,
  isYarnClassic: false,
  isYarnBerry: false,
  ...(version === undefined ? {} : { version }),
})

beforeEach(() => {
  vi.resetAllMocks()
})

test('returns none when no registry authentication is configured', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    resolvePackageManager.mockResolvedValue('npm')

    expect(await verifyAuth(context)).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when NPM_TOKEN contains only whitespace', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: '   ' }

    resolvePackageManager.mockResolvedValue('npm')

    expect(await verifyAuth(context)).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns token and runs npm whoami against the publish registry when NPM_TOKEN is set', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('npm')

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            NPM_TOKEN: 'mock-npm-token',
            'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
          },
        },
      ],
    ])
  })
})

test('returns token and runs pnpm whoami against the publish registry when NPM_TOKEN is set', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('pnpm')
    getPackageManagerVersion.mockResolvedValueOnce('10.12.1')

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'pnpm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            NPM_TOKEN: 'mock-npm-token',
            'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
            'pnpm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
          },
        },
      ],
    ])
  })
})

test('rejects when the active pnpm release falls into the credential dead zone', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('pnpm')

    getPackageManagerVersion.mockResolvedValueOnce('11.5.2')

    await expect(verifyAuth(context)).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.5.2: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.'
    )
  })
})

test('returns token and runs npm whoami when NPM_TOKEN is set and Yarn Classic is active', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(1)

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            NPM_AUTH_TOKEN: 'mock-npm-token',
            NPM_TOKEN: 'mock-npm-token',
            'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
          },
        },
      ],
    ])
  })
})

test('returns token and maps the Yarn Classic YARN_AUTH_TOKEN onto the whoami pre-flight', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(1)

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            YARN_AUTH_TOKEN: 'mock-yarn-token',
            'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
          },
        },
      ],
    ])
  })
})

test('maps the NPM_AUTH_TOKEN environment variable when Yarn Classic carries no YARN_AUTH_TOKEN', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_AUTH_TOKEN: 'mock-npm-auth-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(1)

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            NPM_AUTH_TOKEN: 'mock-npm-auth-token',
            'npm_config_//registry.npmjs.org/:_authToken':
              'mock-npm-auth-token',
          },
        },
      ],
    ])
  })
})

test('maps the whitespace-only YARN_AUTH_TOKEN the way Yarn Classic reads it', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      YARN_AUTH_TOKEN: '   ',
      NPM_AUTH_TOKEN: 'mock-npm-auth-token',
    }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(1)

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            YARN_AUTH_TOKEN: '   ',
            NPM_AUTH_TOKEN: 'mock-npm-auth-token',
            'npm_config_//registry.npmjs.org/:_authToken': '   ',
          },
        },
      ],
    ])
  })
})

test('verifies ambient Yarn Classic .npmrc credentials without mapping the environment token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(1)

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: { YARN_AUTH_TOKEN: 'mock-yarn-token' },
        },
      ],
    ])
  })
})

test('reports the Yarn Classic environment token when the whoami pre-flight rejects it', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-expired-yarn-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(1)

    const requestError = new Error('401 Unauthorized: invalid auth token')

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The YARN_AUTH_TOKEN or NPM_AUTH_TOKEN environment registry token is invalid or expired.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})

test('returns token and runs yarn npm whoami when NPM_TOKEN is set and Yarn Berry is active', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(4)

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'yarn',
        ['npm', 'whoami', '--publish'],
        {
          cwd,
          env: {
            NPM_TOKEN: 'mock-npm-token',
            YARN_NPM_AUTH_TOKEN: 'mock-npm-token',
          },
        },
      ],
    ])
  })
})

test('returns token and verifies ambient .npmrc credentials without token injection', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    resolvePackageManager.mockResolvedValue('npm')

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      ['npm', ['whoami', '--registry', NPMJS], { cwd, env: {} }],
    ])
  })
})

test('returns token and verifies ambient Yarn Berry credentials without token injection', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(3)

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmAuthToken: mock-ambient-token\n'
    )

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      ['yarn', ['npm', 'whoami', '--publish'], { cwd, env: {} }],
    ])
  })
})

test('returns oidc when npm publishes with OIDC trusted publishing on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager('11.5.1'))).toBe('oidc')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns oidc when npm publishes with OIDC trusted publishing on CircleCI', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      CIRCLECI: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager('11.11.0'))).toBe('oidc')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns oidc when GitHub Actions issues the OIDC request tokens', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://mock.url',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager('11.5.1'))).toBe('oidc')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns oidc without registry verification when NPM_TOKEN and OIDC environment tokens are both available', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager('11.5.1'))).toBe('oidc')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when npm predates the CircleCI OIDC gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      CIRCLECI: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager('11.5.1'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when npm OIDC tokens lack a supported CI platform', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token' }

    expect(await verifyAuth(context, npmPackageManager('11.5.1'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when npm predates the OIDC version gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager('11.0.0'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when the npm version is unknown', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, npmPackageManager())).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns token when NPM_TOKEN is available and npm cannot exchange the OIDC tokens', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-id-token',
    }

    expect(await verifyAuth(context, npmPackageManager('11.5.1'))).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            NPM_TOKEN: 'mock-npm-token',
            NPM_ID_TOKEN: 'mock-id-token',
            'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
          },
        },
      ],
    ])
  })
})

test('returns token when NPM_TOKEN is set and the OIDC identity token is whitespace-only', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token', NPM_ID_TOKEN: '   ' }

    resolvePackageManager.mockResolvedValue('npm')

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        {
          cwd,
          env: {
            NPM_TOKEN: 'mock-npm-token',
            NPM_ID_TOKEN: '   ',
            'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-token',
          },
        },
      ],
    ])
  })
})

test('returns none when only OIDC environment tokens are available and Yarn is active', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token' }

    resolvePackageManager.mockResolvedValue('yarn')
    getPackageManagerMajorVersion.mockResolvedValue(4)

    expect(await verifyAuth(context)).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('rejects when the whoami pre-flight check fails for NPM_TOKEN', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-expired-token' }

    resolvePackageManager.mockResolvedValue('npm')

    const requestError = new Error('401 Unauthorized: invalid auth token')

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The injected NPM_TOKEN is invalid or expired.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})

test('rejects when the whoami pre-flight check fails for ambient credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    resolvePackageManager.mockResolvedValue('npm')

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    const requestError = new Error('401 Unauthorized: invalid auth token')

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The ambient registry credentials are invalid or expired.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})

test('rejects with the registry url when the whoami pre-flight check cannot reach the registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('npm')

    const networkError = new Error('getaddrinfo ENOTFOUND registry.npmjs.org')

    execCommand.mockRejectedValueOnce(networkError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The publish registry "https://registry.npmjs.org/" could not be reached to verify credentials.]`
    )
    expect((error as Error).cause).toBe(networkError)
  })
})

test('rejects naming the command when the whoami pre-flight cannot run the package manager', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('npm')

    const commandError = Object.assign(new Error('spawn npm ENOENT'), {
      code: 'ENOENT',
    })

    execCommand.mockRejectedValueOnce(commandError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The "npm" command could not be run to verify credentials.]`
    )
    expect((error as Error).cause).toBe(commandError)
  })
})

test('rejects when the whoami pre-flight check reports a forbidden under-scoped token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-under-scoped-token' }

    resolvePackageManager.mockResolvedValue('npm')

    const requestError = new Error('npm error code E403')

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The injected NPM_TOKEN is invalid or expired.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})

test('rejects when the Yarn Berry whoami pre-flight check reports expired credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmAuthToken: mock-expired-token\n'
    )

    const requestError = new Error(
      'Authentication failed - your credentials may have expired'
    )

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context, yarnBerry('4.11.0')).catch(
      (err) => err
    )

    expect(error).toMatchInlineSnapshot(
      `[Error: The ambient registry credentials are invalid or expired.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})

test('verifies existing ambient credentials without injection when NPM_TOKEN is also set', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('npm')

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(await verifyAuth(context)).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'npm',
        ['whoami', '--registry', NPMJS],
        { cwd, env: { NPM_TOKEN: 'mock-npm-token' } },
      ],
    ])
  })
})

test('returns oidc when Yarn Berry publishes with OIDC trusted publishing on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, yarnBerry('4.11.0'))).toBe('oidc')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns oidc when Yarn Berry publishes with OIDC trusted publishing on CircleCI', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      CIRCLECI: 'true',
    }

    expect(await verifyAuth(context, yarnBerry('4.15.0'))).toBe('oidc')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when Yarn Berry predates the CircleCI OIDC gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      CIRCLECI: 'true',
    }

    expect(await verifyAuth(context, yarnBerry('4.11.0'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns token when Yarn Berry registry credentials take precedence over OIDC tokens', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmAuthToken: mock-ambient-token\n'
    )

    expect(await verifyAuth(context, yarnBerry('4.11.0'))).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'yarn',
        ['npm', 'whoami', '--publish'],
        {
          cwd,
          env: {
            CI: 'true',
            NPM_ID_TOKEN: 'mock-id-token',
            GITHUB_ACTIONS: 'true',
          },
        },
      ],
    ])
  })
})

test('returns none when Yarn Berry OIDC tokens lack a supported CI platform', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token' }

    expect(await verifyAuth(context, yarnBerry('4.11.0'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when the generic CI flag is missing', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token', GITHUB_ACTIONS: 'true' }

    expect(await verifyAuth(context, yarnBerry('4.11.0'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns none when the Yarn Berry release predates OIDC trusted publishing', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, yarnBerry('4.2.0'))).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('returns token when configured Yarn credentials authenticate a release that predates OIDC trusted publishing', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmAuthToken: mock-ambient-token\n'
    )

    expect(await verifyAuth(context, yarnBerry('4.2.0'))).toBe('token')

    expect(execCommand.mock.calls).toEqual([
      [
        'yarn',
        ['npm', 'whoami', '--publish'],
        {
          cwd,
          env: {
            CI: 'true',
            NPM_ID_TOKEN: 'mock-id-token',
            GITHUB_ACTIONS: 'true',
          },
        },
      ],
    ])
  })
})

test('returns none when the Yarn Berry version is unknown', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await verifyAuth(context, yarnBerry())).toBe('none')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

test('records the whoami-validated registry credentials for the release', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('npm')

    expect(await verifyAuth(context)).toBe('token')

    expect(hasVerifiedRegistryCredentials(context, NPMJS)).toBe(true)
    expect(
      hasVerifiedRegistryCredentials(context, 'https://mirror.example.com/')
    ).toBe(false)
  })
})

test('records the whoami-validated registry credentials for Yarn Berry releases', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(await verifyAuth(context, yarnBerry('4.11.0'))).toBe('token')

    expect(hasVerifiedRegistryCredentials(context, DEFAULT_YARN_REGISTRY)).toBe(
      true
    )
  })
})

test('does not record registry credentials when the whoami pre-flight fails', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    resolvePackageManager.mockResolvedValue('npm')

    const requestError = new Error('401 Unauthorized: invalid auth token')

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context).catch((err) => err)

    expect(error).toMatchInlineSnapshot(
      `[Error: The injected NPM_TOKEN is invalid or expired.]`
    )

    expect(hasVerifiedRegistryCredentials(context, NPMJS)).toBe(false)
  })
})

test('rejects with the npmRegistries shadowing diagnosis when the registry entry carries no credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      [
        'npmRegistries:',
        '  https://registry.yarnpkg.com/:',
        '    npmAlwaysAuth: false',
        '',
      ].join('\n')
    )

    const requestError = new Error(
      'Authentication failed - your credentials may have expired'
    )

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context, yarnBerry('4.11.0')).catch(
      (err) => err
    )

    expect(error).toMatchInlineSnapshot(
      `[Error: NPM_TOKEN could not be injected for "https://registry.yarnpkg.com/": the registry's npmRegistries entry in the Yarn configuration carries no credentials and would shadow the injected token.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})

test('rejects with the unmatched registry diagnosis when the publish registry is outside the Yarn defaults', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        publishConfig: { registry: 'https://npm.pkg.github.com' },
      })
    )

    const requestError = new Error(
      'Authentication failed - your credentials may have expired'
    )

    execCommand.mockRejectedValueOnce(requestError)

    const error: unknown = await verifyAuth(context, yarnBerry('4.11.0')).catch(
      (err) => err
    )

    expect(error).toMatchInlineSnapshot(
      `[Error: NPM_TOKEN could not be injected for "https://npm.pkg.github.com/": Yarn Berry would apply it to every registry without its own credentials.]`
    )
    expect((error as Error).cause).toBe(requestError)
  })
})
