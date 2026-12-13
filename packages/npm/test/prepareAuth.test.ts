// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import Config from '@npmcli/config'
import type { Package } from '@reelout/core'
import {
  getTokenInjectionFailure,
  isCredentialFallback,
  markCredentialFallbacks,
  prepareAuth,
} from '@reelout/npm'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { context, createMockContext, logger } from '../../../test/mock/context'

const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@npmcli/config'), async (importActual) => importActual())

vi.mock(import('@reelout/npm/getPackageManagerVersion'), () => ({
  getPackageManagerVersion,
}))

const pkg1 = { location: '.' } as Package

beforeEach(() => {
  vi.spyOn(Config.prototype, 'set')
  vi.spyOn(Config.prototype, 'save')
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('returns undefined when NPM_TOKEN environment variable is absent and authentication does not exist', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    vi.stubEnv('NPM_TOKEN', undefined)

    expect(await prepareAuth(context, pkg1, {})).toBeUndefined()
  })
})

test('returns undefined when NPM_TOKEN contains only whitespace and authentication does not exist', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    context.env = { NPM_TOKEN: '   ' }

    expect(await prepareAuth(context, pkg1, {})).toBeUndefined()
  })
})

test('skips configuration when authentication already exists', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=mock-npm-token')

    await prepareAuth(context, pkg1, {})

    expect(Config.prototype.set).not.toHaveBeenCalled()
    expect(Config.prototype.save).not.toHaveBeenCalled()
    expect(await readFile(npmrc, 'utf-8')).toMatchInlineSnapshot(
      `"//registry.npmjs.org/:_authToken=mock-npm-token"`
    )
  })
})

test('returns npm configuration environment variables when package manager is npm', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await using env = await prepareAuth(context, pkg1, { isNpm: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)
  })
})

test('keeps the disposal symbol out of a spread copy of the prepared environment', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await using env = await prepareAuth(context, pkg1, { isNpm: true })

    expect(Object.hasOwn(env ?? {}, Symbol.asyncDispose)).toBe(true)

    const spread = { ...env }

    expect(Object.keys(spread)).toEqual([
      'npm_config_//registry.npmjs.org/:_authToken',
    ])

    expect(Symbol.asyncDispose in spread).toBe(false)
  })
})

test('returns npm and pnpm configuration environment variables when package manager is pnpm', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce('10.12.1')

    await using env = await prepareAuth(context, pkg1, { isPnpm: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
        "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)

    expect(getPackageManagerVersion).toHaveBeenCalledWith(cwd, 'pnpm', {
      env: context.env,
      signal: undefined,
    })
  })
})

test('reads the pnpm version from the package manager information without spawning pnpm', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockClear()

    await using env = await prepareAuth(context, pkg1, {
      isPnpm: true,
      version: '10.12.1',
    })

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
        "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)

    expect(getPackageManagerVersion).not.toHaveBeenCalled()
  })
})

test('injects both credential key prefixes for pnpm releases past the dead zone', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce('11.6.0')

    await using env = await prepareAuth(context, pkg1, { isPnpm: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
        "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)
  })
})

test('resolves the pnpm version once per release context', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockClear()

    getPackageManagerVersion.mockResolvedValueOnce('10.12.1')

    await prepareAuth(context, pkg1, { isPnpm: true })

    await prepareAuth(context, pkg1, { isPnpm: true })

    expect(getPackageManagerVersion).toHaveBeenCalledTimes(1)
  })
})

test('rejects when the active pnpm release falls into the credential dead zone', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce('11.5.2')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.5.2: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.'
    )
  })
})

test('rejects when the active pnpm release is the first dead zone release', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.0.0: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.'
    )
  })
})

test('rejects when the active pnpm release is a dead zone prerelease', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce('11.0.0-beta.1')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.0.0-beta.1: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.'
    )
  })
})

test('rejects when the active pnpm release predates the dead zone end as a prerelease', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce('11.6.0-beta.1')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.6.0-beta.1: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.'
    )
  })
})

