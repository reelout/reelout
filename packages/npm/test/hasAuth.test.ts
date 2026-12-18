// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package } from '@reelout/core'
import {
  describeYarnOidcVersionBlocker,
  getAmbientCredentialPlaceholder,
  hasAuth,
  hasConfiguredAuth,
  type PackageManagerInfo,
} from '@reelout/npm'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import { stringify } from 'yaml'
import { context } from '../../../test/mock/context'
import { HOME_DIR } from '../../../test/mock/env'

const pkg1 = { location: '.' } as Package
const pkg2 = { location: '.', name: '@scope/name' } as Package
const yarn1 = { isYarn: true, isYarnClassic: true } as PackageManagerInfo
const yarn2 = { isYarn: true, isYarnBerry: true } as PackageManagerInfo
const npm1 = { isNpm: true, name: 'npm' } as PackageManagerInfo
const pnpm1 = { isPnpm: true, name: 'pnpm' } as PackageManagerInfo
const NPMJS = 'https://registry.npmjs.org/'
const YARNPKG = 'https://registry.yarnpkg.com/'
const GITHUB = 'https://npm.pkg.github.com/'

test('returns true when npm exchanges the NPM_ID_TOKEN on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      GITHUB_ACTIONS: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.5.1' })).toBe(
      true
    )
  })
})

test('returns true when npm exchanges the NPM_ID_TOKEN on CircleCI', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      CIRCLECI: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.11.0' })).toBe(
      true
    )
  })
})

test('returns true when pnpm exchanges the NPM_ID_TOKEN on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      GITHUB_ACTIONS: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...pnpm1, version: '11.0.7' })).toBe(
      true
    )
  })
})

test('returns false when pnpm predates the OIDC version gate on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      GITHUB_ACTIONS: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...pnpm1, version: '11.0.0' })).toBe(
      false
    )
  })
})

test('reads the pnpm workspace .npmrc for pnpm 11 releases', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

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
      '@foo:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=root-token\n'
    )

    expect(
      await hasAuth(
        context,
        { location: 'packages/a', name: '@foo/a' },
        { ...pnpm1, version: '11.0.0' }
      )
    ).toBe(true)
  })
})

test('reads the pnpm workspace .npmrc for pnpm 10 releases without a member .npmrc', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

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
      '@foo:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=root-token\n'
    )

    expect(
      await hasAuth(
        context,
        { location: 'packages/a', name: '@foo/a' },
        { ...pnpm1, version: '10.0.0' }
      )
    ).toBe(true)
  })
})

test('ignores a pnpm 11 member .npmrc like pnpm itself does', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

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
      path.join(cwd, 'packages/a/.npmrc'),
      '@foo:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=member-token\n'
    )

    expect(
      await hasAuth(
        context,
        { location: 'packages/a', name: '@foo/a' },
        { ...pnpm1, version: '11.0.0' }
      )
    ).toBe(false)
  })
})

test('returns true when GitHub Actions issues the OIDC request tokens for npm', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://mock.url',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
      GITHUB_ACTIONS: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.5.1' })).toBe(
      true
    )
  })
})

test('returns false when npm OIDC environment tokens lack a supported CI platform', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = { NPM_ID_TOKEN: 'mock-token-value' }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.5.1' })).toBe(
      false
    )
  })
})

test('returns false when npm predates the OIDC version gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      GITHUB_ACTIONS: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.0.0' })).toBe(
      false
    )
  })
})

test('returns false when npm predates the CircleCI OIDC gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      CIRCLECI: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.5.1' })).toBe(
      false
    )
  })
})

test('returns false when the npm version is unknown', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      NPM_ID_TOKEN: 'mock-token-value',
      GITHUB_ACTIONS: 'true',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, npm1)).toBe(false)
  })
})

test('returns false when NPM_ID_TOKEN environment variable contains only whitespace', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = { NPM_ID_TOKEN: '   ' }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, {})).toBe(false)
  })
})

test('returns false when GitHub Actions OIDC environment variables contain only whitespace', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {
      ACTIONS_ID_TOKEN_REQUEST_URL: '  ',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: '   ',
    }

    context.cwd = cwd

    expect(await hasAuth(context, pkg1, {})).toBe(false)
  })
})

test('returns false when OIDC environment variables are the only credentials and Yarn is active', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token' }

    expect(await hasAuth(context, pkg1, yarn1)).toBe(false)
    expect(await hasAuth(context, pkg1, yarn2)).toBe(false)
  })
})

