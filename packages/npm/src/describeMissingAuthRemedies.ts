// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import {
  MINIMUM_YARN_CIRCLECI_OIDC_VERSION,
  MINIMUM_YARN_GITHUB_ACTIONS_OIDC_VERSION,
  MINIMUM_YARN_GITLAB_OIDC_VERSION,
  hasTrustedPublishingAuth,
} from './hasAuth'
import type { PackageManagerInfo } from './inspectPackageManager'

/**
 * Describe the remedies for a release without registry credentials.
 *
 * Reports the configuration a release without registry credentials
 * plausibly carries, so the missing-credentials failure names what to
 * change: a `NODE_AUTH_TOKEN` environment variable — GitHub Actions'
 * convention for npm publishing, which the release does not read in
 * favor of `NPM_TOKEN` — and OIDC environment tokens under Yarn
 * Classic, whose registry offers no OIDC exchange for Yarn Classic's
 * publish command.
 *
 * @param context Release context containing environment variables
 * @param packageManager Information about the active package manager
 * @returns Remedies for the detected configuration, empty when none apply
 */
export function describeMissingAuthRemedies(
  context: Pick<ReleaseContext, 'env'>,
  packageManager: Partial<PackageManagerInfo>
): string[] {
  const remedies: string[] = []

  if (context.env.NODE_AUTH_TOKEN?.trim()) {
    remedies.push(
      'NODE_AUTH_TOKEN was detected, but ReelOut reads NPM_TOKEN: set NPM_TOKEN to its value to authenticate the release.'
    )
  }

  if (packageManager.isYarnClassic && hasTrustedPublishingAuth(context.env)) {
    remedies.push(
      `OIDC environment tokens cannot publish with Yarn Classic: publish with Yarn Berry ${MINIMUM_YARN_GITHUB_ACTIONS_OIDC_VERSION} or newer (${MINIMUM_YARN_GITLAB_OIDC_VERSION} or newer on GitLab CI, ${MINIMUM_YARN_CIRCLECI_OIDC_VERSION} or newer on CircleCI), or provide a registry token through NPM_TOKEN, YARN_AUTH_TOKEN, or NPM_AUTH_TOKEN, or ambient ".npmrc" registry credentials.`
    )
  }

  return remedies
}
