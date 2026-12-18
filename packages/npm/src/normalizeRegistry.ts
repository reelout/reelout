// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

/** Host of the public npm registry. */
const NPM_REGISTRY_HOST = 'registry.npmjs.org'

/** Host of the public npm registry's pure alias domain. */
const YARN_REGISTRY_HOST = 'registry.yarnpkg.com'

/** URL of the public npm registry. */
export const DEFAULT_REGISTRY = `https://${NPM_REGISTRY_HOST}/`

/** URL of the public npm registry's pure alias domain. */
export const DEFAULT_YARN_REGISTRY = `https://${YARN_REGISTRY_HOST}/`

/**
 * Normalize a registry URL string.
 *
 * Validates the input string using the `URL` constructor, strips any
 * username and password — embedded credentials never contribute to the
 * registry's configuration keys — and extracts its href representation.
 * Returns undefined if the string is empty or invalid.
 *
 * @param registry Registry URL string to normalize
 * @returns Normalized URL string or undefined if invalid
 */
export function normalizeRegistry(
  registry: string | null | undefined
): string | undefined {
  if (!registry) return undefined

  try {
    const url = new URL(registry)

    url.password = ''
    url.username = ''

    return url.href
  } catch {
    return undefined
  }
}

/**
 * List a registry and its alias domain.
 *
 * `registry.yarnpkg.com` is a pure alias domain of `registry.npmjs.org`,
 * so the two hosts serve the same registry and share credentials.
 * Every other registry is listed alone. The order prefers the given
 * registry over its alias. Credential lookups stay keyed by the
 * configured registry host — the pair only serves same-service
 * detection, such as gating Yarn Berry's token injection.
 *
 * @param registry Registry URL string to expand
 * @returns The registry and its alias, when one exists
 */
export function getRegistryCredentialAliases(registry: string): string[] {
  let url: URL

  try {
    url = new URL(registry)
  } catch {
    return [registry]
  }

  const aliasHost =
    url.hostname === YARN_REGISTRY_HOST
      ? NPM_REGISTRY_HOST
      : url.hostname === NPM_REGISTRY_HOST
        ? YARN_REGISTRY_HOST
        : undefined

  if (aliasHost === undefined) {
    return [registry]
  }

  url.hostname = aliasHost

  return [registry, url.href]
}