test('rejects with the trusted-publishing remedy when a dead zone pnpm release carries a pre-issued identity token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-identity-token',
    }

    getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.0.0: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.0.7 or newer to publish through trusted publishing, then retry the release.'
    )
  })
})

test('rejects with the trusted-publishing remedy when a dead zone pnpm release runs on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      GITHUB_ACTIONS: 'true',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions-v1/mock',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
    }

    getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.0.0: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.0.7 or newer to publish through trusted publishing, then retry the release.'
    )
  })
})

test('skips the injection when the pnpm exchange covers a dead zone release', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      GITHUB_ACTIONS: 'true',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions-v1/mock',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
    }

    getPackageManagerVersion.mockResolvedValueOnce('11.5.2')

    expect(await prepareAuth(context, pkg1, { isPnpm: true })).toBeUndefined()
  })
})

test('rejects without the trusted-publishing remedy when the publish registry is not the public npm registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      GITHUB_ACTIONS: 'true',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions-v1/mock',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
    }

    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        publishConfig: { registry: 'https://npm.pkg.github.com' },
      })
    )

    getPackageManagerVersion.mockResolvedValueOnce('11.0.0')

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected for pnpm 11.0.0: pnpm 11 releases before 11.6.0 read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer, then retry the release.'
    )
  })
})

test('rejects when the pnpm version cannot be resolved', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerVersion.mockResolvedValueOnce(undefined)

    await expect(prepareAuth(context, pkg1, { isPnpm: true })).rejects.toThrow(
      'NPM_TOKEN could not be injected: the pnpm version could not be resolved, so configure the token in an .npmrc file, then retry the release.'
    )
  })
})

test('returns npm configuration environment variables when package manager is classic yarn', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await using env = await prepareAuth(context, pkg1, { isYarnClassic: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "NPM_AUTH_TOKEN": "mock-npm-token",
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)
  })
})

test('returns YARN_NPM_AUTH_TOKEN environment variable when package manager is yarn berry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await using env = await prepareAuth(context, pkg1, { isYarnBerry: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
      }
    `)
  })
})

test('skips YARN_NPM_AUTH_TOKEN injection when the publish registry is outside the Yarn defaults', async () => {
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

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'NPM_TOKEN was not injected for "https://npm.pkg.github.com/": Yarn Berry would apply it to every registry without its own credentials.'
          )
      )
    ).toHaveLength(1)
  })
})

test('warns about an unmatched publish registry only once per registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        publishConfig: { registry: 'https://registry.npmmirror.com' },
      })
    )

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'NPM_TOKEN was not injected for "https://registry.npmmirror.com/": Yarn Berry would apply it to every registry without its own credentials.'
          )
      )
    ).toHaveLength(1)
  })
})

test('records why the unmatched publish registry skipped the YARN_NPM_AUTH_TOKEN injection', async () => {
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

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      getTokenInjectionFailure(context, 'https://npm.pkg.github.com/')
    ).toBe(
      `NPM_TOKEN could not be injected for "https://npm.pkg.github.com/": Yarn Berry would apply it to every registry without its own credentials.`
    )
  })
})

test('skips YARN_NPM_AUTH_TOKEN injection when the matching npmRegistries entry carries no credentials', async () => {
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

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            `NPM_TOKEN was not injected for "https://registry.yarnpkg.com/": the registry's npmRegistries entry in the Yarn configuration carries no credentials and would shadow the injected token.`
          )
      )
    ).toHaveLength(1)

    expect(
      getTokenInjectionFailure(context, 'https://registry.yarnpkg.com/')
    ).toBe(
      `NPM_TOKEN could not be injected for "https://registry.yarnpkg.com/": the registry's npmRegistries entry in the Yarn configuration carries no credentials and would shadow the injected token.`
    )
  })
})

test('reads the Yarn configuration from the workspace member directory', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    const memberDir = path.join(cwd, 'packages', 'a')

    await mkdir(memberDir, { recursive: true })

    await writeFile(
      path.join(memberDir, '.yarnrc.yml'),
      [
        'npmRegistries:',
        '  https://registry.yarnpkg.com/:',
        '    npmAlwaysAuth: false',
        '',
      ].join('\n')
    )

    const pkg = { location: 'packages/a' } as Package

    expect(
      await prepareAuth(context, pkg, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      getTokenInjectionFailure(context, 'https://registry.yarnpkg.com/')
    ).toBe(
      `NPM_TOKEN could not be injected for "https://registry.yarnpkg.com/": the registry's npmRegistries entry in the Yarn configuration carries no credentials and would shadow the injected token.`
    )
  })
})

