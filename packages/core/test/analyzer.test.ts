// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  execGit,
  executeReleaseWorkflow,
  prependChangelog,
} from '@reelout/core'
import plugin from '@reelout/core/analyzer'
import { buildPackage, updatePackageJson, writePackageJson } from '@reelout/npm'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test, vi } from 'vitest'
import { context, logger, workspace } from '../../../test/mock/context'
import {
  createMockCommit,
  initializeGitRepository,
} from '../../../test/mock/git'

async function writeChangelog(dir: string, version: string, changes?: string) {
  await prependChangelog(
    path.join(dir, 'CHANGELOG.md'),
    [`## ${version}`, changes || 'Add some changes'].join('\n')
  )
}

function summarizePlans(plans: typeof context.plans) {
  return plans.map((plan) => ({
    name: plan.package.name,
    version: plan.package.version,
    tag: plan.package.tag?.name ?? null,
    history: plan.history.map((commit) => commit.header),
    type: plan.release?.type ?? null,
    transition: plan.release?.transition ?? null,
    releaseVersion: plan.release?.version ?? null,
    changelog: plan.release?.changelog ?? null,
  }))
}

test('returns empty plans when repository has no commits', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)

    await initializeGitRepository(cwd)

    context.packages = []

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toEqual([])

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])

    context.packages = []

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toEqual([])
    expect(logger.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "Status: [32mSUCCESS[39m",
        ],
        [
          "Release complete: [33mNo packages are scheduled for release.[39m",
        ],
        [
          "Status: [32mSUCCESS[39m",
        ],
        [
          "Release complete: [33mNo packages are scheduled for release.[39m",
        ],
      ]
    `)
  })
})

test('derives release plans for packages missing an explicit version', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)

    await initializeGitRepository(cwd)

    await writePackageJson(cwd, { version: '0.0.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: add manifest'])
    await writeFile(path.join(cwd, 'index.ts'), 'export const foo = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat: add entry'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: '.',
        workspace,
        packageManager: 'npm',
      }),
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:02.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:02.000Z",
              "files": [
                "index.ts",
              ],
              "footer": null,
              "hash": "2d987f9db56df62f686618d4ee3a5df3c726ba2c",
              "header": "feat: add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "a74cbf4370cdad88ea8fac7e891209f7ca3cbe9a",
              ],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:01.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:01.000Z",
              "files": [
                "package.json",
              ],
              "footer": null,
              "hash": "a74cbf4370cdad88ea8fac7e891209f7ca3cbe9a",
              "header": "chore: add manifest",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add manifest",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": true,
            "files": "**/*",
            "location": ".",
            "name": "",
            "private": undefined,
            "root": true,
            "version": "0.0.0",
          },
          "release": {
            "type": "minor",
          },
        },
      ]
    `)
    expect(logger.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "Status: [32mSUCCESS[39m",
        ],
        [
          "Release complete: [33mNo packages are scheduled for release.[39m",
        ],
      ]
    `)
  })
})

test('derives release plans for packages with an existing version', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)

    await initializeGitRepository(cwd)

    await writePackageJson(cwd, { version: '0.0.0' })
    await writeChangelog(cwd, '0.0.0')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: add manifest'])
    await writeFile(path.join(cwd, 'index.ts'), 'export const foo = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat: add entry'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: '.',
        workspace,
        packageManager: 'npm',
      }),
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:04.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:04.000Z",
              "files": [
                "index.ts",
              ],
              "footer": null,
              "hash": "d220e2ed13ee771a4e8a0ed26e122bd5b99df7c8",
              "header": "feat: add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "899afe8ce41a66a7fcc118dee38a4099521291fb",
              ],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:03.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:03.000Z",
              "files": [
                "CHANGELOG.md",
                "package.json",
              ],
              "footer": null,
              "hash": "899afe8ce41a66a7fcc118dee38a4099521291fb",
              "header": "chore: add manifest",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add manifest",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": true,
            "files": "**/*",
            "location": ".",
            "name": "",
            "private": undefined,
            "root": true,
            "version": "0.0.0",
          },
          "release": {
            "type": "minor",
          },
        },
      ]
    `)
  })
})

