// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import {
  ensureGitTag,
  execGit,
  isGitShallowRepository,
  isGitAncestor,
  pushGitChanges,
  readGitHistory,
  restoreFullGitHistory,
} from '@reelout/core'
import {
  removePackageJson,
  updatePackageJson,
  writePackageJson,
} from '@reelout/npm'
import { createConsola } from 'consola/core'
import { fromAsync } from 'from-async'
import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { temporaryDirectoryTask } from 'tempy'
import { expect, test, vi } from 'vitest'
import {
  cloneGitRepository,
  getGitCommitHashes,
  getGitCommitSubjects,
  getGitTags,
  initializeGitRepository,
  mergeGitBranch,
} from '../../../../../test/mock/git'

async function readCommits(
  cwd: string,
  from?: string,
  pageSize?: number | string,
  until?: string
): Promise<string[]> {
  if (typeof pageSize === 'string') {
    until = pageSize
    pageSize = undefined
  }

  return Promise.all(
    (
      await fromAsync(
        readGitHistory(
          cwd,
          from !== undefined || until !== undefined || pageSize !== undefined
            ? { from, until, pageSize }
            : undefined
        )
      )
    )
      .toReversed()
      .map(async (commit) =>
        (await execGit(cwd, ['log', '-1', '--format=%s', commit])).trim()
      )
  )
}

async function readFileCommits(
  cwd: string,
  filePath: string | readonly string[],
  pageSize?: number | string,
  until?: string
) {
  if (typeof pageSize === 'string') {
    until = pageSize
    pageSize = undefined
  }

  return Promise.all(
    (await fromAsync(readGitHistory(cwd, { filePath, until, pageSize })))
      .toReversed()
      .map(async (commit) =>
        (await execGit(cwd, ['log', '-1', '--format=%s', commit])).trim()
      )
  )
}

// The order in which a still-shallow clone yields commits is not stable
// across deepen steps, so shallow-clone assertions compare the complete set
// of commits rather than the sequence.
function sort(arr: readonly string[]): string[] {
  return arr.toSorted()
}

test('automatically expands shallow clones during traversal to expose the full repository history', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')

      expect(await getGitCommitSubjects(remote)).toEqual([
        'Initial commit',
        'Second commit',
        'Third commit',
        'Fourth commit',
      ])

      expect(await getGitTags(remote)).toEqual([
        'v1.0.0',
        'v2.0.0',
        'v3.0.0',
        'v4.0.0',
      ])
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readCommits(cwd)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
    })
  })
}, 30_000)

test('correctly paginates commit enumeration across varied page size values', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readCommits(cwd, undefined, 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, 2)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, 4)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, 0)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, -1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
    })
  })
}, 30_000)

test('limits commit enumeration to history reachable from the current checkout target', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote, 'v1.0.0')

      expect(await readCommits(cwd, undefined, 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote, 'v2.0.0')

      expect(await readCommits(cwd, undefined, 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
        ]
      `)
      expect(await readCommits(cwd, undefined, 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
        ]
      `)

      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote, 'v3.0.0')

        expect(await readCommits(cwd, undefined, 1)).toMatchInlineSnapshot(`
          [
            "Initial commit",
            "Second commit",
            "Third commit",
          ]
        `)
        expect(await readCommits(cwd, undefined, 99)).toMatchInlineSnapshot(`
          [
            "Initial commit",
            "Second commit",
            "Third commit",
          ]
        `)
      })

      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote, 'v4.0.0')

        expect(await readCommits(cwd, undefined, 1)).toMatchInlineSnapshot(`
          [
            "Initial commit",
            "Second commit",
            "Third commit",
            "Fourth commit",
          ]
        `)
        expect(await readCommits(cwd, undefined, 99)).toMatchInlineSnapshot(`
          [
            "Initial commit",
            "Second commit",
            "Third commit",
            "Fourth commit",
          ]
        `)
      })
    })
  })
}, 15_000)

test('uses a designated tag reference as the starting boundary for history traversal', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v1.0.0:refs/tags/v1.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v1.0.0', 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
        ]
      `)
      expect(await readCommits(cwd, 'v1.0.0', 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v2.0.0:refs/tags/v2.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v2.0.0', 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
        ]
      `)
      expect(await readCommits(cwd, 'v2.0.0', 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v3.0.0:refs/tags/v3.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v3.0.0', 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
        ]
      `)
      expect(await readCommits(cwd, 'v3.0.0', 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v4.0.0:refs/tags/v4.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v4.0.0', 1)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
      expect(await readCommits(cwd, 'v4.0.0', 99)).toMatchInlineSnapshot(`
        [
          "Initial commit",
          "Second commit",
          "Third commit",
          "Fourth commit",
        ]
      `)
    })
  })
}, 15_000)

test('correctly resolves bounded commit ranges while honoring annotated tags', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0', '-a', '-m', 'Annotated tag'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v2.0.0:refs/tags/v2.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'HEAD', 'v2.0.0')).toMatchInlineSnapshot(`
        [
          "Third commit",
          "Fourth commit",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v3.0.0:refs/tags/v3.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'HEAD', 'v3.0.0')).toMatchInlineSnapshot(`
        [
          "Fourth commit",
        ]
      `)
    })
  })
})

test('accepts a raw commit hash as the terminating boundary for history traversal', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v2.0.0:refs/tags/v2.0.0',
        '--depth=1',
      ])

      const hash = (await execGit(cwd, ['rev-parse', 'v2.0.0'])).trim()

      expect(await readCommits(cwd, 'HEAD', hash)).toMatchInlineSnapshot(`
        [
          "Third commit",
          "Fourth commit",
        ]
      `)
    })
  })
})

test('enumerates the precise commit range bounded between two separate tag references', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v1.0.0:refs/tags/v1.0.0',
        '--depth=1',
      ])

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v3.0.0:refs/tags/v3.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v3.0.0', 'v1.0.0')).toMatchInlineSnapshot(`
        [
          "Second commit",
          "Third commit",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v2.0.0:refs/tags/v2.0.0',
        '--depth=1',
      ])

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v4.0.0:refs/tags/v4.0.0',
        '--depth=4',
      ])

      expect(await readCommits(cwd, 'v4.0.0', 'v2.0.0')).toMatchInlineSnapshot(`
        [
          "Third commit",
          "Fourth commit",
        ]
      `)
    })
  })
})

