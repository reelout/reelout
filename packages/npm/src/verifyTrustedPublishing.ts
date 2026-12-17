// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext, ReleasePlan } from '@reelout/core'
import { formatError, isJsonObject } from '@reelout/core'
import { colors } from 'consola/utils'
import {
  hasAuth,
  hasConfiguredAuth,
  hasTrustedPublishingAuth,
  prefersConfiguredYarnAuth,
  usesCliOidcExchange,
  usesYarnOidcTrustedPublishing,
} from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'
import {
  isCompleteReleasePlan,
  type CompleteReleasePlan,
} from './isCompleteReleasePlan'
import { normalizeRegistry } from './normalizeRegistry'
import { markCredentialFallbacks } from './prepareAuth'
import { PLUGIN_NAME } from './PLUGIN_NAME'
import { requestSignal } from './requestSignal'
import {
  DEFAULT_REGISTRY,
  DEFAULT_YARN_REGISTRY,
  resolvePublishRegistry,
} from './resolvePublishRegistry'
import { storeTrustedPublishingToken } from './trustedPublishingTokens'

/** The OIDC audience of the public npm registry's trusted-publishing tokens. */
const TRUSTED_PUBLISHING_AUDIENCE = 'npm:registry.npmjs.org'

/** Timeout for trusted-publishing network requests, in milliseconds. */
const REQUEST_TIMEOUT_MS = 30_000

/**
 * Verify OIDC trusted publishing for release plans before anything is
 * published.
 *
 * Exchanges the OIDC identity token for a short-lived registry token per
 * package against the public npm registry's trusted-publishing endpoint and
 * keeps the exchanged token in memory for the release's supplementary
 * registry operations — metadata probes, published-tarball downloads, and
 * dist-tag synchronization — while the publish itself authenticates
 * through the package manager's own OIDC support. Runs when the package
 * manager
 * publishes with OIDC in this environment — npm from 11.5.1 on GitHub
 * Actions and GitLab CI and from 11.11.0 on CircleCI, pnpm from 11.0.7
 * on GitHub Actions and GitLab CI and with a pre-issued `NPM_ID_TOKEN`
 * anywhere, or Yarn Berry 4.10.3 or newer on GitHub Actions, 4.11.0 or
 * newer on GitLab CI, 4.15.0 or newer on CircleCI — even alongside an
 * `NPM_TOKEN`, which the OIDC authentication takes precedence over.
 * Complete plans targeting the public npm registry are verified, Yarn
 * Berry plans on the registry's alias domain included, except Yarn
 * Berry plans with configured registry credentials, which publish with
 * those instead. Complete plans on any other registry fail the release
 * when neither an `NPM_TOKEN` nor ambient registry credentials exist
 * for them, because OIDC authentication cannot publish them. Identity
 * token and exchange requests abort after 30 seconds. A rejected
 * exchange fails the release — unless the release can fall back to an
 * `NPM_TOKEN` or ambient registry credentials, which are warned about
 * and marked as credential fallbacks instead, so the release's
 * authentication preparation injects the `NPM_TOKEN` for them and the
 * publish access checks verify their static credentials; npm and pnpm
 * fall back because their CLIs publish with static credentials
 * themselves when the exchange fails, while Yarn Berry falls back
 * because its `npmAuthToken` setting — the injected
 * `YARN_NPM_AUTH_TOKEN` — takes precedence over the exchange. A fatal
 * rejection names its remedy: registry credentials the release falls
 * back to, or the registry's trusted-publishing configuration. Fails
 * before a single package is published.
 *
 * @param context Release context containing environment and working directory
 * @param plans Release plans to verify
 * @param packageManager Information about the active package manager
 * @param pluginName Name of the plugin whose plans are verified, defaulting
 * to the npm plugin
 * @returns The plans whose trusted publishing was verified; empty when OIDC
 * authentication is not in use
 * @throws If a plan targets a registry without OIDC support and no other
 * credentials exist, or any plan's trusted-publishing token exchange was
 * rejected without credentials to fall back to
 */
