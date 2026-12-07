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
 * silently; any other git failure rejects it. A shallow clone whose deepening
 * fetch fails ends silently at its graft point, reporting the failure through
 * `options.logger` at debug level.
 *
 * @param cwd Repository working directory
 * @param options Supports `from`, `until`, `pageSize`, `filePath`, and
 * `logger`
 * @yields Commit SHA strings in paginated order
 * @throws If a git command fails for any reason other than an unresolvable
 * `until` boundary, the root commit ending traversal, or a shallow clone
 * ending at its graft point
 */
export async function* readGitHistory(
  cwd: string,
  options: ReadGitHistoryOptions = {}
): AsyncGenerator<string> {
  const { filePath, pageSize = 50 } = options
  let from = options.from || 'HEAD'
  let until = options.until || undefined

  if (until) {
    const boundary = await resolveGitRevisionForTraversal(cwd, until)

    if (!boundary) {
      return
    }

    until = boundary
  }

  while (true) {
    await expandGitHistory(cwd, {
      from,
      until,
      pageSize,
      logger: options.logger,
    })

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

      const parent = await resolveGitRevisionForTraversal(cwd, `${tail}^`)

      if (!parent) {
        return
      }

      from = parent
    } else {
      from = tail
    }
  }
}

/**
 * Resolve a revision that may legitimately not exist during history
 * traversal.
 *
 * A failed revision lookup is ambiguous — `git rev-parse` exits non-zero
 * both for a missing revision and for a broken repository — so a failed
 * lookup consults the repository health probe: an unresolvable revision
 * in a healthy repository ends the traversal (`null`), while any other
 * failure rejects with the original error.
 *
 * @param cwd Repository working directory
 * @param revision Revision to resolve
 * @returns The resolved commit id, or `null` when the revision is
 * unresolvable in a healthy repository
 * @throws If the lookup fails in a repository that is no longer usable
 */
async function resolveGitRevisionForTraversal(
  cwd: string,
  revision: string
): Promise<string | null> {
  try {
    return await resolveGitRevision(cwd, revision)
  } catch (error: unknown) {
    if (await isGitRepositoryHealthy(cwd)) {
      return null
    }

    throw error
  }
}

/**
 * Check whether a directory still contains a usable Git repository.
 *
 * A failed revision lookup is ambiguous — `git rev-parse` exits non-zero both
 * for a missing revision and for a broken repository — so callers consult
 * this probe to tell the two cases apart before swallowing the error. The
 * probe only checks that the repository layout still resolves
 * (`git rev-parse --git-dir`); it cannot see a corrupted object store, so a
 * repository whose objects are damaged may still pass as healthy.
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
