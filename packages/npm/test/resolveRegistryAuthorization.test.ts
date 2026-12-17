// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { Package } from '@reelout/core'
import type { PackageManagerInfo } from '@reelout/npm'
import {
  resolveRegistryAuthorization,
  storeTrustedPublishingToken,
} from '@reelout/npm'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import { context } from '../../../test/mock/context'

const pkg = { location: '.' } as Package

const yarnBerry = { isYarnBerry: true } as PackageManagerInfo

const yarnClassic = { isYarnClassic: true } as PackageManagerInfo

const pnpm = {
  isPnpm: true,
  name: 'pnpm',
  version: '11.0.0',
} as PackageManagerInfo

test('resolves top-level Yarn credentials for a registry that is not the configured default', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistryServer: https://mirror.example.com\nnpmAuthToken: mock-berry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://npm.example.com/a',
        undefined
      )
    ).toBe('Bearer mock-berry-token')
  })
})

test('prefers the npmRegistries entry over top-level Yarn credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      [
        'npmAuthToken: mock-top-level-token',
        'npmRegistries:',
        '  "https://npm.example.com":',
        '    npmAuthToken: mock-registry-token',
        '',
      ].join('\n')
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://npm.example.com/a',
        undefined
      )
    ).toBe('Bearer mock-registry-token')
  })
})

test('does not read npmRegistries credentials configured for the yarnpkg alias of the npmjs registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistries:\n  "https://registry.yarnpkg.com":\n    npmAuthToken: mock-registry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://registry.npmjs.org/a',
        undefined
      )
    ).toBeUndefined()
  })
})

test('does not read npmRegistries credentials configured for the npmjs alias of the yarnpkg registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistries:\n  "https://registry.npmjs.org":\n    npmAuthToken: mock-registry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://registry.yarnpkg.com/a',
        undefined
      )
    ).toBeUndefined()
  })
})

test("does not read npm credentials configured only for the registry's alias host", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.yarnpkg.com/:_authToken=mock-alias-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        {} as PackageManagerInfo,
        'https://registry.npmjs.org/a',
        undefined
      )
    ).toBeUndefined()
  })
})

test('resolves Yarn npmAuthIdent credentials as a Basic header', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmAuthIdent: bW9jazppZGVudC1jcmVkZW50aWFscw==\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://registry.npmjs.org/a',
        undefined
      )
    ).toBe('Basic bW9jazppZGVudC1jcmVkZW50aWFscw==')
  })
})

test('base64-encodes plaintext user:token npmAuthIdent values', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmAuthIdent: mock-user:mock-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://registry.npmjs.org/a',
        undefined
      )
    ).toBe('Basic bW9jay11c2VyOm1vY2stdG9rZW4=')
  })
})

test("returns anonymous access when the registry's own credential-less npmRegistries entry shadows top-level credentials", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      [
        'npmAuthToken: mock-top-level-token',
        'npmRegistries:',
        '  "https://npm.example.com":',
        '    npmAlwaysAuth: false',
        '',
      ].join('\n')
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://npm.example.com/a',
        undefined
      )
    ).toBeUndefined()
  })
})

test('never sends NPM_TOKEN to a registry whose origin differs from the publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://cdn.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBeUndefined()
  })
})

test('falls back to NPM_TOKEN when the request origin matches the publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://npm.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBe('Bearer mock-npm-token')
  })
})

test('falls back to NPM_TOKEN for a request inside the publish registry path', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/@scope%2Fpkg',
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/'
      )
    ).toBe('Bearer mock-npm-token')
  })
})

test('never sends NPM_TOKEN to a path outside the publish registry on the same host', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/2/packages/npm/@scope%2Fpkg',
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/'
      )
    ).toBeUndefined()
  })
})

test('never sends NPM_TOKEN to a path that only shares a string prefix of the publish registry path', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/11/packages/npm/@scope%2Fpkg',
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/'
      )
    ).toBeUndefined()
  })
})

