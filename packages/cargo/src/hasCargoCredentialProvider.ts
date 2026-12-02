// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import {
  readCargoConfigurationFile,
  resolveCargoConfigurationFile,
} from './readCargoConfigurationFile'
import { readCargoConfigurations } from './readCargoConfigurations'
import { resolveCargoHome } from './resolveCargoHome'

/**
 * The built-in credential provider that reads the registry token from
 * cargo's credentials file.
 *
 * Naming it does not count as credential-provider configuration,
 * because it cannot authenticate without the very token the release
 * resolves itself, mirroring the global provider list, where only a
 * provider beyond `cargo:token` — the built-in default — detects.
 */
const BUILTIN_TOKEN_PROVIDER = 'cargo:token'

/**
 * Determine whether cargo resolves crates.io credentials through a
 * credential provider.
 *
 * Detects the configuration cargo consults before falling back to a
 * plain registry token. Detection covers a
 * `CARGO_REGISTRY_CREDENTIAL_PROVIDER` environment variable and a
 * `[registry]` `credential-provider` entry of cargo's credentials
 * file and of the cargo configuration files. The
 * `credential-provider` entry is a string or an array of path and
 * arguments, whitespace-only values counting as absent, and entries
 * naming the built-in `cargo:token` provider count as absent too: it
 * only reads the registry token of cargo's credentials file, so it
 * cannot authenticate without one, and the release's own registry
 * token detection already covers the token it would read. The
 * credentials file is `$CARGO_HOME/credentials`, or
 * `$CARGO_HOME/credentials.toml` when the extension-less file does
 * not exist, cargo reading the extension-less file when both exist;
 * `CARGO_HOME` defaults to `~/.cargo`. The configuration files are
 * the home configuration and the configuration of every `.cargo`
 * directory between the filesystem root and the working directory.
 * Detection also covers a credential provider beyond the built-in
 * `cargo:token` in the merged global provider list: the
 * `CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS` environment variable,
 * whitespace-separated, and the `[registry]`
 * `global-credential-providers` arrays of the credentials and
 * configuration files concatenate the way cargo merges them, and a
 * list whose entries are all `cargo:token` equals the built-in
 * default cargo falls back to, so only another provider detects. The
 * pre-1.73 `credential-process` key is not detected, because cargo
 * renamed it to `credential-provider` in 1.73 and stabilized registry
 * authentication in 1.74 without reading `credential-process` again.
 * A `[credential-alias]` table alone does not detect either, because
 * aliases only resolve provider entries that reference them. The
 * resolved providers are never written or logged. Detection only
 * decides whether cargo authenticates itself, in which case no
 * registry token is injected into any `cargo` command.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns True if cargo resolves registry credentials through a
 * credential provider, otherwise false
 */
export async function hasCargoCredentialProvider(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<boolean> {
  const envProvider = context.env.CARGO_REGISTRY_CREDENTIAL_PROVIDER?.trim()

  if (envProvider && envProvider !== BUILTIN_TOKEN_PROVIDER) {
    return true
  }

  const cargoHome = resolveCargoHome(context.env)

  // Cargo reads only the extension-less credentials file when both
  // exist.
  const credentialsFile = await resolveCargoConfigurationFile(
    cargoHome,
    'credentials'
  )

  const credentials = await readCargoConfigurationFile(context, credentialsFile)

  if (readCredentialProvider(credentials)) {
    return true
  }

  const globalProviders = readGlobalCredentialProviders(credentials)

  for (const { data } of await readCargoConfigurations(context)) {
    if (readCredentialProvider(data)) {
      return true
    }

    globalProviders.push(...readGlobalCredentialProviders(data))
  }

  const envGlobalProviders =
    context.env.CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS?.trim()

  if (envGlobalProviders) {
    globalProviders.push(...envGlobalProviders.split(/\s+/))
  }

  return globalProviders.some((provider) => provider !== BUILTIN_TOKEN_PROVIDER)
}

/**
 * Read the `[registry]` `credential-provider` entry of parsed cargo
 * configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration or
 * credentials file
 * @returns True when the entry carries a provider, otherwise false
 */
function readCredentialProvider(
  data: Record<string, unknown> | undefined
): boolean {
  const provider = readRegistryEntry(data, 'credential-provider')

  if (typeof provider === 'string') {
    return isExternalCredentialProvider(provider)
  }

  if (Array.isArray(provider)) {
    return provider.some(
      (entry) =>
        typeof entry === 'string' && isExternalCredentialProvider(entry)
    )
  }

  return false
}

/**
 * Determine whether a credential provider entry names a provider
 * beyond the built-in `cargo:token`.
 *
 * Blank entries count as absent, and the built-in `cargo:token`
 * provider counts as absent too, because it only reads the registry
 * token of cargo's credentials file and so cannot authenticate
 * without one.
 *
 * @param entry The credential provider entry
 * @returns True when the entry names a provider cargo authenticates
 * with on its own
 */
function isExternalCredentialProvider(entry: string): boolean {
  const trimmed = entry.trim()

  return Boolean(trimmed) && trimmed !== BUILTIN_TOKEN_PROVIDER
}

/**
 * Read the `[registry]` `global-credential-providers` entry of parsed
 * cargo configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration or
 * credentials file
 * @returns The trimmed providers of the entry, skipping non-string and
 * blank entries
 */
function readGlobalCredentialProviders(
  data: Record<string, unknown> | undefined
): string[] {
  const providers = readRegistryEntry(data, 'global-credential-providers')

  if (!Array.isArray(providers)) {
    return []
  }

  const entries: string[] = []

  for (const provider of providers) {
    if (typeof provider === 'string' && provider.trim()) {
      entries.push(provider.trim())
    }
  }

  return entries
}

/**
 * Read an entry of the `[registry]` table of parsed cargo configuration
 * data.
 *
 * @param data The parsed TOML data of a cargo configuration or
 * credentials file
 * @param key The kebab-case key of the entry within the `[registry]`
 * table
 * @returns The entry value, or undefined when the data carries none
 */
function readRegistryEntry(
  data: Record<string, unknown> | undefined,
  key: string
): unknown {
  const registry = data?.registry

  return typeof registry === 'object' && registry !== null
    ? (registry as Record<string, unknown>)[key]
    : undefined
}
