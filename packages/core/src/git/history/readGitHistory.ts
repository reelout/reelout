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
 * Ensures commits are available via `expandGitHistory`, resolves `from` and
 * `until` to commit ids, and pages from `from` toward `until`, yielding each
 * commit SHA.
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
  const from = await resolveGitRevision(cwd, options.from || 'HEAD')
  let until = options.until || undefined
  let skip = new Set<string>()
  let round = 0

  if (until) {
    try {
      until = await resolveGitRevision(cwd, until)
    } catch (error: unknown) {
      try {
        await execGit(cwd, ['rev-parse', '--git-dir'])
      } catch {
        throw error
      }

      return
    }
  }

  while (true) {
    const depth = skip.size + pageSize * (1 + round)

    const { hasMore } = await expandGitHistory(cwd, {
      from,
      until,
      pageSize: depth,
      logger: options.logger,
    })

    const args = ['rev-list']

    if (hasMore) {
      args.push(`--max-count=${depth}`, '--min-parents=1')
    } else {
      args.push(`--max-count=${depth}`)
    }

    if (!until) {
      args.push(from)
    } else {
      args.push(from, `^${until}`)
    }

    if (filePath) {
      args.push(
        '--',
        ...(Array.isArray(filePath) ? filePath : [filePath]).filter(Boolean)
      )
    }

    const list = (await execGit(cwd, args))
      .trim()
      .split('\n')
      .filter((item) => !!item && !skip.has(item))

    for (const item of list) {
      yield item
    }

    if (!hasMore && list.length < pageSize) {
      return
    }

    skip = new Set([...skip, ...list])

    if (list.length === 0) {
      round += 1
    } else {
      round = 0
    }
  }
}
