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

/** Options for reading a cargo configuration file. */
export interface ReadCargoConfigurationFileOptions {
  /**
   * Whether the file's `include` entries are followed, defaulting to
   * true.
   */
  readonly followIncludes?: boolean | undefined
}

/**
 * Read and parse a cargo configuration file.
 *
 * Reads the file and parses it as TOML, following its `include`
 * entries the way cargo follows them: every entry names another
 * configuration file, its path relative to the directory of the file
 * that includes it and ending in `.toml`, without glob patterns or
 * template braces, and an entry may be a string or a table with a
 * `path` and an `optional` flag that skips a missing file. The
 * included files load recursively, their own `include` entries
 * included, and merge left to right, the including file's own values —
 * without the `include` entry — merged last, so an included file never
 * overrides the file that includes it. Tables merge per entry, lists
 * concatenate — except the lists cargo replaces instead of
 * concatenating, such as `registry.credential-provider` — and a value
 * that changes type between a table, a list, or a scalar cannot merge.
 * A file that appears twice in one descent — a cycle, or the same file
 * included from two files — is refused the way cargo refuses it, so
 * every include chain stays a tree.
 *
 * A missing file is skipped silently, because absent configuration is
 * the common case, while any other read failure — a permission error,
 * for example — or a parse failure logs the reason and resolves to
 * undefined, and so does any include failure: a missing or unreadable
 * included file, an invalid `include` entry, a cyclic inclusion, or a
 * merge conflict. Cargo fails its whole configuration read on those,
 * and a release that ignored half a file's configuration could publish
 * against a configuration cargo itself rejects, so the whole file
 * resolves to undefined instead.
 *
 * @param context Release context containing the logger
 * @param file The TOML configuration file to read
 * @param options Options controlling include handling, `include`
 * entries followed by default
 * @returns The parsed TOML data, or undefined when the file is
 * missing, unreadable, not valid TOML, or fails its include descent
 */
export async function readCargoConfigurationFile(
  context: Pick<ReleaseContext, 'logger'>,
  file: string,
  options?: ReadCargoConfigurationFileOptions
): Promise<Record<string, unknown> | undefined> {
  const read = await readCargoConfigurationFileData(file)

  if (read.status === 'missing') {
    return undefined
  }

  if (read.status !== 'read') {
    context.logger.debug(describeConfigurationReadFailure(file, read))

    return undefined
  }

  if (options?.followIncludes === false) {
    return read.data
  }

  return applyCargoConfigurationIncludes(
    context,
    file,
    read.data,
    new Set([path.resolve(file)])
  )
}

/** The raw result of reading one cargo configuration file. */
type CargoConfigurationFileData =
  | { status: 'read'; data: Record<string, unknown> }
  | { status: 'missing' }
  | { status: 'unreadable'; reason: string }
  | { status: 'unparseable'; reason: string }

/**
 * Read and parse a cargo configuration file without following its
 * `include` entries.
 *
 * @param file The TOML configuration file to read
 * @returns The raw result of reading and parsing the file
 */
async function readCargoConfigurationFileData(
  file: string
): Promise<CargoConfigurationFileData> {
  let content: string

  try {
    content = await fs.readFile(file, 'utf-8')
  } catch (error) {
    if (isMissingFileError(error)) {
      return { status: 'missing' }
    }

    return { status: 'unreadable', reason: String(formatError(error)) }
  }

  try {
    const data = parse(content) as Record<string, unknown>

    const unsupported = findUnsupportedTomlValue(data)

    if (unsupported !== undefined) {
      return {
        status: 'unparseable',
        reason: `unsupported TOML configuration type \`${unsupported}\``,
      }
    }

    return { status: 'read', data }
  } catch (error) {
    return {
      status: 'unparseable',
      reason: summarizeParseFailure(error),
    }
  }
}

/**
 * Summarize why a TOML document could not be parsed.
 *
 * The parser's message embeds a code block quoting the offending
 * source lines, which the unparseable reason carries into debug logs
 * — and a configuration or credentials file line can hold a registry
 * token — so only the first line, the parser's summary, is kept.
 *
 * @param error The parse error to summarize
 * @returns The first line of the error message
 */
function summarizeParseFailure(error: unknown): string {
  const message = String(formatError(error))

  const newline = message.indexOf('\n')

  return newline === -1 ? message : message.slice(0, newline)
}

