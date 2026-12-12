// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type {
  GitCommit,
  GitRepository,
  ReleaseContext,
  Workspace,
} from '@reelout/core'
import { normalizeCommitClassifier } from '@reelout/core/config/normalizeCommitClassifier'
import { createConsola, LogLevels } from 'consola/core'
import { Writable } from 'node:stream'
import { beforeEach, vi, type Mock } from 'vitest'

const createSink = () =>
  new Writable({
    write: (_chunk: unknown, _encoding: BufferEncoding, callback) => callback(),
  })

export const createMockContext = (): ReleaseContext => ({
  cwd: '/repo',
  env: {},
  today: '2026-01-01',
  signal: undefined,
  stdout: createSink(),
  stderr: createSink(),
  logger: createMockLogger(),
  repository: null,
  ref: { type: 'branch', name: 'main' },
  commit: { hash: 'abc123' } as GitCommit,
  author: { name: 'Test User', email: 'test@example.com' },
  classifier: normalizeCommitClassifier({
    major: [],
    minor: ['feat'],
    patch: ['fix', 'perf', 'revert'],
  }),
  rules: [],
  filter: [],
  type: 'auto',
  versionQualifier: undefined,
  releaseChannel: undefined,
  allowEmpty: false,
  dryRun: false,
  strict: false,
  debug: false,
  packages: [],
  plans: [],
  outcome: null,
})

export const logger: Mock = vi.fn()

export const createMockLogger = (_logger = logger) => {
  return createConsola({
    mockFn: (type) => (LogLevels[type] > 3 ? () => {} : _logger),
  })
}

export const createMockRepository = (
  host: GitRepository['host'] = 'github'
): GitRepository => ({
  host,
  owner: 'mock-owner',
  repo: 'mock-repo',
  url: `https://${host}.com/mock-owner/mock-repo`,
})

export const repository: GitRepository = createMockRepository()

/**
 * Shared mock context, reset in place before each test.
 *
 * The object identity survives every test, so module-level WeakMap
 * caches keyed by release context — resolved package manager versions,
 * warned registries, and similar per-release state — carry over
 * between tests that use this context. Tests that exercise such
 * caches should create an isolated context with `createMockContext`
 * instead.
 */
export const context = createMockContext()

export const workspace: Workspace = { entry: '.', members: null }

beforeEach(() => {
  logger.mockClear()
  Object.assign(repository, createMockRepository())
  Object.assign(context, createMockContext())
  Object.assign(workspace, { entry: '.', members: null } satisfies Workspace)
})