test('warns about a shadowing npmRegistries entry only once per registry', async () => {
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

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            `NPM_TOKEN was not injected for "https://registry.yarnpkg.com/": the registry's npmRegistries entry in the Yarn configuration carries no credentials and would shadow the injected token.`
          )
      )
    ).toHaveLength(1)
  })
})

test('returns undefined when the matching npmRegistries entry carries its own credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      [
        'npmRegistries:',
        '  https://registry.yarnpkg.com/:',
        '    npmAuthToken: mock-configured-token',
        '',
      ].join('\n')
    )

    expect(
      await prepareAuth(context, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' && message.includes('NPM_TOKEN was not')
      )
    ).toHaveLength(0)

    expect(
      getTokenInjectionFailure(context, 'https://registry.yarnpkg.com/')
    ).toBeUndefined()
  })
})

test('returns YARN_NPM_AUTH_TOKEN when the publish registry matches the configured Yarn registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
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

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistryServer: https://npm.pkg.github.com\n'
    )

    await using env = await prepareAuth(context, pkg1, { isYarnBerry: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "YARN_NPM_AUTH_TOKEN": "mock-npm-token",
      }
    `)

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes('NPM_TOKEN was not injected for')
      )
    ).toHaveLength(0)
  })
})

test('injects NPM_TOKEN for credential fallbacks whose OIDC environment tokens no longer authenticate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
    }

    markCredentialFallbacks(context, ['a'])

    await using env = await prepareAuth(
      context,
      { location: '.', name: 'a' },
      { isNpm: true }
    )

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)
  })
})

test('keeps skipping authentication without the shadowed-token warning for unmarked packages whose OIDC environment tokens authenticate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(
      await prepareAuth(
        context,
        { location: '.', name: 'a' },
        {
          isNpm: true,
          version: '11.5.1',
        }
      )
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes('take precedence: the release publishes')
      )
    ).toHaveLength(0)
  })
})

test('prefers ambient registry credentials over injection for credential fallbacks', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
    }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    markCredentialFallbacks(context, ['a'])

    expect(
      await prepareAuth(context, { location: '.', name: 'a' }, { isNpm: true })
    ).toBeUndefined()
  })
})

test('reports undefined package names as no credential fallback', () => {
  expect(isCredentialFallback(context, undefined)).toBe(false)
})

test('scopes credential fallback marks to one release context', () => {
  const first = createMockContext()

  const other = createMockContext()

  markCredentialFallbacks(first, ['a'])

  expect(isCredentialFallback(first, 'a')).toBe(true)
  expect(isCredentialFallback(other, 'a')).toBe(false)

  markCredentialFallbacks(other, ['a'])

  expect(isCredentialFallback(other, 'a')).toBe(true)

  markCredentialFallbacks(first, ['b'])

  expect(isCredentialFallback(first, 'a')).toBe(true)
  expect(isCredentialFallback(first, 'b')).toBe(true)
  expect(isCredentialFallback(other, 'b')).toBe(false)
})

test('warns about an unmatched publish registry once per release context', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const first = createMockContext()

    const second = createMockContext()

    first.cwd = cwd

    second.cwd = cwd

    first.env = { NPM_TOKEN: 'mock-npm-token' }

    second.env = { NPM_TOKEN: 'mock-npm-token' }

    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        publishConfig: { registry: 'https://registry.npmmirror.com' },
      })
    )

    expect(
      await prepareAuth(first, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      await prepareAuth(second, pkg1, { isYarnBerry: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'NPM_TOKEN was not injected for "https://registry.npmmirror.com/": Yarn Berry would apply it to every registry without its own credentials.'
          )
      )
    ).toHaveLength(2)
  })
})

test('warns once per registry when ambient registry credentials shadow the configured NPM_TOKEN', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(await prepareAuth(context, pkg1, {})).toBeUndefined()

    expect(await prepareAuth(context, pkg1, {})).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'NPM_TOKEN is configured, but ambient registry credentials for "https://registry.npmjs.org/" take precedence: the release publishes with the ambient credentials.'
          )
      )
    ).toHaveLength(1)
  })
})

test("warns that Yarn Classic's YARN_AUTH_TOKEN environment registry token shadows the configured NPM_TOKEN", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      YARN_AUTH_TOKEN: 'mock-yarn-token',
    }

    expect(
      await prepareAuth(context, pkg1, { isYarnClassic: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            `NPM_TOKEN is configured, but Yarn Classic's YARN_AUTH_TOKEN environment registry token for "https://registry.npmjs.org/" takes precedence: the release publishes with the environment registry token.`
          )
      )
    ).toHaveLength(1)

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'NPM_TOKEN is configured, but ambient registry credentials'
          )
      )
    ).toHaveLength(0)
  })
})