/**
 * Find a TOML value cargo's configuration reader rejects.
 *
 * Cargo's configuration values are strings, booleans, integers,
 * lists, and tables, so its value conversion bails on a date or a
 * float anywhere in the document. A TOML parse produces date objects
 * the merge would otherwise carry as opaque scalars, and a
 * non-integral number is a float, but an integral float parses to the
 * same number as an integer, so only the detectable floats are
 * rejected here.
 *
 * @param value The parsed TOML value to inspect
 * @returns The rejected TOML type name — `datetime` or `float` — or
 * undefined when the value is a configuration value
 */
function findUnsupportedTomlValue(
  value: unknown
): 'datetime' | 'float' | undefined {
  if (Array.isArray(value)) {
    for (const element of value) {
      const unsupported = findUnsupportedTomlValue(element)

      if (unsupported !== undefined) {
        return unsupported
      }
    }

    return undefined
  }

  if (isTable(value)) {
    for (const nested of Object.values(value)) {
      const unsupported = findUnsupportedTomlValue(nested)

      if (unsupported !== undefined) {
        return unsupported
      }
    }

    return undefined
  }

  if (typeof value === 'number' && !Number.isInteger(value)) {
    return 'float'
  }

  return typeof value === 'object' && value !== null ? 'datetime' : undefined
}

/**
 * Describe why a cargo configuration file could not be read or parsed.
 *
 * @param file The configuration file whose data could not be read
 * @param read The failed read of the configuration file
 * @returns The debug message naming the file and its failure reason
 */
function describeConfigurationReadFailure(
  file: string,
  read:
    | { status: 'unreadable'; reason: string }
    | { status: 'unparseable'; reason: string }
): string {
  return `The cargo configuration file "${file}" could not be ${read.status === 'unreadable' ? 'read' : 'parsed'}: ${read.reason}`
}

/** A single `include` entry of a cargo configuration file. */
interface CargoConfigurationInclude {
  path: string
  optional: boolean
}

/**
 * Merge the `include` entries of a cargo configuration file into its
 * data, the way cargo merges them.
 *
 * The included files merge left to right, the including file's own
 * values — without the `include` entry — merged last, so they win over
 * everything they include. The `seen` set carries every file of the
 * descent, so a file included twice — a cycle, or the same file
 * reached from two others — fails instead of loading again.
 *
 * @param context Release context containing the logger
 * @param file The configuration file whose includes are applied
 * @param data The parsed TOML data of the configuration file
 * @param seen The files the descent has loaded so far, seeded with the
 * top-level file
 * @returns The merged TOML data, or undefined when the include descent
 * fails
 */
async function applyCargoConfigurationIncludes(
  context: Pick<ReleaseContext, 'logger'>,
  file: string,
  data: Record<string, unknown>,
  seen: Set<string>
): Promise<Record<string, unknown> | undefined> {
  const includes = readCargoConfigurationIncludes(data)

  if (includes.status === 'invalid') {
    context.logger.debug(
      `The cargo configuration file "${file}" could not be read: its include entry is invalid: ${includes.reason}`
    )

    return undefined
  }

  const merged: Record<string, unknown> = {}

  for (const include of includes.includes) {
    const loaded = await readCargoConfigurationInclude(
      context,
      file,
      include,
      seen
    )

    if (loaded.status === 'skipped') {
      continue
    }

    if (loaded.status === 'failed') {
      return undefined
    }

    const conflict = mergeCargoConfigurationData(merged, loaded.data, [])

    if (conflict !== undefined) {
      context.logger.debug(
        `The cargo configuration file "${file}" could not be read: the "${conflict}" entry of its included file "${loaded.file}" (or of a file it includes) conflicts with an earlier merged entry.`
      )

      return undefined
    }
  }

  const own = { ...data }

  delete own.include

  const conflict = mergeCargoConfigurationData(merged, own, [])

  if (conflict !== undefined) {
    context.logger.debug(
      `The cargo configuration file "${file}" could not be read: its "${conflict}" entry conflicts with the included configuration's value of a different type.`
    )

    return undefined
  }

  return merged
}

/** The `include` entries of a cargo configuration file, once read. */
type CargoConfigurationIncludes =
  | { status: 'entries'; includes: CargoConfigurationInclude[] }
  | { status: 'invalid'; reason: string }

