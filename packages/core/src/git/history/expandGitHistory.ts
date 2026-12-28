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
   * Local reference used to measure current shallow depth (for example HEAD).
   * When provided the function accounts for existing depth before fetching more
   * and uses the resolved commit as the newer boundary of the range-completeness
   * check.
   */
  from?: string | null | undefined

  /**
   * Target boundary reference where history deepening should stop
   * In a shallow clone, the boundary must be reachable from `from` (the
   * checked-out reference when `from` is omitted) in the history available on
   * `origin`; the local clone may still have it disconnected. If provided the
   * function first checks whether the range is already complete locally,
   * attempts a targeted fetch once the existing local depth fits `pageSize`,
   * and then deepens incrementally. When `from` is supplied with a local depth
   * exceeding `pageSize`, it returns `hasMore: true` without fetching so the
   * caller can widen the request.
   */
  until?: string | null | undefined

  /**
   * Optional logger that receives failed fetch attempts and successful fetches
   * that leave the range incomplete at debug level.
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
   * reachable with a complete range, the targeted fetch connects the range,
   * or the deepening fetch fails, completes the clone, or leaves the shallow
   * boundary unchanged
   */
  hasMore: boolean

  /**
   * Whether the repository is a shallow clone when the call returns
   */
  isShallow: boolean
}

/**
 * Resolve the explicit fetch target for the current `HEAD`.
 *
 * Prevents `git fetch` from falling back to wildcard `remote.origin.fetch`
 * rules (such as those left by `actions/checkout`) or from resolving
 * `origin HEAD` to the default branch.
 *
 * @param cwd Repository working directory
 * @returns A branch refspec, a tag refspec, or the resolved `HEAD` commit id
 */
async function resolveHeadFetchTarget(cwd: string): Promise<string> {
  const symbolic = (
    await execGit(cwd, ['rev-parse', '--symbolic-full-name', 'HEAD'])
  ).trim()

  if (symbolic.startsWith('refs/heads/')) {
    return `${symbolic}:refs/remotes/origin/${symbolic.slice('refs/heads/'.length)}`
  }

  const tag = (
    await execGit(cwd, ['tag', '--points-at', 'HEAD', '--format=%(refname)'])
  )
    .trim()
    .split('\n')
    .find(Boolean)

  if (tag) {
    return `${tag}:${tag}`
  }

  return resolveGitRevision(cwd, 'HEAD')
}

/**
 * Read the shallow graft points of the repository at `cwd` as a set.
 *
 * @param cwd Repository working directory
 * @returns The commit ids listed in the shallow file
 */
async function readShallowBoundaries(cwd: string): Promise<Set<string>> {
  const contents = await readGitShallowFile(cwd)

  return new Set(contents.trim().split('\n').filter(Boolean))
}

/**
 * Determine whether a `rev-list --max-parents=0` result contains a graft point.
 *
 * In a shallow clone every graft point is rewritten to have no parents, so it
 * surfaces as a root of any walk that reaches it.
 *
 * @param roots Newline-separated `rev-list --max-parents=0` output
 * @param boundaries Shallow graft points of the repository
 * @returns `true` when at least one root is a shallow graft point
 */
function hasShallowRoot(
  roots: string,
  boundaries: ReadonlySet<string>
): boolean {
  return roots
    .trim()
    .split('\n')
    .filter(Boolean)
    .some((commit) => boundaries.has(commit))
}

/**
 * Compare two newline-separated commit lists as sets.
 *
 * @param left First newline-separated commit list
 * @param right Second newline-separated commit list
 * @returns `true` when both lists contain the same commits
 */
function sameCommits(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value.trim().split('\n').filter(Boolean).sort().join('\n')

  return normalize(left) === normalize(right)
}

/**
 * Determine whether `until` is a common ancestor of every commit after it.
 *
 * Equality proves `until` is a safe boundary without pulling pre-tag
 * history. Inequality is inconclusive: a side branch forked below `until`
 * also contributes range commits that do not descend from it, so callers
 * fall back to checking `until`'s own grafts.
 *
 * @param cwd Repository working directory
 * @param from Newer boundary of the history range
 * @param until Older boundary of the history range, as a commit id
 * @returns `true` when every commit after `until` descends from it
 */
async function isGitCommonAncestor(
  cwd: string,
  from: string,
  until: string
): Promise<boolean> {
  const [range, descendants] = await Promise.all([
    execGit(cwd, ['rev-list', from, `^${until}`]),
    execGit(cwd, ['rev-list', '--ancestry-path', `${until}..${from}`]),
  ])

  return sameCommits(range, descendants)
}

