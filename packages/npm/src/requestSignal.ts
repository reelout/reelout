// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'

/**
 * Build the abort signal for a network request that must not outlive the
 * release or its own timeout.
 *
 * @param context Release context containing environment and working directory
 * @param timeoutMs Request timeout in milliseconds
 * @returns The combined abort signal
 */
export function requestSignal(
  context: ReleaseContext,
  timeoutMs: number
): AbortSignal {
  return context.signal
    ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs)
}