test('slices each package history from its own verified release tag', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'foo')
    const pkgDir2 = path.join(cwd, 'bar')

    await writePackageJson(cwd, {
      name: undefined,
      version: '0.0.0',
      workspaces: ['*'],
    })
    await writePackageJson(pkgDir1, { name: 'foo', version: '0.0.0' })
    await writePackageJson(pkgDir2, { name: 'bar', version: '0.0.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init pkgs'])

    await writeFile(path.join(pkgDir2, 'index.ts'), 'export const bar = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(bar): add entry'])

    await updatePackageJson(pkgDir1, { version: '1.0.0' })
    await writeChangelog(pkgDir1, '1.0.0')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: release foo'])
    await execGit(cwd, ['tag', 'foo@1.0.0'])

    await writeFile(path.join(pkgDir1, 'index.ts'), 'export const foo = 2;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'fix(foo): update entry'])

    await writeFile(path.join(pkgDir2, 'index.ts'), 'export const bar = 2;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(bar): update entry'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'foo',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'bar',
        workspace,
        packageManager: 'npm',
      }),
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(summarizePlans(context.plans)).toMatchInlineSnapshot(`
      [
        {
          "changelog": null,
          "history": [
            "fix(foo): update entry",
          ],
          "name": "foo",
          "releaseVersion": null,
          "tag": "foo@1.0.0",
          "transition": null,
          "type": "patch",
          "version": "1.0.0",
        },
        {
          "changelog": null,
          "history": [
            "feat(bar): update entry",
            "feat(bar): add entry",
            "chore: init pkgs",
          ],
          "name": "bar",
          "releaseVersion": null,
          "tag": null,
          "transition": null,
          "type": "minor",
          "version": "0.0.0",
        },
      ]
    `)

    expect(context.plans[0]?.package.tag).toEqual({ name: 'foo@1.0.0' })
    expect(context.plans[1]?.package.tag).toBeUndefined()
  })
})

test('treats a tag that does not point at a package commit as unverified', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'foo')
    const pkgDir2 = path.join(cwd, 'bar')

    await writePackageJson(cwd, {
      name: undefined,
      version: '0.0.0',
      workspaces: ['*'],
    })
    await writePackageJson(pkgDir1, { name: 'foo', version: '1.0.0' })
    await writePackageJson(pkgDir2, { name: 'bar', version: '0.0.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init pkgs'])

    await writeFile(path.join(pkgDir2, 'index.ts'), 'export const bar = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(bar): add entry'])
    await execGit(cwd, ['tag', 'foo@1.0.0'])

    await writeFile(path.join(pkgDir1, 'index.ts'), 'export const foo = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(foo): add entry'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'foo',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'bar',
        workspace,
        packageManager: 'npm',
      }),
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(summarizePlans(context.plans)).toMatchInlineSnapshot(`
      [
        {
          "changelog": null,
          "history": [
            "feat(foo): add entry",
            "chore: init pkgs",
          ],
          "name": "foo",
          "releaseVersion": null,
          "tag": null,
          "transition": null,
          "type": "minor",
          "version": "1.0.0",
        },
        {
          "changelog": null,
          "history": [
            "feat(bar): add entry",
            "chore: init pkgs",
          ],
          "name": "bar",
          "releaseVersion": null,
          "tag": null,
          "transition": null,
          "type": "minor",
          "version": "0.0.0",
        },
      ]
    `)

    expect(logger.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "Status: [32mSUCCESS[39m",
        ],
        [
          "Release complete: [33mNo packages are scheduled for release.[39m",
        ],
      ]
    `)
  })
})

test('ignores version mismatches between package context and repository tags', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)

    await initializeGitRepository(cwd)

    await writePackageJson(cwd, { version: '0.0.0' })
    await writeChangelog(cwd, '0.0.0')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: add manifest'])
    await writeFile(path.join(cwd, 'index.ts'), 'export const foo = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat: add entry'])

    context.packages = [
      {
        ...(await buildPackage({
          rootDir: context.cwd,
          packageDir: '.',
          workspace,
          packageManager: 'npm',
        })),
        version: '9.9.9',
      },
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:16.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:16.000Z",
              "files": [
                "index.ts",
              ],
              "footer": null,
              "hash": "6cd9b4e37f5ee25e0e6b17231b92cba3704ffa46",
              "header": "feat: add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "2f40f55afc714414aba74f76b61ad7a5199efd2e",
              ],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:15.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:15.000Z",
              "files": [
                "CHANGELOG.md",
                "package.json",
              ],
              "footer": null,
              "hash": "2f40f55afc714414aba74f76b61ad7a5199efd2e",
              "header": "chore: add manifest",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add manifest",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": true,
            "files": "**/*",
            "location": ".",
            "name": "",
            "private": undefined,
            "root": true,
            "version": "9.9.9",
          },
          "release": {
            "type": "minor",
          },
        },
      ]
    `)
  })
})

