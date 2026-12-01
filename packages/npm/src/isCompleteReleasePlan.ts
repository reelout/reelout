// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Release, ReleasePlan } from '@reelout/core'
import { PLUGIN_NAME } from './PLUGIN_NAME'

/**
 * A release plan whose data is complete for an npm publish.
 */
export type CompleteReleasePlan = ReleasePlan & {
  release: Release & { version: string }
}

/**
 * Determine whether a release plan carries the complete data a registry
 * publish requires.
 *
 * Plans for anonymous entry packages — those named `""` — are rejected:
 * a registry publish needs a real package name.
 *
 * @param plan The release plan to inspect
 * @param pluginName Name of the plugin whose plans qualify, defaulting to the npm plugin
 * @returns True when the plan is plugin-provided, public, named, and versioned
 */
export function isCompleteReleasePlan(
  plan: ReleasePlan,
  pluginName: string = PLUGIN_NAME
): plan is CompleteReleasePlan {
  return (
    plan.package.provider === pluginName &&
    !plan.package.private &&
    !!plan.package.name &&
    typeof plan.release?.version === 'string'
  )
}
