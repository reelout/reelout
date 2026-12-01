// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/**
 * Return the value a weak map holds for a key, creating and storing it
 * when the key has none yet.
 *
 * Centralizes the get-or-create dance the per-release state maps repeat,
 * so each state module only declares how missing values are created.
 *
 * @param map The weak map holding the keyed values
 * @param key The key whose value is returned
 * @param create Factory for the value stored for a key without one
 * @returns The value the map holds for the key
 */
export function getOrCreateWeakMapValue<K extends object, V>(
  map: WeakMap<K, V>,
  key: K,
  create: () => V
): V {
  let value = map.get(key)

  if (value === undefined) {
    value = create()

    map.set(key, value)
  }

  return value
}