test('preserves pre-existing release plans and formats changelog entries', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)

    await initializeGitRepository(cwd)

    await writePackageJson(cwd, { version: '0.0.1' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: add manifest'])
    await writeFile(path.join(cwd, 'index.ts'), 'export const foo = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat: add entry'])

    context.plans = [
      {
        package: await buildPackage({
          rootDir: context.cwd,
          packageDir: '.',
          workspace,
          packageManager: 'npm',
        }),
        history: [await createMockCommit('hash1', 'build: update deps')],
        release: {
          type: 'major',
          version: '1.0.0',
          changelog: 'Add some changes',
        },
      },
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:00.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:01.000Z",
              "files": [],
              "footer": null,
              "hash": "hash1",
              "header": "build: update deps",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "update deps",
              "trailers": [],
              "type": "build",
            },
            {
              "authorDate": "2026-01-01T00:00:18.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:18.000Z",
              "files": [
                "index.ts",
              ],
              "footer": null,
              "hash": "be0fa49f87240da03f0e133290407d77afd92377",
              "header": "feat: add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "fa184e62b7857f0a09dbb8967eaca60c30ebe5e9",
              ],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:17.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:17.000Z",
              "files": [
                "package.json",
              ],
              "footer": null,
              "hash": "fa184e62b7857f0a09dbb8967eaca60c30ebe5e9",
              "header": "chore: add manifest",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "add manifest",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": true,
            "files": "**/*",
            "location": ".",
            "name": "",
            "private": undefined,
            "root": true,
            "version": "0.0.1",
          },
          "release": {
            "changelog": "Add some changes",
            "type": "major",
            "version": "1.0.0",
          },
        },
      ]
    `)
    expect(logger.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "Status: [32mSUCCESS[39m",
        ],
        [
          "Release complete: [1m[32m1 released[39m[22m [90m(0)[39m

      [41m 1.0.0 ← 0.0.1 [49m[90m major [39m

      Add some changes
      ",
        ],
      ]
    `)
  })
})

