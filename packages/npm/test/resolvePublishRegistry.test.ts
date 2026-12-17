// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package } from '@reelout/core'
import {
  resolvePublishRegistry,
  writePackageJson,
  type PackageManagerInfo,
} from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test, vi } from 'vitest'
import { stringify } from 'yaml'
import { context, createMockContext } from '../../../test/mock/context'
import { HOME_DIR } from '../../../test/mock/env'

const getPackageManagerVersion = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/npm/getPackageManagerVersion'), () => ({
  getPackageManagerVersion,
}))

const pkg1 = { location: '.' } as Package
const pkg2 = { location: '.', name: '@scope/name' } as Package
const yarn2 = { isYarnBerry: true } as PackageManagerInfo
const yarnClassic = { isYarnClassic: true } as PackageManagerInfo
const pnpm = { isPnpm: true } as PackageManagerInfo
const pnpm10 = { isPnpm: true, version: '10.12.1' } as PackageManagerInfo
const pnpm11 = { isPnpm: true, version: '11.0.0' } as PackageManagerInfo
const NPMJS = 'https://registry.npmjs.org/'
const YARNPKG = 'https://registry.yarnpkg.com/'
const GITHUB = 'https://npm.pkg.github.com/'
const NPMMIRROR = 'https://registry.npmmirror.com/'

test('returns default npmjs registry when no configuration exists', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(NPMJS)
  })
})

test('returns registry defined in package.json publishConfig', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writePackageJson(cwd, { publishConfig: { registry: GITHUB } })

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(GITHUB)
  })
})

test('falls back to default npmjs registry when package.json publishConfig registry is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writePackageJson(cwd, {})

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(NPMJS)

    await writePackageJson(cwd, { publishConfig: { registry: 'invalid' } })

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(NPMJS)
  })
})

test('returns registry defined in local project .npmrc', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(GITHUB)
  })
})

test('returns registry defined in user home .npmrc when local .npmrc is absent', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(HOME_DIR, '.npmrc')

    await writeFile(npmrc, `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(GITHUB)
  })
})

test('resolves the registry from the package directory .npmrc', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(path.join(cwd, 'packages/a/.npmrc'), `registry=${GITHUB}`)

    await writeFile(path.join(cwd, '.npmrc'), `registry=${NPMMIRROR}`)

    expect(await resolvePublishRegistry(context, nested, {})).toBe(GITHUB)
  })
})

test('resolves the registry from the pnpm workspace directory .npmrc for pnpm 11.0.0 and newer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, nested, pnpm11)).toBe(GITHUB)
  })
})

test('ignores the package directory .npmrc inside a pnpm workspace for pnpm 11.0.0 and newer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${NPMMIRROR}`)

    await writeFile(path.join(cwd, 'packages/a/.npmrc'), `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, nested, pnpm11)).toBe(
      NPMMIRROR
    )
  })
})

test('resolves the registry from the package directory .npmrc inside a pnpm workspace for pnpm releases before 11.0.0', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${NPMMIRROR}`)

    await writeFile(path.join(cwd, 'packages/a/.npmrc'), `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, nested, pnpm10)).toBe(GITHUB)
  })
})

test('resolves the registry from the pnpm workspace directory .npmrc for pnpm releases before 11.0.0 when the package directory carries no .npmrc', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, nested, pnpm10)).toBe(GITHUB)
  })
})

test('resolves the registry from the package directory .npmrc inside a pnpm workspace when the pnpm version cannot be resolved', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${NPMMIRROR}`)

    await writeFile(path.join(cwd, 'packages/a/.npmrc'), `registry=${GITHUB}`)

    getPackageManagerVersion.mockResolvedValueOnce(undefined)

    expect(await resolvePublishRegistry(context, nested, pnpm)).toBe(GITHUB)
  })
})

test('resolves the registry from the pnpm workspace directory .npmrc when the pnpm version cannot be resolved and the package directory carries no .npmrc', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${GITHUB}`)

    getPackageManagerVersion.mockResolvedValueOnce(undefined)

    expect(await resolvePublishRegistry(context, nested, pnpm)).toBe(GITHUB)
  })
})

test('resolves the registry from the package directory .npmrc outside a pnpm workspace for pnpm 11.0.0 and newer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(path.join(cwd, 'packages/a/.npmrc'), `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, nested, pnpm11)).toBe(GITHUB)
  })
})

