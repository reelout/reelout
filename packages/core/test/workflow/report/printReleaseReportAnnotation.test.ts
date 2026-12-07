// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { printReleaseReportAnnotation } from '@reelout/core'
import { afterEach, expect, test, vi } from 'vitest'
import { createReport, createOutcome } from '../../../../../test/mock/report'

afterEach(() => {
  vi.restoreAllMocks()
})

test('writes an error annotation with the escaped failure reason when the release fails on GitHub Actions', () => {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

  printReleaseReportAnnotation(
    { GITHUB_ACTIONS: 'true' },
    process.stdout,
    createReport({
      outcome: createOutcome({
        status: 'failure',
        error: 'Publish failed: 100% of files\nNPM_TOKEN is required',
      }),
    })
  )

  expect(write.mock.calls).toEqual([
    [
      '::error title=Release failed::Publish failed: 100%25 of files%0ANPM_TOKEN is required\n',
    ],
  ])
})

test('falls back to the generic failure message when the report has no error', () => {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

  printReleaseReportAnnotation(
    { GITHUB_ACTIONS: 'true' },
    process.stdout,
    createReport({ outcome: createOutcome({ status: 'failure' }) })
  )

  expect(write.mock.calls).toEqual([
    [
      '::error title=Release failed::An unexpected error occurred during the release process.\n',
    ],
  ])
})

test('does not write an annotation when the release succeeds', () => {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

  printReleaseReportAnnotation(
    { GITHUB_ACTIONS: 'true' },
    process.stdout,
    createReport({ outcome: createOutcome() })
  )

  expect(write.mock.calls).toEqual([])
})

test('does not write an annotation when not running on GitHub Actions', () => {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

  printReleaseReportAnnotation(
    {},
    process.stdout,
    createReport({
      outcome: createOutcome({ status: 'failure', error: 'Publish failed' }),
    })
  )

  expect(write.mock.calls).toEqual([])
})
