// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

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
export function mergeCargoConfigurationData(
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
export function isTable(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)

  return prototype === Object.prototype || prototype === null
}