/**
 * Read the `include` entries of parsed cargo configuration data.
 *
 * The entry is a list of strings or tables, the way cargo reads it: a
 * string names a required file, a table carries a `path` string and an
 * `optional` flag that defaults to false, and every path ends in
 * `.toml` — a path such as `.toml` that hides the extension does not —
 * and carries no glob pattern or template brace characters.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The include entries, or the reason the entry is invalid
 */
function readCargoConfigurationIncludes(
  data: Record<string, unknown>
): CargoConfigurationIncludes {
  const include = data.include

  if (include === undefined) {
    return { status: 'entries', includes: [] }
  }

  if (!Array.isArray(include)) {
    return {
      status: 'invalid',
      reason: 'expected a list of strings or a list of tables',
    }
  }

  const includes: CargoConfigurationInclude[] = []

  for (const entry of include) {
    if (typeof entry === 'string') {
      includes.push({ path: entry, optional: false })

      continue
    }

    if (!isTable(entry)) {
      return {
        status: 'invalid',
        reason: `expected a string or a table at include[${includes.length}]`,
      }
    }

    const includePath = entry.path

    if (typeof includePath !== 'string') {
      return {
        status: 'invalid',
        reason:
          includePath === undefined
            ? `missing field path at include[${includes.length}]`
            : `expected a string at include[${includes.length}].path`,
      }
    }

    const optional = entry.optional ?? false

    if (typeof optional !== 'boolean') {
      return {
        status: 'invalid',
        reason: `expected a boolean at include[${includes.length}].optional`,
      }
    }

    includes.push({ path: includePath, optional })
  }

  for (const { path: includePath } of includes) {
    if (path.extname(includePath) !== '.toml') {
      return {
        status: 'invalid',
        reason: `expected a config include path ending with .toml, but found "${includePath}"`,
      }
    }

    if (/[*?[\]{}]/.test(includePath)) {
      return {
        status: 'invalid',
        reason: `expected a config include path without glob patterns or template braces, but found "${includePath}"`,
      }
    }
  }

  return { status: 'entries', includes }
}

/** The result of loading one `include` entry of a cargo file. */
type CargoConfigurationIncludeLoad =
  | { status: 'skipped' }
  | { status: 'failed' }
  | { status: 'loaded'; file: string; data: Record<string, unknown> }

/**
 * Load one `include` entry of a cargo configuration file.
 *
 * Resolves the entry's path against the directory of the file that
 * includes it, reads the included file, and applies its own `include`
 * entries recursively, sharing the descent's `seen` set so a file
 * cannot load twice. An optional entry whose path does not exist
 * skips silently, the way cargo's existence check skips it; any other
 * failure logs the reason and fails.
 *
 * @param context Release context containing the logger
 * @param file The configuration file the include belongs to
 * @param include The include entry to load
 * @param seen The files the descent has loaded so far
 * @returns The loaded include: skipped for a missing optional file,
 * failed for any load failure, or the resolved file and its loaded
 * data
 */
async function readCargoConfigurationInclude(
  context: Pick<ReleaseContext, 'logger'>,
  file: string,
  include: CargoConfigurationInclude,
  seen: Set<string>
): Promise<CargoConfigurationIncludeLoad> {
  const includeFile = path.resolve(path.dirname(file), include.path)

  // Cargo resolves an optional include with an existence check, so any
  // failed stat — a missing file, or an unreadable parent directory —
  // skips it, while only an existing file is read.
  if (include.optional && !(await fileExists(includeFile))) {
    return { status: 'skipped' }
  }

  const read = await readCargoConfigurationFileData(includeFile)

  if (read.status === 'missing') {
    context.logger.debug(
      `The cargo configuration file "${file}" includes the configuration file "${includeFile}", which does not exist.`
    )

    return { status: 'failed' }
  }

  if (read.status !== 'read') {
    context.logger.debug(describeConfigurationReadFailure(includeFile, read))

    return { status: 'failed' }
  }

  if (seen.has(includeFile)) {
    context.logger.debug(
      `The cargo configuration file "${file}" includes the configuration file "${includeFile}", which the include descent already loaded.`
    )

    return { status: 'failed' }
  }

  seen.add(includeFile)

  const data = await applyCargoConfigurationIncludes(
    context,
    includeFile,
    read.data,
    seen
  )

  return data === undefined
    ? { status: 'failed' }
    : { status: 'loaded', file: includeFile, data }
}

