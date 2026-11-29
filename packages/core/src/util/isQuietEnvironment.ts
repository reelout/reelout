// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '../types'
import { isCI } from './isCI'

/**
 * Determine whether the current run should stay quiet about verbose output.
 *
 * A run is quiet when its verbose output would only accumulate noise: no
 * terminal is attached for a human to read it live, or the run is inside CI
 * where the provider records a job log that publish noise would pollute.
 * The debug flag opts back in: a debug run is never quiet, not even inside
 * CI, so `--debug` keeps the verbose output flowing. Quiet runs still
 * surface command output on failure — `execCommand` attaches it to the
 * failure diagnostics and captured commands attach their recorded output
 * to the thrown error — so failures stay diagnosable.
 *
 * CI runs stay quiet even when the provider attaches a pseudo-terminal: the
 * `isCI` check guarantees it on top of the TTY check, so the job log keeps
 * the publish results without the package manager noise.
 *
 * The verdict is per environment, not per stream, so a redirected stdout inside
 * an interactive terminal still counts as quiet.
 *
 * @param context Release context carrying the debug flag, destination
 * stream, and environment
 * @returns `true` when the run is part of CI or no TTY is attached, unless
 * the debug flag is set
 */
export function isQuietEnvironment(
  context: Pick<ReleaseContext, 'debug' | 'env' | 'stdout'>
): boolean {
  if (context.debug) return false

  if (isCI(context.env)) return true

  const stream = context.stdout as NodeJS.WriteStream | undefined

  return stream?.isTTY !== true
}