test('terminates traversal at a target boundary tag on a merged side branch and yields no commits for inverted ranges', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v1 release'])
      await execGit(cwd, ['tag', 'v1.0.0'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v2 release'])
      await execGit(cwd, ['tag', 'v2.0.0'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v3 release'])
      await execGit(cwd, ['tag', 'v3.0.0'])

      await execGit(cwd, ['checkout', '-b', 'feature/v3-patches'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v3.0.1 patch'])
      await execGit(cwd, ['tag', 'v3.0.1'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v3.0.2 patch'])
      await execGit(cwd, ['tag', 'v3.0.2'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v3.0.3 patch'])
      await execGit(cwd, ['tag', 'v3.0.3'])

      await execGit(cwd, ['checkout', 'main'])

      await mergeGitBranch(cwd, 'feature/v3-patches', 'merge v3 patches')

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v4 release'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v5 release'])
      await execGit(cwd, ['tag', 'v5.0.0'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'v6 release'])
      await execGit(cwd, ['tag', 'v6.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')

      expect(await readCommits(cwd, 'v5.0.0', 'v3.0.2')).toMatchInlineSnapshot(`
        [
          "v3.0.3 patch",
          "merge v3 patches",
          "v4 release",
          "v5 release",
        ]
      `)
      expect(await readCommits(cwd, 'v6.0.0', 'v3.0.2')).toMatchInlineSnapshot(`
        [
          "v3.0.3 patch",
          "merge v3 patches",
          "v4 release",
          "v5 release",
          "v6 release",
        ]
      `)
      expect(await readCommits(cwd, 'v3.0.2', 'v5.0.0')).toMatchInlineSnapshot(
        `[]`
      )
      expect(await readCommits(cwd, 'v3.0.2', 'v6.0.0')).toMatchInlineSnapshot(
        `[]`
      )
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)
      await restoreFullGitHistory(cwd)
      expect(await isGitShallowRepository(cwd)).toBe(false)

      expect(sort(await readCommits(cwd, 'v5.0.0', 'v3.0.2'))).toEqual([
        'merge v3 patches',
        'v3.0.3 patch',
        'v4 release',
        'v5 release',
      ])
      expect(sort(await readCommits(cwd, 'v6.0.0', 'v3.0.2'))).toEqual([
        'merge v3 patches',
        'v3.0.3 patch',
        'v4 release',
        'v5 release',
        'v6 release',
      ])
      expect(await readCommits(cwd, 'v3.0.2', 'v5.0.0')).toEqual([])
      expect(await readCommits(cwd, 'v3.0.2', 'v6.0.0')).toEqual([])
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v3.0.2:refs/tags/v3.0.2',
        'refs/tags/v5.0.0:refs/tags/v5.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v5.0.0', 'v3.0.2')).toMatchInlineSnapshot(`
        [
          "v3.0.3 patch",
          "merge v3 patches",
          "v4 release",
          "v5 release",
        ]
      `)
      expect(await readCommits(cwd, 'v6.0.0', 'v3.0.2')).toMatchInlineSnapshot(`
        [
          "v3.0.3 patch",
          "merge v3 patches",
          "v4 release",
          "v5 release",
          "v6 release",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/v3.0.2:refs/tags/v3.0.2',
        'refs/tags/v5.0.0:refs/tags/v5.0.0',
        '--depth=1',
      ])

      expect(await readCommits(cwd, 'v3.0.2', 'v5.0.0')).toMatchInlineSnapshot(
        `[]`
      )
      expect(await readCommits(cwd, 'v3.0.2', 'v6.0.0')).toMatchInlineSnapshot(
        `[]`
      )
    })
  })
}, 15_000)

test('deepens shallow clones across a merged side branch without losing or duplicating commits', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'root commit'])

      await execGit(cwd, ['checkout', '-b', 'side'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'side commit 1'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'side commit 2'])

      await execGit(cwd, ['checkout', 'main'])

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'main commit 1'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'main commit 2'])

      await mergeGitBranch(cwd, 'side', 'merge side branch')

      await pushGitChanges(cwd, 'main')

      for (let size = 1; size < 8; size += 1) {
        expect(await readCommits(cwd, undefined, size)).toMatchInlineSnapshot(`
          [
            "root commit",
            "side commit 1",
            "side commit 2",
            "main commit 1",
            "main commit 2",
            "merge side branch",
          ]
        `)
      }
    })

    for (let size = 1; size < 8; size += 1) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote)

        expect(sort(await readCommits(cwd, undefined, size)))
          .toMatchInlineSnapshot(`
          [
            "main commit 1",
            "main commit 2",
            "merge side branch",
            "root commit",
            "side commit 1",
            "side commit 2",
          ]
        `)
      })
    }
  })
}, 30_000)

test('safely returns an empty collection when given an unresolvable or invalid end reference', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(cwd, ['tag', 'v1.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(cwd, ['tag', 'v2.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(cwd, ['tag', 'v3.0.0'])
      await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readCommits(cwd, 'HEAD', 'non-existent')).toEqual([])
      expect(await readCommits(cwd, 'HEAD', '--invalid-flag')).toEqual([])
      expect(await readCommits(cwd, 'nonexistent', 'non-existent')).toEqual([])
    })
  })
})

test('ends an empty repository silently at an unresolvable end reference but rejects without one', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await expect(readCommits(cwd)).rejects.toThrow('failed (exit code 128)')

    expect(await readCommits(cwd, 'HEAD', 'nonexistent')).toEqual([])
  })
})

test('yields the full history in order when it spans several multi-commit pages', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Commit one'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Commit two'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Commit three'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Commit four'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Commit five'])

    // pageSize 2 reaches the real pagination because the `@reelout/core`
    // import resolves before the test helpers, keeping this file's
    // readGitHistory outside the pageSize-1 forcing mock in test/mock/git.ts.
    // The assertion below also holds under pageSize 1, so it pins the order
    // and completeness while this comment is what pins the page size.
    expect(await readCommits(cwd, undefined, 2)).toEqual([
      'Commit one',
      'Commit two',
      'Commit three',
      'Commit four',
      'Commit five',
    ])
  })
})

test('rejects with the underlying git failure when the repository breaks mid-iteration instead of ending silently', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Third commit'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Fourth commit'])

    const iterator = readGitHistory(cwd, { pageSize: 1 })[
      Symbol.asyncIterator
    ]()

    const first = await iterator.next()

    expect(first.done).toBe(false)

    expect(first.value).toMatch(/^[0-9a-f]{40}$/)

    await rm(path.join(cwd, '.git'), { recursive: true, force: true })

    await expect(iterator.next()).rejects.toThrow('failed (exit code 128)')
  })
})

test('rejects with the underlying git failure when the repository breaks before the until boundary resolves', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])
    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Second commit'])

    const iterator = readGitHistory(cwd, {
      until: 'HEAD^',
      pageSize: 1,
    })[Symbol.asyncIterator]()

    await rm(path.join(cwd, '.git'), { recursive: true, force: true })

    await expect(iterator.next()).rejects.toThrow('failed (exit code 128)')
  })
})

test('rejects with the underlying git failure when the from boundary does not resolve', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    await execGit(cwd, ['commit', '--allow-empty', '-m', 'Initial commit'])

    await expect(
      fromAsync(readGitHistory(cwd, { from: 'nonexistent' }))
    ).rejects.toThrow('failed (exit code 128)')
  })
})

test('ends at the shallow graft point while reporting the failed deepening through the logger', async () => {
  const debugLogger = vi.fn()

  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (origin) => {
      await initializeGitRepository(origin, remote)

      await execGit(origin, ['commit', '--allow-empty', '-m', 'Initial commit'])
      await execGit(origin, ['commit', '--allow-empty', '-m', 'Second commit'])

      await pushGitChanges(origin, 'main')
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, [
        'remote',
        'set-url',
        'origin',
        path.join(cwd, 'missing-remote'),
      ])

      const history = await fromAsync(
        readGitHistory(cwd, {
          pageSize: 1,
          logger: createConsola({
            mockFn: (type) => (type === 'debug' ? debugLogger : () => {}),
          }),
        })
      )

      expect(history).toHaveLength(1)

      expect(history[0]).toMatch(/^[0-9a-f]{40}$/)

      expect(debugLogger).toHaveBeenCalledWith(
        expect.stringContaining('could not be deepened by 1 commits')
      )
    })
  })
})

test('filters history logs accurately when targeting specific file path patterns or glob exclusions', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    await initializeGitRepository(cwd)

    const pkgDir1 = path.join(cwd, 'packages/foo')
    const pkgDir2 = path.join(cwd, 'packages/bar')

    await writePackageJson(cwd, { private: true })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Add root package - 1'])

    await writePackageJson(pkgDir1, { version: '1.0.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Add foo package v1.0.0 - 2'])
    await execGit(cwd, ['tag', 'foo@1.0.0'])

    await writePackageJson(pkgDir2, { version: '2.0.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Add bar package v2.0.0 - 3'])
    await execGit(cwd, ['tag', 'bar@2.0.0'])

    await writeFile(path.join(pkgDir1, 'index.js'), 'export const a = 1')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Add foo index.js - 4'])

    await updatePackageJson(pkgDir1, { version: '1.1.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Bump foo to v1.1.0 - 5'])
    await execGit(cwd, ['tag', 'foo@1.1.0'])

    await removePackageJson(pkgDir2)
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Remove bar package - 6'])

    await writePackageJson(pkgDir2, { version: '2.1.0' })
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Re-add bar package v2.1.0 - 7'])
    await execGit(cwd, ['tag', 'bar@2.1.0'])

    await writeFile(path.join(cwd, 'README.md'), '')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Add README - 8'])

    await writeFile(path.join(cwd, 'CHANGELOG.md'), '')
    await execGit(cwd, ['add', '.'])
    await execGit(cwd, ['commit', '-m', 'Add CHANGELOG - 9'])

    const pkgFile1 = 'packages/foo/package.json'
    const pkgFile2 = 'packages/bar/package.json'
    const allPkgFiles1 = ':(glob)packages/**/*/package.json'
    const allPkgFiles2 = ':(glob)**/*.json'
    const allPkgFiles3 = ':(exclude,glob)**/*.json'
    const allPkgFiles4 = [':(glob)**/*.js', ':(glob)**/*.json']
    const allFiles = ':(glob)**/*'

    expect(
      await readFileCommits(cwd, 'packages/non-existent/package.json')
    ).toEqual([])

    expect(
      await readFileCommits(cwd, ':(glob)packages/non-existent/*')
    ).toEqual([])

    expect(await readFileCommits(cwd, pkgFile1)).toMatchInlineSnapshot(`
      [
        "Add foo package v1.0.0 - 2",
        "Bump foo to v1.1.0 - 5",
      ]
    `)

    expect(await readFileCommits(cwd, pkgFile2)).toMatchInlineSnapshot(`
      [
        "Add bar package v2.0.0 - 3",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
      ]
    `)

    expect(await readFileCommits(cwd, [pkgFile1, pkgFile2]))
      .toMatchInlineSnapshot(`
      [
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
      ]
    `)

    expect(await readFileCommits(cwd, allPkgFiles1)).toMatchInlineSnapshot(`
      [
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
      ]
    `)

    expect(await readFileCommits(cwd, allPkgFiles2)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
      ]
    `)

    expect(await readFileCommits(cwd, allPkgFiles3)).toMatchInlineSnapshot(`
      [
        "Add foo index.js - 4",
        "Add README - 8",
        "Add CHANGELOG - 9",
      ]
    `)

    expect(await readFileCommits(cwd, allPkgFiles4)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Add foo index.js - 4",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
      ]
    `)

    expect(await readFileCommits(cwd, allFiles)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Add foo index.js - 4",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
        "Add README - 8",
        "Add CHANGELOG - 9",
      ]
    `)

    expect(await readFileCommits(cwd, allFiles, 1)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Add foo index.js - 4",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
        "Add README - 8",
        "Add CHANGELOG - 9",
      ]
    `)

    expect(await readFileCommits(cwd, allFiles, 2)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Add foo index.js - 4",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
        "Add README - 8",
        "Add CHANGELOG - 9",
      ]
    `)

    expect(await readFileCommits(cwd, allFiles, 3)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Add foo index.js - 4",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
        "Add README - 8",
        "Add CHANGELOG - 9",
      ]
    `)

    expect(await readFileCommits(cwd, allFiles, 4)).toMatchInlineSnapshot(`
      [
        "Add root package - 1",
        "Add foo package v1.0.0 - 2",
        "Add bar package v2.0.0 - 3",
        "Add foo index.js - 4",
        "Bump foo to v1.1.0 - 5",
        "Remove bar package - 6",
        "Re-add bar package v2.1.0 - 7",
        "Add README - 8",
        "Add CHANGELOG - 9",
      ]
    `)
  })
}, 15_000)

test('dynamically resolves and restores file-specific history records inside shallow clones', async () => {
  await temporaryDirectoryTask(async (remote) => {
    const pkgFile1 = 'packages/foo/package.json'
    const pkgFile2 = 'packages/bar/package.json'

    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      const pkgDir1 = path.join(cwd, 'packages/foo')
      const pkgDir2 = path.join(cwd, 'packages/bar')

      await writePackageJson(pkgDir1, { version: '0.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(foo): initialize package - 1'])
      await execGit(cwd, ['tag', 'foo@0.0.0'])

      await writePackageJson(pkgDir2, { version: '0.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(bar): initialize package - 2'])
      await execGit(cwd, ['tag', 'bar@0.0.0'])

      await updatePackageJson(pkgDir2, { version: '2.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(bar): bump to v2.0.0 - 3'])
      await execGit(cwd, ['tag', 'bar@2.0.0'])

      await updatePackageJson(pkgDir2, { version: '2.1.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(bar): bump to v2.1.0 - 4'])
      await execGit(cwd, ['tag', 'bar@2.1.0'])

      await updatePackageJson(pkgDir1, { version: '1.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(foo): bump to v1.0.0 - 5'])
      await execGit(cwd, ['tag', 'foo@1.0.0'])

      await updatePackageJson(pkgDir1, { version: '1.1.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(foo): bump to v1.1.0 - 6'])
      await execGit(cwd, ['tag', 'foo@1.1.0'])

      await updatePackageJson(pkgDir2, { version: '2.2.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(bar): bump to v2.2.0 - 7'])
      await execGit(cwd, ['tag', 'bar@2.2.0'])

      await updatePackageJson(pkgDir1, { version: '1.2.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'chore(foo): bump to v1.2.0 - 8'])
      await execGit(cwd, ['tag', 'foo@1.2.0'])

      await pushGitChanges(cwd, 'main', '--tags')

      expect(await readFileCommits(cwd, pkgFile1, 1)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
      expect(await readFileCommits(cwd, pkgFile2, 1)).toMatchInlineSnapshot(`
        [
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(bar): bump to v2.2.0 - 7",
        ]
      `)
      expect(await getGitCommitSubjects(remote)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(bar): bump to v2.2.0 - 7",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await getGitCommitSubjects(cwd)).toMatchInlineSnapshot(`
        [
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)

      expect(await readFileCommits(cwd, pkgFile1, 1)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)

      expect(await getGitCommitSubjects(cwd)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(bar): bump to v2.2.0 - 7",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await getGitCommitSubjects(cwd)).toMatchInlineSnapshot(`
        [
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)

      expect(await readFileCommits(cwd, pkgFile2, 1)).toMatchInlineSnapshot(`
        [
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(bar): bump to v2.2.0 - 7",
        ]
      `)

      expect(await getGitCommitSubjects(cwd)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(bar): bump to v2.2.0 - 7",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readFileCommits(cwd, pkgFile1)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readFileCommits(cwd, pkgFile2)).toMatchInlineSnapshot(`
        [
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(bar): bump to v2.2.0 - 7",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await restoreFullGitHistory(cwd)
      expect(await isGitShallowRepository(cwd)).toBe(false)

      expect(await readFileCommits(cwd, pkgFile1, 'foo@1.0.0'))
        .toMatchInlineSnapshot(`
        [
          "chore(foo): bump to v1.1.0 - 6",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await restoreFullGitHistory(cwd)
      expect(await isGitShallowRepository(cwd)).toBe(false)

      expect(await readFileCommits(cwd, pkgFile1, 'bar@2.1.0'))
        .toMatchInlineSnapshot(`
        [
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      await execGit(cwd, ['fetch', 'origin', 'HEAD', '--depth=99'])

      await execGit(cwd, [
        'fetch',
        'origin',
        'refs/tags/foo@1.1.0:refs/tags/foo@1.1.0',
        '--depth=2',
      ])

      expect(await isGitAncestor(cwd, 'foo@1.1.0', 'HEAD')).toBe(true)

      expect(await readFileCommits(cwd, pkgFile2, 'foo@1.1.0'))
        .toMatchInlineSnapshot(`
        [
          "chore(bar): bump to v2.2.0 - 7",
        ]
      `)

      expect(await getGitCommitSubjects(cwd)).toMatchInlineSnapshot(`
        [
          "chore(foo): initialize package - 1",
          "chore(bar): initialize package - 2",
          "chore(bar): bump to v2.0.0 - 3",
          "chore(bar): bump to v2.1.0 - 4",
          "chore(foo): bump to v1.0.0 - 5",
          "chore(foo): bump to v1.1.0 - 6",
          "chore(bar): bump to v2.2.0 - 7",
          "chore(foo): bump to v1.2.0 - 8",
        ]
      `)
    })
  })
}, 30_000)

test('respects historical checkout boundaries when filtering file history within shallow environments', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await writePackageJson(cwd, {})
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'Add package.json - 1'])

      await updatePackageJson(cwd, { version: '1.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'Update package.json to 1.0.0 - 2'])
      await execGit(cwd, ['tag', 'v1.0.0'])

      await updatePackageJson(cwd, { version: '2.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'Update package.json to 2.0.0 - 3'])
      await execGit(cwd, ['tag', 'v2.0.0'])

      await updatePackageJson(cwd, { version: '3.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'Update package.json to 3.0.0 - 4'])
      await execGit(cwd, ['tag', 'v3.0.0'])

      await updatePackageJson(cwd, { version: '4.0.0' })
      await execGit(cwd, ['add', '.'])
      await execGit(cwd, ['commit', '-m', 'Update package.json to 4.0.0 - 5'])
      await execGit(cwd, ['tag', 'v4.0.0'])

      await pushGitChanges(cwd, 'main', '--tags')

      expect(await getGitCommitSubjects(remote)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
          "Update package.json to 4.0.0 - 5",
        ]
      `)
      expect(await getGitTags(remote)).toMatchInlineSnapshot(`
        [
          "v1.0.0",
          "v2.0.0",
          "v3.0.0",
          "v4.0.0",
        ]
      `)
    })

    const filePath = 'package.json'

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote)

      expect(await readFileCommits(cwd, filePath, 1)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
          "Update package.json to 4.0.0 - 5",
        ]
      `)
      expect(await readFileCommits(cwd, filePath, 2)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
          "Update package.json to 4.0.0 - 5",
        ]
      `)
      expect(await readFileCommits(cwd, filePath, 4)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
          "Update package.json to 4.0.0 - 5",
        ]
      `)
      expect(await readFileCommits(cwd, filePath, 8)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
          "Update package.json to 4.0.0 - 5",
        ]
      `)
      expect(await readFileCommits(cwd, filePath)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
          "Update package.json to 4.0.0 - 5",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote, 'v3.0.0')

      expect(await readFileCommits(cwd, filePath, 1)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
        ]
      `)
      expect(await readFileCommits(cwd, filePath)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
          "Update package.json to 3.0.0 - 4",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote, 'v2.0.0')

      expect(await readFileCommits(cwd, filePath, 1)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
        ]
      `)
      expect(await readFileCommits(cwd, filePath)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
          "Update package.json to 2.0.0 - 3",
        ]
      `)
    })

    await temporaryDirectoryTask(async (cwd) => {
      await cloneGitRepository(cwd, remote, 'v1.0.0')

      expect(await readFileCommits(cwd, filePath, 1)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
        ]
      `)
      expect(await readFileCommits(cwd, filePath)).toMatchInlineSnapshot(`
        [
          "Add package.json - 1",
          "Update package.json to 1.0.0 - 2",
        ]
      `)
    })
  })
}, 15_000)

test('yields every commit exactly once when shallow deepening reveals commits dated before earlier pages', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (cwd) => {
      await initializeGitRepository(cwd, remote)

      await execGit(cwd, ['commit', '--allow-empty', '-m', 'root commit'])

      for (let i = 0; i < 5; i += 1) {
        await execGit(cwd, [
          'commit',
          '--allow-empty',
          '-m',
          `main commit ${i}`,
        ])
      }

      await execGit(cwd, ['checkout', '-b', 'side', 'main~5'])

      for (let i = 0; i < 10; i += 1) {
        await execGit(cwd, [
          'commit',
          '--allow-empty',
          '-m',
          `side commit ${i}`,
        ])
      }

      await execGit(cwd, ['checkout', 'main'])

      await execGit(cwd, ['tag', 'main-tag'])

      await mergeGitBranch(cwd, 'side', 'merge side branch')

      await pushGitChanges(cwd, 'main', '--tags')

      expect(await getGitCommitSubjects(remote)).toEqual([
        'root commit',
        'main commit 0',
        'main commit 1',
        'main commit 2',
        'main commit 3',
        'main commit 4',
        'side commit 0',
        'side commit 1',
        'side commit 2',
        'side commit 3',
        'side commit 4',
        'side commit 5',
        'side commit 6',
        'side commit 7',
        'side commit 8',
        'side commit 9',
        'merge side branch',
      ])

      expect(await getGitTags(remote)).toEqual(['main-tag'])

      for (let size = 1; size < 4; size += 1) {
        expect(await readCommits(cwd, undefined, size)).toMatchInlineSnapshot(`
          [
            "root commit",
            "main commit 0",
            "main commit 1",
            "main commit 2",
            "main commit 3",
            "main commit 4",
            "side commit 0",
            "side commit 1",
            "side commit 2",
            "side commit 3",
            "side commit 4",
            "side commit 5",
            "side commit 6",
            "side commit 7",
            "side commit 8",
            "side commit 9",
            "merge side branch",
          ]
        `)
      }
    })

    for (const size of [2, 3, 4]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote, undefined, 4)

        await execGit(cwd, [
          'fetch',
          'origin',
          'refs/tags/main-tag:refs/tags/main-tag',
          '--depth=7',
        ])

        expect(sort(await readCommits(cwd, undefined, size)))
          .toMatchInlineSnapshot(`
          [
            "main commit 0",
            "main commit 1",
            "main commit 2",
            "main commit 3",
            "main commit 4",
            "merge side branch",
            "root commit",
            "side commit 0",
            "side commit 1",
            "side commit 2",
            "side commit 3",
            "side commit 4",
            "side commit 5",
            "side commit 6",
            "side commit 7",
            "side commit 8",
            "side commit 9",
          ]
        `)
      })
    }
  })
}, 30_000)

test('yields merged side-branch commits from a depth-1 checkout of main', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(repo, ['checkout', '-b', 'side1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side1 commit 1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side1 commit 2'])

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 1'])

      await mergeGitBranch(repo, 'side1', 'Merge side1 into main')

      await pushGitChanges(repo, 'main')

      expect(sort(await getGitCommitSubjects(repo, 'main'))).toEqual([
        'Base commit',
        'Main commit 1',
        'Merge side1 into main',
        'Side1 commit 1',
        'Side1 commit 2',
      ])
    })

    for (const size of [1, 2, 3]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote)

        expect(sort(await readCommits(cwd, undefined, size))).toEqual([
          'Base commit',
          'Main commit 1',
          'Merge side1 into main',
          'Side1 commit 1',
          'Side1 commit 2',
        ])
      })
    }
  })
}, 30_000)

test('yields merged side-branch commits from a depth-1 checkout of a maintenance branch', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(repo, ['checkout', '-b', 'release'])
      await execGit(repo, ['checkout', '-b', 'side2'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side2 commit 1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side2 commit 2'])

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main-only commit'])

      await execGit(repo, ['checkout', 'release'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Release commit 1'])

      await mergeGitBranch(repo, 'side2', 'Merge side2 into release')

      await pushGitChanges(repo, 'main')
      await pushGitChanges(repo, 'release')

      expect(sort(await getGitCommitSubjects(repo, 'release'))).toEqual([
        'Base commit',
        'Merge side2 into release',
        'Release commit 1',
        'Side2 commit 1',
        'Side2 commit 2',
      ])
    })

    for (const size of [1, 2, 3]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote, 'release')

        expect(sort(await readCommits(cwd, undefined, size))).toEqual([
          'Base commit',
          'Merge side2 into release',
          'Release commit 1',
          'Side2 commit 1',
          'Side2 commit 2',
        ])
      })
    }
  })
}, 30_000)

test('yields side-branch commits after a release tag that sits on the merged side branch', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 1'])

      await execGit(repo, ['checkout', '-b', 'side1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side1 commit 1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side1 commit 2'])
      await execGit(repo, ['tag', 'v1.0.0'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side1 commit 3'])

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 2'])

      await mergeGitBranch(repo, 'side1', 'Merge side1 into main')

      await pushGitChanges(repo, 'main', '--tags')

      expect(sort(await getGitCommitSubjects(repo, 'v1.0.0..main'))).toEqual([
        'Main commit 2',
        'Merge side1 into main',
        'Side1 commit 3',
      ])
    })

    for (const size of [1, 2, 3]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote)

        expect(await ensureGitTag(cwd, 'v1.0.0')).toBe(true)

        expect(sort(await readCommits(cwd, undefined, size, 'v1.0.0'))).toEqual(
          ['Main commit 2', 'Merge side1 into main', 'Side1 commit 3']
        )
      })
    }
  })
}, 30_000)

test('yields side-branch commits after a release tag when releasing a depth-1 maintenance checkout', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(repo, ['checkout', '-b', 'release'])
      await execGit(repo, ['checkout', '-b', 'side2'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side2 commit 1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side2 commit 2'])
      await execGit(repo, ['tag', 'v2.0.0'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side2 commit 3'])

      await execGit(repo, ['checkout', 'release'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Release commit 1'])

      await mergeGitBranch(repo, 'side2', 'Merge side2 into release')

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main-only commit'])

      await pushGitChanges(repo, 'main')
      await pushGitChanges(repo, 'release', '--tags')

      expect(sort(await getGitCommitSubjects(repo, 'v2.0.0..release'))).toEqual(
        ['Merge side2 into release', 'Release commit 1', 'Side2 commit 3']
      )
    })

    for (const size of [1, 2, 3]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote, 'release')

        expect(await ensureGitTag(cwd, 'v2.0.0')).toBe(true)

        expect(sort(await readCommits(cwd, undefined, size, 'v2.0.0'))).toEqual(
          ['Merge side2 into release', 'Release commit 1', 'Side2 commit 3']
        )
      })
    }
  })
}, 30_000)

test('yields only the mainline commits after a tag at HEAD~N', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'First commit'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Second commit'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Third commit'])
      await execGit(repo, ['tag', 'v3.0.0'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Fourth commit'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Fifth commit'])

      await pushGitChanges(repo, 'main', '--tags')

      expect(sort(await getGitCommitSubjects(repo, 'v3.0.0..main'))).toEqual([
        'Fifth commit',
        'Fourth commit',
      ])
    })

    for (const size of [1, 2, 3]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote)

        expect(await ensureGitTag(cwd, 'v3.0.0')).toBe(true)

        expect(sort(await readCommits(cwd, undefined, size, 'v3.0.0'))).toEqual(
          ['Fifth commit', 'Fourth commit']
        )
      })
    }
  })
}, 30_000)

test('yields the side-branch range when main is checked out at depth 1 or 4 and the tag ancestry is cut', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 1'])

      await execGit(repo, ['checkout', '-b', 'side1'])
      for (let index = 1; index <= 5; index += 1) {
        await execGit(repo, [
          'commit',
          '--allow-empty',
          '-m',
          `Side1 commit ${index}`,
        ])

        if (index === 4) {
          await execGit(repo, ['tag', 'v1.0.0'])
        }
      }

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 2'])

      await mergeGitBranch(repo, 'side1', 'Merge side1 into main')

      await pushGitChanges(repo, 'main', '--tags')

      expect(sort(await getGitCommitSubjects(repo, 'v1.0.0..main'))).toEqual([
        'Main commit 2',
        'Merge side1 into main',
        'Side1 commit 5',
      ])
    })

    for (const depth of [1, 4]) {
      for (const size of [1, 3]) {
        await temporaryDirectoryTask(async (cwd) => {
          await cloneGitRepository(cwd, remote, undefined, depth)

          expect(await ensureGitTag(cwd, 'v1.0.0')).toBe(true)

          expect(
            sort(await readCommits(cwd, undefined, size, 'v1.0.0'))
          ).toEqual([
            'Main commit 2',
            'Merge side1 into main',
            'Side1 commit 5',
          ])
        })
      }
    }
  })
}, 30_000)

test('yields the side-branch range when release is checked out at depth 1 or 4 and the tag ancestry is cut', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(repo, ['checkout', '-b', 'release'])
      await execGit(repo, ['checkout', '-b', 'side2'])
      for (let index = 1; index <= 5; index += 1) {
        await execGit(repo, [
          'commit',
          '--allow-empty',
          '-m',
          `Side2 commit ${index}`,
        ])

        if (index === 4) {
          await execGit(repo, ['tag', 'v2.0.0'])
        }
      }

      await execGit(repo, ['checkout', 'release'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Release commit 1'])

      await mergeGitBranch(repo, 'side2', 'Merge side2 into release')

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main-only commit'])

      await pushGitChanges(repo, 'main')
      await pushGitChanges(repo, 'release', '--tags')

      expect(sort(await getGitCommitSubjects(repo, 'v2.0.0..release'))).toEqual(
        ['Merge side2 into release', 'Release commit 1', 'Side2 commit 5']
      )
    })

    for (const depth of [1, 4]) {
      for (const size of [1, 3]) {
        await temporaryDirectoryTask(async (cwd) => {
          await cloneGitRepository(cwd, remote, 'release', depth)

          expect(await ensureGitTag(cwd, 'v2.0.0')).toBe(true)

          expect(
            sort(await readCommits(cwd, undefined, size, 'v2.0.0'))
          ).toEqual([
            'Merge side2 into release',
            'Release commit 1',
            'Side2 commit 5',
          ])
        })
      }
    }
  })
}, 30_000)

test('yields the exact range when a side branch forked below a mainline tag', async () => {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (repo) => {
      await initializeGitRepository(repo, remote)

      await execGit(repo, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(repo, ['checkout', '-b', 'side'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side commit 1'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Side commit 2'])

      await execGit(repo, ['checkout', 'main'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 2'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 3'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 4'])
      await execGit(repo, ['tag', 'v6.0.0'])
      await execGit(repo, ['commit', '--allow-empty', '-m', 'Main commit 5'])

      await mergeGitBranch(repo, 'side', 'Merge side into main')

      await pushGitChanges(repo, 'main', '--tags')

      expect(sort(await getGitCommitSubjects(repo, 'v6.0.0..main'))).toEqual([
        'Main commit 5',
        'Merge side into main',
        'Side commit 1',
        'Side commit 2',
      ])
    })

    for (const size of [1, 2, 3]) {
      await temporaryDirectoryTask(async (cwd) => {
        await cloneGitRepository(cwd, remote)

        expect(await ensureGitTag(cwd, 'v6.0.0')).toBe(true)

        expect(sort(await readCommits(cwd, undefined, size, 'v6.0.0'))).toEqual(
          [
            'Main commit 5',
            'Merge side into main',
            'Side commit 1',
            'Side commit 2',
          ]
        )
      })
    }
  })
}, 30_000)

interface RangeExpectation {
  shallowDepth4?: boolean
  verify?: (seed: string) => Promise<void>
}

async function readFullCloneRangeHashes(
  remote: string,
  ref: string,
  until: string | undefined
): Promise<string[]> {
  return temporaryDirectoryTask(async (cwd) => {
    await cloneGitRepository(cwd, remote, ref, null)

    expect(await isGitShallowRepository(cwd)).toBe(false)

    const commits = await getGitCommitHashes(
      cwd,
      until ? `${until}..HEAD` : undefined
    )

    return sort(commits.filter(Boolean))
  })
}

async function readShallowRangeHashes(
  remote: string,
  ref: string,
  depth: number,
  pageSize: number,
  until: string | undefined,
  assertShallow: boolean
): Promise<string[]> {
  return temporaryDirectoryTask(async (cwd) => {
    await cloneGitRepository(cwd, remote, ref, depth)

    if (assertShallow) {
      expect(await isGitShallowRepository(cwd)).toBe(true)
    }

    if (until) {
      expect(await ensureGitTag(cwd, until)).toBe(true)
    }

    if (assertShallow) {
      expect(await isGitShallowRepository(cwd)).toBe(true)
    }

    const hasRemoteMain = async (): Promise<boolean> => {
      const branches = (await execGit(cwd, ['branch', '--remotes']))
        .split('\n')
        .map((branch) => branch.trim())

      return branches.includes('origin/main')
    }

    if (ref !== 'main') {
      expect(await hasRemoteMain()).toBe(false)
    }

    const commits = sort(
      await fromAsync(readGitHistory(cwd, { pageSize, until }))
    )

    if (ref !== 'main') {
      expect(await hasRemoteMain()).toBe(false)
    }

    return commits
  })
}

async function expectMatchesFullRange(
  setup: (seed: string) => Promise<void>,
  ref: string,
  until?: string,
  expectation: RangeExpectation = {}
): Promise<void> {
  await temporaryDirectoryTask(async (remote) => {
    await temporaryDirectoryTask(async (seed) => {
      await initializeGitRepository(seed, remote)
      await setup(seed)
      await expectation.verify?.(seed)
    })

    const expected = await readFullCloneRangeHashes(remote, ref, until)

    for (const depth of [1, 4]) {
      for (const pageSize of [1, 2, 3]) {
        expect(
          await readShallowRangeHashes(
            remote,
            ref,
            depth,
            pageSize,
            until,
            depth === 1 || (depth === 4 && expectation.shallowDepth4 === true)
          ),
          `depth=${depth} pageSize=${pageSize}`
        ).toEqual(expected)
      }
    }
  })
}

test('matches the full-clone range for a side branch merged into main without until', async () => {
  await expectMatchesFullRange(
    async (seed) => {
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(seed, ['checkout', '-b', 'side1'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Side1 commit 1'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Side1 commit 2'])

      await execGit(seed, ['checkout', 'main'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 1'])
      await mergeGitBranch(seed, 'side1', 'Merge side1 into main')

      await pushGitChanges(seed, 'main')
    },
    'main',
    undefined,
    {
      verify: async (seed) => {
        const commits = await getGitCommitSubjects(seed, 'main')

        expect(commits).toContain('Side1 commit 2')
        expect(commits).toContain('Merge side1 into main')
      },
    }
  )
}, 30_000)

test('matches the full-clone range when release has merged a side branch and main is remote-only', async () => {
  await expectMatchesFullRange(
    async (seed) => {
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(seed, ['checkout', '-b', 'release'])
      await execGit(seed, ['checkout', '-b', 'side2'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Side2 commit 1'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Side2 commit 2'])

      await execGit(seed, ['checkout', 'main'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main-only commit'])

      await execGit(seed, ['checkout', 'release'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Release commit 1'])
      await mergeGitBranch(seed, 'side2', 'Merge side2 into release')

      await pushGitChanges(seed, 'main')
      await pushGitChanges(seed, 'release')
    },
    'release',
    undefined,
    {
      verify: async (seed) => {
        const commits = await getGitCommitSubjects(seed, 'release')

        expect(commits).toContain('Side2 commit 2')
        expect(commits).toContain('Merge side2 into release')
        expect(
          (
            await execGit(seed, [
              'ls-remote',
              '--heads',
              'origin',
              'refs/heads/main',
            ])
          ).trim()
        ).not.toBe('')
      },
    }
  )
}, 30_000)

test('matches the full-clone range after a tag on a side branch merged into main', async () => {
  await expectMatchesFullRange(
    async (seed) => {
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Base commit'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 1'])

      await execGit(seed, ['checkout', '-b', 'side1'])

      for (let index = 1; index <= 5; index += 1) {
        await execGit(seed, [
          'commit',
          '--allow-empty',
          '-m',
          `Side1 commit ${index}`,
        ])

        if (index === 3) {
          await execGit(seed, ['tag', 'v1.0.0'])
        }
      }

      await execGit(seed, ['checkout', 'main'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 2'])
      await mergeGitBranch(seed, 'side1', 'Merge side1 into main')

      await pushGitChanges(seed, 'main', '--tags')
    },
    'main',
    'v1.0.0',
    {
      shallowDepth4: true,
      verify: async (seed) => {
        expect(await isGitAncestor(seed, 'v1.0.0', 'side1')).toBe(true)
        expect(await isGitAncestor(seed, 'v1.0.0', 'main^1')).toBe(false)
        expect(await getGitCommitSubjects(seed, 'v1.0.0..main')).toContain(
          'Side1 commit 5'
        )
      },
    }
  )
}, 30_000)

test('matches the full-clone range in a release checkout when main is remote-only and the side branch has a tag', async () => {
  await expectMatchesFullRange(
    async (seed) => {
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Base commit'])

      await execGit(seed, ['checkout', '-b', 'release'])
      await execGit(seed, ['checkout', '-b', 'side2'])

      for (let index = 1; index <= 5; index += 1) {
        await execGit(seed, [
          'commit',
          '--allow-empty',
          '-m',
          `Side2 commit ${index}`,
        ])

        if (index === 3) {
          await execGit(seed, ['tag', 'v2.0.0'])
        }
      }

      await execGit(seed, ['checkout', 'main'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main-only commit'])

      await execGit(seed, ['checkout', 'release'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Release commit 1'])
      await mergeGitBranch(seed, 'side2', 'Merge side2 into release')

      await pushGitChanges(seed, 'main')
      await pushGitChanges(seed, 'release', '--tags')
    },
    'release',
    'v2.0.0',
    {
      shallowDepth4: true,
      verify: async (seed) => {
        expect(await isGitAncestor(seed, 'v2.0.0', 'side2')).toBe(true)
        expect(await isGitAncestor(seed, 'v2.0.0', 'release^1')).toBe(false)
        expect(await getGitCommitSubjects(seed, 'v2.0.0..release')).toContain(
          'Side2 commit 5'
        )
        expect(
          (
            await execGit(seed, [
              'ls-remote',
              '--heads',
              'origin',
              'refs/heads/main',
            ])
          ).trim()
        ).not.toBe('')
      },
    }
  )
}, 30_000)

test('matches the full-clone range after a tag at HEAD~N on main', async () => {
  await expectMatchesFullRange(
    async (seed) => {
      for (let index = 1; index <= 8; index += 1) {
        await execGit(seed, [
          'commit',
          '--allow-empty',
          '-m',
          `Commit ${index}`,
        ])

        if (index === 5) {
          await execGit(seed, ['tag', 'v3.0.0'])
        }
      }

      await pushGitChanges(seed, 'main', '--tags')
    },
    'main',
    'v3.0.0',
    {
      shallowDepth4: true,
      verify: async (seed) => {
        const tag = (await execGit(seed, ['rev-parse', 'v3.0.0'])).trim()
        const head = (await execGit(seed, ['rev-parse', 'HEAD~3'])).trim()

        expect(tag).toBe(head)
      },
    }
  )
}, 30_000)

test('matches the full-clone range when a side branch forked below a released tag', async () => {
  let fork = ''

  await expectMatchesFullRange(
    async (seed) => {
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Base commit'])
      fork = (await execGit(seed, ['rev-parse', 'HEAD'])).trim()

      await execGit(seed, ['checkout', '-b', 'side'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Side commit 1'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Side commit 2'])

      await execGit(seed, ['checkout', 'main'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 1'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 2'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 3'])
      await execGit(seed, ['tag', 'v6.0.0'])
      await execGit(seed, ['commit', '--allow-empty', '-m', 'Main commit 4'])

      await mergeGitBranch(seed, 'side', 'Merge side into main')

      await pushGitChanges(seed, 'main', '--tags')
    },
    'main',
    'v6.0.0',
    {
      shallowDepth4: true,
      verify: async (seed) => {
        const mergeBase = (
          await execGit(seed, ['merge-base', 'side', 'main^1'])
        ).trim()

        expect(mergeBase).toBe(fork)
        expect(await isGitAncestor(seed, 'v6.0.0', 'main^1')).toBe(true)
        expect(await isGitAncestor(seed, fork, 'v6.0.0')).toBe(true)
        expect(await isGitAncestor(seed, 'v6.0.0', fork)).toBe(false)
        expect(await isGitAncestor(seed, 'side', 'v6.0.0')).toBe(false)
        expect(await isGitAncestor(seed, 'side', 'main')).toBe(true)
      },
    }
  )
}, 30_000)