test('returns false when OIDC environment variables target a custom publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    await writeFile(
      path.join(cwd, 'package.json'),
      JSON.stringify({
        name: 'a',
        version: '1.2.3',
        publishConfig: { registry: 'https://npm.example.com/' },
      })
    )

    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.5.1' })).toBe(
      false
    )
  })
})

test('returns false when local .npmrc configuration file is empty for unscoped package', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '')

    expect(await hasAuth(context, pkg1, {})).toBe(false)
  })
})

test('returns true when local .npmrc defines an authentication token for the registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

test('resolves npm credentials from the workspace member directory', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const memberDir = path.join(cwd, 'packages', 'a')

    await mkdir(memberDir, { recursive: true })

    await writeFile(
      path.join(memberDir, '.npmrc'),
      '//registry.npmjs.org/:_authToken=member-token'
    )

    expect(
      await hasAuth(context, { location: 'packages/a' } as Package, {})
    ).toBe(true)
  })
})

test('returns true when global user .npmrc defines an authentication token for the registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(HOME_DIR, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

test('records the unset variable an ambient placeholder credential references', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {}

    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)

    expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBe('NPM_TOKEN')
  })
})

test('records the unset variable a legacy _auth placeholder references', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {}

    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_auth=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)

    expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBe('NPM_TOKEN')
  })
})

test('records no placeholder once the credential expands its variable', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = { NPM_TOKEN: 'mock-registry-token' }

    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)

    expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBeUndefined()
  })
})

test('records no placeholder for a literal ambient credential', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.env = {}

    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(
      npmrc,
      '//registry.npmjs.org/:_authToken=npm_mock-registry-token'
    )

    expect(await hasAuth(context, pkg1, {})).toBe(true)

    expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBeUndefined()
  })
})

test('returns true when local .npmrc contains legacy base64 encoded _auth credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(
      npmrc,
      '//registry.npmjs.org/:_auth=dXNlcm5hbWU6cGFzc3dvcmQ='
    )

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

test('returns true when global user .npmrc contains legacy base64 encoded _auth credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(HOME_DIR, '.npmrc')

    await writeFile(
      npmrc,
      '//registry.npmjs.org/:_auth=dXNlcm5hbWU6cGFzc3dvcmQ='
    )

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

test('returns false when local .npmrc defines a registry URL without credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, 'registry=https://npm.pkg.github.com/')

    expect(await hasAuth(context, pkg1, {})).toBe(false)
  })
})

test('returns true when local .npmrc defines both a registry URL and its corresponding auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(
      npmrc,
      [
        'registry=https://npm.pkg.github.com/',
        '//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}',
      ].join('\n')
    )

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

test('returns false when local .npmrc configuration file is empty for scoped package', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '')

    expect(await hasAuth(context, pkg2, {})).toBe(false)
  })
})

test('returns true when evaluating a scoped package against local .npmrc with a default registry auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg2, {})).toBe(true)
  })
})

test('returns false when evaluating a scoped package against local .npmrc registry URL missing credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, 'registry=https://npm.pkg.github.com/')

    expect(await hasAuth(context, pkg2, {})).toBe(false)
  })
})

test('returns true when evaluating a scoped package against local .npmrc registry URL with a matching auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(
      npmrc,
      [
        'registry=https://npm.pkg.github.com/',
        '//npm.pkg.github.com/:_authToken=${NPM_TOKEN}',
      ].join('\n')
    )

    expect(await hasAuth(context, pkg2, {})).toBe(true)
  })
})

test('returns false when scoped package encounters a scope-specific registry mapping lacking an auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '@scope:registry=https://npm.pkg.github.com/')

    expect(await hasAuth(context, pkg2, {})).toBe(false)
  })
})

test('returns true when scoped package scope mapping matches a registry with a valid auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(
      npmrc,
      [
        '@scope:registry=https://npm.pkg.github.com/',
        '//npm.pkg.github.com/:_authToken=${NPM_TOKEN}',
      ].join('\n')
    )

    expect(await hasAuth(context, pkg2, {})).toBe(true)
  })
})

test('returns false when Yarn Classic .npmrc configuration file is empty', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '')

    expect(await hasAuth(context, pkg1, yarn1)).toBe(false)
  })
})

