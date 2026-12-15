// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { execCommand } from '@reelout/core'

/**
 * Determine whether the `cargo` command is available.
 *
 * Runs `cargo --version` so a missing or non-runnable Cargo
 * installation is detected before any Cargo operation is attempted.
 * This probe is deliberately separate from the version probe of
 * `resolveCargoVersion`, which also runs `cargo --version`: each
 * answers a different question with different failure semantics.
 * Availability asks only whether the command runs at all — any
 * successful exit counts, whatever the output carries — while the
 * version probe requires a parsable semantic version and treats
 * unparsable output as an unresolved version even when the command
 * exits successfully. Sharing one probe would silently turn a
 * parsable-version failure into an unavailable command, or an
 * unavailable command into an unresolved version, so the two probes
 * stay separate.
 *
 * @param context Release context containing environment and working directory
 * @returns True when the `cargo` command runs successfully
 */
export async function hasCargoCommand(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'signal'>
): Promise<boolean> {
  try {
    await execCommand('cargo', ['--version'], {
      cwd: context.cwd,
      env: { ...context.env },
      signal: context.signal,
    })

    return true
  } catch {
    return false
  }
}