test('falls back to NPM_TOKEN for a path-scoped publish registry without a trailing slash', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/@scope%2Fpkg',
        'https://gitlab.example.com/api/v4/projects/1/packages/npm'
      )
    ).toBe('Bearer mock-npm-token')
  })
})

test('never sends NPM_TOKEN to a sibling path of a slash-less publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/1/packages/npmother/@scope%2Fpkg',
        'https://gitlab.example.com/api/v4/projects/1/packages/npm'
      )
    ).toBeUndefined()
  })
})

test('falls back to the Yarn Classic environment registry token for a request the publish registry serves', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://npm.example.com/a',
        'https://npm.example.com'
      )
    ).toBe('Bearer mock-yarn-token')
  })
})

test('falls back to the Yarn Classic environment registry token against the derived publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://registry.npmjs.org/a',
        undefined
      )
    ).toBe('Bearer mock-yarn-token')
  })
})

test("falls back to Yarn Classic's NPM_AUTH_TOKEN when YARN_AUTH_TOKEN is absent", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_AUTH_TOKEN: 'mock-npm-auth-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://npm.example.com/a',
        'https://npm.example.com'
      )
    ).toBe('Bearer mock-npm-auth-token')
  })
})

test('prefers the Yarn Classic environment registry token over a configured NPM_TOKEN', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'shadowed-npm-token',
      YARN_AUTH_TOKEN: 'mock-yarn-token',
    }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://npm.example.com/a',
        'https://npm.example.com'
      )
    ).toBe('Bearer mock-yarn-token')
  })
})

test('never sends the Yarn Classic environment registry token to a registry the publish registry does not serve', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'shadowed-npm-token',
      YARN_AUTH_TOKEN: 'mock-yarn-token',
    }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://cdn.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBeUndefined()
  })
})

test('falls back to NPM_TOKEN for Yarn Classic without an environment registry token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://npm.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBe('Bearer mock-npm-token')
  })
})

test('falls back to NPM_TOKEN for Yarn Berry despite the Yarn Classic environment registry tokens', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_TOKEN: 'mock-npm-token',
      YARN_AUTH_TOKEN: 'mock-yarn-token',
      NPM_AUTH_TOKEN: 'mock-npm-auth-token',
    }

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://npm.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBe('Bearer mock-npm-token')
  })
})

test('prefers ambient npm credentials over the Yarn Classic environment registry token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//npm.example.com/:_authToken=ambient-npm-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnClassic,
        'https://npm.example.com/a',
        'https://npm.example.com'
      )
    ).toBe('Bearer ambient-npm-token')
  })
})

test("never attaches the publish registry's ambient credentials to a request it does not serve", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistries:\n  "https://npm.example.com":\n    npmAuthToken: publish-registry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://cdn.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBeUndefined()
  })
})

test("never attaches the publish registry's ambient .npmrc credentials to a request it does not serve", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//npm.example.com/:_authToken=publish-registry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        {} as PackageManagerInfo,
        'https://cdn.example.com/a/-/a-1.2.3.tgz',
        'https://npm.example.com'
      )
    ).toBeUndefined()
  })
})

test("never attaches the publish registry's ambient credentials to a sibling path it does not serve", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistries:\n  "https://gitlab.example.com/api/v4/projects/1/packages/npm/":\n    npmAuthToken: project-1-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/2/packages/npm/@scope%2Fpkg',
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/'
      )
    ).toBeUndefined()
  })
})

test("attaches the publish registry's ambient credentials to a request it serves", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistries:\n  "https://npm.example.com":\n    npmAuthToken: publish-registry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://npm.example.com/a',
        'https://npm.example.com'
      )
    ).toBe('Bearer publish-registry-token')
  })
})

test('resolves Yarn credentials from the workspace member directory', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const memberDir = path.join(cwd, 'packages', 'a')

    await mkdir(memberDir, { recursive: true })

    await writeFile(
      path.join(memberDir, '.yarnrc.yml'),
      'npmRegistries:\n  "https://npm.example.com":\n    npmAuthToken: member-registry-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        { location: 'packages/a' } as Package,
        yarnBerry,
        'https://npm.example.com/a',
        undefined
      )
    ).toBe('Bearer member-registry-token')
  })
})