test('returns true when Yarn Classic .npmrc defines an authentication token for the registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    context.env = { NPM_TOKEN: 'mock-token' }

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, yarn1)).toBe(true)
  })
})

test('reads a Yarn Classic ancestor .npmrc token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    const member = path.join(cwd, 'packages/a')

    await mkdir(member, { recursive: true })
    await writeFile(
      path.join(member, 'package.json'),
      JSON.stringify({ name: 'a', version: '1.0.0' })
    )
    await writeFile(
      path.join(cwd, '.npmrc'),
      'registry=https://npm.example.com/\n//npm.example.com/:_authToken=file-token\n'
    )

    expect(
      await hasAuth(
        context,
        { location: 'packages/a', name: 'a' },
        { isYarnClassic: true }
      )
    ).toBe(true)
  })
})

test('returns true when Yarn Classic carries its YARN_AUTH_TOKEN environment variable', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    expect(await hasAuth(context, pkg1, yarn1)).toBe(true)
  })
})

test('returns true when Yarn Classic carries an NPM_AUTH_TOKEN environment variable', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_AUTH_TOKEN: 'mock-npm-auth-token' }

    expect(await hasAuth(context, pkg1, yarn1)).toBe(true)
  })
})

test('counts the whitespace-only Yarn Classic environment token the way Yarn Classic reads it', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: '   ', NPM_AUTH_TOKEN: '  ' }

    expect(await hasAuth(context, pkg1, yarn1)).toBe(true)
  })
})

test('ignores empty Yarn Classic environment tokens', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: '', NPM_AUTH_TOKEN: '' }

    expect(await hasAuth(context, pkg1, yarn1)).toBe(false)
  })
})

test('does not count Yarn Classic environment tokens for npm or pnpm releases', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      YARN_AUTH_TOKEN: 'mock-yarn-token',
      NPM_AUTH_TOKEN: 'mock-npm-auth-token',
    }

    expect(await hasAuth(context, pkg1, npm1)).toBe(false)
    expect(await hasAuth(context, pkg1, pnpm1)).toBe(false)
  })
})

test('returns false when Yarn Berry configuration file is empty for unscoped package', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, '')

    expect(await hasAuth(context, pkg1, yarn2)).toBe(false)
  })
})

test('returns true when Yarn Berry configuration provides a base64 encoded npmAuthIdent', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({ npmAuthIdent: 'dXNlcm5hbWU6cGFzc3dvcmQ=' })
    )

    expect(await hasAuth(context, pkg1, yarn2)).toBe(true)
  })
})

test('returns true when Yarn Berry configuration provides a top-level npmAuthToken', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmAuthToken: 'mock-npm-token' }))

    expect(await hasAuth(context, pkg1, yarn2)).toBe(true)
  })
})

test('returns true when Yarn Berry configuration provides a registry-specific auth token under npmRegistries', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistries: { [YARNPKG]: { npmAuthToken: 'mock-npm-token' } },
      })
    )

    expect(await hasAuth(context, pkg1, yarn2)).toBe(true)
  })
})

test('resolves Yarn Berry credentials from the workspace member directory', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const memberDir = path.join(cwd, 'packages', 'a')

    await mkdir(memberDir, { recursive: true })

    await writeFile(
      path.join(memberDir, '.yarnrc.yml'),
      stringify({ npmAuthToken: 'mock-npm-token' })
    )

    expect(
      await hasAuth(context, { location: 'packages/a' } as Package, yarn2)
    ).toBe(true)
  })
})

test("returns false when Yarn Berry credentials are configured only under the registry's alias host", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistries: { [NPMJS]: { npmAuthToken: 'mock-npm-token' } },
      })
    )

    expect(await hasConfiguredAuth(context, pkg1, yarn2)).toBe(false)
    expect(await hasAuth(context, pkg1, yarn2)).toBe(false)
  })
})

test("returns false when npm credentials are configured only under the registry's alias host", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(
      npmrc,
      '//registry.yarnpkg.com/:_authToken=mock-npm-token\n'
    )

    expect(await hasConfiguredAuth(context, pkg1, {})).toBe(false)
    expect(await hasAuth(context, pkg1, {})).toBe(false)
  })
})

test('returns false when Yarn Berry configuration defines an npmRegistryServer without an auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmRegistryServer: GITHUB }))

    expect(await hasAuth(context, pkg1, yarn2)).toBe(false)
  })
})