test('releases pre-seeded plans regardless of the filter', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'foo')
    const pkgDir2 = path.join(cwd, 'bar')

    await writePackageJson(cwd, {
      name: undefined,
      version: '0.0.0',
      workspaces: ['*'],
    })
    await writePackageJson(pkgDir1, { name: 'foo', version: '0.0.0' })
    await writePackageJson(pkgDir2, { name: 'bar', version: '0.0.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init pkgs'])

    await writeFile(path.join(pkgDir2, 'index.ts'), 'export const bar = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(bar): add entry'])

    const foo = await buildPackage({
      rootDir: context.cwd,
      packageDir: 'foo',
      workspace,
      packageManager: 'npm',
    })
    const bar = await buildPackage({
      rootDir: context.cwd,
      packageDir: 'bar',
      workspace,
      packageManager: 'npm',
    })

    context.packages = [foo, bar]
    context.plans = [
      { package: foo, history: [], release: null },
      { package: bar, history: [], release: null },
    ]
    context.filter = ['bar']

    await executeReleaseWorkflow(context, [plugin()])

    expect(summarizePlans(context.plans)).toMatchInlineSnapshot(`
      [
        {
          "changelog": null,
          "history": [
            "chore: init pkgs",
          ],
          "name": "foo",
          "releaseVersion": null,
          "tag": null,
          "transition": null,
          "type": null,
          "version": "0.0.0",
        },
        {
          "changelog": null,
          "history": [
            "feat(bar): add entry",
            "chore: init pkgs",
          ],
          "name": "bar",
          "releaseVersion": null,
          "tag": null,
          "transition": null,
          "type": "minor",
          "version": "0.0.0",
        },
      ]
    `)
  })
})