/**
 * Determine whether a path exists the way cargo's optional include
 * check does: a stat that succeeds, whatever the entry is, with any
 * failed stat — for whatever reason — counting as absent.
 *
 * @param file The path to inspect
 * @returns True when the path's stat succeeds
 */
async function fileExists(file: string): Promise<boolean> {
  try {
    await fs.stat(file)

    return true
  } catch {
    return false
  }
}

/**
 * The configuration lists cargo replaces instead of concatenating when
 * configuration merges, as key parts — a quoted TOML key such as
 * `registries."a.b"` stays one part, the way cargo matches it.
 */
const NON_MERGEABLE_LISTS: ReadonlyArray<ReadonlyArray<string>> = [
  ['credential-alias', '*'],
  ['doc', 'browser'],
  ['host', 'runner'],
  ['registries', '*', 'credential-provider'],
  ['registry', 'credential-provider'],
  ['target', '*', 'runner'],
]

/**
 * Merge parsed cargo configuration data into other parsed data, the
 * way cargo merges configuration.
 *
 * Tables merge per entry, the incoming values replacing the target's
 * scalars, and lists concatenate, the target's elements first — except
 * the lists cargo replaces instead of concatenating, which the
 * incoming list replaces. A scalar cannot merge with a table or list:
 * cargo fails its whole configuration read on such a conflict.
 *
 * @param target The parsed data merged into, mutated in place
 * @param source The parsed data merged over the target
 * @param keyPath The key parts of the merged data, empty at the root
 * @returns The dotted key path whose values conflict, or undefined
 * when the data merged
 */
function mergeCargoConfigurationData(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  keyPath: ReadonlyArray<string>
): string | undefined {
  for (const key of Object.keys(source)) {
    const nestedPath = [...keyPath, key]

    const incoming = source[key]

    if (!Object.hasOwn(target, key)) {
      assignConfigurationEntry(target, key, incoming)

      continue
    }

    const existing = target[key]

    if (isTable(existing) && isTable(incoming)) {
      const conflict = mergeCargoConfigurationData(
        existing,
        incoming,
        nestedPath
      )

      if (conflict !== undefined) {
        return conflict
      }

      continue
    }

    if (Array.isArray(existing) && Array.isArray(incoming)) {
      assignConfigurationEntry(
        target,
        key,
        isNonMergeableList(nestedPath) ? incoming : [...existing, ...incoming]
      )

      continue
    }

    if (
      isTable(existing) ||
      isTable(incoming) ||
      Array.isArray(existing) ||
      Array.isArray(incoming)
    ) {
      return nestedPath.join('.')
    }

    assignConfigurationEntry(target, key, incoming)
  }

  return undefined
}

/**
 * Assign a configuration entry without triggering the `__proto__`
 * accessor a plain object inherits, which would replace the object's
 * prototype with configuration data instead of storing the entry.
 *
 * @param target The parsed data assigned into, mutated in place
 * @param key The configuration key to assign
 * @param value The configuration value to assign
 */
function assignConfigurationEntry(
  target: Record<string, unknown>,
  key: string,
  value: unknown
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  })
}

/**
 * Determine whether a configuration list is one cargo replaces instead
 * of concatenating when configuration merges.
 *
 * @param keyPath The key parts of the list
 * @returns True when the list is non-mergeable
 */
function isNonMergeableList(keyPath: ReadonlyArray<string>): boolean {
  return NON_MERGEABLE_LISTS.some(
    (pattern) =>
      pattern.length === keyPath.length &&
      pattern.every((part, index) => part === '*' || part === keyPath[index])
  )
}

/**
 * Determine whether a parsed TOML value is a table.
 *
 * Unlike `isJsonObject` — which this package re-exports from
 * `@reelout/core` and accepts any non-null, non-array object — the
 * prototype check also rejects the date and time objects a TOML parse
 * produces, which cargo's configuration values never include.
 *
 * @param value The parsed TOML value to inspect
 * @returns True when the value is a table, false for every other value
 * — lists, scalars, and dates included
 */
function isTable(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)

  return prototype === Object.prototype || prototype === null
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
