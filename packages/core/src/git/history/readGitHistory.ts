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
 * Ensures commits are available via `expandGitHistory`, resolves `until`
 * and then `from` to commit ids, and pages from `from` toward `until`,
 * yielding each commit SHA. An unresolvable `until` boundary ends the
 * generator silently, while the root commit ends the traversal after being
 * yielded; any other git failure rejects it. Resolving `until` first keeps
 * that silent end even when `from` does not resolve either. In a shallow
 * clone, released ancestors of `until` are excluded only when `until` is
 * reachable from `from` (`HEAD` by default) on `origin`, or when its
 * ancestry is already complete locally; otherwise deepening cannot connect
 * it and some released ancestors may still appear in the range. A shallow
 * clone whose deepening fetch fails ends silently at its graft point,
 * reporting the failure through `options.logger` at debug level. While the
 * range bounded by `until` is incomplete, commits are held back until it
 * resolves or no further history can be fetched, so a merge that brought
 * already-released commits back into view is not reported as new. A
 * `pageSize` below 1 is treated as 1.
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
  const { filePath } = options
  const pageSize = Math.max(1, options.pageSize ?? 50)
  let until = options.until || undefined

  if (until) {
    // A failed `until` lookup is ambiguous: `git rev-parse` exits non-zero
    // both for a missing revision and for a broken repository. Probe the
    // repository layout to tell the two apart, so an unresolvable boundary
    // in a healthy repository ends the traversal silently while a broken
    // repository rejects with the original error.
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

  const from = await resolveGitRevision(cwd, options.from || 'HEAD')

  // Each page re-lists the whole window from the pinned `from` and filters
  // out the SHAs already yielded, instead of advancing a `rev-list --skip`
  // cursor: deepening a shallow clone can reveal commits that sort before
  // such a cursor, stranding or duplicating them.
  const skip = new Set<string>()

  // Listing width beyond the SHAs already yielded. Starts at one page,
  // widens by another `pageSize` for every page that yields nothing so a
  // shallow clone whose pages stay empty still escalates toward the full
  // history instead of looping, and shrinks back to one page once a page
  // yields commits again.
  let window = pageSize

  while (true) {
    // The listing covers every SHA yielded so far plus `window` fresh
    // commits, and doubles as the deepen target, so `expandGitHistory`
    // keeps enough history available to fill it.
    const depth = skip.size + window

    const { hasMore } = await expandGitHistory(cwd, {
      from,
      until,
      pageSize: depth,
      logger: options.logger,
    })

    // While the range bounded by `until` may still be incomplete, a listing
    // could include released commits as new. Hold everything back and widen
    // the request until the range is complete or no further history can be
    // fetched.
    if (until && hasMore) {
      window += pageSize
      continue
    }

    const args = ['rev-list', `--max-count=${depth}`, from]

    // While more history may still be fetchable, hide commits that appear
    // parentless: in a shallow clone those are graft boundaries whose true
    // position in the history order is not known yet, so they are deferred
    // until the boundary resolves — either the clone completes or the
    // deepening fetch gives up.
    if (hasMore) {
      args.push('--min-parents=1')
    }

    if (until) {
      args.push(`^${until}`)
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
      skip.add(item)
      yield item
    }

    if (!hasMore && list.length < pageSize) {
      return
    }

    if (list.length === 0) {
      window += pageSize
    } else {
      window = pageSize
    }
  }
}