test('identifies package changes across a multi-package workspace', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'foo')
    const pkgDir2 = path.join(cwd, 'bar')
    const pkgDir3 = path.join(cwd, 'baz')
    const pkgDir4 = path.join(cwd, 'qux')

    const pkg0 = {
      version: '0.0.0',
      workspaces: workspace.members,
      dependencies: { foo: 'workspace:^' },
    }
    const pkg1 = {
      name: 'foo',
      version: '0.0.0',
    }
    const pkg2 = {
      name: 'bar',
      version: '0.0.0',
    }
    const pkg3 = {
      name: 'baz',
      version: '0.0.0',
    }
    const pkg4 = {
      name: '',
      version: '0.0.0',
    }

    await writePackageJson(cwd, { ...pkg0 })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init workspace'])

    await writeFile(path.join(cwd, 'index.ts'), 'export const root = true;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat: add entry'])

    await updatePackageJson(cwd, { version: '1.0.0-dev' })
    await writeChangelog(cwd, '1.0.0-dev')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: release dev'])
    await execGit(cwd, ['tag', 'v1.0.0-dev'])

    await writePackageJson(pkgDir1, { ...pkg1 })
    await writePackageJson(pkgDir2, { ...pkg2 })
    await writeChangelog(pkgDir1, pkg1.version)
    await writeChangelog(pkgDir2, pkg2.version)
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init pkgs'])
    await execGit(cwd, ['tag', 'foo@0.0.0'])
    await execGit(cwd, ['tag', 'bar@0.0.0'])

    await writePackageJson(pkgDir3, { ...pkg3 })
    await writeChangelog(pkgDir3, pkg3.version)
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init baz'])
    await execGit(cwd, ['tag', 'baz@0.0.0'])
    await execGit(cwd, ['tag', 'baz@0.0.1', '-a', '-m', 'baz@0.0.1'])

    await writePackageJson(pkgDir4, { ...pkg4 })
    await writeChangelog(pkgDir4, pkg4.version)
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init qux'])
    await execGit(cwd, ['tag', 'qux@0.0.0'])

    await writeFile(path.join(pkgDir1, 'index.ts'), 'export const foo = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(foo): add entry'])

    await updatePackageJson(cwd, { version: '1.0.0' })
    await updatePackageJson(pkgDir1, { version: '1.0.0' })
    await writeChangelog(cwd, '1.0.0')
    await writeChangelog(pkgDir1, '1.0.0')
    await writeFile(path.join(cwd, 'README.md'), '')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: release foo'])
    await execGit(cwd, ['tag', 'v1.0.0'])
    await execGit(cwd, ['tag', 'foo@1.0.0'])

    await writeFile(path.join(pkgDir1, 'index.ts'), 'export const foo = 2;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'fix(foo): update entry'])

    await writeFile(path.join(pkgDir2, 'index.ts'), 'export const bar = 1;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(bar): add entry'])

    await updatePackageJson(pkgDir4, { version: undefined })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: break qux'])

    await writeFile(path.join(pkgDir4, 'index.ts'), 'export const qux = true;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(qux): add entry'])

    await updatePackageJson(pkgDir4, { version: '0.1.0-dev' })
    await writeChangelog(pkgDir4, '0.1.0-dev')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: set qux v0'])

    await writeFile(path.join(cwd, 'README.md'), '# Hello')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'docs: update readme'])

    const fooPkg = await buildPackage({
      rootDir: context.cwd,
      packageDir: 'foo',
      workspace,
      packageManager: 'npm',
    })

    await expect(
      buildPackage({
        rootDir: context.cwd,
        packageDir: 'qux',
        workspace,
        packageManager: 'npm',
      })
    ).rejects.toMatchInlineSnapshot(
      '[Error: Package in "qux" is missing a name.]'
    )

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: '.',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'foo',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'bar',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'baz',
        workspace,
        packageManager: 'npm',
      }),
      {
        ...fooPkg,
        name: '',
        version: '0.1.0-dev',
        location: 'qux',
        files: 'qux/**/*',
      },
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:42.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:42.000Z",
              "files": [
                "README.md",
              ],
              "footer": null,
              "hash": "4118638f9192907ffc0aa6f76bba79eed8e20f9f",
              "header": "docs: update readme",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "5fdad8e85738c6b19dadae6c18ad8a026a545648",
              ],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "update readme",
              "trailers": [],
              "type": "docs",
            },
            {
              "authorDate": "2026-01-01T00:00:37.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:37.000Z",
              "files": [
                "foo/index.ts",
              ],
              "footer": null,
              "hash": "6c7a26e074f5e4fd4788ccb206446bc5541002e0",
              "header": "fix(foo): update entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "ea79f394c9e0c69a3b2410f1ce2fd9cd5c7d9dde",
              ],
              "references": [],
              "revert": null,
              "scope": "foo",
              "subject": "update entry",
              "trailers": [],
              "type": "fix",
            },
          ],
          "package": {
            "dependencies": [
              "foo",
            ],
            "entry": true,
            "files": "!{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,yarn.lock,*/**/*}",
            "location": ".",
            "name": "",
            "private": undefined,
            "root": true,
            "tag": {
              "message": undefined,
              "name": "v1.0.0",
            },
            "version": "1.0.0",
          },
          "release": {
            "type": "patch",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:37.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:37.000Z",
              "files": [
                "foo/index.ts",
              ],
              "footer": null,
              "hash": "6c7a26e074f5e4fd4788ccb206446bc5541002e0",
              "header": "fix(foo): update entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "ea79f394c9e0c69a3b2410f1ce2fd9cd5c7d9dde",
              ],
              "references": [],
              "revert": null,
              "scope": "foo",
              "subject": "update entry",
              "trailers": [],
              "type": "fix",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "foo/**/*",
            "location": "foo",
            "name": "foo",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "foo@1.0.0",
            },
            "version": "1.0.0",
          },
          "release": {
            "type": "patch",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:38.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:38.000Z",
              "files": [
                "bar/index.ts",
              ],
              "footer": null,
              "hash": "660af3a658cac4b712c95457c460933caa426ab3",
              "header": "feat(bar): add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "6c7a26e074f5e4fd4788ccb206446bc5541002e0",
              ],
              "references": [],
              "revert": null,
              "scope": "bar",
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "bar/**/*",
            "location": "bar",
            "name": "bar",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "bar@0.0.0",
            },
            "version": "0.0.0",
          },
          "release": {
            "type": "minor",
          },
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "baz/**/*",
            "location": "baz",
            "name": "baz",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "baz@0.0.0",
            },
            "version": "0.0.0",
          },
          "release": null,
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "qux/**/*",
            "location": "qux",
            "name": "",
            "private": undefined,
            "root": false,
            "version": "0.1.0-dev",
          },
          "release": null,
        },
      ]
    `)
  })
})

test('propagates release plans to dependent packages on workspace updates', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    await writePackageJson(cwd, {
      name: undefined,
      version: '0.0.0',
      workspaces: ['*'],
      dependencies: { 'foo': 'workspace:^' },
    })
    await writePackageJson(path.join(cwd, 'foo'), {
      name: 'foo',
      version: '0.0.0',
      dependencies: { 'bar': 'workspace:^' },
    })
    await writePackageJson(path.join(cwd, 'bar'), {
      name: 'bar',
      version: '0.0.0',
      dependencies: { 'baz': 'workspace:^' },
    })
    await writePackageJson(path.join(cwd, 'baz'), {
      name: 'baz',
      version: '0.0.0',
      dependencies: {},
    })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init pkgs'])

    await writeFile(path.join(cwd, 'bar/index.ts'), 'export const bar = 42;')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'feat(bar): add entry'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: '.',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'foo',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'bar',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'baz',
        workspace,
        packageManager: 'npm',
      }),
    ]

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:44.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:44.000Z",
              "files": [
                "bar/index.ts",
              ],
              "footer": null,
              "hash": "33eca16d6038e62080ca1f60dd235dd451ebcca3",
              "header": "feat(bar): add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              ],
              "references": [],
              "revert": null,
              "scope": "bar",
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:43.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:43.000Z",
              "files": [
                "bar/package.json",
                "baz/package.json",
                "foo/package.json",
                "package.json",
              ],
              "footer": null,
              "hash": "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              "header": "chore: init pkgs",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "init pkgs",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [
              "foo",
            ],
            "entry": true,
            "files": "!{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml,yarn.lock,*/**/*}",
            "location": ".",
            "name": "",
            "private": undefined,
            "root": true,
            "version": "0.0.0",
          },
          "release": {
            "type": "patch",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:44.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:44.000Z",
              "files": [
                "bar/index.ts",
              ],
              "footer": null,
              "hash": "33eca16d6038e62080ca1f60dd235dd451ebcca3",
              "header": "feat(bar): add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              ],
              "references": [],
              "revert": null,
              "scope": "bar",
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:43.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:43.000Z",
              "files": [
                "bar/package.json",
                "baz/package.json",
                "foo/package.json",
                "package.json",
              ],
              "footer": null,
              "hash": "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              "header": "chore: init pkgs",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "init pkgs",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [
              "bar",
            ],
            "entry": false,
            "files": "foo/**/*",
            "location": "foo",
            "name": "foo",
            "private": undefined,
            "root": false,
            "version": "0.0.0",
          },
          "release": {
            "type": "patch",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:44.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:44.000Z",
              "files": [
                "bar/index.ts",
              ],
              "footer": null,
              "hash": "33eca16d6038e62080ca1f60dd235dd451ebcca3",
              "header": "feat(bar): add entry",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [
                "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              ],
              "references": [],
              "revert": null,
              "scope": "bar",
              "subject": "add entry",
              "trailers": [],
              "type": "feat",
            },
            {
              "authorDate": "2026-01-01T00:00:43.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:43.000Z",
              "files": [
                "bar/package.json",
                "baz/package.json",
                "foo/package.json",
                "package.json",
              ],
              "footer": null,
              "hash": "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              "header": "chore: init pkgs",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "init pkgs",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [
              "baz",
            ],
            "entry": false,
            "files": "bar/**/*",
            "location": "bar",
            "name": "bar",
            "private": undefined,
            "root": false,
            "version": "0.0.0",
          },
          "release": {
            "type": "minor",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:43.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:43.000Z",
              "files": [
                "bar/package.json",
                "baz/package.json",
                "foo/package.json",
                "package.json",
              ],
              "footer": null,
              "hash": "94c19b4087e45cfd6bcbd64b0e805359a4782841",
              "header": "chore: init pkgs",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "init pkgs",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "baz/**/*",
            "location": "baz",
            "name": "baz",
            "private": undefined,
            "root": false,
            "version": "0.0.0",
          },
          "release": null,
        },
      ]
    `)
  })
})

