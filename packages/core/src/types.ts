// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ConsolaInstance } from 'consola/core'
import type { CommitBase, CommitNote } from 'conventional-commits-parser'
import type { Hosts } from 'hosted-git-info'
import type { Middleware } from './plugin'

export type GitRefType = 'branch'

export interface GitRef {
  type: GitRefType
  name: string
}

export type GitCommitType =
  | 'build'
  | 'chore'
  | 'ci'
  | 'docs'
  | 'feat'
  | 'fix'
  | 'perf'
  | 'refactor'
  | 'revert'
  | 'style'
  | 'test'
  | (string & {})

export type GitCommitNote = CommitNote

export interface GitCommitTrailer {
  key: string
  value: string
}

export interface GitCommit extends CommitBase {
  hash: string
  parent: string[]
  authorDate: string
  committerDate: string
  type: GitCommitType | null
  scope: string | null
  subject: string | null
  header: string
  body: string | null
  footer: string | null
  trailers: GitCommitTrailer[]
  files: readonly string[]
}

export interface GitRepository {
  host: Hosts
  owner: string
  repo: string
  url: string
}

export interface GitAuthor {
  name: string
  email: string
}

export type CommitClassifier = (
  commit: GitCommit
) => ReleaseType | null | undefined

export type ReleaseType = 'major' | 'minor' | 'patch'

export type ReleaseTypeHint = 'auto' | ReleaseType

/**
 * Specify the strategy used to calculate the next semantic version.
 *
 * - `advance`: Bumps the target core version segment (`major`, `minor`, or
 *   `patch`). Applies when stepping into a new release milestone or switching
 *   to a new prerelease channel.
 *   - Release → Release (e.g., `1.2.3` → `1.3.0`).
 *   - Release → Prerelease (e.g., `1.2.3` → `1.3.0-dev.0`).
 *   - Prerelease → Next Prerelease Channel (e.g., `1.3.0-dev.5` → `1.4.0-dev.0`).
 * - `continue`: Retains the target core version segment without bumping it.
 *   Applies when issuing sequential prerelease builds within the same channel or
 *   graduating an active prerelease directly to its stable target release.
 *   - Prerelease → Prerelease (e.g., `1.3.0-dev.5` → `1.3.0-dev.6`).
 *   - Prerelease → Release (e.g., `1.3.0-dev.5` → `1.3.0`).
 */
export type VersionTransition = 'advance' | 'continue'

export interface ReleaseRule {
  type?: GitRefType | undefined
  pattern?: string | undefined
  qualifier?: string | boolean | undefined
  channel?: string | boolean | undefined
}

export interface ResolvedReleaseRule {
  type: GitRefType | undefined
  pattern: string
  versionQualifier: string | undefined
  releaseChannel: string | undefined
}

export type ReleasePluginFactory<P extends Package = Package> = (
  options?: unknown
) => ReleasePlugin<P> | Promise<ReleasePlugin<P>>

export type ReleasePluginConstructor<P extends Package = Package> = new (
  options?: unknown
) => ReleasePlugin<P>

export type ReleasePluginDefinition<P extends Package = Package> =
  ReleasePlugin<P> | ReleasePluginFactory<P> | ReleasePluginConstructor<P>

export type ReleasePluginTuple<P extends Package = Package> = [
  plugin: ReleasePluginDefinition<P>,
  options?: unknown,
]

export interface ReleaseConfig<P extends Package = Package> {
  author?: Partial<GitAuthor>
  classifier?: CommitClassifier | Partial<Record<ReleaseType, GitCommitType[]>>
  rules?: (ReleaseRule | string | false | null | undefined)[]
  plugins?: (
    | [plugin: string, options?: unknown]
    | [plugin: ReleasePluginDefinition<P>, options?: unknown]
    | string
    | ReleasePluginDefinition<P>
    | false
    | null
    | undefined
  )[]
}