test("warns that Yarn Classic's NPM_AUTH_TOKEN fallback shadows the configured NPM_TOKEN", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_AUTH_TOKEN: 'mock-npm-auth-token',
    }

    expect(
      await prepareAuth(context, pkg1, { isYarnClassic: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            `NPM_TOKEN is configured, but Yarn Classic's NPM_AUTH_TOKEN environment registry token for "https://registry.npmjs.org/" takes precedence: the release publishes with the environment registry token.`
          )
      )
    ).toHaveLength(1)
  })
})

test('keeps naming ambient registry credentials when they outrank the Yarn Classic environment registry token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      YARN_AUTH_TOKEN: 'mock-yarn-token',
    }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(
      await prepareAuth(context, pkg1, { isYarnClassic: true })
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'NPM_TOKEN is configured, but ambient registry credentials for "https://registry.npmjs.org/" take precedence: the release publishes with the ambient credentials.'
          )
      )
    ).toHaveLength(1)

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            `Yarn Classic's YARN_AUTH_TOKEN environment registry token`
          )
      )
    ).toHaveLength(0)
  })
})

test('does not warn about shadowed credentials when the OIDC exchange publishes the package', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
      GITHUB_ACTIONS: 'true',
    }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(
      await prepareAuth(
        context,
        { location: '.', name: 'a' },
        { isNpm: true, version: '11.5.1' }
      )
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes('take precedence: the release publishes')
      )
    ).toHaveLength(0)
  })
})

test('warns about shadowed credentials when the CLI predates the OIDC exchange', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
      GITHUB_ACTIONS: 'true',
    }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    expect(
      await prepareAuth(
        context,
        { location: '.', name: 'a' },
        { isNpm: true, version: '11.5.0' }
      )
    ).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes('take precedence: the release publishes')
      )
    ).toHaveLength(1)
  })
})

test('warns again for a second registry whose ambient credentials shadow the configured NPM_TOKEN', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    await mkdir(path.join(cwd, 'b'))

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmmirror.com/:_authToken=mock-mirror-token'
    )

    await writeFile(
      path.join(cwd, 'b', '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        publishConfig: { registry: 'https://registry.npmmirror.com' },
      })
    )

    await writeFile(
      path.join(cwd, 'b', 'package.json'),
      JSON.stringify({ name: 'b', version: '1.2.3' })
    )

    const pkgB = { location: 'b' } as Package

    expect(await prepareAuth(context, pkg1, {})).toBeUndefined()

    expect(await prepareAuth(context, pkgB, {})).toBeUndefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes(
            'for "https://registry.npmmirror.com/" take precedence'
          )
      )
    ).toHaveLength(1)

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes('for "https://registry.npmjs.org/" take precedence')
      )
    ).toHaveLength(1)
  })
})

test('does not warn about shadowed credentials when the NPM_TOKEN is injected', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(await prepareAuth(context, pkg1, { isNpm: true })).toBeDefined()

    expect(
      logger.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' &&
          message.includes('take precedence: the release publishes')
      )
    ).toHaveLength(0)
  })
})