test('resolves the registry from the nearest pnpm workspace directory .npmrc for pnpm 11.0.0 and newer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = {
      location: 'inner-workspace/packages/a',
      name: 'a',
    } as Package

    await writePackageJson(cwd, {})

    await writePackageJson(path.join(cwd, 'inner-workspace'), {})

    await writePackageJson(path.join(cwd, 'inner-workspace/packages/a'), {})

    await writeFile(
      path.join(cwd, 'pnpm-workspace.yaml'),
      'packages:\n  - inner-workspace\n'
    )

    await writeFile(
      path.join(cwd, 'inner-workspace/pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n'
    )

    await writeFile(path.join(cwd, '.npmrc'), `registry=${NPMMIRROR}`)

    await writeFile(
      path.join(cwd, 'inner-workspace/.npmrc'),
      `registry=${GITHUB}`
    )

    expect(await resolvePublishRegistry(context, nested, pnpm11)).toBe(GITHUB)
  })
})

test('falls back to default npmjs registry when .npmrc registry value is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, 'registry=')

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(NPMJS)

    await writeFile(npmrc, 'registry=invalid')

    expect(await resolvePublishRegistry(context, pkg1, {})).toBe(NPMJS)
  })
})

test('returns scope-specific registry from .npmrc when package includes a scope', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, `registry=${GITHUB}\n@scope:registry=${NPMMIRROR}`)

    expect(await resolvePublishRegistry(context, pkg2, {})).toBe(NPMMIRROR)
  })
})

test('falls back to global .npmrc registry when package scope lacks explicit configuration', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, `registry=${GITHUB}`)

    expect(await resolvePublishRegistry(context, pkg2, {})).toBe(GITHUB)
  })
})

test('falls back to global .npmrc registry when scope-specific registry is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const npmrc = path.join(cwd, '.npmrc')

    await writeFile(npmrc, `registry=${GITHUB}\n@scope:registry=`)

    expect(await resolvePublishRegistry(context, pkg2, {})).toBe(GITHUB)

    await writeFile(npmrc, `registry=${GITHUB}\n@scope:registry=invalid`)

    expect(await resolvePublishRegistry(context, pkg2, {})).toBe(GITHUB)
  })
})

test('returns default yarn registry under Yarn Berry mode when no custom yarn config is provided', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(YARNPKG)
    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(YARNPKG)
  })
})

test('returns npmRegistryServer from .yarnrc.yml under Yarn Berry mode', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmRegistryServer: GITHUB }))

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(GITHUB)
  })
})

test('resolves the npmRegistryServer from the package directory .yarnrc.yml under Yarn Berry mode', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const nested = { location: 'packages/a', name: 'a' } as Package

    await writePackageJson(path.join(cwd, 'packages/a'), {})

    await writeFile(
      path.join(cwd, 'packages/a/.yarnrc.yml'),
      stringify({ npmRegistryServer: GITHUB })
    )

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      stringify({ npmRegistryServer: NPMMIRROR })
    )

    expect(await resolvePublishRegistry(context, nested, yarn2)).toBe(GITHUB)
  })
})

test('prioritizes npmPublishRegistry over npmRegistryServer under Yarn Berry mode', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({ npmRegistryServer: GITHUB, npmPublishRegistry: NPMMIRROR })
    )

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(NPMMIRROR)
  })
})

test('falls back to default yarn registry under Yarn Berry mode when npmRegistryServer is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmRegistryServer: '' }))

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(YARNPKG)

    await writeFile(yarnrc, stringify({ npmRegistryServer: 'invalid' }))

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(YARNPKG)
  })
})

test('falls back to npmRegistryServer under Yarn Berry mode when npmPublishRegistry is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({ npmRegistryServer: GITHUB, npmPublishRegistry: '' })
    )

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(GITHUB)

    await writeFile(
      yarnrc,
      stringify({ npmRegistryServer: GITHUB, npmPublishRegistry: 'invalid' })
    )

    expect(await resolvePublishRegistry(context, pkg1, yarn2)).toBe(GITHUB)
  })
})

test('returns global npmRegistryServer under Yarn Berry mode for scoped package when scope is unconfigured', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(yarnrc, stringify({ npmRegistryServer: GITHUB }))

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(GITHUB)
  })
})

test('falls back to the default yarn registry under Yarn Berry mode when the scope defines only npmRegistryServer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({ npmScopes: { scope: { npmRegistryServer: GITHUB } } })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(YARNPKG)
  })
})

