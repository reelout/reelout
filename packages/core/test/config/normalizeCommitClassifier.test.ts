// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { GitCommit, ReleaseConfig } from '@reelout/core'
import { normalizeCommitClassifier } from '@reelout/core'
import { expect, test } from 'vitest'

test('normalizes null/undefined into no-op classifier returning null', () => {
  for (const classifier of [
    normalizeCommitClassifier(null),
    normalizeCommitClassifier(undefined),
  ]) {
    expect(classifier({} as GitCommit)).toBe(null)
    expect(classifier({ type: 'feat' } as GitCommit)).toBe(null)
    expect(classifier({ type: 'chore' } as GitCommit)).toBe(null)
  }
})

test('applies function-based classifier to map commits to release types', () => {
  const classifier = normalizeCommitClassifier((commit) => {
    switch (commit.type) {
      case 'perf':
        return 'major'
      case 'feat':
        return 'minor'
      case 'fix':
        return 'patch'
      case 'chore':
        return commit.scope === 'release' ? 'patch' : null
      default:
        return null
    }
  })

  expect(classifier({} as GitCommit)).toBe(null)
  expect(classifier({ type: 'feat' } as GitCommit)).toBe('minor')
  expect(classifier({ type: 'fix' } as GitCommit)).toBe('patch')
  expect(classifier({ type: 'perf' } as GitCommit)).toBe('major')
  expect(classifier({ type: 'chore' } as GitCommit)).toBe(null)
  expect(classifier({ type: 'chore', scope: 'release' } as GitCommit)).toBe(
    'patch'
  )
  expect(classifier({ type: 'docs' } as GitCommit)).toBe(null)
  expect(classifier({ type: 'docs', scope: 'release' } as GitCommit)).toBe(null)
})

test('applies object-based classifier mapping commit types to release types', () => {
  const classifier = normalizeCommitClassifier({
    major: ['perf'],
    minor: ['feat'],
    patch: ['fix'],
  })

  expect(classifier({} as GitCommit)).toBe(null)
  expect(classifier({ type: 'feat' } as GitCommit)).toBe('minor')
  expect(classifier({ type: 'fix' } as GitCommit)).toBe('patch')
  expect(classifier({ type: 'perf' } as GitCommit)).toBe('major')
  expect(classifier({ type: 'chore' } as GitCommit)).toBe(undefined)
  expect(classifier({ type: 'chore', scope: 'release' } as GitCommit)).toBe(
    undefined
  )
  expect(classifier({ type: 'docs' } as GitCommit)).toBe(undefined)
  expect(classifier({ type: 'docs', scope: 'release' } as GitCommit)).toBe(
    undefined
  )
})

test('rejects object classifier entries that are not arrays of commit types', () => {
  expect(() =>
    normalizeCommitClassifier({
      major: 'feat',
    } as unknown as ReleaseConfig['classifier'])
  ).toThrow('The "major" classifier entry must be an array of commit types.')
})

test('rejects commit types classified under more than one release type', () => {
  expect(() =>
    normalizeCommitClassifier({ minor: ['feat'], patch: ['fix', 'feat'] })
  ).toThrow(
    'The "feat" commit type is classified as both "minor" and "patch": classify each commit type under exactly one release type.'
  )
})

test('accepts repeated commit types within a single release type entry', () => {
  const classifier = normalizeCommitClassifier({
    patch: ['fix', 'fix'],
    minor: ['feat'],
  })

  expect(classifier({ type: 'fix' } as GitCommit)).toBe('patch')
  expect(classifier({ type: 'feat' } as GitCommit)).toBe('minor')
})
