// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { getOrCreateWeakMapValue } from './getOrCreateWeakMapValue'
import { normalizeRegistry } from './normalizeRegistry'

/**
 * The pattern a registry credential value matches when it is wholly an
 * unexpanded environment-variable placeholder.
 *
 * npm's configuration expansion keeps a `${NAME}` placeholder verbatim
 * when the named environment variable is not set, so a credential that
 * still matches this pattern after the configuration was loaded names
 * an unset variable, and a publish sends the literal placeholder to the
 * registry.
 */
const PLACEHOLDER_PATTERN = /^\$\{([^${}?]+)\}$/

/**
 * The environment variables the ambient registry credentials reference
 * as unexpanded placeholders, keyed by release context and registry, so
 * a rejected lookup reports the unset variable behind the credentials
 * instead of the generic invalid-credentials diagnosis.
 */
const ambientCredentialPlaceholders = new WeakMap<
  ReleaseContext,
  Map<string, string>
>()

/**
 * Resolve the environment variable a registry credential references as
 * an unexpanded placeholder.
 *
 * Matches a credential that is wholly a `${NAME}` placeholder and
 * returns the referenced variable's name: npm's configuration expansion
 * keeps such a placeholder verbatim when the variable is not set, while
 * a `${NAME?}` placeholder expands to an empty string instead, so only
 * the plain form survives as a literal credential.
 *
 * @param credential Registry credential value to inspect
 * @returns The referenced environment variable's name, or undefined
 * when the credential is not a wholly unexpanded placeholder
 */
export function credentialPlaceholderVariable(
  credential: string | undefined
): string | undefined {
  if (credential === undefined) return undefined

  return PLACEHOLDER_PATTERN.exec(credential)?.[1]
}

/**
 * Record the environment variable an ambient registry credential
 * references as an unexpanded placeholder.
 *
 * The ambient credential detection calls this with the variable the
 * credential references, or with undefined to clear the record when the
 * credential is no placeholder, so a rejected lookup reports the unset
 * variable behind the credential that actually failed.
 *
 * @param context Release context the placeholder state is recorded for
 * @param registry Registry URL the ambient credential belongs to
 * @param placeholderVariable Environment variable the credential
 * references as an unexpanded placeholder, or undefined when the
 * credential is no placeholder
 */
export function markAmbientCredentialPlaceholder(
  context: ReleaseContext,
  registry: string,
  placeholderVariable: string | undefined
): void {
  const normalized = normalizeRegistry(registry) ?? registry

  const placeholders = getOrCreateWeakMapValue(
    ambientCredentialPlaceholders,
    context,
    () => new Map<string, string>()
  )

  if (placeholderVariable === undefined) {
    placeholders.delete(normalized)

    return
  }

  placeholders.set(normalized, placeholderVariable)
}

/**
 * Determine the environment variable an ambient registry credential
 * references as an unexpanded placeholder.
 *
 * @param context Release context carrying the placeholder state
 * @param registry Registry URL to look up
 * @returns The referenced environment variable's name, or undefined
 * when the ambient credential is no wholly unexpanded placeholder
 */
export function getAmbientCredentialPlaceholder(
  context: ReleaseContext,
  registry: string
): string | undefined {
  const normalized = normalizeRegistry(registry) ?? registry

  return ambientCredentialPlaceholders.get(context)?.get(normalized)
}
