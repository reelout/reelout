// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import type { Package } from '@reelout/core'
import type { PackageManagerInfo } from '@reelout/npm'
import { resolveRegistryAuthorization } from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import { context } from '../../../test/mock/context'

const pkg = { location: '.' } as Package

const yarnBerry = { isYarnBerry: true } as PackageManagerInfo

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

test('reads npmRegistries credentials configured for the yarnpkg alias of the npmjs registry', async () => {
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
    ).toBe('Bearer mock-registry-token')
  })
})

test('reads npmRegistries credentials configured for the npmjs alias of the yarnpkg registry', async () => {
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
    ).toBe('Bearer mock-registry-token')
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
