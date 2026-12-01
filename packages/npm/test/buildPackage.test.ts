// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/fs'

import type { Workspace } from '@reelout/core'
import { buildPackage } from '@reelout/npm'
import { vol } from 'memfs'
import { beforeEach, expect, test, vi } from 'vitest'

let workspace: Workspace

beforeEach(() => {
  workspace = { entry: '.', members: null }
})

test('throws Error when package version is not valid semver', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: 'invalid' }),
    '/repo/packages/foo/package.json': JSON.stringify({}),
  })

  await expect(
    buildPackage({
      rootDir: '/repo',
      packageDir: '.',
      workspace,
      packageManager: 'npm',
    })
  ).rejects.toThrow(
    'Package version "invalid" in "." is not a valid semantic version.'
  )

  await expect(
    buildPackage({
      rootDir: '/repo',
      packageDir: 'packages/foo',
      workspace,
      packageManager: 'npm',
    })
  ).rejects.toThrow(
    'Package version "undefined" in "packages/foo" is not a valid semantic version.'
  )
})

test('returns package metadata when package.json contains valid version', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
  })

  expect(
    await buildPackage({
      rootDir: '/repo',
      packageDir: '.',
      workspace,
      packageManager: 'npm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": true,
      "files": "**/*",
      "location": ".",
      "name": "",
      "private": undefined,
      "root": true,
      "version": "1.0.0",
    }
  `)
})

test('throws Error when a non-entry package is missing a name', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
    '/repo/packages/foo/package.json': JSON.stringify({ version: '1.0.0' }),
  })

  await expect(
    buildPackage({
      rootDir: '/repo',
      packageDir: 'packages/foo',
      workspace,
      packageManager: 'npm',
    })
  ).rejects.toThrow('Package in "packages/foo" is missing a name.')
})

test('throws Error when a non-entry package has an empty name', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
    '/repo/packages/foo/package.json': JSON.stringify({
      name: '',
      version: '1.0.0',
    }),
  })

  await expect(
    buildPackage({
      rootDir: '/repo',
      packageDir: 'packages/foo',
      workspace,
      packageManager: 'npm',
    })
  ).rejects.toThrow('Package in "packages/foo" is missing a name.')
})

test('combines and sorts package dependencies when manifest includes dependency fields', async () => {
  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'foobar',
      version: '1.2.3',
      private: true,
      dependencies: { foo: '^1.0.0' },
      devDependencies: { bar: '^2.0.0' },
      peerDependencies: { baz: '^3.0.0' },
      optionalDependencies: { qux: '^4.0.0' },
    }),
  })

  expect(
    await buildPackage({
      rootDir: '/repo',
      packageDir: '.',
      workspace,
      packageManager: 'npm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [
        "bar",
        "foo",
        "qux",
      ],
      "entry": true,
      "files": "**/*",
      "location": ".",
      "name": "foobar",
      "private": true,
      "root": true,
      "version": "1.2.3",
    }
  `)
})

test('marks package as entry when package directory matches workspace entry', async () => {
  using _entry = vi
    .spyOn(workspace, 'entry', 'get')
    .mockReturnValue('packages/foo')
  using _workspace = vi
    .spyOn(workspace, 'members', 'get')
    .mockReturnValue(['packages/*'])

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({
      name: 'root-pkg',
      version: '1.0.0',
    }),
    '/repo/packages/foo/package.json': JSON.stringify({ version: '1.0.0' }),
  })

  const cwd = '/repo'
  const pkgDir0 = '.'
  const pkgDir1 = 'packages/foo'

  expect(
    await buildPackage({
      rootDir: cwd,
      packageDir: pkgDir0,
      workspace,
      packageManager: 'npm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": false,
      "files": "!{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,yarn.lock,packages/*/**/*}",
      "location": ".",
      "name": "root-pkg",
      "private": undefined,
      "root": true,
      "version": "1.0.0",
    }
  `)

  expect(
    await buildPackage({
      rootDir: cwd,
      packageDir: pkgDir1,
      workspace,
      packageManager: 'npm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": true,
      "files": "packages/foo/**/*",
      "location": "packages/foo",
      "name": "",
      "private": undefined,
      "root": false,
      "version": "1.0.0",
    }
  `)
})

test('computes file exclusion patterns when package is at workspace entry', async () => {
  using _workspace = vi
    .spyOn(workspace, 'members', 'get')
    .mockReturnValue(['packages/*'])

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
    '/repo/packages/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
    }),
  })

  const cwd = '/repo'
  const pkgDir0 = '.'
  const pkgDir1 = 'packages/foo'

  expect(
    await buildPackage({
      rootDir: cwd,
      packageDir: pkgDir0,
      workspace,
      packageManager: 'npm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": true,
      "files": "!{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,yarn.lock,packages/*/**/*}",
      "location": ".",
      "name": "",
      "private": undefined,
      "root": true,
      "version": "1.0.0",
    }
  `)

  expect(
    await buildPackage({
      rootDir: cwd,
      packageDir: pkgDir1,
      workspace,
      packageManager: 'npm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": false,
      "files": "packages/foo/**/*",
      "location": "packages/foo",
      "name": "foo",
      "private": undefined,
      "root": false,
      "version": "1.0.0",
    }
  `)
})

test('includes the workspace manifest in member file patterns for pnpm', async () => {
  workspace.members = ['packages/*']

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
    '/repo/packages/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
    }),
  })

  expect(
    await buildPackage({
      rootDir: '/repo',
      packageDir: '.',
      workspace,
      packageManager: 'pnpm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": true,
      "files": "!{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,yarn.lock,packages/*/**/*}",
      "location": ".",
      "name": "",
      "private": undefined,
      "root": true,
      "version": "1.0.0",
    }
  `)

  expect(
    await buildPackage({
      rootDir: '/repo',
      packageDir: 'packages/foo',
      workspace,
      packageManager: 'pnpm',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": false,
      "files": [
        "packages/foo/**/*",
        "pnpm-workspace.yaml",
      ],
      "location": "packages/foo",
      "name": "foo",
      "private": undefined,
      "root": false,
      "version": "1.0.0",
    }
  `)
})

test('keeps member file patterns unchanged for non-pnpm package managers', async () => {
  workspace.members = ['packages/*']

  vol.fromJSON({
    '/repo/package.json': JSON.stringify({ version: '1.0.0' }),
    '/repo/packages/foo/package.json': JSON.stringify({
      name: 'foo',
      version: '1.0.0',
    }),
  })

  expect(
    await buildPackage({
      rootDir: '/repo',
      packageDir: 'packages/foo',
      workspace,
      packageManager: 'yarn',
    })
  ).toMatchInlineSnapshot(`
    {
      "dependencies": [],
      "entry": false,
      "files": "packages/foo/**/*",
      "location": "packages/foo",
      "name": "foo",
      "private": undefined,
      "root": false,
      "version": "1.0.0",
    }
  `)
})