test('resolves npm credentials from the workspace member directory', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const memberDir = path.join(cwd, 'packages', 'a')

    await mkdir(memberDir, { recursive: true })

    await writeFile(
      path.join(memberDir, '.npmrc'),
      '//npm.example.com/:_authToken=member-npm-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        { location: 'packages/a' } as Package,
        {} as PackageManagerInfo,
        'https://npm.example.com/a',
        undefined
      )
    ).toBe('Bearer member-npm-token')
  })
})

test('resolves path-scoped npm credentials for a request below the registry path', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//gitlab.example.com/api/v4/projects/1/packages/npm/:_authToken=path-scoped-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        {} as PackageManagerInfo,
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/@scope/pkg',
        undefined
      )
    ).toBe('Bearer path-scoped-token')
  })
})

test('resolves path-scoped Yarn credentials for a request below the registry path', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistries:\n  "https://gitlab.example.com/api/v4/projects/1/packages/npm/":\n    npmAuthToken: path-scoped-yarn-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/@scope/pkg',
        undefined
      )
    ).toBe('Bearer path-scoped-yarn-token')
  })
})

test('prefers the most specific path-scoped npm credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.npmrc'),
      [
        '//gitlab.example.com/:_authToken=host-scoped-token',
        '//gitlab.example.com/api/v4/projects/1/packages/npm/:_authToken=path-scoped-token',
        '',
      ].join('\n')
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        {} as PackageManagerInfo,
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/@scope/pkg',
        undefined
      )
    ).toBe('Bearer path-scoped-token')
  })
})

test('returns anonymous access when a credential-less path-scoped npmRegistries entry shadows top-level Yarn credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      [
        'npmAuthToken: mock-top-level-token',
        'npmRegistries:',
        '  "https://gitlab.example.com/api/v4/projects/1/packages/npm/":',
        '    npmAlwaysAuth: false',
        '',
      ].join('\n')
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        yarnBerry,
        'https://gitlab.example.com/api/v4/projects/1/packages/npm/@scope/pkg',
        undefined
      )
    ).toBeUndefined()
  })
})

test('reads pnpm workspace-root credentials for a registry request', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await mkdir(path.join(cwd, 'packages/a'), { recursive: true })

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )
    await writeFile(
      path.join(cwd, 'packages/a/package.json'),
      JSON.stringify({ name: '@foo/a', version: '1.0.0' })
    )
    await writeFile(
      path.join(cwd, '.npmrc'),
      '//npm.pkg.github.com/:_authToken=root-token\n'
    )

    expect(
      await resolveRegistryAuthorization(
        context,
        { location: 'packages/a', name: '@foo/a' } as Package,
        pnpm,
        'https://npm.pkg.github.com/@foo/a',
        'https://npm.pkg.github.com/'
      )
    ).toBe('Bearer root-token')
  })
})

test('authenticates a registry request with the exchanged trusted-publishing token', async () => {
  const pkg = { location: '.', name: 'a' } as Package

  storeTrustedPublishingToken(context, 'a', 'oidc-token', undefined)

  expect(
    await resolveRegistryAuthorization(
      context,
      pkg,
      { name: 'npm', isNpm: true },
      'https://registry.npmjs.org/a/-/a-1.2.3.tgz',
      'https://registry.npmjs.org/'
    )
  ).toBe('Bearer oidc-token')
})

test('prefers the exchanged trusted-publishing token over ambient credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const pkg = { location: '.', name: 'a' } as Package

    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=ambient-token\n'
    )

    storeTrustedPublishingToken(context, 'a', 'oidc-token', undefined)

    expect(
      await resolveRegistryAuthorization(
        context,
        pkg,
        { name: 'npm', isNpm: true },
        'https://registry.npmjs.org/a/-/a-1.2.3.tgz',
        'https://registry.npmjs.org/'
      )
    ).toBe('Bearer oidc-token')
  })
})
