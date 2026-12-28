// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/* istanbul ignore file */
import type { GitCommit } from '@reelout/core'
import { parseGitCommit } from '@reelout/core/git/commit/parseGitCommit'
import { execGit } from '@reelout/core/util/execGit'
import { fromAsync } from 'from-async'
import { glob, rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { rootTemporaryDirectory } from 'tempy'
import { beforeEach, vi } from 'vitest'
import { repository } from './context'

vi.mock(import('@reelout/core/util/execGit'), async (importActual) => {
  const { execGit } = await importActual()

  return {
    execGit: vi.fn((...args: Parameters<typeof execGit>) => {
      if (args[1][0] === 'fetch') {
        const promise = (async (): Promise<string> => {
          const remote = (
            await execGit(args[0], ['remote', 'get-url', 'origin'], args[2])
          ).trim()

          /* istanbul ignore next */
          if (!remote.startsWith(pathToFileURL(rootTemporaryDirectory).href)) {
            return Promise.resolve('')
          }

          return execGit(...args)
        })()

        return promise as ReturnType<typeof execGit>
      }

      return execGit(...args)
    }),
  }
})

vi.mock(
  import('@reelout/core/git/history/readGitHistory'),
  async (importActual) => {
    const { readGitHistory } = await importActual()

    return {
      readGitHistory: (...args) => {
        args[1] = { ...args[1], pageSize: 1 }
        return readGitHistory(...args)
      },
    }
  }
)

vi.mock(
  import('@reelout/core/git/repository/resolveGitRepository'),
  async (importActual) => {
    const { resolveGitRepository } = await importActual()
    const { execGit } = await import('@reelout/core/util/execGit')

    return {
      resolveGitRepository: async (cwd: string) => {
        const repo = await resolveGitRepository(cwd)

        /* istanbul ignore next */
        if (repo) {
          return repo
        }

        try {
          const origin = (
            await execGit(cwd, ['remote', 'get-url', 'origin'])
          ).trim()

          /* istanbul ignore next */
          if (origin.startsWith(pathToFileURL(rootTemporaryDirectory).href)) {
            return repository
          }
        } catch {}

        /* istanbul ignore next */
        return null
      },
    }
  }
)

/**
 * Deterministic git timestamps (and therefore commit hashes) are injected in
 * two places, and both are order-coupled. Read this before pinning a hash or
 * a date in an inline snapshot.
 *
 * 1. `execCommand` (see `packages/core/src/util/execCommand.ts`) keeps a
 *    module-level counter that stamps every mutating `git` command (`commit`,
 *    `tag`, `cherry-pick`, `rebase`, `merge`, `revert`, `commit-tree`,
 *    `mktag`) with a deterministic author/committer date, starting at
 *    2026-01-01T00:00:00Z and advancing one second per command. The counter is
 *    never reset within a test file, so the date — and with it the commit
 *    hash — of the Nth mutating command depends on every mutating command
 *    issued earlier in the same file. Inserting, removing, or reordering a
 *    test mid-file shifts every later date by one second per changed command,
 *    and the resulting snapshot diff shows only unexplainable hash churn.
 * 2. `createMockCommit` below keeps its own `now` cursor for in-memory
 *    commits. It is reset in `beforeEach`, so it only couples the dates of
 *    commits created within a single test.
 *
 * Guidance: prefer projecting large snapshots down to subjects/headers, the
 * hash length, or the presence of the 2026-01-01 base date. Pin full hashes
 * and dates only where they are the behavior under test (for example in
 * `execCommand`, `createGitCommit`, `getCurrentGitCommit`, or
 * `resolveGitRevision` tests).
 */
let now: number

export async function createMockCommit(
  hash: string,
  subject: string,
  body = '',
  files: string[] = [],
  markers?: readonly string[]
): Promise<GitCommit> {
  const authorDate = new Date(now).toISOString()
  now += 1000
  const committerDate = new Date(now).toISOString()
  now += 1000

  return parseGitCommit(
    {
      hash,
      parent: [],
      authorDate,
      committerDate,
      subject,
      body,
      files,
    },
    markers
  )
}

export async function getGitTags(cwd: string): Promise<string[]> {
  return Promise.all(
    (await execGit(cwd, ['tag', '--list']))
      .trim()
      .split('\n')
      .filter(Boolean)
      .sort()
      .map(async (tag) => {
        const RE = /\nDate:\s+.+\n\n([\w\W]*)\n\ncommit\s[a-f0-9]{40}\n/

        const stdout = await execGit(cwd, ['show', '-s', tag])

        const message = RE.exec(stdout)?.at(1)

        if (message) {
          return `${tag} ${message}`
        }

        return tag
      })
  )
}

export async function getGitCommitHashes(
  cwd: string,
  ref?: string
): Promise<string[]> {
  return (
    await execGit(cwd, ['log', '--pretty=format:%H', ...(ref ? [ref] : [])])
  )
    .trim()
    .split('\n')
    .reverse()
}

export async function getGitCommitSubjects(
  cwd: string,
  ref?: string
): Promise<string[]> {
  return (
    await execGit(cwd, ['log', '--pretty=format:%s', ...(ref ? [ref] : [])])
  )
    .trim()
    .split('\n')
    .reverse()
}

/* istanbul ignore next */
export async function clearWorkspace(cwd: string): Promise<void> {
  await Promise.all(
    ['.git', ...(await fromAsync(glob('*', { cwd })))].map(async (entry) => {
      await rm(path.join(cwd, entry), { recursive: true, force: true })
    })
  )
}

export async function cloneGitRepository(
  cwd: string,
  remote: string,
  ref?: string,
  depth?: number | null
): Promise<void> {
  // `null` requests a full clone; `undefined` keeps the shallow default.
  await execGit(cwd, [
    'clone',
    ...(depth === null ? [] : [`--depth=${depth ?? 1}`]),
    ...(ref ? ['--branch', ref] : []),
    pathToFileURL(remote).href,
    '.',
  ])

  await execGit(cwd, ['config', 'user.name', 'Test User'])

  await execGit(cwd, ['config', 'user.email', 'test@example.com'])
}

export function cloneFullGitRepository(
  cwd: string,
  remote: string,
  ref?: string
): Promise<void> {
  return cloneGitRepository(cwd, remote, ref, null)
}

export async function initializeGitRepository(
  cwd: string,
  remote?: string,
  branch = 'main',
  user = true
): Promise<void> {
  await execGit(cwd, ['init', `--initial-branch=${branch}`])

  if (remote) {
    if (remote.startsWith(rootTemporaryDirectory)) {
      await execGit(remote, ['init', '--bare', `--initial-branch=${branch}`])
    }

    await execGit(cwd, ['remote', 'add', 'origin', pathToFileURL(remote).href])
  }

  if (user) {
    await execGit(cwd, ['config', 'user.name', 'Test User'])
    await execGit(cwd, ['config', 'user.email', 'test@example.com'])
  }
}

beforeEach(() => {
  now = Date.parse('2026-01-01T00:00:00Z')
})

/**
 * Merge a branch with `--no-ff`, resolving conflicting hunks with an `-X` option.
 *
 * @param cwd Repository working directory
 * @param branch Branch or ref to merge into the current branch
 * @param message Merge commit message
 * @param strategy Git `-X` conflict resolution option, defaults to `ours`
 * @param resolveConflict Optional hook for restoring whole files after the merge
 * @returns Promise that resolves when the merge commit is created
 * @throws If the merge fails without a provided conflict resolver
 */
export async function mergeGitBranch(
  cwd: string,
  branch: string,
  message: string,
  strategy: 'ours' | 'theirs' = 'ours',
  resolveConflict?: () => Promise<void>
): Promise<void> {
  try {
    await execGit(cwd, [
      'merge',
      '--no-ff',
      '-X',
      strategy,
      '--no-commit',
      branch,
    ])
  } catch (error) {
    if (
      !resolveConflict ||
      !(error instanceof Error) ||
      !error.message.includes('CONFLICT')
    ) {
      throw error
    }
  }

  if (resolveConflict) {
    await resolveConflict()
  }

  await execGit(cwd, ['add', '.'])
  await execGit(cwd, ['commit', '-m', message])
}
