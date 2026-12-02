// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { collectSecretValues, registerSecretValue } from '@reelout/core'
import { expect, test } from 'vitest'

test('collects registered configuration-file credential values', () => {
  registerSecretValue('mock-config-file-token-value')

  expect(collectSecretValues({})).toContain('mock-config-file-token-value')
})

test('ignores registered values too short to redact safely', () => {
  registerSecretValue('brief')
  registerSecretValue('   ')

  expect(collectSecretValues({})).not.toContain('brief')
})
