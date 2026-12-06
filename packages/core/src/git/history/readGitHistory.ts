// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execGit } from '#util'
import { resolveGitRevision } from '../revision/resolveGitRevision'
import {
  expandGitHistory,
  type ExpandGitHistoryOptions,
} from './expandGitHistory'

export interface ReadGitHistoryOptions extends ExpandGitHistoryOptions {
  filePath?: string | readonly string[] | undefined
}

/**
 * Yield commit SHAs from repository history in paginated order.
 *
 * Ensures commits are available via `expandGitHistory`, resolves `until` to a
 * commit id, and pages from `from` toward `until`, yielding each commit SHA.
 * An unresolvable `until` boundary and the root commit both end the generator
 * silently; any other git failure rejects it.
 *
 * @param cwd Repository working directory
 * @param options Supports `from`, `until`, `pageSize`, and `filePath`
 * @yields Commit SHA strings in paginated order
 * @throws If a git command fails for any reason other than an unresolvable
 * `until` boundary or the root commit ending traversal
 */
export async function* readGitHistory(
  cwd: string,
  options: ReadGitHistoryOptions = {}
): AsyncGenerator<string> {
  const { filePath, pageSize = 50 } = options
  let from = options.from || 'HEAD'
  let until = options.until || undefined

  if (until) {
    try {
      until = await resolveGitRevision(cwd, until)
    } catch (error: unknown) {
      if (await isGitRepositoryHealthy(cwd)) {
        return
      }

      throw error
    }
  }

  while (true) {
    await expandGitHistory(cwd, { from, until, pageSize })

    const args = ['rev-list', `--max-count=${pageSize}`, from]

    if (until) {
      args.push(`^${until}`)
    }

    if (filePath) {
      args.push(
        '--',
        ...(Array.isArray(filePath) ? filePath : [filePath]).filter(Boolean)
      )
    }

    const stdout = await execGit(cwd, args)

    const list = stdout.trim().split('\n').filter(Boolean)

    for (const item of list.slice(0, -1)) {
      yield item
    }

    const tail = list.at(-1)

    if (!tail) {
      return
    }

    if (tail === from) {
      yield tail

      from = `${tail}^`

      try {
        from = await resolveGitRevision(cwd, from)
      } catch (error: unknown) {
        if (await isGitRepositoryHealthy(cwd)) {
          return
        }

        throw error
      }
    } else {
      from = tail
    }
  }
}

/**
 * Check whether a directory still contains a usable Git repository.
 *
 * A failed revision lookup is ambiguous — `git rev-parse` exits non-zero both
 * for a missing revision and for a broken repository — so callers consult
 * this probe to tell the two cases apart before swallowing the error.
 *
 * @param cwd Repository working directory
 * @returns Whether the directory still resolves as inside a Git repository
 */
async function isGitRepositoryHealthy(cwd: string): Promise<boolean> {
  try {
    await execGit(cwd, ['rev-parse', '--git-dir'])

    return true
  } catch {
    return false
  }
}
