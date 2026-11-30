// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { formatError } from '@reelout/core'
import fs from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'smol-toml'

/**
 * Resolve the configuration file cargo reads for a directory and file
 * stem.
 *
 * Finds `<stem>` or `<stem>.toml` in the directory the way cargo finds
 * its configuration and credential files: the file without the `.toml`
 * extension is preferred when both exist.
 *
 * @param directory Directory the configuration file is resolved in
 * @param stem File stem of the configuration file, without extension
 * @returns The preferred configuration file, defaulting to the `.toml`
 * file when the extension-less file does not exist
 */
export async function resolveCargoConfigurationFile(
  directory: string,
  stem: string
): Promise<string> {
  const extensionless = path.join(directory, stem)

  try {
    await fs.access(extensionless)

    return extensionless
  } catch {
    return `${extensionless}.toml`
  }
}

/**
 * Read and parse a cargo configuration file.
 *
 * Reads the file and parses it as TOML, logging a debug message when
 * the file cannot be read or parsed. A missing file is skipped
 * silently, because absent configuration is the common case, while any
 * other read failure — a permission error, for example — or a parse
 * failure logs the reason and resolves to undefined.
 *
 * @param context Release context containing the logger
 * @param file The TOML configuration file to read
 * @returns The parsed TOML data, or undefined when the file is missing,
 * unreadable, or not valid TOML
 */
export async function readCargoConfigurationFile(
  context: Pick<ReleaseContext, 'logger'>,
  file: string
): Promise<Record<string, unknown> | undefined> {
  let content: string

  try {
    content = await fs.readFile(file, 'utf-8')
  } catch (error) {
    if (!isMissingFileError(error)) {
      context.logger.debug(
        `The cargo configuration file "${file}" could not be read: ${formatError(error)}`
      )
    }

    return undefined
  }

  try {
    return parse(content) as Record<string, unknown>
  } catch (error) {
    context.logger.debug(
      `The cargo configuration file "${file}" could not be parsed: ${formatError(error)}`
    )

    return undefined
  }
}

/**
 * Determine whether a file read failed because the file is missing.
 *
 * @param error The read error to classify
 * @returns True when neither the file nor its path exists
 */
function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  )
}
