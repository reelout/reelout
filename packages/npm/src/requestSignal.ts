// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { requestSignal as coreRequestSignal } from '@reelout/core'

/**
 * Build the abort signal for a network request that must not outlive the
 * release or its own timeout.
 *
 * @param context Release context carrying the release abort signal
 * @param timeoutMs Request timeout in milliseconds
 * @returns The combined abort signal
 */
export function requestSignal(
  context: ReleaseContext,
  timeoutMs: number
): AbortSignal {
  return coreRequestSignal(context.signal, timeoutMs)
}