test('falls back to global npmRegistryServer under Yarn Berry mode when the scope defines only npmRegistryServer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: NPMMIRROR,
        npmScopes: { scope: { npmRegistryServer: GITHUB } },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(NPMMIRROR)
  })
})

test('falls back to global npmPublishRegistry under Yarn Berry mode when the scope defines only npmRegistryServer', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmPublishRegistry: NPMMIRROR,
        npmScopes: { scope: { npmRegistryServer: GITHUB } },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(NPMMIRROR)
  })
})

test('prioritizes scoped npmPublishRegistry over global configuration under Yarn Berry mode', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmPublishRegistry: NPMMIRROR,
        npmRegistryServer: NPMMIRROR,
        npmScopes: { scope: { npmPublishRegistry: GITHUB } },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(GITHUB)
  })
})

test('prioritizes scoped npmPublishRegistry over scoped npmRegistryServer under Yarn Berry mode', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmScopes: {
          scope: { npmRegistryServer: GITHUB, npmPublishRegistry: NPMMIRROR },
        },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(NPMMIRROR)
  })
})

test('falls back to global configuration under Yarn Berry mode when scoped npmPublishRegistry is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: GITHUB,
        npmScopes: {
          scope: { npmRegistryServer: NPMMIRROR, npmPublishRegistry: '' },
        },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(GITHUB)

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: GITHUB,
        npmScopes: {
          scope: {
            npmRegistryServer: NPMMIRROR,
            npmPublishRegistry: 'invalid',
          },
        },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(GITHUB)
  })
})

test('falls back to global npmRegistryServer under Yarn Berry mode when scoped npmRegistryServer is empty or invalid', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const yarnrc = path.join(cwd, '.yarnrc.yml')

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: GITHUB,
        npmScopes: { scope: { npmRegistryServer: '' } },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(GITHUB)

    await writeFile(
      yarnrc,
      stringify({
        npmRegistryServer: GITHUB,
        npmScopes: { scope: { npmRegistryServer: 'invalid' } },
      })
    )

    expect(await resolvePublishRegistry(context, pkg2, yarn2)).toBe(GITHUB)
  })
})

test('fails when the package manifest cannot be read', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(path.join(cwd, 'package.json'), '{ invalid json')

    await expect(resolvePublishRegistry(context, pkg1, {})).rejects.toThrow(
      'The package manifest could not be read while resolving the publish registry.'
    )
  })
})

test('fails when the Yarn configuration cannot be loaded', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writeFile(
      path.join(cwd, '.yarnrc.yml'),
      'npmRegistryServer: [unclosed'
    )

    await expect(resolvePublishRegistry(context, pkg1, yarn2)).rejects.toThrow(
      'The Yarn configuration could not be loaded while resolving the publish registry.'
    )
  })
})

test('resolves a Yarn Classic .yarnrc registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writePackageJson(cwd, { name: 'a' })
    await writeFile(
      cwd + '/.yarnrc',
      'registry "https://registry.example.com/"\n'
    )

    expect(await resolvePublishRegistry(context, pkg1, yarnClassic)).toBe(
      'https://registry.example.com/'
    )
  })
})

test('prefers a Yarn Classic .npmrc registry over its .yarnrc registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writePackageJson(cwd, { name: 'a' })
    await writeFile(cwd + '/.npmrc', 'registry=https://npm.example.com/\n')
    await writeFile(
      cwd + '/.yarnrc',
      'registry "https://registry.example.com/"\n'
    )

    expect(await resolvePublishRegistry(context, pkg1, yarnClassic)).toBe(
      'https://npm.example.com/'
    )
  })
})

test('resolves a scoped Yarn Classic .yarnrc registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    await writePackageJson(cwd, { name: '@scope/name' })
    await writeFile(
      cwd + '/.yarnrc',
      '"@scope:registry" "https://registry.example.com/"\n'
    )

    expect(await resolvePublishRegistry(context, pkg2, yarnClassic)).toBe(
      'https://registry.example.com/'
    )
  })
})

test('reads a Yarn Classic ancestor .npmrc registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd

    const member = path.join(cwd, 'packages/a')

    await writeFile(cwd + '/.npmrc', 'registry=https://npm.example.com/\n')
    await import('node:fs/promises').then(({ mkdir }) =>
      mkdir(member, { recursive: true })
    )
    await writePackageJson(member, { name: 'a' })

    expect(
      await resolvePublishRegistry(
        context,
        { location: 'packages/a' } as Package,
        yarnClassic
      )
    ).toBe('https://npm.example.com/')
  })
})
