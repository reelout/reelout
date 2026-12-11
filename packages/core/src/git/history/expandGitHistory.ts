// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execGit, formatError } from '#util'
import type { ConsolaInstance } from 'consola/core'
import { isGitShallowRepository } from '../repository/isGitShallowRepository'
import { readGitShallowFile } from '../repository/readGitShallowFile'
import { withShallowLock } from '../repository/withShallowLock'
import { isGitAncestor } from '../revision/isGitAncestor'
import { resolveGitRevision } from '../revision/resolveGitRevision'
import { countGitHistory } from './countGitHistory'

export interface ExpandGitHistoryOptions {
  /**
   * Number of commits to deepen the history by when paging
   * @default 50
   */
  pageSize?: number | undefined

  /**
   * Local reference used to measure current shallow depth (for example HEAD)
   * When provided the function accounts for existing depth before fetching more
   */
  from?: string | null | undefined

  /**
   * Target boundary reference where history deepening should stop
   * If provided the function will first attempt a single fetch to reach this commit
   */
  until?: string | null | undefined

  /**
   * Optional logger that receives failed fetch attempts at debug level
   */
  logger?: ConsolaInstance | undefined
}

/**
 * Outcome of a shallow history expansion attempt.
 */
export interface ExpandGitHistoryResult {
  /**
   * Whether more history may still be fetchable for the current request —
   * false when the clone is already complete, the `until` boundary is already
   * reachable, the targeted fetch succeeds, or the deepening fetch fails,
   * completes the clone, or leaves the shallow boundary unchanged
   */
  hasMore: boolean

  /**
   * Whether the repository is a shallow clone when the call returns
   */
  isShallow: boolean
}

/**
 * Deepen a shallow clone so additional commits become available.
 *
 * Attempts a single `--shallow-since` fetch to reach `until` (if provided)
 * and deepens by `pageSize` when the fetch fails or `until` is absent,
 * accounting for existing depth when `from` is supplied. Operation is
 * serialized to avoid concurrent deepens.
 *
 * @param cwd Repository working directory
 * @param options Options: { pageSize?, from?, until? }
 * @returns The expansion outcome: `hasMore` reports whether more history may still be fetchable for the current request and `isShallow` whether the repository is a shallow clone when the call returns
 */
export async function expandGitHistory(
  cwd: string,
  options: ExpandGitHistoryOptions = {}
): Promise<ExpandGitHistoryResult> {
  return withShallowLock(cwd, async () => {
    if (!(await isGitShallowRepository(cwd))) {
      return { hasMore: false, isShallow: false }
    }

    const { until } = options
    let { from } = options
    let { pageSize = 50 } = options

    // If an `until` boundary is provided, try a single fetch using the target commit's date
    if (until) {
      if (await isGitAncestor(cwd, until, 'HEAD')) {
        return { hasMore: false, isShallow: true }
      }

      const commitDate = (
        await execGit(cwd, ['show', '-s', '--format=%cI', `${until}^{commit}`])
      ).trim()

      try {
        await execGit(cwd, [
          '-c',
          'fetch.negotiationAlgorithm=skipping',
          'fetch',
          `--shallow-since=${commitDate}`,
          '--update-shallow',
          '--filter=blob:none',
        ])

        return { hasMore: false, isShallow: await isGitShallowRepository(cwd) }
      } catch (error: unknown) {
        options.logger?.debug(
          `Shallow fetch to reach "${until}" failed and incremental deepening will be attempted: ${formatError(error)}`
        )
      }
    }

    // Incremental deepening: account for existing local depth when `from` is set
    if (from) {
      from = await resolveGitRevision(cwd, from)

      const depth = await countGitHistory(cwd, from)

      if (depth > pageSize) {
        return { hasMore: true, isShallow: true }
      }

      // Reduce requested deepen amount by existing depth (exclude the `from` commit)
      pageSize -= depth - 1
    }

    // Perform a deepen fetch; if `from` is not an ancestor of HEAD, fetch that ref
    try {
      const shallowBefore = await readGitShallowFile(cwd)

      await execGit(cwd, [
        '-c',
        'fetch.negotiationAlgorithm=skipping',
        'fetch',
        `--deepen=${pageSize}`,
        '--update-shallow',
        '--filter=blob:none',
        ...(from && !(await isGitAncestor(cwd, from, 'HEAD'))
          ? ['origin', from, 'HEAD']
          : []),
      ])

      const shallowAfter = await readGitShallowFile(cwd)

      const isShallow = await isGitShallowRepository(cwd)

      return { hasMore: isShallow && shallowAfter !== shallowBefore, isShallow }
    } catch (error: unknown) {
      options.logger?.debug(
        `Shallow history at "${cwd}" could not be deepened by ${pageSize} commits: ${formatError(error)}`
      )

      return { hasMore: false, isShallow: await isGitShallowRepository(cwd) }
    }
  })
}