test('returns true when Yarn Berry configuration defines both an npmRegistryServer and a top-level npmAuthToken', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({ npmRegistryServer: GITHUB, npmAuthToken: 'mock-npm-token' })
    )

    expect(await hasAuth(context, pkg1, yarn2)).toBe(true)
  })
})

test('returns true when Yarn Berry configuration defines an npmRegistryServer with a matching registry-specific token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: GITHUB,
        npmRegistries: { [GITHUB]: { npmAuthToken: 'mock-npm-token' } },
      })
    )

    expect(await hasAuth(context, pkg1, yarn2)).toBe(true)
  })
})

test('returns false when evaluating a scoped package against an empty Yarn Berry configuration file', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, '')

    expect(await hasAuth(context, pkg2, yarn2)).toBe(false)
  })
})

test('returns true when evaluating a scoped package against a Yarn Berry configuration with a global npmAuthIdent', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({ npmAuthIdent: 'dXNlcm5hbWU6cGFzc3dvcmQ=' })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test('returns true when evaluating a scoped package against a Yarn Berry configuration with a top-level npmAuthToken', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmAuthToken: 'mock-npm-token' }))

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test('returns true when evaluating a scoped package against a Yarn Berry configuration with a registry-specific token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistries: { [YARNPKG]: { npmAuthToken: 'mock-npm-token' } },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test('returns false when evaluating a scoped package against a scope configuration lacking an auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmScopes: { scope: { npmRegistryServer: GITHUB } },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(false)
  })
})

test('returns true when evaluating a scoped package against a scope configuration containing both a registry server and an auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmScopes: {
          scope: {
            npmRegistryServer: GITHUB,
            npmAuthToken: 'mock-npm-token',
          },
        },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test('returns true when a scoped package matches a scope publish registry that has a corresponding registry-specific auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmScopes: { scope: { npmPublishRegistry: GITHUB } },
        npmRegistries: { [GITHUB]: { npmAuthToken: 'mock-npm-token' } },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test("returns true when a top-level token applies to a scope's custom registry even though the global registry server differs", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: NPMJS,
        npmAuthToken: 'mock-npm-token',
        npmScopes: { scope: { npmPublishRegistry: GITHUB } },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test('returns true when a global top-level token applies to any registry without a registry-specific entry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmAuthToken: 'mock-npm-token',
        npmScopes: { scope: { npmPublishRegistry: GITHUB } },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test('returns true when a scoped package successfully matches both the custom scope registry server and its top-level auth token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: GITHUB,
        npmAuthToken: 'mock-npm-token',
        npmScopes: { scope: { npmPublishRegistry: GITHUB } },
      })
    )

    expect(await hasAuth(context, pkg2, yarn2)).toBe(true)
  })
})

test("returns false when a registry's own credential-less npmRegistries entry shadows the top-level credentials", async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmPublishRegistry: GITHUB,
        npmAuthToken: 'mock-npm-token',
        npmRegistries: { [GITHUB]: { npmAlwaysAuth: false } },
      })
    )

    expect(await hasAuth(context, pkg1, yarn2)).toBe(false)
  })
})

test('returns true when Yarn Berry publishes with OIDC trusted publishing on GitHub Actions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.10.3' })).toBe(
      true
    )
  })
})

test('returns false when Yarn Berry predates the GitHub Actions OIDC gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.10.2' })).toBe(
      false
    )
  })
})

test('returns false when Yarn Berry predates the GitLab CI OIDC gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITLAB_CI: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.10.3' })).toBe(
      false
    )
  })
})

test('returns true when Yarn Berry publishes with OIDC trusted publishing against the npm registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmRegistryServer: NPMJS }))

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.11.0' })).toBe(
      true
    )
  })
})

test('returns true when Yarn Berry publishes with OIDC trusted publishing on GitLab CI', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITLAB_CI: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.11.0' })).toBe(
      true
    )
  })
})

test('returns true when Yarn Berry publishes with OIDC trusted publishing on CircleCI', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      CIRCLECI: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.15.0' })).toBe(
      true
    )
  })
})

test('returns false when Yarn Berry predates the CircleCI OIDC gate', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      CIRCLECI: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.11.0' })).toBe(
      false
    )
  })
})

test('returns false when Yarn Berry OIDC tokens lack a supported CI platform', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token' }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.11.0' })).toBe(
      false
    )
  })
})