test('promotes prerelease and zero-major versions when allowEmpty is true', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    context.cwd = cwd
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'pkg1')
    const pkgDir2 = path.join(cwd, 'pkg2')
    const pkgDir3 = path.join(cwd, 'pkg3')
    const pkgDir4 = path.join(cwd, 'pkg4')
    const pkgDir5 = path.join(cwd, 'pkg5')
    const pkgDir6 = path.join(cwd, 'pkg6')
    const pkgDir7 = path.join(cwd, 'pkg7')
    const pkgDir8 = path.join(cwd, 'pkg8')

    await writePackageJson(pkgDir1, { name: 'pkg1', version: '0.0.0' })
    await writePackageJson(pkgDir2, { name: 'pkg2', version: '0.1.0-dev.0' })
    await writePackageJson(pkgDir3, { name: 'pkg3', version: '0.1.0' })
    await writePackageJson(pkgDir4, { name: 'pkg4', version: '1.0.0-dev.0' })
    await writePackageJson(pkgDir5, { name: 'pkg5', version: '1.1.0' })
    await writePackageJson(pkgDir6, { name: 'pkg6', version: '1.2.0-dev.0' })
    await writePackageJson(pkgDir7, { name: 'pkg7', version: '2.0.0-0' })
    await writePackageJson(pkgDir8, { name: 'pkg8', version: '2.0.0-rc' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init project'])
    await execGit(cwd, ['tag', 'pkg1@0.0.0'])
    await execGit(cwd, ['tag', 'pkg2@0.1.0-dev.0'])
    await execGit(cwd, ['tag', 'pkg3@0.1.0'])
    await execGit(cwd, ['tag', 'pkg4@1.0.0-dev.0'])
    await execGit(cwd, ['tag', 'pkg5@1.1.0'])
    await execGit(cwd, ['tag', 'pkg6@1.2.0-dev.0'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg1',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg2',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg3',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg4',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg5',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg6',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg7',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg8',
        workspace,
        packageManager: 'npm',
      }),
    ]

    context.type = 'auto'
    context.versionQualifier = undefined
    context.allowEmpty = true

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg1/**/*",
            "location": "pkg1",
            "name": "pkg1",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg1@0.0.0",
            },
            "version": "0.0.0",
          },
          "release": null,
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg2/**/*",
            "location": "pkg2",
            "name": "pkg2",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg2@0.1.0-dev.0",
            },
            "version": "0.1.0-dev.0",
          },
          "release": {
            "transition": "continue",
            "type": "minor",
          },
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg3/**/*",
            "location": "pkg3",
            "name": "pkg3",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg3@0.1.0",
            },
            "version": "0.1.0",
          },
          "release": {
            "transition": "advance",
            "type": "major",
          },
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg4/**/*",
            "location": "pkg4",
            "name": "pkg4",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg4@1.0.0-dev.0",
            },
            "version": "1.0.0-dev.0",
          },
          "release": {
            "transition": "continue",
            "type": "major",
          },
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg5/**/*",
            "location": "pkg5",
            "name": "pkg5",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg5@1.1.0",
            },
            "version": "1.1.0",
          },
          "release": null,
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg6/**/*",
            "location": "pkg6",
            "name": "pkg6",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg6@1.2.0-dev.0",
            },
            "version": "1.2.0-dev.0",
          },
          "release": {
            "transition": "continue",
            "type": "minor",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:45.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:45.000Z",
              "files": [
                "pkg1/package.json",
                "pkg2/package.json",
                "pkg3/package.json",
                "pkg4/package.json",
                "pkg5/package.json",
                "pkg6/package.json",
                "pkg7/package.json",
                "pkg8/package.json",
              ],
              "footer": null,
              "hash": "7bdeb0240523481b5e9bfcb63e61a970d8c808fa",
              "header": "chore: init project",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "init project",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg7/**/*",
            "location": "pkg7",
            "name": "pkg7",
            "private": undefined,
            "root": false,
            "version": "2.0.0-0",
          },
          "release": {
            "transition": "continue",
            "type": "major",
          },
        },
        {
          "history": [
            {
              "authorDate": "2026-01-01T00:00:45.000Z",
              "body": null,
              "committerDate": "2026-01-01T00:00:45.000Z",
              "files": [
                "pkg1/package.json",
                "pkg2/package.json",
                "pkg3/package.json",
                "pkg4/package.json",
                "pkg5/package.json",
                "pkg6/package.json",
                "pkg7/package.json",
                "pkg8/package.json",
              ],
              "footer": null,
              "hash": "7bdeb0240523481b5e9bfcb63e61a970d8c808fa",
              "header": "chore: init project",
              "mentions": [],
              "merge": null,
              "notes": [],
              "parent": [],
              "references": [],
              "revert": null,
              "scope": null,
              "subject": "init project",
              "trailers": [],
              "type": "chore",
            },
          ],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg8/**/*",
            "location": "pkg8",
            "name": "pkg8",
            "private": undefined,
            "root": false,
            "version": "2.0.0-rc",
          },
          "release": {
            "transition": "continue",
            "type": "major",
          },
        },
      ]
    `)
  })
})

test('releases stable packages when type is patch and allowEmpty is true', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'pkg1')

    await writePackageJson(pkgDir1, { name: 'pkg1', version: '0.2.3' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init project'])
    await execGit(cwd, ['tag', 'pkg1@0.2.3'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg1',
        workspace,
        packageManager: 'npm',
      }),
    ]

    context.type = 'patch'
    context.versionQualifier = undefined
    context.allowEmpty = true

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg1/**/*",
            "location": "pkg1",
            "name": "pkg1",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg1@0.2.3",
            },
            "version": "0.2.3",
          },
          "release": {
            "transition": "advance",
            "type": "patch",
          },
        },
      ]
    `)
  })
})