export async function verifyTrustedPublishing(
  context: ReleaseContext,
  plans: readonly ReleasePlan[],
  packageManager: PackageManagerInfo,
  pluginName: string = PLUGIN_NAME
): Promise<Set<CompleteReleasePlan>> {
  if (!hasTrustedPublishingAuth(context.env)) {
    return new Set()
  }

  const yarnBerryOidc = usesYarnOidcTrustedPublishing(
    packageManager,
    context.env
  )

  const cliOidc = usesCliOidcExchange(packageManager, context.env)

  if (!cliOidc && !yarnBerryOidc) {
    context.logger.debug(
      'Trusted publishing was not verified: the package manager does not publish with OIDC trusted publishing in this environment.'
    )

    return new Set()
  }

  const targets: CompleteReleasePlan[] = []

  const unsupportedRegistryPlans: Array<{
    plan: CompleteReleasePlan
    registry: string
  }> = []

  for (const plan of plans) {
    if (!isCompleteReleasePlan(plan, pluginName)) {
      continue
    }

    const registry = await resolvePublishRegistry(
      context,
      plan.package,
      packageManager
    )

    const normalizedRegistry = normalizeRegistry(registry)

    const isPublicNpmRegistry =
      normalizedRegistry === DEFAULT_REGISTRY ||
      (yarnBerryOidc && normalizedRegistry === DEFAULT_YARN_REGISTRY)

    if (!isPublicNpmRegistry) {
      unsupportedRegistryPlans.push({ plan, registry })

      continue
    }

    if (
      await prefersConfiguredYarnAuth(context, plan.package, packageManager)
    ) {
      context.logger.debug(
        `Trusted publishing was not verified for "${plan.package.name}@${plan.release.version}": configured registry credentials take precedence over OIDC with Yarn Berry.`
      )

      continue
    }

    targets.push(plan)
  }

  const unauthenticated: string[] = []

  for (const { plan, registry } of unsupportedRegistryPlans) {
    const hasCredentials =
      Boolean(context.env.NPM_TOKEN?.trim()) ||
      (await hasAuth(context, plan.package, packageManager))

    if (!hasCredentials) {
      unauthenticated.push(
        `"${plan.package.name}@${plan.release.version}" (${registry})`
      )
    }
  }

  if (unauthenticated.length > 0) {
    throw new Error(
      `OIDC trusted publishing cannot authenticate ${unauthenticated.join(
        ', '
      )}: it only supports the public npm registry and neither NPM_TOKEN nor ambient registry credentials were found.`
    )
  }

  if (targets.length === 0) {
    context.logger.debug(
      'Trusted publishing was not verified: no package targets the public npm registry.'
    )

    return new Set()
  }

  const identityToken = await resolveIdentityToken(context, yarnBerryOidc)

  const failures: Array<{ plan: CompleteReleasePlan; reason: string }> = []

  for (const plan of targets) {
    try {
      const exchanged = await exchangeTrustedPublishingToken(
        context,
        identityToken,
        plan.package.name
      )

      storeTrustedPublishingToken(
        context,
        plan.package.name,
        exchanged.token,
        exchanged.expiresAt
      )
    } catch (error) {
      failures.push({ plan, reason: String(formatError(error)) })
    }
  }

  const failedPlans = new Set(failures.map((failure) => failure.plan))

  const verified = targets.filter((plan) => !failedPlans.has(plan))

  if (failures.length > 0) {
    const fallbackPlans: CompleteReleasePlan[] = []

    const fallbacks: string[] = []

    const fatal: string[] = []

    // Every package manager falls back to static credentials when they
    // exist: npm and pnpm publish with static credentials themselves —
    // npm attempts the exchange and falls back, as pnpm has since
    // 11.0.7, while pnpm 11.0.0 through 11.0.6 skips the exchange
    // altogether when static credentials exist — and Yarn Berry applies
    // its npmAuthToken setting, the injected YARN_NPM_AUTH_TOKEN, in
    // preference to the exchange, so the fallback injects the
    // NPM_TOKEN and the publish access checks verify the static
    // credentials.
    for (const { plan, reason } of failures) {
      const target = `"${plan.package.name}@${plan.release.version}" (${reason})`

      const canFallBackToCredentials =
        Boolean(context.env.NPM_TOKEN?.trim()) ||
        (await hasConfiguredAuth(context, plan.package, packageManager))

      if (canFallBackToCredentials) {
        fallbackPlans.push(plan)
        fallbacks.push(target)
      } else {
        fatal.push(target)
      }
    }

    if (fallbacks.length > 0) {
      context.logger.warn(
        colors.yellow(
          `Trusted publishing could not be verified for ${fallbacks.join(', ')}: the release will publish with NPM_TOKEN or ambient registry credentials instead.`
        )
      )

      markCredentialFallbacks(
        context,
        fallbackPlans.map((plan) => plan.package.name)
      )
    }

    if (fatal.length > 0) {
      throw new Error(
        `Trusted publishing could not be verified for ${fatal.join(', ')}. Configure NPM_TOKEN or ambient registry credentials for the publish registry, which the release falls back to when the exchange fails, or configure the registry's trusted publishing.`
      )
    }
  }

  if (verified.length > 0) {
    context.logger.info(
      `Trusted publishing verified for ${verified
        .map((plan) => `"${plan.package.name}@${plan.release.version}"`)
        .join(', ')}.`
    )
  }

  return new Set(verified)
}

/**
 * Read the expiry of an exchanged trusted-publishing token.
 *
 * The registry may report the expiry as an epoch timestamp in seconds or
 * milliseconds, or as a date string. An absent or unparseable value
 * yields undefined, leaving the token usable until the registry rejects
 * it.
 *
 * @param value The `expires` value of the exchange response
 * @returns Epoch milliseconds after which the token expires, or undefined
 */
function readTokenExpiry(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value
  }

  if (typeof value === 'string') {
    const parsed = Date.parse(value)

    return Number.isNaN(parsed) ? undefined : parsed
  }

  return undefined
}

