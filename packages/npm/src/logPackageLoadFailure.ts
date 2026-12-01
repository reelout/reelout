// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { formatError } from '@reelout/core'
import type { ConsolaInstance } from 'consola/core'
import { colors } from 'consola/utils'

/**
 * Log a package load failure at the level matching the package's role.
 *
 * A failed load of the workspace entry package is logged at debug level:
 * the entry is allowed to be anonymous, so a failed load only skips that
 * package and stays out of the user's way. A failed load of any other
 * package is logged as a warning, keeping unexpected discovery problems
 * visible.
 *
 * @param logger Logger receiving the message; nothing is logged when absent
 * @param entry Whether the failed package is the workspace entry
 * @param err The load failure
 */
export function logPackageLoadFailure(
  logger: ConsolaInstance | undefined,
  entry: boolean,
  err: unknown
): void {
  if (!logger) {
    return
  }

  const message = `Package could not be loaded: ${formatError(err)}`

  if (entry) {
    logger.debug(message)
  } else {
    logger.warn(colors.yellow(message))
  }
}
