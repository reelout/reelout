// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import { loadYarnClassicConfig } from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const NPMJS = 'https://registry.npmjs.org/'

const pkg = { location: '.', name: 'a' } as const

test('expands an environment reference in a Yarn Classic .npmrc', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { TOKEN: 'expanded-token' }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=${TOKEN}\n'
    )

    const configuration = await loadYarnClassicConfig(context, pkg)

    expect(configuration.getAuth(pkg.name, NPMJS)).toMatchObject({
      header: 'Bearer expanded-token',
      token: 'expanded-token',
      source: 'file',
    })
  })
})

test('fails when a Yarn Classic .npmrc references an unset variable', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {}

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=${TOKEN}\n'
    )

    await expect(loadYarnClassicConfig(context, pkg)).rejects.toThrow(
      `The Yarn Classic npm configuration file "${path.join(
        cwd,
        '.npmrc'
      )}" could not expand "\${TOKEN}".`
    )
  })
})

test('keeps an escaped environment reference literal', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { TOKEN: 'expanded-token' }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=\\${TOKEN}\n'
    )

    const configuration = await loadYarnClassicConfig(context, pkg)

    expect(configuration.getAuth(pkg.name, NPMJS)?.header).toBe(
      'Bearer \\${TOKEN}'
    )
  })
})

test('maps Yarn Classic username and password credentials', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {}

    await writeFile(
      path.join(cwd, '.npmrc'),
      [
        '//registry.npmjs.org/:username=user',
        '//registry.npmjs.org/:_password=cGFzcw==',
        '',
      ].join('\n')
    )

    const configuration = await loadYarnClassicConfig(context, pkg)

    const auth = configuration.getAuth(pkg.name, NPMJS)

    expect(auth).toMatchObject({
      header: `Basic ${Buffer.from('user:pass').toString('base64')}`,
      username: 'user',
      password: 'cGFzcw==',
      source: 'file',
    })

    expect(configuration.getCredentialEnv(auth!, NPMJS)).toEqual({
      'npm_config_//registry.npmjs.org/:username': 'user',
      'npm_config_//registry.npmjs.org/:_password': 'cGFzcw==',
    })
  })
})

test('reads registry settings from the npm_config environment', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_CONFIG_REGISTRY: 'https://env.example.com/' }

    const configuration = await loadYarnClassicConfig(context, pkg)

    expect(configuration.getRegistry(pkg.name)).toBe('https://env.example.com/')
  })
})

test('does not fall back to an npmjs token for an explicitly slashed yarnpkg registry', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {}

    await writeFile(
      path.join(cwd, '.npmrc'),
      [
        'registry=https://registry.yarnpkg.com/',
        '//registry.npmjs.org/:_authToken=npmjs-token',
        '',
      ].join('\n')
    )

    const configuration = await loadYarnClassicConfig(context, pkg)

    expect(
      configuration.getAuth(pkg.name, 'https://registry.yarnpkg.com/')
    ).toBeUndefined()
  })
})

test('reads registry settings from the YARN_ environment', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { YARN_REGISTRY: 'https://yarn-env.example.com/' }

    const configuration = await loadYarnClassicConfig(context, pkg)

    expect(configuration.getRegistry(pkg.name)).toBe(
      'https://yarn-env.example.com/'
    )
  })
})

test('prefers an .npmrc registry over the YARN_REGISTRY environment', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { YARN_REGISTRY: 'https://yarn-env.example.com/' }

    await writeFile(
      path.join(cwd, '.npmrc'),
      'registry=https://npm.example.com/\n'
    )

    const configuration = await loadYarnClassicConfig(context, pkg)

    expect(configuration.getRegistry(pkg.name)).toBe('https://npm.example.com/')
  })
})