/**
 * Resolve the OIDC identity token for the trusted-publishing audience.
 *
 * Returns a pre-issued `NPM_ID_TOKEN` when the package manager reads it —
 * pnpm on any platform since 11.0.7, npm on GitHub Actions and GitLab CI
 * since 11.5.1 and on CircleCI since 11.11.0, Yarn Berry only on GitLab
 * CI and CircleCI,
 * because Yarn Berry on GitHub Actions ignores pre-issued tokens and
 * mints its own — and otherwise requests a fresh identity token from the
 * GitHub Actions endpoint, scoped to the public npm registry's
 * trusted-publishing audience. The request address must use HTTPS, so
 * the request token is never sent unencrypted, and the request aborts
 * after the trusted-publishing request timeout.
 *
 * @param context Release context containing environment and working directory
 * @param yarnBerryOidc Whether Yarn Berry publishes with OIDC trusted
 * publishing
 * @returns The OIDC identity token
 * @throws If no identity token source is configured, its request address
 * is not HTTPS, or GitHub Actions returned no usable identity token
 */
async function resolveIdentityToken(
  context: ReleaseContext,
  yarnBerryOidc: boolean
): Promise<string> {
  const identityToken = context.env.NPM_ID_TOKEN?.trim()

  const readsPreissuedToken =
    !yarnBerryOidc || Boolean(context.env.GITLAB_CI || context.env.CIRCLECI)

  if (identityToken && readsPreissuedToken) {
    return identityToken
  }

  const requestUrl = context.env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim()

  const requestToken = context.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN?.trim()

  if (!requestUrl || !requestToken) {
    throw new Error('OIDC identity token is not available.')
  }

  let url: URL

  try {
    url = new URL(requestUrl)
  } catch (error) {
    throw new Error(
      `OIDC identity token could not be retrieved from GitHub Actions: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (url.protocol !== 'https:') {
    throw new Error(
      'The "ACTIONS_ID_TOKEN_REQUEST_URL" address must use HTTPS: the request token would otherwise be sent unencrypted.'
    )
  }

  url.searchParams.set('audience', TRUSTED_PUBLISHING_AUDIENCE)

  let response: Response

  try {
    response = await fetch(url, {
      headers: { authorization: `Bearer ${requestToken}` },
      signal: requestSignal(context.signal, REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(
      `OIDC identity token could not be retrieved from GitHub Actions: ${formatError(error)}`,
      { cause: error }
    )
  }

  if (!response.ok) {
    throw new Error(
      `OIDC identity token could not be retrieved from GitHub Actions: HTTP ${response.status}.`
    )
  }

  const body: unknown = await response.json().catch(() => undefined)

  if (!isJsonObject(body) || typeof body.value !== 'string' || !body.value) {
    throw new Error(
      'OIDC identity token could not be retrieved from GitHub Actions: the response carries no identity token.'
    )
  }

  return body.value
}

/**
 * Exchange the OIDC identity token for one package's trusted-publishing
 * token.
 *
 * Posts to the public npm registry's trusted-publishing token exchange
 * endpoint and returns the short-lived token the registry issues, which
 * the release keeps for its supplementary registry operations. The
 * exchange posts to the registry's canonical "registry.npmjs.org" host
 * even for Yarn Berry packages whose publish registry resolves to its
 * "registry.yarnpkg.com" alias: both hosts serve the same registry. The
 * request aborts after the trusted-publishing request timeout.
 *
 * @param context Release context containing environment and working directory
 * @param identityToken The OIDC identity token to exchange
 * @param packageName The name of the package being verified
 * @returns The issued token and its expiry, when the registry reported one
 * @throws If the registry rejected the token exchange or issued no token
 */
async function exchangeTrustedPublishingToken(
  context: ReleaseContext,
  identityToken: string,
  packageName: string
): Promise<{ token: string; expiresAt: number | undefined }> {
  // npm escapes only the scope separator of the package name — its
  // `escapedName`, which emits the lowercase `%2f` — keeping the `@`
  // of a scoped name literal; the percent-encoding hex case is
  // insignificant per RFC 3986 §6.2.2.1.
  const endpoint = `${DEFAULT_REGISTRY}-/npm/v1/oidc/token/exchange/package/${packageName.replace('/', '%2F')}`

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: `Bearer ${identityToken}` },
    signal: requestSignal(context.signal, REQUEST_TIMEOUT_MS),
  })

  const body: unknown = await response.json().catch(() => undefined)

  if (!response.ok) {
    const detail =
      isJsonObject(body) && typeof body.message === 'string' && body.message
        ? `: ${body.message}`
        : ''

    throw new Error(`HTTP ${response.status}${detail}`)
  }

  if (!isJsonObject(body) || typeof body.token !== 'string' || !body.token) {
    throw new Error(
      'Trusted publishing could not be verified: the exchange response carries no token.'
    )
  }

  return {
    token: body.token,
    expiresAt: readTokenExpiry(body.expires),
  }
}