test('continues prerelease cycles when type is patch and allowEmpty is true', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    using _ = vi.spyOn(context, 'cwd', 'get').mockReturnValue(cwd)
    workspace.entry = '.'
    workspace.members = ['*']

    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'pkg1')
    const pkgDir2 = path.join(cwd, 'pkg2')

    await writePackageJson(pkgDir1, { name: 'pkg1', version: '1.0.0-dev.1' })
    await writePackageJson(pkgDir2, { name: 'pkg2', version: '1.0.3-dev.1' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'chore: init project'])
    await execGit(cwd, ['tag', 'pkg1@1.0.0-dev.1'])
    await execGit(cwd, ['tag', 'pkg2@1.0.3-dev.1'])

    context.packages = [
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg1',
        workspace,
        packageManager: 'npm',
      }),
      await buildPackage({
        rootDir: context.cwd,
        packageDir: 'pkg2',
        workspace,
        packageManager: 'npm',
      }),
    ]

    context.type = 'patch'
    context.versionQualifier = 'dev'
    context.allowEmpty = true

    await executeReleaseWorkflow(context, [plugin()])

    expect(context.plans).toMatchInlineSnapshot(`
      [
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg1/**/*",
            "location": "pkg1",
            "name": "pkg1",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg1@1.0.0-dev.1",
            },
            "version": "1.0.0-dev.1",
          },
          "release": {
            "transition": "continue",
            "type": "patch",
          },
        },
        {
          "history": [],
          "package": {
            "dependencies": [],
            "entry": false,
            "files": "pkg2/**/*",
            "location": "pkg2",
            "name": "pkg2",
            "private": undefined,
            "root": false,
            "tag": {
              "message": undefined,
              "name": "pkg2@1.0.3-dev.1",
            },
            "version": "1.0.3-dev.1",
          },
          "release": {
            "transition": "continue",
            "type": "patch",
          },
        },
      ]
    `)
  })
})
