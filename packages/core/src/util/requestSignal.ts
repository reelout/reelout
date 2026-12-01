// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/**
 * Build the abort signal for a network request that must not outlive the
 * release or its own timeout.
 *
 * @param signal The release abort signal, if one exists
 * @param timeoutMs Request timeout in milliseconds
 * @returns The combined abort signal
 */
export function requestSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal {
  return signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs)
}
