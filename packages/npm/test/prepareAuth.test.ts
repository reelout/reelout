// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import Config from '@npmcli/config'
import type { Package } from '@reelout/core'
import {
  isCredentialFallback,
  markCredentialFallbacks,
  prepareAuth,
} from '@reelout/npm'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { beforeEach, expect, test, vi } from 'vitest'
import { context, createMockContext, logger } from '../../../test/mock/context'

const getPackageManagerFullVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@npmcli/config'), async (importActual) => importActual())

vi.mock(import('@reelout/npm/getPackageManagerFullVersion'), () => ({
  getPackageManagerFullVersion,
}))

const pkg1 = { location: '.' } as Package

beforeEach(() => {
  vi.spyOn(Config.prototype, 'set')
  vi.spyOn(Config.prototype, 'save')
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

test('returns npm and pnpm configuration environment variables when package manager is pnpm', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    await using env = await prepareAuth(localContext, pkg1, { isPnpm: true })

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
        "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)

    expect(getPackageManagerFullVersion).toHaveBeenCalledWith(cwd, 'pnpm', {
      env: localContext.env,
      signal: undefined,
    })
  })
})

test('reads the pnpm version from the package manager information without spawning pnpm', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockClear()

    await using env = await prepareAuth(localContext, pkg1, {
      isPnpm: true,
      version: '10.12.1',
    })

    expect(env).toMatchInlineSnapshot(`
      {
        "npm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
        "pnpm_config_//registry.npmjs.org/:_authToken": "mock-npm-token",
      }
    `)

    expect(getPackageManagerFullVersion).not.toHaveBeenCalled()
  })
})

test('injects both credential key prefixes for pnpm releases past the dead zone', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockResolvedValueOnce('11.6.0')

    await using env = await prepareAuth(localContext, pkg1, { isPnpm: true })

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
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockClear()

    getPackageManagerFullVersion.mockResolvedValueOnce('10.12.1')

    await prepareAuth(localContext, pkg1, { isPnpm: true })

    await prepareAuth(localContext, pkg1, { isPnpm: true })

    expect(getPackageManagerFullVersion).toHaveBeenCalledTimes(1)
  })
})

test('rejects when the active pnpm release falls into the credential dead zone', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockResolvedValueOnce('11.5.2')

    await expect(
      prepareAuth(localContext, pkg1, { isPnpm: true })
    ).rejects.toThrow(
      'NPM_TOKEN cannot be injected for pnpm 11.5.2: pnpm releases 11.0.0 through 11.5.x read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer.'
    )
  })
})

test('rejects when the active pnpm release is the first dead zone release', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockResolvedValueOnce('11.0.0')

    await expect(
      prepareAuth(localContext, pkg1, { isPnpm: true })
    ).rejects.toThrow(
      'NPM_TOKEN cannot be injected for pnpm 11.0.0: pnpm releases 11.0.0 through 11.5.x read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer.'
    )
  })
})

test('rejects when the active pnpm release is a dead zone prerelease', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockResolvedValueOnce('11.0.0-beta.1')

    await expect(
      prepareAuth(localContext, pkg1, { isPnpm: true })
    ).rejects.toThrow(
      'NPM_TOKEN cannot be injected for pnpm 11.0.0-beta.1: pnpm releases 11.0.0 through 11.5.x read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer.'
    )
  })
})

test('rejects when the active pnpm release predates the dead zone end as a prerelease', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd

    localContext.env = { NPM_TOKEN: 'mock-npm-token' }

    getPackageManagerFullVersion.mockResolvedValueOnce('11.6.0-beta.1')

    await expect(
      prepareAuth(localContext, pkg1, { isPnpm: true })
    ).rejects.toThrow(
      'NPM_TOKEN cannot be injected for pnpm 11.6.0-beta.1: pnpm releases 11.0.0 through 11.5.x read no URL-scoped environment credentials, so configure the token in an .npmrc file or upgrade pnpm to 11.6.0 or newer.'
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
    const localContext = createMockContext()

    localContext.cwd = cwd
    localContext.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
    }

    markCredentialFallbacks(localContext, ['a'])

    await using env = await prepareAuth(
      localContext,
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

test('keeps skipping authentication for unmarked packages whose OIDC environment tokens authenticate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd
    localContext.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
    }

    expect(
      await prepareAuth(
        localContext,
        { location: '.', name: 'a' },
        { isNpm: true }
      )
    ).toBeUndefined()
  })
})

test('prefers ambient registry credentials over injection for credential fallbacks', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const localContext = createMockContext()

    localContext.cwd = cwd
    localContext.env = {
      NPM_TOKEN: 'mock-npm-token',
      NPM_ID_TOKEN: 'mock-oidc-token',
    }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=mock-ambient-token'
    )

    markCredentialFallbacks(localContext, ['a'])

    expect(
      await prepareAuth(
        localContext,
        { location: '.', name: 'a' },
        { isNpm: true }
      )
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