/**
 * Determine whether the ancestry of `until` is usable as a range boundary.
 *
 * A shallow graft reachable from `until` cuts off true ancestors, so commits
 * released before `until` can sit in the range while `until` no longer appears
 * to reach them. As long as every commit in the range descends from `until`,
 * no released ancestor can be in it; otherwise the range cannot be trusted
 * until no graft remains on `until`'s path.
 *
 * @param cwd Repository working directory
 * @param from Newer boundary of the history range
 * @param until Older boundary of the history range, as a commit id
 * @param boundaries Shallow graft points of the repository
 * @returns `true` when `until` is trustworthy as a range boundary
 */
async function isGitUntilComplete(
  cwd: string,
  from: string,
  until: string,
  boundaries: ReadonlySet<string>
): Promise<boolean> {
  if (await isGitCommonAncestor(cwd, from, until)) {
    return true
  }

  return !hasShallowRoot(
    await execGit(cwd, ['rev-list', '--max-parents=0', until]),
    boundaries
  )
}

/**
 * Determine whether the history range between `from` and `until` is complete.
 *
 * A shallow clone whose graft point falls inside the range can still report
 * `until` as reachable while missing side-branch commits behind a merge. This
 * treats any shallow boundary listed as a root of the range — or reachable
 * from `until` with a stale cut-off that would under-exclude released
 * history — as incomplete.
 *
 * @param cwd Repository working directory
 * @param from Newer boundary of the history range
 * @param until Older boundary of the history range
 * @param boundaries Shallow graft points of the repository
 * @returns `true` when no shallow graft is a root of the range and `until`
 * either is an ancestor of every range commit or has no shallow graft
 * reachable from it
 */
async function isGitHistoryComplete(
  cwd: string,
  from: string,
  until: string,
  boundaries: ReadonlySet<string>
): Promise<boolean> {
  if (!(await isGitUntilComplete(cwd, from, until, boundaries))) {
    return false
  }

  return !hasShallowRoot(
    await execGit(cwd, ['rev-list', '--max-parents=0', from, `^${until}`]),
    boundaries
  )
}

/**
 * Deepen a shallow clone so additional commits become available.
 *
 * When `until` is provided, first checks whether the range is already
 * complete locally and, once the existing local depth fits `pageSize`,
 * attempts a targeted `--shallow-since` fetch to reach it. When `until` is
 * absent, the fetch fails, or the range or `until`'s ancestry remains cut,
 * deepens incrementally by `pageSize`, accounting for existing depth when
 * `from` is supplied. Fetches use the `origin` remote and assume it exposes
 * the checked-out branch, tag, or commit. Operation is serialized to avoid
 * concurrent deepens.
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

    let { until } = options
    let { from } = options
    let { pageSize = 50 } = options

    if (from) {
      from = await resolveGitRevision(cwd, from)
    }

    if (until) {
      until = await resolveGitRevision(cwd, until)

      if (
        await isGitHistoryComplete(
          cwd,
          from || 'HEAD',
          until,
          await readShallowBoundaries(cwd)
        )
      ) {
        return { hasMore: false, isShallow: true }
      }
    }

    // Account for existing local depth before any network fetch: when the
    // local history is longer than the request, let the caller widen its
    // window instead of fetching again.
    if (from) {
      const depth = await countGitHistory(cwd, from)

      if (depth > pageSize) {
        return { hasMore: true, isShallow: true }
      }

      // Reduce requested deepen amount by existing depth (exclude the `from` commit)
      pageSize -= depth - 1
    }

    // If an `until` boundary is provided, try a single fetch using the target commit's date
    if (until) {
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
          'origin',
          await resolveHeadFetchTarget(cwd),
        ])

        const isShallow = await isGitShallowRepository(cwd)

        if (!isShallow) {
          return { hasMore: false, isShallow }
        }

        if (
          await isGitHistoryComplete(
            cwd,
            from || 'HEAD',
            until,
            await readShallowBoundaries(cwd)
          )
        ) {
          return { hasMore: false, isShallow }
        }

        options.logger?.debug(
          `Shallow fetch to reach "${until}" left the range incomplete: incremental deepening will be attempted`
        )
      } catch (error: unknown) {
        options.logger?.debug(
          `Shallow fetch to reach "${until}" failed and incremental deepening will be attempted: ${formatError(error)}`
        )
      }
    }

    // Perform a deepen fetch; if `from` is not an ancestor of HEAD, fetch that ref
    try {
      const shallowBefore = await readGitShallowFile(cwd)

      // When a commit id is fetched in the same command, `--deepen` ignores
      // refspecs that include a destination, so fetch the source form here.
      await execGit(cwd, [
        '-c',
        'fetch.negotiationAlgorithm=skipping',
        'fetch',
        `--deepen=${pageSize}`,
        '--update-shallow',
        '--filter=blob:none',
        'origin',
        ...(from && !(await isGitAncestor(cwd, from, 'HEAD'))
          ? [from, (await resolveHeadFetchTarget(cwd)).replace(/:.*$/, '')]
          : [await resolveHeadFetchTarget(cwd)]),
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
