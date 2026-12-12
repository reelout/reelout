// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { describeMissingAuthRemedies } from '@reelout/npm'
import { expect, test } from 'vitest'

test('describes the NODE_AUTH_TOKEN remedy when the release carries NODE_AUTH_TOKEN', () => {
  expect(
    describeMissingAuthRemedies(
      { env: { NODE_AUTH_TOKEN: 'mock-node-auth-token' } },
      { isNpm: true }
    )
  ).toEqual([
    'NODE_AUTH_TOKEN was detected, but ReelOut reads NPM_TOKEN: set NPM_TOKEN to its value to authenticate the release.',
  ])
})

test('describes no remedies when no recognized authentication configuration exists', () => {
  expect(describeMissingAuthRemedies({ env: {} }, { isNpm: true })).toEqual([])
})

test('ignores whitespace-only NODE_AUTH_TOKEN', () => {
  expect(
    describeMissingAuthRemedies(
      { env: { NODE_AUTH_TOKEN: '   ' } },
      { isNpm: true }
    )
  ).toEqual([])
})

test('describes the Yarn Classic remedy when OIDC environment tokens exist', () => {
  expect(
    describeMissingAuthRemedies(
      { env: { NPM_ID_TOKEN: 'mock-npm-id-token' } },
      { isYarn: true, isYarnClassic: true }
    )
  ).toEqual([
    'OIDC environment tokens cannot publish with Yarn Classic: publish with Yarn Berry 4.10.3 or newer (4.11.0 or newer on GitLab CI, 4.15.0 or newer on CircleCI), or provide a registry token through NPM_TOKEN, YARN_AUTH_TOKEN, or NPM_AUTH_TOKEN, or ambient ".npmrc" registry credentials.',
  ])
})

test('describes no Yarn Classic remedy without OIDC environment tokens', () => {
  expect(
    describeMissingAuthRemedies(
      { env: {} },
      { isYarn: true, isYarnClassic: true }
    )
  ).toEqual([])
})

test('describes no Yarn Classic remedy for Yarn Berry releases', () => {
  expect(
    describeMissingAuthRemedies(
      { env: { NPM_ID_TOKEN: 'mock-npm-id-token' } },
      { isYarn: true, isYarnBerry: true }
    )
  ).toEqual([])
})
