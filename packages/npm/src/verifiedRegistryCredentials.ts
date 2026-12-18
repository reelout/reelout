// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { colors } from 'consola/utils'
import { getOrCreateWeakMapValue } from './getOrCreateWeakMapValue'
import { normalizeRegistry } from './normalizeRegistry'

/**
 * Registries whose credentials a `whoami` validated in this release,
 * keyed by release context, so the validation state stays scoped to one
 * release and disappears with its context.
 */
const verifiedCredentialRegistries = new WeakMap<ReleaseContext, Set<string>>()

/**
 * Record that a `whoami` validated the release's registry credentials.
 *
 * The publish access checks call this when the publish registry accepts
 * the configured credentials, so later registry lookups can tell a registry
 * that answers a missing package with an authentication error — GitHub
 * Packages answers with `E401` and GitLab's npm registry with `403` —
 * apart from rejected credentials, without validating them again.
 *
 * @param context Release context the validation state is recorded for
 * @param registry Registry URL the credentials were validated against
 */
export function markVerifiedRegistryCredentials(
  context: ReleaseContext,
  registry: string
): void {
  const normalized = normalizeRegistry(registry) ?? registry

  getOrCreateWeakMapValue(
    verifiedCredentialRegistries,
    context,
    () => new Set<string>()
  ).add(normalized)
}

/**
 * Determine whether a `whoami` validated the release's credentials for a
 * registry in this release.
 *
 * @param context Release context carrying the validation state
 * @param registry Registry URL to look up
 * @returns True when the registry already accepted the credentials
 */
export function hasVerifiedRegistryCredentials(
  context: ReleaseContext,
  registry: string
): boolean {
  const normalized = normalizeRegistry(registry) ?? registry

  return verifiedCredentialRegistries.get(context)?.has(normalized) === true
}

/**
 * Warn that a registry lookup the release already validated answered
 * with an authentication error.
 *
 * Registries such as GitHub Packages and GitLab's npm registry answer
 * a missing package with an authentication error, so a validated
 * registry's authentication errors report the requested package
 * instead of the credentials. The warning is logged only when a
 * `whoami` validated the registry's credentials in this release.
 *
 * @param context Release context carrying the validation state
 * @param registry Registry URL the lookup ran against
 * @param warning Warning explaining the validated authentication error
 * @returns True when the warning was logged, otherwise false
 */
export function warnValidatedRegistryAuthError(
  context: ReleaseContext,
  registry: string,
  warning: string
): boolean {
  if (!hasVerifiedRegistryCredentials(context, registry)) {
    return false
  }

  context.logger.warn(colors.yellow(warning))

  return true
}