test('returns false when the generic CI flag is missing', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_ID_TOKEN: 'mock-id-token', GITHUB_ACTIONS: 'true' }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.11.0' })).toBe(
      false
    )
  })
})

test('returns false when the Yarn Berry release predates OIDC trusted publishing', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.2.0' })).toBe(
      false
    )
  })
})

test('returns false when the Yarn Berry version is unknown', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(await hasAuth(context, pkg1, yarn2)).toBe(false)
  })
})

test('returns false when Yarn Berry OIDC tokens target a custom publish registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      CI: 'true',
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmRegistryServer: GITHUB }))

    expect(await hasAuth(context, pkg1, { ...yarn2, version: '4.11.0' })).toBe(
      false
    )
  })
})

test('does not count OIDC environment tokens as configured authentication', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {
      NPM_ID_TOKEN: 'mock-id-token',
      GITHUB_ACTIONS: 'true',
    }

    expect(
      await hasConfiguredAuth(context, pkg1, { ...npm1, version: '11.5.1' })
    ).toBe(false)
    expect(await hasAuth(context, pkg1, { ...npm1, version: '11.5.1' })).toBe(
      true
    )
  })
})

test('detects .npmrc registry credentials as configured authentication', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=mock-npm-token')

    expect(await hasConfiguredAuth(context, pkg1, {})).toBe(true)
  })
})

test('detects .yarnrc.yml registry credentials as configured authentication', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmAuthToken: 'mock-npm-token' }))

    expect(await hasConfiguredAuth(context, pkg1, yarn2)).toBe(true)
  })
})

test('expands NPM_TOKEN in .npmrc authentication tokens from the environment', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = { NPM_TOKEN: 'mock-npm-token' }

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

test('treats an unexpanded ${NPM_TOKEN} placeholder in .npmrc as ambient credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    context.env = {}

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}')

    expect(await hasAuth(context, pkg1, {})).toBe(true)
  })
})

const oidcEnv = {
  CI: 'true',
  GITHUB_ACTIONS: 'true',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://mock.url',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-request-token',
}

test('diagnoses a Yarn Berry release that predates OIDC trusted publishing', () => {
  expect(
    describeYarnOidcVersionBlocker({ ...yarn2, version: '4.2.2' }, oidcEnv)
  ).toBe('Trusted publishing requires yarn >= 4.10.3, but "4.2.2" was found.')
})

test('diagnoses a Yarn Berry release whose version cannot be resolved', () => {
  expect(describeYarnOidcVersionBlocker({ ...yarn2 }, oidcEnv)).toBe(
    'Trusted publishing requires yarn >= 4.10.3, but "an unknown version" was found.'
  )
})

test('passes a Yarn Berry release that meets the OIDC version gate', () => {
  expect(
    describeYarnOidcVersionBlocker({ ...yarn2, version: '4.10.3' }, oidcEnv)
  ).toBeUndefined()
})

test('diagnoses a Yarn Berry release that predates the GitLab CI OIDC gate', () => {
  expect(
    describeYarnOidcVersionBlocker(
      { ...yarn2, version: '4.10.3' },
      { ...oidcEnv, GITHUB_ACTIONS: undefined, GITLAB_CI: 'true' }
    )
  ).toBe('Trusted publishing requires yarn >= 4.11.0, but "4.10.3" was found.')
})

test('passes a Yarn Berry release that meets the GitLab CI OIDC gate', () => {
  expect(
    describeYarnOidcVersionBlocker(
      { ...yarn2, version: '4.11.0' },
      { ...oidcEnv, GITHUB_ACTIONS: undefined, GITLAB_CI: 'true' }
    )
  ).toBeUndefined()
})

test('diagnoses a Yarn Berry release that predates the CircleCI OIDC gate', () => {
  expect(
    describeYarnOidcVersionBlocker(
      { ...yarn2, version: '4.14.0' },
      { ...oidcEnv, GITHUB_ACTIONS: undefined, CIRCLECI: 'true' }
    )
  ).toBe('Trusted publishing requires yarn >= 4.15.0, but "4.14.0" was found.')
})

test('ignores Yarn Classic and token-less environments', () => {
  expect(
    describeYarnOidcVersionBlocker({ ...yarn1, version: '1.22.22' }, oidcEnv)
  ).toBeUndefined()
  expect(
    describeYarnOidcVersionBlocker(
      { ...yarn2, version: '4.2.2' },
      { CI: 'true' }
    )
  ).toBeUndefined()
})