export interface ResolvedReleaseConfig<P extends Package = Package> {
  author: GitAuthor
  classifier: CommitClassifier
  rules: ResolvedReleaseRule[]
  plugins: (ReleasePluginDefinition<P> | ReleasePluginTuple<P>)[]
}

export type ReleaseStatus = 'success' | 'failure'

export interface ReleasePhase {
  hook: ReleaseHookName
  plugin: string
}

/**
 * Terminal outcome of a release workflow.
 *
 * On failure, `error` holds the thrown error and `phase` attributes it to
 * the in-flight hook and plugin, or `null` when the failure arose outside
 * any plugin hook middleware; on success both are `null`.
 */
export interface ReleaseOutcome {
  status: ReleaseStatus
  error: unknown
  phase: ReleasePhase | null
}

export interface ReleaseContext<P extends Package = Package> {
  cwd: string
  /**
   * Environment of the release, stored by reference rather than copied:
   * the CLI passes the live `process.env`, so later mutations of that
   * object are visible through the context.
   */
  env: Readonly<NodeJS.ProcessEnv>
  today: string
  signal: AbortSignal | undefined
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
  logger: ConsolaInstance
  repository: GitRepository | null
  ref: GitRef
  commit: GitCommit
  author: GitAuthor
  classifier: CommitClassifier
  rules: ResolvedReleaseRule[]
  filter: string[]
  type: ReleaseTypeHint
  versionQualifier: string | undefined
  releaseChannel: string | undefined
  allowEmpty: boolean
  dryRun: boolean
  strict: boolean
  debug: boolean
  packages: P[]
  plans: ReleasePlan<P>[]
  outcome: ReleaseOutcome | null
}

export interface Workspace {
  entry: string
  members: readonly string[] | null
}

/**
 * A package discovered by a provider.
 *
 * The name is required; the workspace entry may be anonymous and carry
 * an empty name, releasing under the plain `v{version}` tag instead of
 * a package tag.
 */
export interface Package {
  provider?: string | undefined
  name: string
  version: string
  private?: boolean | undefined
  root: boolean
  entry: boolean
  dependencies: string[]
  location: string
  changelogFile?: string | undefined
  files?: string | string[] | undefined
  tag?: Tag | null
}

export interface Tag {
  name: string
  message?: string | undefined
}

export interface Release {
  type: ReleaseType
  transition?: VersionTransition | null
  version?: string | null
  tag?: Tag | null
  changelog?: string | null
}

export interface ReleasePlan<P extends Package = Package> {
  package: P
  history: GitCommit[]
  release: Release | null
}

export interface ReleaseHookDefinition<P extends Package = Package> {
  priority?: number | undefined
  middleware: Middleware<ReleaseContext<P>>
}

export type ReleaseHook<P extends Package = Package> =
  Middleware<ReleaseContext<P>> | ReleaseHookDefinition<P>

export interface ReleasePlugin<P extends Package = Package> {
  name: string
  version: string
  configure?: ReleaseHook<P> | null | undefined
  discover?: ReleaseHook<P> | null | undefined
  analyze?: ReleaseHook<P> | null | undefined
  build?: ReleaseHook<P> | null | undefined
  verify?: ReleaseHook<P> | null | undefined
  write?: ReleaseHook<P> | null | undefined
  publish?: ReleaseHook<P> | null | undefined
  finalize?: ReleaseHook<P> | null | undefined
}

export type ReleaseHookName = Exclude<keyof ReleasePlugin, 'name' | 'version'>

export interface ReleaseReport {
  dryRun: boolean
  outcome: ReleaseOutcome | null
  packages: {
    location: string
    name: string
    version: string
  }[]
  plans: {
    package: {
      provider: string | undefined
      entry: boolean
      location: string
      name: string
      version: string
      private: boolean
    }
    release: {
      type: ReleaseType
      version: string
      tag: string | null | undefined
      changelog: string | null | undefined
    }
  }[]
}
