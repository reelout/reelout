// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import { prepareYarnClassicEnv } from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const NPMJS = 'https://registry.npmjs.org/'

const pkg = { location: '.', name: 'a' }

test('maps the Yarn Classic environment token onto the npm configuration key', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

    expect(env).toMatchObject({
      'npm_config_//registry.npmjs.org/:_authToken': 'mock-yarn-token',
    })
  })
})

test('maps the NPM_AUTH_TOKEN fallback when Yarn Classic carries no YARN_AUTH_TOKEN', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { NPM_AUTH_TOKEN: 'mock-npm-auth-token' }

    const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

    expect(env).toMatchObject({
      'npm_config_//registry.npmjs.org/:_authToken': 'mock-npm-auth-token',
    })
  })
})

test('maps the file credential that outranks the Yarn Classic environment token', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = { YARN_AUTH_TOKEN: 'mock-yarn-token' }

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_authToken=file-token\n'
    )

    const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

    expect(env).toMatchObject({
      'npm_config_//registry.npmjs.org/:_authToken': 'file-token',
    })
  })
})

test('maps the Yarn Classic basic-auth credential onto the npm configuration key', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    const context = createMockContext()

    context.cwd = cwd
    context.env = {}

    await writeFile(
      path.join(cwd, '.npmrc'),
      '//registry.npmjs.org/:_auth=dXNlcjpwYXNz\n'
    )

    const env = await prepareYarnClassicEnv(context, pkg, NPMJS)

    expect(env).toMatchObject({
      'npm_config_//registry.npmjs.org/:_auth': 'dXNlcjpwYXNz',
    })
  })
})
